import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ensureFutureDraftPicks,
  FUTURE_DRAFT_YEARS,
  generateFutureDraftPicks,
} from '../engine/draft';
import {
  dealLeaguePlayers,
  generateLeagueTeams,
  secondaryPositionFor,
  TeamQualityPreference,
} from '../engine/generateLeague';
import { capScaleFor } from '../engine/gmActions';
import { simulateLeagueDay } from '../engine/leagueDay';
import { maybeStartPlayoffs } from '../engine/playoffs';
import { generateSeasonSchedule } from '../engine/schedule';
import { GameSimulationResult } from '../engine/simulateGame';
import { newsItemKey } from '../utils/news';
import {
  FutureDraftPick,
  HallOfFameEntry,
  LeagueNewsItem,
  LeagueSnapshot,
  LeagueState,
  OffseasonState,
  PendingTradeOffer,
  Player,
  PlayoffState,
  ScheduledGame,
  SeasonHistoryEntry,
  Team,
  TeamStrategy,
  WaiverEntry,
} from '../engine/types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';

const SNAPSHOT_KEY = 'dynastyhoopsgm:snapshot:v1';
const BOXSCORES_KEY = 'dynastyhoopsgm:boxscores:v1'; // legacy single-blob key (migration only)
const BOXSCORE_PREFIX = 'dynastyhoopsgm:box:';
const BOXSCORE_INDEX_KEY = 'dynastyhoopsgm:box:index';
/** Covers a full 82-game season (~1230 games) plus playoffs with headroom. */
export const MAX_STORED_BOX_SCORES = 1600;

export type SyncMode = 'cloud' | 'local';

export interface ServerTimeResult {
  iso: string;
  ms: number;
  source: 'supabase-server' | 'local-clock';
}

export async function fetchServerTime(): Promise<ServerTimeResult> {
  const supabase = getSupabaseClient();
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

/** League metadata + the deterministic 30-team shell, with NO players dealt
 * yet. Cheap enough to build at startup so onboarding can render immediately;
 * `dealLeagueSnapshot` fills in rosters once the GM picks a franchise. */
export function createLeagueShellSnapshot(
  leagueName = 'Continental Basketball Association',
  simIntervalHours = 24
): LeagueSnapshot {
  const teams = generateLeagueTeams(30);
  const seasonYear = 2026;
  const league: LeagueState = {
    id: `league-${Date.now().toString(36)}`,
    name: leagueName,
    seasonYear,
    currentGameDay: 1,
    nextSimTimestamp: new Date(Date.now() + simIntervalHours * 60 * 60 * 1000).toISOString(),
    simIntervalHours,
    salaryCap: 140_000_000,
  };

  return {
    league,
    teams,
    players: [],
    schedule: [],
    futurePicks: [],
    userTeamId: teams[0].id,
    lastSyncedAt: new Date().toISOString(),
  };
}

/** Deals players into the shell's rosters (optionally targeting one team's
 * quality) and builds the schedule + future picks. Reuses the shell's teams
 * so claims/ownerUserId survive; safe to re-run on a day-1 league. */
export function dealLeagueSnapshot(
  shell: LeagueSnapshot,
  preferredTeam?: { teamIndex: number; quality: TeamQualityPreference }
): LeagueSnapshot {
  // 14-man rosters leave one open spot per team so waiver claims and FA
  // signings have room to happen (the 15-man cap still applies as a limit).
  const players = dealLeaguePlayers(
    shell.teams,
    14,
    50,
    {
      ...(preferredTeam
        ? {
            preferredTeamIndex: preferredTeam.teamIndex,
            teamQuality: preferredTeam.quality,
          }
        : {}),
      capScale: capScaleFor(shell.league.salaryCap),
    }
  );
  const seasonYear = shell.league.seasonYear;
  return {
    ...shell,
    teams: shell.teams,
    players,
    schedule: generateSeasonSchedule(shell.teams, 82, seasonYear),
    futurePicks: generateFutureDraftPicks(shell.teams, seasonYear, FUTURE_DRAFT_YEARS),
  };
}

export function createFreshLeagueSnapshot(
  leagueName = 'Continental Basketball Association',
  simIntervalHours = 24,
  preferredTeam?: { teamIndex: number; quality: TeamQualityPreference }
): LeagueSnapshot {
  return dealLeagueSnapshot(
    createLeagueShellSnapshot(leagueName, simIntervalHours),
    preferredTeam
  );
}

/**
 * Migrates older saves to current schema (ownerUserId cleanup, future draft picks, day-by-day playoffs).
 */
function migrateSnapshot(snapshot: LeagueSnapshot): LeagueSnapshot {
  let next = snapshot;
  if (next.teams.some((t) => t.ownerUserId === 'local-user-1')) {
    next = {
      ...next,
      teams: next.teams.map((t) =>
        t.ownerUserId === 'local-user-1' ? { ...t, ownerUserId: null } : t
      ),
    };
  }
  // Backfill secondary positions for players generated before the feature.
  // null marks "rolled, no secondary" so this only runs once per save.
  if (next.players.some((p) => p.secondaryPosition === undefined)) {
    next = {
      ...next,
      players: next.players.map((p) =>
        p.secondaryPosition === undefined
          ? {
              ...p,
              secondaryPosition: secondaryPositionFor(p.position, p.ratings) ?? null,
            }
          : p
      ),
    };
  }
  // Rename defensivePressure -> defensiveScheme (semantics changed to paint/perimeter)
  if (
    next.teams.some(
      (t) =>
        t.strategy &&
        (t.strategy as { defensivePressure?: number }).defensivePressure !== undefined &&
        t.strategy.defensiveScheme === undefined
    )
  ) {
    next = {
      ...next,
      teams: next.teams.map((t) => {
        const s = t.strategy as
          | ({ defensivePressure?: number } & Team['strategy'])
          | undefined;
        if (!s || s.defensiveScheme !== undefined || s.defensivePressure === undefined) {
          return t;
        }
        const { defensivePressure, ...rest } = s as { defensivePressure: number } & TeamStrategy;
        return { ...t, strategy: { ...rest, defensiveScheme: defensivePressure } };
      }),
    };
  }
  // Ensure future draft picks exist for 3 years out (Rounds 1 & 2)
  next = {
    ...next,
    futurePicks: ensureFutureDraftPicks(
      next.futurePicks,
      next.teams,
      next.league.seasonYear,
      FUTURE_DRAFT_YEARS
    ),
  };
  // Backfill the news-read watermark so pre-existing saves don't badge
  // their entire backlog as unread.
  if (next.newsSeenKey === undefined && next.news && next.news.length > 0) {
    next = { ...next, newsSeenKey: newsItemKey(next.news[0]) };
  }
  // Saves from before day-by-day playoffs that finished the regular season get a bracket
  return maybeStartPlayoffs(next);
}

export async function loadLocalSnapshot(): Promise<LeagueSnapshot | null> {
  try {
    const raw = await AsyncStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    try {
      return migrateSnapshot(JSON.parse(raw) as LeagueSnapshot);
    } catch {
      // Corrupt save: stash it under a backup key before the app starts
      // fresh, so the data isn't silently destroyed.
      await AsyncStorage.setItem(`${SNAPSHOT_KEY}:corrupt-backup`, raw).catch(
        () => {}
      );
      return null;
    }
  } catch {
    return null;
  }
}

export async function saveLocalSnapshot(snapshot: LeagueSnapshot): Promise<void> {
  try {
    await AsyncStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors in prototype
  }
}

async function loadBoxScoreIndex(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(BOXSCORE_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * One-time migration from the legacy single-blob `dynastyhoopsgm:boxscores:v1` key to
 * per-game keys. Old saves keep their box scores; the blob is removed after.
 */
async function migrateLegacyBoxScores(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(BOXSCORES_KEY);
    if (!raw) return [];
    const legacy = JSON.parse(raw) as Record<string, GameSimulationResult>;
    const entries = Object.entries(legacy).slice(-MAX_STORED_BOX_SCORES);
    if (entries.length > 0) {
      await AsyncStorage.multiSet(
        entries.map(([id, box]) => [BOXSCORE_PREFIX + id, JSON.stringify(box)] as [string, string])
      );
    }
    await AsyncStorage.removeItem(BOXSCORES_KEY);
    return entries.map(([id]) => id);
  } catch {
    return [];
  }
}

/** Ids of every stored box score, oldest first (runs the legacy migration). */
export async function listStoredBoxScoreIds(): Promise<string[]> {
  try {
    let index = await loadBoxScoreIndex();
    if (index.length === 0) {
      index = await migrateLegacyBoxScores();
      if (index.length > 0) {
        await AsyncStorage.setItem(BOXSCORE_INDEX_KEY, JSON.stringify(index));
      }
    }
    return index;
  } catch {
    return [];
  }
}

/** Loads a single game's box score on demand (keeps startup memory flat). */
export async function loadLocalBoxScore(
  gameId: string
): Promise<GameSimulationResult | null> {
  try {
    const raw = await AsyncStorage.getItem(BOXSCORE_PREFIX + gameId);
    if (!raw) return null;
    return JSON.parse(raw) as GameSimulationResult;
  } catch {
    return null;
  }
}

/**
 * Persists box scores as one AsyncStorage row per game (the old single blob hit
 * Android's ~2MB CursorWindow row limit and silently dropped everything).
 *
 * Merge semantics: only ids not already in the index are written, and the
 * index is trimmed to `MAX_STORED_BOX_SCORES` oldest-first. Callers may pass
 * a partial record (e.g. only the games simulated this session) — stored
 * history is never dropped just because it isn't in the record.
 */
export async function saveLocalBoxScores(
  boxScores: Record<string, GameSimulationResult>
): Promise<void> {
  try {
    const entries = Object.entries(boxScores);

    let index = await loadBoxScoreIndex();
    if (index.length === 0) {
      index = await migrateLegacyBoxScores();
    }
    const known = new Set(index);

    const toWrite = entries.filter(([id]) => !known.has(id));
    let nextIndex = [...index, ...toWrite.map(([id]) => id)];

    // Enforce the retention cap by dropping the oldest stored games
    if (nextIndex.length > MAX_STORED_BOX_SCORES) {
      const dropped = nextIndex.slice(0, nextIndex.length - MAX_STORED_BOX_SCORES);
      nextIndex = nextIndex.slice(-MAX_STORED_BOX_SCORES);
      await AsyncStorage.multiRemove(dropped.map((id) => BOXSCORE_PREFIX + id));
    }

    if (toWrite.length > 0) {
      await AsyncStorage.multiSet(
        toWrite.map(([id, box]) => [BOXSCORE_PREFIX + id, JSON.stringify(box)] as [string, string])
      );
    }
    await AsyncStorage.setItem(BOXSCORE_INDEX_KEY, JSON.stringify(nextIndex));
  } catch {
    // Ignore storage quota errors
  }
}

const PLAYER_ID_KEY = 'dynastyhoopsgm:player-id';

/** Stable per-install multiplayer identity, created on first use. */
export async function getOrCreatePlayerId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(PLAYER_ID_KEY);
    if (existing) return existing;
    const id = `mp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    await AsyncStorage.setItem(PLAYER_ID_KEY, id);
    return id;
  } catch {
    return `mp-local-${Date.now().toString(36)}`;
  }
}

export async function clearLocalBoxScores(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const boxKeys = keys.filter(
    (k) => k.startsWith(BOXSCORE_PREFIX) || k === BOXSCORE_INDEX_KEY || k === BOXSCORES_KEY
  );
  if (boxKeys.length > 0) await AsyncStorage.multiRemove(boxKeys);
}

export async function clearLocalData(): Promise<void> {
  await clearLocalBoxScores();
  await AsyncStorage.removeItem(SNAPSHOT_KEY);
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
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { synced: false };
  }

  const stateJson = {
    teams: snapshot.teams,
    players: snapshot.players,
    schedule: snapshot.schedule,
    news: snapshot.news ?? [],
    newsSeenKey: snapshot.newsSeenKey ?? null,
    watchlistIds: snapshot.watchlistIds ?? [],
    futurePicks: snapshot.futurePicks ?? [],
    history: snapshot.history ?? [],
    hallOfFame: snapshot.hallOfFame ?? [],
    playoffs: snapshot.playoffs ?? null,
    offseason: snapshot.offseason ?? null,
    pendingTradeOffer: snapshot.pendingTradeOffer ?? null,
    waivers: snapshot.waivers ?? [],
  };
  const meta = {
    name: snapshot.league.name,
    season_year: snapshot.league.seasonYear,
    current_game_day: snapshot.league.currentGameDay,
    next_sim_timestamp: snapshot.league.nextSimTimestamp,
    sim_interval_hours: snapshot.league.simIntervalHours,
    salary_cap: snapshot.league.salaryCap,
    state_json: stateJson,
    updated_at: new Date().toISOString(),
  };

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
 * Pulls an existing multiplayer league from Supabase by ID and caches it locally.
 */
export async function pullLeagueFromCloud(
  leagueId: string,
  userTeamId: string
): Promise<{ snapshot?: LeagueSnapshot; error?: string }> {
  const supabase = getSupabaseClient();
  if (!supabase || !isSupabaseConfigured) {
    return { error: 'Supabase env vars not configured (running in local mode).' };
  }

  try {
    const { data, error } = await supabase
      .from('leagues')
      .select('*')
      .eq('id', leagueId)
      .single();

    if (error || !data) {
      return { error: error?.message ?? 'League not found.' };
    }

    const stateJson = data.state_json as {
      teams: Team[];
      players: Player[];
      schedule: ScheduledGame[];
      news?: LeagueNewsItem[];
      newsSeenKey?: string | null;
      watchlistIds?: string[];
      futurePicks?: FutureDraftPick[];
      history?: SeasonHistoryEntry[];
      hallOfFame?: HallOfFameEntry[];
      playoffs?: PlayoffState | null;
      offseason?: OffseasonState | null;
      pendingTradeOffer?: PendingTradeOffer | null;
      waivers?: WaiverEntry[];
    };

    const snapshot: LeagueSnapshot = {
      league: {
        id: data.id,
        name: data.name,
        seasonYear: data.season_year,
        currentGameDay: data.current_game_day,
        nextSimTimestamp: data.next_sim_timestamp,
        simIntervalHours: data.sim_interval_hours,
        salaryCap: data.salary_cap,
      },
      teams: stateJson.teams,
      players: stateJson.players,
      schedule: stateJson.schedule,
      news: stateJson.news ?? [],
      newsSeenKey: stateJson.newsSeenKey ?? undefined,
      watchlistIds: stateJson.watchlistIds ?? [],
      futurePicks: stateJson.futurePicks,
      history: stateJson.history ?? [],
      hallOfFame: stateJson.hallOfFame ?? [],
      playoffs: stateJson.playoffs ?? null,
      offseason: stateJson.offseason ?? null,
      pendingTradeOffer: stateJson.pendingTradeOffer ?? null,
      waivers: stateJson.waivers ?? [],
      userTeamId,
      lastSyncedAt: new Date().toISOString(),
      cloudRev: (data.rev as number | undefined) ?? 0,
    };

    const migrated = migrateSnapshot(snapshot);
    await saveLocalSnapshot(migrated);
    return { snapshot: migrated };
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
  existingBoxScores: Record<string, GameSimulationResult>
): Promise<{
  snapshot: LeagueSnapshot;
  boxScores: Record<string, GameSimulationResult>;
  daysSimulated: number;
  serverTime: ServerTimeResult;
  /** Result of the cloud push when days were simulated; undefined otherwise */
  cloudSynced?: boolean;
  /** Cloud state was newer than ours — snapshot was replaced with the pull */
  conflict?: boolean;
}> {
  const serverTime = await fetchServerTime();
  const nextSimMs = Date.parse(snapshot.league.nextSimTimestamp);

  if (Number.isNaN(nextSimMs) || serverTime.ms < nextSimMs) {
    return {
      snapshot,
      boxScores: existingBoxScores,
      daysSimulated: 0,
      serverTime,
    };
  }

  const intervalMs = Math.max(1, snapshot.league.simIntervalHours) * 60 * 60 * 1000;
  let current = snapshot;
  let mergedBoxes = { ...existingBoxScores };
  let daysSimulated = 0;

  while (daysSimulated < 5) {
    const dueMs = Date.parse(current.league.nextSimTimestamp);
    if (serverTime.ms < dueMs) break;

    // Handles regular-season days and playoff days alike
    const step = simulateLeagueDay(current, false);
    if (!step.simulated) {
      // Champion already crowned: wait for the GM to start the next season
      current = step.snapshot;
      break;
    }

    const nextDueIso = new Date(dueMs + intervalMs).toISOString();
    current = {
      ...step.snapshot,
      league: {
        ...step.snapshot.league,
        nextSimTimestamp: nextDueIso,
      },
      lastSyncedAt: serverTime.iso,
    };
    mergedBoxes = { ...mergedBoxes, ...step.results };
    daysSimulated++;
  }

  let cloudSynced: boolean | undefined;
  let conflict = false;
  if (daysSimulated > 0) {
    const push = await pushSnapshotToCloud(current);
    cloudSynced = push.synced;
    if (push.synced && push.rev !== undefined) {
      current = { ...current, cloudRev: push.rev };
    }
    if (push.conflict) {
      // Cloud moved on — discard our simulated days and adopt the latest state
      conflict = true;
      const pulled = await pullLeagueFromCloud(
        current.league.id,
        current.userTeamId
      );
      if (pulled.snapshot) {
        current = pulled.snapshot;
        cloudSynced = false;
      }
    }
    await saveLocalSnapshot(current);
    await saveLocalBoxScores(mergedBoxes);
  }

  return {
    snapshot: current,
    boxScores: mergedBoxes,
    daysSimulated: conflict ? 0 : daysSimulated,
    serverTime,
    cloudSynced,
    conflict,
  };
}
