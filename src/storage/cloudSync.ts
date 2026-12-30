/**
 * Cloud sync: anonymous session, membership-gated create/join, compare-and-swap
 * push, forced push (Keep Mine), pull and server-day catch-up. All functions
 * are inert when Supabase env vars are unset (local-only mode).
 *
 * Access model (SUPABASE_SECURITY_PLAN.md): every install signs in anonymously;
 * league_members gates RLS. Leagues are created and joined only through the
 * `league-admin` Edge Function — clients never INSERT league rows.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { stepSharedLeague, stepSharedDraft } from '../engine/sharedLeagueStep';
import { OFFSEASON_STEP_MS } from '../engine/offseasonClock';
import { GameSimulationResult } from '../engine/simulateGame';
import { LeagueSnapshot } from '../engine/types';
import {
  classifyCloudError,
  cloudErrorMessage,
  isTempLeagueId,
  isTerminalAccessCode,
  type CloudErrorKind,
} from './cloudAccess';
import {
  ensureCloudSession,
  getSupabaseClient,
  isSupabaseConfigured,
} from './supabaseClient';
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

/**
 * Describes a missing league row. RLS hides a league from a removed member,
 * so a missing row can mean an idle-deleted league or removed access: check
 * this user's own membership row to pick the right message.
 */
async function missingLeagueError(
  supabase: SupabaseClient,
  userId: string,
  leagueId: string
): Promise<{ errorCode: 'access_removed' | 'league_not_found'; error: string }> {
  try {
    const { data } = await supabase
      .from('league_members')
      .select('removed_at')
      .eq('league_id', leagueId)
      .eq('user_id', userId)
      .maybeSingle();
    if (data && (data as { removed_at?: unknown }).removed_at) {
      return { errorCode: 'access_removed', error: cloudErrorMessage('access_removed') };
    }
  } catch {
    // Fall through to the deleted-league message.
  }
  return { errorCode: 'league_not_found', error: cloudErrorMessage('league_not_found') };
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

export interface CloudWriteResult {
  synced: boolean;
  error?: string;
  /** Cloud state moved on since our last sync — caller should pull & reload */
  conflict?: boolean;
  /** New cloud rev after a successful push */
  rev?: number;
  /** 401/403/not-found: retrying will not help; stop and tell the user. */
  terminal?: boolean;
  errorCode?: CloudErrorKind | 'session_failed' | 'unconfigured';
}

function pushError(error: unknown): CloudWriteResult {
  const info = classifyCloudError(error);
  return {
    synced: false,
    error: info.message,
    errorCode: info.kind,
    ...(info.terminal ? { terminal: true } : {}),
  };
}

/**
 * Pushes the current snapshot to Supabase with a compare-and-swap on `rev`.
 * Members only: there is no INSERT fallback — a missing row or a denied
 * update is a terminal access error (the league-admin function creates rows).
 */
export async function pushSnapshotToCloud(
  snapshot: LeagueSnapshot
): Promise<CloudWriteResult> {
  // Single-player leagues never touch the network — return before the client exists.
  if (snapshot.league.multiplayer === false) return { synced: false };
  if (!isSupabaseConfigured) return { synced: false };
  if (isTempLeagueId(snapshot.league.id)) {
    return {
      synced: false,
      error: 'This league has not been created in the cloud yet.',
      errorCode: 'offline',
    };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return {
      synced: false,
      error: session.message,
      errorCode: session.kind,
    };
  }
  const supabase = session.client;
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
      if (readErr) return pushError(readErr);
      if (!existing) {
        return {
          synced: false,
          terminal: true,
          ...(await missingLeagueError(supabase, session.userId, snapshot.league.id)),
        };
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

    if (error) return pushError(error);
    if (!data) {
      // No row changed: either the rev moved (conflict) or access was removed.
      const probe = await supabase
        .from('leagues')
        .select('rev')
        .eq('id', snapshot.league.id)
        .maybeSingle();
      if (probe.error) return pushError(probe.error);
      if (!probe.data) {
        return {
          synced: false,
          terminal: true,
          ...(await missingLeagueError(supabase, session.userId, snapshot.league.id)),
        };
      }
      return { synced: false, conflict: true };
    }
    return { synced: true, rev: (data.rev as number | undefined) ?? expectedRev + 1 };
  } catch (err) {
    return pushError(err);
  }
}

/**
 * Overwrites the cloud copy with the local snapshot regardless of conflicts.
 * Members only: reads the current remote rev and writes on top of it; there is
 * no INSERT fallback. Used when the GM picks "Keep Mine" on a sync conflict.
 */
export async function forcePushSnapshotToCloud(
  snapshot: LeagueSnapshot
): Promise<CloudWriteResult> {
  if (snapshot.league.multiplayer === false) return { synced: false };
  if (!isSupabaseConfigured) return { synced: false };
  if (isTempLeagueId(snapshot.league.id)) {
    return {
      synced: false,
      error: 'This league has not been created in the cloud yet.',
      errorCode: 'offline',
    };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return { synced: false, error: session.message, errorCode: session.kind };
  }
  const supabase = session.client;
  const stateJson = buildCloudStateJson(snapshot);
  const meta = buildCloudMeta(snapshot, stateJson);

  try {
    const { data: existing, error: readErr } = await supabase
      .from('leagues')
      .select('rev')
      .eq('id', snapshot.league.id)
      .maybeSingle();
    if (readErr) return pushError(readErr);
    if (!existing) {
      return {
        synced: false,
        terminal: true,
        ...(await missingLeagueError(supabase, session.userId, snapshot.league.id)),
      };
    }
    const expectedRev = (existing.rev as number | undefined) ?? 0;
    const { data, error } = await supabase
      .from('leagues')
      .update({ ...meta, rev: expectedRev + 1 })
      .eq('id', snapshot.league.id)
      .eq('rev', expectedRev)
      .select('rev')
      .maybeSingle();
    if (error) return pushError(error);
    if (!data) {
      return { synced: false, error: 'Cloud state changed again while saving — try again.' };
    }
    return { synced: true, rev: (data.rev as number | undefined) ?? expectedRev + 1 };
  } catch (err) {
    return pushError(err);
  }
}

/**
 * Current cloud rev for a league — a tiny `select rev` used by poll loops to
 * skip the full state_json pull when nothing changed. Null when unreadable.
 */
export async function fetchLeagueRev(leagueId: string): Promise<number | null> {
  if (!isSupabaseConfigured) return null;
  const session = await ensureCloudSession();
  if (!session.ok) return null;
  try {
    return await fetchLeagueRevRow(session.client, leagueId);
  } catch {
    return null;
  }
}

/**
 * Subscribes to realtime updates for this league; `onUpdate` fires on any
 * change (clock ticks, other GMs' pushes). Returns an unsubscribe function, or
 * null when Supabase isn't configured / no session. Subscribes to
 * league_rev_pings — a trigger mirrors leagues.rev into tiny rows — because
 * postgres_changes on leagues would broadcast the whole ~400KB state_json per
 * tick. RLS limits events to league members.
 */
export async function subscribeLeagueUpdates(
  leagueId: string,
  onUpdate: () => void
): Promise<(() => void) | null> {
  if (!isSupabaseConfigured || !leagueId || isTempLeagueId(leagueId)) return null;
  const session = await ensureCloudSession();
  if (!session.ok) return null;
  const supabase = session.client;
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

export interface CloudPullResult {
  snapshot?: LeagueSnapshot;
  error?: string;
  errorCode?: CloudErrorKind | 'session_failed' | 'unconfigured';
  /** 401/403/not-found: retrying will not help. */
  terminal?: boolean;
  /** Game ids of the league's shared box scores (from the side table). */
  sharedBoxScoreIds?: string[];
  /** Local cache save failed after the cloud pull succeeded */
  saveFailed?: boolean;
  saveError?: string;
}

/**
 * Pulls an existing multiplayer league from Supabase by ID and caches it
 * locally. Requires an active membership (RLS). Box scores are per-game rows
 * in league_box_scores: `sharedBoxScoreIds` is always returned (cheap id list)
 * and individual games lazy-load on demand.
 */
export async function pullLeagueFromCloud(
  leagueId: string,
  userTeamId: string,
  cacheLocally = true,
  opts?: {
    includeBoxScores?: boolean;
    /** Local device prefs to keep (watchlist / read marker are not synced). */
    localPrefs?: { watchlistIds?: string[]; newsSeenKey?: string };
  }
): Promise<CloudPullResult> {
  if (!isSupabaseConfigured) {
    return { error: 'Supabase env vars not configured (running in local mode).', errorCode: 'unconfigured' };
  }
  if (isTempLeagueId(leagueId)) {
    return {
      error: 'This league has not been created in the cloud yet.',
      errorCode: 'offline',
    };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return { error: session.message, errorCode: session.kind };
  }
  const supabase = session.client;

  try {
    const [rowResult, idsResult] = await Promise.all([
      supabase.from('leagues').select('*').eq('id', leagueId).maybeSingle(),
      fetchSharedBoxScoreIds(supabase, leagueId).catch(() => null),
    ]);

    const { data, error } = rowResult;
    if (error) {
      const info = classifyCloudError(error);
      return {
        error: info.message,
        errorCode: info.kind,
        ...(info.terminal ? { terminal: true } : {}),
      };
    }
    if (!data) {
      return {
        terminal: true,
        ...(await missingLeagueError(supabase, session.userId, leagueId)),
      };
    }

    const snapshot = snapshotFromCloudRow(
      data as unknown as CloudLeagueRow,
      userTeamId,
      new Date().toISOString(),
      undefined,
      opts?.localPrefs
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
    const info = classifyCloudError(err);
    return {
      error: info.message,
      errorCode: info.kind,
      ...(info.terminal ? { terminal: true } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// League admin (Edge Function)
// ---------------------------------------------------------------------------

interface AdminCallOk {
  ok: true;
  data: Record<string, unknown>;
}
interface AdminCallError {
  ok: false;
  errorCode: string;
  error: string;
  terminal: boolean;
  offline: boolean;
}
type AdminCallResult = AdminCallOk | AdminCallError;

async function callLeagueAdmin(
  client: SupabaseClient,
  body: Record<string, unknown>
): Promise<AdminCallResult> {
  try {
    const { data, error } = await client.functions.invoke('league-admin', { body });
    if (error) {
      let errorCode = 'server_error';
      let status: number | undefined;
      let message = '';
      const context = (error as {
        context?: {
          status?: number;
          json?: () => Promise<unknown>;
          text?: () => Promise<string>;
        };
      }).context;
      if (context) {
        status = context.status;
        try {
          const payload = await context.json?.();
          if (payload && typeof payload === 'object') {
            const p = payload as { error?: unknown; message?: unknown };
            if (typeof p.error === 'string') errorCode = p.error;
            if (typeof p.message === 'string') message = p.message;
          }
        } catch {
          // Body may already be consumed or not JSON.
        }
      }
      if (status === 429) errorCode = 'rate_limited';
      if ((status === 401 || status === 403) && errorCode === 'server_error') {
        errorCode = 'access_denied';
      }
      const info = classifyCloudError(error);
      if (info.kind === 'offline') errorCode = 'offline';
      if (errorCode === 'server_error') {
        if (info.kind === 'access_denied') errorCode = 'access_denied';
        else if (info.kind === 'not_found') errorCode = 'not_found';
        else if (info.kind === 'rate_limited') errorCode = 'rate_limited';
      }
      return {
        ok: false,
        errorCode,
        error: cloudErrorMessage(errorCode, message || info.message),
        terminal: isTerminalAccessCode(errorCode),
        offline: errorCode === 'offline',
      };
    }
    if (data && typeof data === 'object' && 'error' in data) {
      const errorCode = String((data as { error?: unknown }).error ?? 'server_error');
      const message =
        typeof (data as { message?: unknown }).message === 'string'
          ? (data as { message: string }).message
          : '';
      return {
        ok: false,
        errorCode,
        error: cloudErrorMessage(errorCode, message),
        terminal: isTerminalAccessCode(errorCode),
        offline: false,
      };
    }
    return { ok: true, data: (data as Record<string, unknown>) ?? {} };
  } catch (err) {
    const info = classifyCloudError(err);
    const errorCode = info.kind === 'offline' ? 'offline' : info.kind;
    return {
      ok: false,
      errorCode,
      error: cloudErrorMessage(errorCode, info.message),
      terminal: info.terminal,
      offline: info.kind === 'offline',
    };
  }
}

export interface CreateCloudLeagueResult {
  ok: boolean;
  leagueId?: string;
  error?: string;
  errorCode?: string;
  terminal?: boolean;
  offline?: boolean;
}

/**
 * Creates a new multiplayer league through the league-admin Edge Function.
 * The local snapshot still carries a temporary `pending-...` id; callers
 * replace it with the returned random invite code after success.
 */
export async function createLeagueInCloud(
  snapshot: LeagueSnapshot,
  opts: { gmId: string; password?: string | null }
): Promise<CreateCloudLeagueResult> {
  if (snapshot.league.multiplayer === false) {
    return { ok: false, error: 'Single-player leagues are never created in the cloud.' };
  }
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'Supabase is not configured.', errorCode: 'unconfigured' };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return {
      ok: false,
      error: session.message,
      errorCode: session.kind,
      offline: session.kind === 'offline',
    };
  }
  const body = {
    action: 'create-league',
    name: snapshot.league.name,
    gmId: opts.gmId,
    // Stable token for this pending league: retries return the same server
    // league instead of creating duplicate leagues.
    clientToken: snapshot.league.id,
    ...(opts.password ? { password: opts.password } : {}),
    stateJson: buildCloudStateJson(snapshot),
    league: {
      seasonYear: snapshot.league.seasonYear,
      currentGameDay: snapshot.league.currentGameDay,
      nextSimTimestamp: snapshot.league.nextSimTimestamp,
      simIntervalHours: snapshot.league.simIntervalHours,
      salaryCap: snapshot.league.salaryCap,
      draftActive: snapshot.offseason?.phase === 'draft',
      clockCommandPending: snapshot.league.clockCommand != null,
      clockPaused: snapshot.league.clockPausedAt != null,
    },
  };
  const result = await callLeagueAdmin(session.client, body);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      errorCode: result.errorCode,
      terminal: result.terminal,
      offline: result.offline,
    };
  }
  const leagueId = result.data.leagueId;
  if (typeof leagueId !== 'string' || !leagueId) {
    return { ok: false, error: 'The server did not return a league code.', errorCode: 'server_error' };
  }
  return { ok: true, leagueId };
}

export interface JoinCloudLeagueResult {
  ok: boolean;
  leagueId?: string;
  role?: string;
  error?: string;
  errorCode?: string;
  terminal?: boolean;
  offline?: boolean;
}

/** Joins a shared league by invite code (and optional password). */
export async function joinLeagueInCloud(
  code: string,
  opts: { gmId?: string | null; password?: string | null; rejoin?: boolean } = {}
): Promise<JoinCloudLeagueResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'Supabase is not configured.', errorCode: 'unconfigured' };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return {
      ok: false,
      error: session.message,
      errorCode: session.kind,
      offline: session.kind === 'offline',
    };
  }
  const result = await callLeagueAdmin(session.client, {
    action: 'join-league',
    code,
    ...(opts.gmId ? { gmId: opts.gmId } : {}),
    ...(opts.password ? { password: opts.password } : {}),
    ...(opts.rejoin ? { rejoin: true } : {}),
  });
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      errorCode: result.errorCode,
      terminal: result.terminal,
      offline: result.offline,
    };
  }
  return {
    ok: true,
    leagueId: typeof result.data.leagueId === 'string' ? result.data.leagueId : code,
    role: typeof result.data.role === 'string' ? result.data.role : 'member',
  };
}

export type MembershipFailureCode =
  | 'needs_password'
  | 'invalid_code_or_password'
  | 'league_not_found'
  | 'access_removed'
  | 'access_denied'
  | 'not_found'
  | 'rate_limited'
  | 'offline'
  | 'session_failed'
  | 'server_error';

export type MembershipResult =
  | { ok: true; role: string }
  | { ok: false; code: MembershipFailureCode; message: string };

function membershipFailure(result: JoinCloudLeagueResult): MembershipResult {
  const code = result.errorCode ?? 'server_error';
  if (code === 'invalid_code_or_password') {
    return { ok: false, code: 'needs_password', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'rate_limited') {
    return { ok: false, code: 'rate_limited', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'access_removed') {
    return { ok: false, code: 'access_removed', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'access_denied' || code === 'update_required') {
    return { ok: false, code: 'access_denied', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'not_found') {
    return { ok: false, code: 'not_found', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'league_not_found') {
    return { ok: false, code: 'league_not_found', message: result.error ?? cloudErrorMessage(code) };
  }
  if (code === 'offline' || result.offline) {
    return { ok: false, code: 'offline', message: result.error ?? cloudErrorMessage('offline') };
  }
  if (code === 'session_failed' || code === 'unconfigured') {
    return { ok: false, code: 'session_failed', message: result.error ?? cloudErrorMessage('session_failed') };
  }
  return { ok: false, code: 'server_error', message: result.error ?? cloudErrorMessage('server_error') };
}

/**
 * Ensures this install has an active membership row for a saved cloud league.
 * Existing members pass without a call; missing membership (for example after
 * the RLS lock or a reinstall) rejoins through league-admin with the stored
 * league id and local GM id. Returns `needs_password` when a password is
 * required, so the app can show the saved-league rejoin prompt.
 */
export async function ensureLeagueMembership(
  leagueId: string,
  gmId: string
): Promise<MembershipResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, code: 'session_failed', message: 'Supabase is not configured.' };
  }
  if (!leagueId || isTempLeagueId(leagueId)) {
    return { ok: false, code: 'offline', message: 'This league has not been created in the cloud yet.' };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return {
      ok: false,
      code: session.kind === 'offline' ? 'offline' : 'session_failed',
      message: session.message,
    };
  }
  try {
    const { data, error } = await session.client
      .from('league_members')
      .select('role, removed_at')
      .eq('league_id', leagueId)
      .eq('user_id', session.userId)
      .maybeSingle();
    if (error) {
      const info = classifyCloudError(error);
      return {
        ok: false,
        code: info.kind === 'access_denied' ? 'access_denied' : 'server_error',
        message: info.message,
      };
    }
    if (data) {
      const row = data as { role?: unknown; removed_at?: unknown };
      if (row.removed_at) {
        return { ok: false, code: 'access_removed', message: cloudErrorMessage('access_removed') };
      }
      return { ok: true, role: typeof row.role === 'string' ? row.role : 'member' };
    }
  } catch (err) {
    const info = classifyCloudError(err);
    return {
      ok: false,
      code: info.kind === 'offline' ? 'offline' : 'server_error',
      message: info.message,
    };
  }
  const joined = await joinLeagueInCloud(leagueId, { gmId, rejoin: true });
  if (joined.ok) return { ok: true, role: joined.role ?? 'member' };
  return membershipFailure(joined);
}

/** Manual saved-league rejoin with a password (after `needs_password`). */
export async function joinSavedLeague(
  leagueId: string,
  gmId: string,
  password: string
): Promise<MembershipResult> {
  const joined = await joinLeagueInCloud(leagueId, { gmId, password, rejoin: true });
  if (joined.ok) return { ok: true, role: joined.role ?? 'member' };
  if (joined.errorCode === 'invalid_code_or_password') {
    return {
      ok: false,
      code: 'invalid_code_or_password',
      message: cloudErrorMessage('invalid_code_or_password'),
    };
  }
  return membershipFailure(joined);
}

export interface LeagueMemberInfo {
  user_id: string;
  gm_id: string | null;
  team_id: string | null;
  role: 'commissioner' | 'member' | string;
  joined_at: string;
  removed_at?: string | null;
}

export interface LeagueAdminActionResult {
  ok: boolean;
  error?: string;
  errorCode?: string;
  terminal?: boolean;
  offline?: boolean;
  data?: Record<string, unknown>;
}

async function adminAction(
  body: Record<string, unknown>
): Promise<LeagueAdminActionResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: 'Supabase is not configured.', errorCode: 'unconfigured' };
  }
  const session = await ensureCloudSession();
  if (!session.ok) {
    return {
      ok: false,
      error: session.message,
      errorCode: session.kind,
      offline: session.kind === 'offline',
    };
  }
  const result = await callLeagueAdmin(session.client, body);
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      errorCode: result.errorCode,
      terminal: result.terminal,
      offline: result.offline,
    };
  }
  return { ok: true, data: result.data };
}

/** Lists league members (commissioners also see removed rows). */
export async function listLeagueMembers(
  leagueId: string
): Promise<{ ok: boolean; members?: LeagueMemberInfo[]; error?: string; errorCode?: string }> {
  const result = await adminAction({ action: 'list-members', leagueId });
  if (!result.ok) return { ok: false, error: result.error, errorCode: result.errorCode };
  const members = Array.isArray(result.data?.members)
    ? (result.data?.members as LeagueMemberInfo[])
    : [];
  return { ok: true, members };
}

/** Sets (or clears with null) the optional league password. Commissioner only. */
export async function setLeaguePasswordInCloud(
  leagueId: string,
  password: string | null
): Promise<LeagueAdminActionResult> {
  return adminAction({ action: 'set-password', leagueId, password });
}

/** Removes a member's access (blocks rejoin with the same user). Commissioner only. */
export async function removeLeagueMemberInCloud(
  leagueId: string,
  memberUserId: string
): Promise<LeagueAdminActionResult> {
  return adminAction({ action: 'remove-member', leagueId, memberUserId });
}

/** Frees a claimed team and clears its alerts/watchlist. Commissioner only. */
export async function releaseLeagueTeamInCloud(
  leagueId: string,
  teamId: string
): Promise<LeagueAdminActionResult> {
  return adminAction({ action: 'release-team', leagueId, teamId });
}

/** Restores a removed member's access. Commissioner only. */
export async function unbanLeagueMemberInCloud(
  leagueId: string,
  memberUserId: string
): Promise<LeagueAdminActionResult> {
  return adminAction({ action: 'unban-member', leagueId, memberUserId });
}

/** Transfers the commissioner role to another active member. Commissioner only. */
export async function promoteLeagueMemberInCloud(
  leagueId: string,
  memberUserId: string
): Promise<LeagueAdminActionResult> {
  return adminAction({
    action: 'transfer-commissioner',
    leagueId,
    newCommissionerUserId: memberUserId,
  });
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
  /** Terminal cloud access error (league deleted, membership removed, 403) */
  accessError?: string;
  accessErrorCode?: string;
}> {
  const serverTime = serverTimeOverride ?? (await fetchServerTime());
  if (snapshot.league.serverManagedClock) {
    return { snapshot, boxScores: { ...existingBoxScores, ...(snapshot.sharedBoxScores ?? {}) },
      daysSimulated: 0, serverTime };
  }

  // Single-player leagues (`multiplayer === false`) sim locally only: no cloud
  // push/pull, no shared draft deadlines, no offline badge. A league still
  // waiting on server creation (temp `pending-` id) also stays local.
  const leagueCloud =
    isSupabaseConfigured &&
    snapshot.league.multiplayer !== false &&
    !isTempLeagueId(snapshot.league.id);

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
  let accessError: string | undefined;
  let accessErrorCode: string | undefined;
  if (daysSimulated > 0 || draftChanged) {
    let pulledFresh = false;
    if (leagueCloud) {
      const push = await pushSnapshotToCloud(current);
      cloudSynced = push.synced;
      if (push.terminal) {
        // League deleted or access removed: discard this batch's simulated
        // days and skip the local save, then surface the real error instead
        // of treating it as an offline push.
        accessError = push.error ?? cloudErrorMessage('league_not_found');
        accessErrorCode = push.errorCode;
        current = snapshot;
        mergedBoxes = { ...existingBoxScores };
        daysSimulated = 0;
        draftChanged = false;
        cloudSynced = false;
        pulledFresh = true;
      }
      if (push.synced && push.rev !== undefined) {
        current = { ...current, cloudRev: push.rev };
      }
      if (push.conflict) {
        const pulled = await pullLeagueFromCloud(
          current.league.id,
          current.userTeamId,
          true,
          {
            localPrefs: {
              watchlistIds: current.watchlistIds,
              newsSeenKey: current.newsSeenKey,
            },
          }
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
      const session = await ensureCloudSession();
      const recentBoxes = Object.fromEntries(
        Object.entries(current.sharedBoxScores ?? {}).slice(-120)
      );
      if (session.ok && Object.keys(recentBoxes).length) {
        const stored = await fetchSharedBoxScoreIds(session.client, current.league.id).catch(
          () => null
        );
        if (stored !== null) {
          // recentBoxes is only this device's last-120 — preserveIds keeps
          // the cloud's other games exempt from the prune and in box_ids.
          // Upsert every local game the cloud id list does not have yet (not
          // just this batch): a failed earlier push is retried here instead of
          // leaving a permanently missing box score.
          const upsertIds = stored.length
            ? Object.keys(recentBoxes).filter((id) => !stored.includes(id))
            : null;
          if (upsertIds === null || upsertIds.length > 0) {
            void pushSharedBoxScores(
              session.client,
              current.league.id,
              recentBoxes,
              upsertIds ?? undefined,
              { preserveIds: stored }
            ).catch(() => {});
          }
        }
      }
    }
  }

  return {
    snapshot: current,
    boxScores: mergedBoxes,
    daysSimulated: conflict || accessError ? 0 : daysSimulated,
    serverTime,
    cloudSynced,
    conflict,
    ...(saveFailed ? { saveFailed: true, saveError } : {}),
    ...(accessError ? { accessError, accessErrorCode } : {}),
  };
}
