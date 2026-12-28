/**
 * Cloud sync: server time, compare-and-swap push, forced push (Keep Mine),
 * pull and server-day catch-up. All functions are inert when Supabase env
 * vars are unset (local-only mode).
 */
import { stepSharedLeague, stepSharedDraft } from '../engine/sharedLeagueStep';
import { OFFSEASON_STEP_MS } from '../engine/offseasonClock';
import { GameSimulationResult } from '../engine/simulateGame';
import { LeagueSnapshot } from '../engine/types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  buildCloudStateJson,
  snapshotFromCloudRow,
  type CloudLeagueRow,
  type CloudStateJson,
} from './cloudState';
import { migrateSnapshot } from './migrations';
import { saveLocalSnapshot } from './localStore';
import { saveLocalBoxScores } from './boxScoreStore';
import {
  fetchLeagueRev as fetchLeagueRevRow,
  fetchSharedBoxScoreIds,
  pushSharedBoxScores,
} from './cloudBoxScores';

export interface ServerTimeResult {
  iso: string;
  ms: number;
  source: 'supabase-server' | 'local-clock';
}

export async function fetchServerTime(allowRemote = true): Promise<ServerTimeResult> {
  const supabase = allowRemote ? getSupabaseClient() : null;
  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('get_server_time');
      if (!error && typeof data === 'string') {
        const ms = Date.parse(data);
        if (!Number.isNaN(ms)) {
          return { iso: new Date(ms).toISOString(), ms, source: 'supabase-server' };
        }
      }
    } catch {
      // Fall through to local clock when offline or RPC not deployed
    }
  }
  const now = Date.now();
  return {
    iso: new Date(now).toISOString(),
    ms: now,
    source: 'local-clock',
  };
}

function buildCloudMeta(snapshot: LeagueSnapshot, stateJson: CloudStateJson) {
  return {
    name: snapshot.league.name,
    season_year: snapshot.league.seasonYear,
    current_game_day: snapshot.league.currentGameDay,
    next_sim_timestamp: snapshot.league.nextSimTimestamp,
    sim_interval_hours: snapshot.league.simIntervalHours,
    salary_cap: snapshot.league.salaryCap,
    state_json: stateJson,
    // Tick-schedule flags: the per-minute clock only scans rows that can need
    // work (due sim, live draft, pending commissioner command).
    draft_active: snapshot.offseason?.phase === 'draft',
    clock_command_pending: snapshot.league.clockCommand != null,
    clock_paused: snapshot.league.clockPausedAt != null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Pushes the current snapshot to Supabase (upsert) when cloud is configured.
 * Uses a single `league_snapshots` JSONB table for atomic multiplayer state,
 * plus normalized `leagues` metadata for server-time & lobby discovery.
 */
export async function pushSnapshotToCloud(
  snapshot: LeagueSnapshot
): Promise<{
  synced: boolean;
  error?: string;
  /** Cloud state moved on since our last sync — caller should pull & reload */
  conflict?: boolean;
  /** New cloud rev after a successful push */
  rev?: number;
}> {
  // Single-player leagues never touch the network — return before the client exists.
  if (snapshot.league.multiplayer === false) return { synced: false };
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { synced: false };
  }

  const stateJson = buildCloudStateJson(snapshot);
  const meta = buildCloudMeta(snapshot, stateJson);

  try {
    // Resolve the expected rev: use the tracked cloudRev, or — for saves
    // from before concurrency tracking — read the remote rev first so the
    // CAS below still protects against clobbering newer cloud state.
    let expectedRev = snapshot.cloudRev;
    if (expectedRev === undefined) {
      const { data: existing, error: readErr } = await supabase
        .from('leagues')
        .select('rev')
        .eq('id', snapshot.league.id)
        .maybeSingle();
      if (readErr) return { synced: false, error: readErr.message };
      if (!existing) {
        // League doesn't exist remotely yet — create it
        const { data, error } = await supabase
          .from('leagues')
          .insert({ id: snapshot.league.id, ...meta })
          .select('rev')
          .single();
        if (error) return { synced: false, error: error.message };
        return { synced: true, rev: (data?.rev as number | undefined) ?? 0 };
      }
      expectedRev = (existing.rev as number | undefined) ?? 0;
    }

    // Compare-and-swap on rev so a stale device can't silently overwrite
    // newer cloud state.
    const { data, error } = await supabase
      .from('leagues')
      .update({ ...meta, rev: expectedRev + 1 })
      .eq('id', snapshot.league.id)
      .eq('rev', expectedRev)
      .select('rev')
      .maybeSingle();

    if (error) return { synced: false, error: error.message };
    if (!data) return { synced: false, conflict: true };
    return { synced: true, rev: (data.rev as number | undefined) ?? expectedRev + 1 };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Cloud sync failed',
    };
  }
}

/**
 * Overwrites the cloud copy with the local snapshot regardless of conflicts.
 * Reads the current remote rev and writes on top of it (or inserts when the
 * row is missing). Used when the GM picks "Keep Mine" on a sync conflict.
 */
export async function forcePushSnapshotToCloud(
  snapshot: LeagueSnapshot
): Promise<{ synced: boolean; error?: string; rev?: number }> {
  if (snapshot.league.multiplayer === false) return { synced: false };
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { synced: false };
  }

  const stateJson = buildCloudStateJson(snapshot);
  const meta = buildCloudMeta(snapshot, stateJson);

  try {
    const { data: existing, error: readErr } = await supabase
      .from('leagues')
      .select('rev')
      .eq('id', snapshot.league.id)
      .maybeSingle();
    if (readErr) return { synced: false, error: readErr.message };
    if (!existing) {
      const { data, error } = await supabase
        .from('leagues')
        .insert({ id: snapshot.league.id, ...meta })
        .select('rev')
        .single();
      if (error) return { synced: false, error: error.message };
      return { synced: true, rev: (data?.rev as number | undefined) ?? 0 };
    }
    const expectedRev = (existing.rev as number | undefined) ?? 0;
    const { data, error } = await supabase
      .from('leagues')
      .update({ ...meta, rev: expectedRev + 1 })
      .eq('id', snapshot.league.id)
      .eq('rev', expectedRev)
      .select('rev')
      .maybeSingle();
    if (error) return { synced: false, error: error.message };
    if (!data) {
      return { synced: false, error: 'Cloud state changed again while saving — try again.' };
    }
    return { synced: true, rev: (data.rev as number | undefined) ?? expectedRev + 1 };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Cloud sync failed',
    };
  }
}

/**
 * Current cloud rev for a league — a tiny `select rev` used by poll loops to
 * skip the full state_json pull when nothing changed. Null when unreadable.
 */
export async function fetchLeagueRev(leagueId: string): Promise<number | null> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) return null;
  try {
    return await fetchLeagueRevRow(supabase, leagueId);
  } catch {
    return null;
  }
}

/**
 * Subscribes to realtime updates for this league; `onUpdate` fires on any
 * change (clock ticks, other GMs' pushes). Returns an unsubscribe function, or
 * null when Supabase isn't configured. Subscribes to league_rev_pings — a
 * trigger mirrors leagues.rev into tiny rows — because postgres_changes on
 * leagues would broadcast the whole ~400KB state_json per tick. Requires the
 * ping table in the supabase_realtime publication (see supabase/schema.sql).
 */
export function subscribeLeagueUpdates(
  leagueId: string,
  onUpdate: () => void
): (() => void) | null {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured || !leagueId) return null;
  try {
    const channel = supabase
      .channel(`league:${leagueId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'league_rev_pings',
          filter: `league_id=eq.${leagueId}`,
        },
        () => onUpdate()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  } catch {
    return null;
  }
}

/**
 * Pulls an existing multiplayer league from Supabase by ID and caches it locally.
 * Box scores are per-game rows in league_box_scores: `sharedBoxScoreIds` is
 * always returned (cheap id list) and individual games lazy-load on demand —
 * the ~2.4MB payload is never bulk-downloaded. `opts.includeBoxScores` is
 * accepted for call-site compatibility but no longer fetches anything.
 */
export async function pullLeagueFromCloud(
  leagueId: string,
  userTeamId: string,
  cacheLocally = true,
  _opts?: { includeBoxScores?: boolean }
): Promise<{
  snapshot?: LeagueSnapshot;
  error?: string;
  /** Game ids of the league's shared box scores (from the side table). */
  sharedBoxScoreIds?: string[];
  /** Local cache save failed after the cloud pull succeeded */
  saveFailed?: boolean;
  saveError?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { error: 'Supabase env vars not configured (running in local mode).' };
  }

  try {
    const [rowResult, idsResult] = await Promise.all([
      supabase.from('leagues').select('*').eq('id', leagueId).single(),
      fetchSharedBoxScoreIds(supabase, leagueId).catch(() => null),
    ]);

    const { data, error } = rowResult;
    if (error || !data) {
      return { error: error?.message ?? 'League not found.' };
    }

    const snapshot = snapshotFromCloudRow(
      data as unknown as CloudLeagueRow,
      userTeamId,
      new Date().toISOString()
    );
    // Ids from the side table win; fall back to whatever legacy inline
    // state_json.sharedBoxScores the row still carries.
    const sharedBoxScoreIds =
      idsResult && idsResult.length > 0
        ? idsResult
        : Object.keys(snapshot.sharedBoxScores ?? {});

    const migrated = migrateSnapshot(snapshot);
    if (!cacheLocally) return { snapshot: migrated, sharedBoxScoreIds };
    const saved = await saveLocalSnapshot(migrated);
    if (!saved.ok) {
      return {
        snapshot: migrated,
        sharedBoxScoreIds,
        saveFailed: true,
        saveError: saved.error ?? 'Could not save the league on this device.',
      };
    }
    return { snapshot: migrated, sharedBoxScoreIds };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Failed to fetch cloud league.',
    };
  }
}

/**
 * Checks authoritative server time against `snapshot.league.nextSimTimestamp`.
 * If the server clock has passed `nextSimTimestamp`, simulates due game days
 * (capped at 5 days per check) and persists locally + to cloud.
 */
export async function checkAndAdvanceServerDays(
  snapshot: LeagueSnapshot,
  existingBoxScores: Record<string, GameSimulationResult>,
  onDay?: (label: string) => Promise<void> | void,
  /** Reuse one server-time fetch across catch-up batches when provided. */
  serverTimeOverride?: ServerTimeResult
): Promise<{
  snapshot: LeagueSnapshot;
  boxScores: Record<string, GameSimulationResult>;
  daysSimulated: number;
  serverTime: ServerTimeResult;
  /** Result of the cloud push when days were simulated; undefined otherwise */
  cloudSynced?: boolean;
  /** Cloud state was newer than ours — snapshot was replaced with the pull */
  conflict?: boolean;
  /** A local snapshot/box-score save failed after the advance */
  saveFailed?: boolean;
  saveError?: string;
}> {
  const serverTime = serverTimeOverride ?? (await fetchServerTime());
  if (snapshot.league.serverManagedClock) {
    return { snapshot, boxScores: { ...existingBoxScores, ...(snapshot.sharedBoxScores ?? {}) },
      daysSimulated: 0, serverTime };
  }

  // Single-player leagues (`multiplayer === false`) sim locally only: no cloud
  // push/pull, no shared draft deadlines, no offline badge.
  const leagueCloud = isSupabaseConfigured && snapshot.league.multiplayer !== false;

  const intervalMs = Math.max(1, snapshot.league.simIntervalHours) * 60 * 60 * 1000;
  let current = snapshot;
  let mergedBoxes = { ...existingBoxScores };
  let daysSimulated = 0;
  let draftChanged = false;
  // Game ids simulated this batch — pushed as per-game rows so other devices
  // can open them (state_json no longer carries box-score payloads).
  const newBoxIds: string[] = [];
  const advanceDraft = () => {
    if (!leagueCloud) return;
    for (let i = 0; i < 100; i++) {
      const step = stepSharedDraft(current, serverTime.ms);
      if (!step.changed) break;
      current = step.snapshot;
      draftChanged = true;
    }
  };
  advanceDraft();

  while (daysSimulated < 5) {
    const dueMs = Date.parse(current.league.nextSimTimestamp);
    if (!Number.isFinite(dueMs) || serverTime.ms < dueMs || current.offseason?.phase === 'draft') break;

    // Let the caller paint progress and yield between game days
    await onDay?.(`Simulating game day ${daysSimulated + 1} of up to 5...`);

    // Regular season / playoffs advance by one game day; finished and
    // offseason advance by one offseason clock step (draft pauses the clock).
    const step = stepSharedLeague(current, dueMs);
    if (!step.simulated) {
      // Champion crowned with no next season, draft waiting on live picks, or
      // nothing left to advance: stop the catch-up loop here.
      current = step.snapshot;
      break;
    }

    // Offseason days advance on the hourly offseason clock, not the game-day interval.
    const stepIntervalMs = step.snapshot.offseason ? OFFSEASON_STEP_MS : intervalMs;
    const nextDueIso = new Date(dueMs + stepIntervalMs).toISOString();
    current = {
      ...step.snapshot,
      league: {
        ...step.snapshot.league,
        nextSimTimestamp: nextDueIso,
      },
      lastSyncedAt: serverTime.iso,
    };
    mergedBoxes = {
      ...mergedBoxes,
      ...(('results' in step ? step.results : {}) as Record<string, (typeof mergedBoxes)[string]>),
    };
    if ('results' in step && step.results) {
      newBoxIds.push(...Object.keys(step.results));
    }
    daysSimulated++;
    advanceDraft();
  }

  let cloudSynced: boolean | undefined;
  let conflict = false;
  let saveFailed = false;
  let saveError: string | undefined;
  if (daysSimulated > 0 || draftChanged) {
    let pulledFresh = false;
    if (leagueCloud) {
      const push = await pushSnapshotToCloud(current);
      cloudSynced = push.synced;
      if (push.synced && push.rev !== undefined) {
        current = { ...current, cloudRev: push.rev };
      }
      if (push.conflict) {
        const pulled = await pullLeagueFromCloud(
          current.league.id,
          current.userTeamId
        );
        if (pulled.snapshot) {
          // Cloud moved on — discard our simulated days and adopt the latest
          // state. Drop the discarded simulation's box scores too; they do not
          // belong to the pulled snapshot.
          conflict = true;
          mergedBoxes = { ...existingBoxScores };
          current = pulled.snapshot;
          cloudSynced = false;
          // pullLeagueFromCloud already saved this snapshot locally.
          pulledFresh = true;
          if (pulled.saveFailed) {
            saveFailed = true;
            saveError = pulled.saveError ?? 'Could not save the league on this device.';
          }
        }
        // If the pull failed, keep the simulated days and their box scores: the
        // local save below stores them, cloudSynced stays false and conflict stays
        // false so the caller counts the days and does not mark the cloud synced.
      }
    }
    if (!pulledFresh) {
      const saved = await saveLocalSnapshot(current);
      if (!saved.ok) {
        saveFailed = true;
        saveError = saved.error ?? 'Could not save the league on this device.';
      }
    }
    const boxIds = await saveLocalBoxScores(mergedBoxes);
    if (boxIds === null) {
      saveFailed = true;
      saveError = saveError ?? 'Could not save box scores on this device.';
    }
    // Local-clock cloud leagues share box scores via per-game rows: upsert
    // just the games this batch simulated. When the side table is still
    // empty (pre-migration league), write the full last-120 set once.
    // stored === null means the id read failed — skip entirely: a full write
    // on an unknown id set would prune rows other devices wrote.
    if (leagueCloud && cloudSynced === true && !conflict && daysSimulated > 0) {
      const supabase = getSupabaseClient();
      const recentBoxes = Object.fromEntries(
        Object.entries(current.sharedBoxScores ?? {}).slice(-120)
      );
      if (supabase && Object.keys(recentBoxes).length) {
        const stored = await fetchSharedBoxScoreIds(supabase, current.league.id).catch(
          () => null
        );
        if (stored !== null) {
          // recentBoxes is only this device's last-120 — preserveIds keeps
          // the cloud's other games exempt from the prune and in box_ids.
          void pushSharedBoxScores(
            supabase,
            current.league.id,
            recentBoxes,
            stored.length ? newBoxIds : undefined,
            { preserveIds: stored }
          ).catch(() => {});
        }
      }
    }
  }

  return {
    snapshot: current,
    boxScores: mergedBoxes,
    daysSimulated: conflict ? 0 : daysSimulated,
    serverTime,
    cloudSynced,
    conflict,
    ...(saveFailed ? { saveFailed: true, saveError } : {}),
  };
}
