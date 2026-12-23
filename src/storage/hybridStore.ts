import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  draftClassSizeFor,
  FUTURE_DRAFT_YEARS,
  generateDraftClass,
  generateFutureDraftPicks,
} from '../engine/draft';
import {
  dealLeaguePlayers,
  generateLeagueTeams,
  TeamQualityPreference,
} from '../engine/generateLeague';
import { capScaleFor } from '../engine/gmActions';
import { simulateLeagueDay } from '../engine/leagueDay';
import { generateSeasonSchedule } from '../engine/schedule';
import { GameSimulationResult } from '../engine/simulateGame';
import {
  LeagueSnapshot,
  LeagueState,
  SeasonHistoryEntry,
} from '../engine/types';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import {
  buildCloudStateJson,
  snapshotFromCloudRow,
  type CloudLeagueRow,
  type CloudStateJson,
} from './cloudState';
import { CURRENT_SCHEMA_VERSION, migrateSnapshot } from './migrations';

export { CURRENT_SCHEMA_VERSION };

const SNAPSHOT_KEY = 'dynastyhoopsgm:snapshot:v1';
const HISTORY_PREFIX = 'dynastyhoopsgm:history:';
const HISTORY_INDEX_KEY = 'dynastyhoopsgm:history:index';
/** Rarely-changing parts live in their own keys so daily saves stay smaller. */
const SCHEDULE_KEY = 'dynastyhoopsgm:schedule:v1';
/** Copy of an unreadable schedule side key, kept for manual recovery. */
const SCHEDULE_BACKUP_KEY = 'dynastyhoopsgm:schedule:corrupt-backup';
const DRAFT_PREVIEW_KEY = 'dynastyhoopsgm:draftpreview:v1';
/** Small personal fields; written alone when only the watchlist/news marker changed. */
const PREFS_KEY = 'dynastyhoopsgm:prefs:v1';
/** Cloud revision side key; lets a post-push save avoid rewriting the full snapshot. */
const CLOUD_REV_KEY = 'dynastyhoopsgm:cloudrev:v1';
/** Android AsyncStorage rows have a ~2MB CursorWindow limit; warn before we get there. */
export const SNAPSHOT_SIZE_WARN_BYTES = 1_500_000;
const BOXSCORES_KEY = 'dynastyhoopsgm:boxscores:v1'; // legacy single-blob key (migration only)
const BOXSCORE_PREFIX = 'dynastyhoopsgm:box:';
const BOXSCORE_INDEX_KEY = 'dynastyhoopsgm:box:index';
/** Covers a full 82-game season (~1230 games) plus playoffs with headroom. */
export const MAX_STORED_BOX_SCORES = 1600;

export type SyncMode = 'cloud' | 'local';

export interface SaveSnapshotResult {
  ok: boolean;
  error?: string;
  /** Estimated UTF-8 byte size of the stored snapshot (history excluded). */
  bytes: number;
  /** Set when the snapshot approaches the platform per-entry storage limit. */
  warning?: string;
}

export interface LoadLocalSnapshotResult {
  snapshot: LeagueSnapshot | null;
  /** True when old layout/schema data was read and should be saved again once. */
  needsResave?: boolean;
  /** Set when part of the local save could not be read (data may be incomplete). */
  warning?: string;
}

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
  leagueName = 'Dynasty Hoops GM',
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
    schemaVersion: CURRENT_SCHEMA_VERSION,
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
    // The next rookie class is generated now so League > Draft can preview it
    // all season; the draft later uses these exact prospects.
    draftPreview: {
      draftYear: seasonYear + 1,
      prospects: generateDraftClass(seasonYear + 1, draftClassSizeFor(shell.teams.length)),
    },
  };
}

export function createFreshLeagueSnapshot(
  leagueName = 'Dynasty Hoops GM',
  simIntervalHours = 24,
  preferredTeam?: { teamIndex: number; quality: TeamQualityPreference }
): LeagueSnapshot {
  return dealLeagueSnapshot(
    createLeagueShellSnapshot(leagueName, simIntervalHours),
    preferredTeam
  );
}

/** Non-ASCII characters can make the UTF-8 byte length larger than json.length. */
const NON_ASCII_PATTERN = /[^\x00-\x7F]/;

/** Estimates UTF-8 byte length of a string (Android AsyncStorage limits are in bytes). */
function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/** Last history array written this session (snapshots are treated as immutable). */
let lastSavedHistory: SeasonHistoryEntry[] | null = null;
/** Last snapshot fully saved this session, for the prefs-only fast path. */
let lastSavedSnapshot: LeagueSnapshot | null = null;
/** Last schedule/draft preview written to their own keys; null = not loaded/saved yet. */
let lastSavedSchedule: LeagueSnapshot['schedule'] | null = null;
let lastSavedDraftPreview: LeagueSnapshot['draftPreview'] | null = null;

const EMPTY_STRING_LIST: readonly unknown[] = [];
const sameRefList = (
  a: readonly unknown[] | null | undefined,
  b: readonly unknown[] | null | undefined
): boolean => (a ?? EMPTY_STRING_LIST) === (b ?? EMPTY_STRING_LIST);

/**
 * True when every league-data field is reference-equal. Cloud rev is optional
 * because the local storage fast path can also isolate a cloudRev-only change.
 */
function sameSnapshotData(
  prev: LeagueSnapshot,
  next: LeagueSnapshot,
  includeCloudRev: boolean
): boolean {
  return !(
    prev.league.id !== next.league.id ||
    prev.league.name !== next.league.name ||
    prev.league.seasonYear !== next.league.seasonYear ||
    prev.league.currentGameDay !== next.league.currentGameDay ||
    prev.league.nextSimTimestamp !== next.league.nextSimTimestamp ||
    prev.league.simIntervalHours !== next.league.simIntervalHours ||
    prev.league.salaryCap !== next.league.salaryCap ||
    prev.userTeamId !== next.userTeamId ||
    prev.lastSyncedAt !== next.lastSyncedAt ||
    (includeCloudRev && prev.cloudRev !== next.cloudRev) ||
    (prev.schemaVersion ?? CURRENT_SCHEMA_VERSION) !==
      (next.schemaVersion ?? CURRENT_SCHEMA_VERSION) ||
    prev.teams !== next.teams ||
    prev.players !== next.players ||
    prev.schedule !== next.schedule ||
    !sameRefList(prev.news, next.news) ||
    !sameRefList(prev.futurePicks, next.futurePicks) ||
    !sameRefList(prev.lotteryHistory, next.lotteryHistory) ||
    !sameRefList(prev.history, next.history) ||
    !sameRefList(prev.hallOfFame, next.hallOfFame) ||
    !sameRefList(prev.waivers, next.waivers) ||
    !sameRefList(prev.seasonGoals, next.seasonGoals) ||
    (prev.playoffs ?? null) !== (next.playoffs ?? null) ||
    (prev.offseason ?? null) !== (next.offseason ?? null) ||
    (prev.pendingTradeOffer ?? null) !== (next.pendingTradeOffer ?? null) ||
    (prev.draftPreview ?? null) !== (next.draftPreview ?? null)
  );
}

function prefsDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return (
    (prev.watchlistIds ?? EMPTY_STRING_LIST) !== (next.watchlistIds ?? EMPTY_STRING_LIST) ||
    (prev.newsSeenKey ?? null) !== (next.newsSeenKey ?? null)
  );
}

/**
 * True when two snapshots carry the same league data and only the small
 * convenience fields (watchlist, news read marker) can differ.
 */
export function onlyLocalPrefsDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return sameSnapshotData(prev, next, true) && prefsDiffer(prev, next);
}

/** True when only local prefs and/or cloudRev changed (tiny side-key write). */
function onlyPrefsOrCloudRevDiffer(prev: LeagueSnapshot, next: LeagueSnapshot): boolean {
  return (
    sameSnapshotData(prev, next, false) &&
    (prefsDiffer(prev, next) || prev.cloudRev !== next.cloudRev)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
 * Season history is stored one entry per season under its own key so the main
 * snapshot entry stays small. The index lists season years newest-first.
 * Skips the write when the history array is unchanged since the last save.
 */
async function saveLocalHistory(history: SeasonHistoryEntry[]): Promise<void> {
  if (lastSavedHistory === history) return;
  if (history.length === 0) {
    await AsyncStorage.removeItem(HISTORY_INDEX_KEY);
    lastSavedHistory = history;
    return;
  }
  const years: number[] = [];
  const pairs: [string, string][] = [];
  for (const entry of history) {
    if (years.includes(entry.seasonYear)) continue;
    years.push(entry.seasonYear);
    pairs.push([`${HISTORY_PREFIX}${entry.seasonYear}`, JSON.stringify(entry)]);
  }
  await AsyncStorage.multiSet(pairs);
  await AsyncStorage.setItem(HISTORY_INDEX_KEY, JSON.stringify(years));
  lastSavedHistory = history;
}

async function loadLocalHistory(): Promise<SeasonHistoryEntry[]> {
  try {
    const rawIndex = await AsyncStorage.getItem(HISTORY_INDEX_KEY);
    if (!rawIndex) return [];
    const parsed = JSON.parse(rawIndex) as unknown;
    if (!Array.isArray(parsed)) return [];
    const years = parsed.filter((y): y is number => typeof y === 'number');
    if (years.length === 0) return [];
    const rows = await AsyncStorage.multiGet(
      years.map((y) => `${HISTORY_PREFIX}${y}`)
    );
    const out: SeasonHistoryEntry[] = [];
    for (const [, value] of rows) {
      if (!value) continue;
      try {
        out.push(JSON.parse(value) as SeasonHistoryEntry);
      } catch (err) {
        console.warn('[storage] skipping corrupt history entry:', err);
      }
    }
    return out;
  } catch (err) {
    console.warn('[storage] failed to load season history:', err);
    return [];
  }
}

export async function loadLocalSnapshot(): Promise<LoadLocalSnapshotResult> {
  try {
    const raw = await AsyncStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return { snapshot: null };
    try {
      const parsed = JSON.parse(raw) as LeagueSnapshot;
      const hadInlineHistory = parsed.history !== undefined;
      const hadInlineSchedule = parsed.schedule !== undefined;
      const hadInlineDraftPreview = parsed.draftPreview !== undefined;
      const versionBefore = parsed.schemaVersion ?? 0;
      let needsResave =
        hadInlineHistory ||
        hadInlineSchedule ||
        hadInlineDraftPreview ||
        versionBefore < CURRENT_SCHEMA_VERSION;
      // Old saves keep history inline; new saves use per-season keys.
      const withHistory = hadInlineHistory
        ? parsed
        : { ...parsed, history: await loadLocalHistory() };
      // New saves split schedule, draft preview, prefs and cloud rev into their
      // own keys; old saves keep schedule/draft preview inline.
      const side = new Map(
        await AsyncStorage.multiGet([
          SCHEDULE_KEY,
          DRAFT_PREVIEW_KEY,
          PREFS_KEY,
          CLOUD_REV_KEY,
        ])
      );
      let hydrated: LeagueSnapshot = withHistory;
      const warnings: string[] = [];

      // ---- Schedule side key (envelope, validated against the league) ----
      let scheduleLoaded = false;
      let scheduleEnvelopeLoaded = false;
      let scheduleInvalid = false;
      const scheduleRaw = side.get(SCHEDULE_KEY);
      if (scheduleRaw) {
        try {
          const data: unknown = JSON.parse(scheduleRaw);
          if (Array.isArray(data)) {
            // Older raw-array format: accept, then rewrite as an envelope.
            hydrated = { ...hydrated, schedule: data as LeagueSnapshot['schedule'] };
            scheduleLoaded = true;
            needsResave = true;
          } else if (
            isRecord(data) &&
            typeof data.leagueId === 'string' &&
            typeof data.seasonYear === 'number' &&
            Array.isArray(data.schedule)
          ) {
            if (
              data.leagueId === hydrated.league.id &&
              data.seasonYear === hydrated.league.seasonYear
            ) {
              hydrated = {
                ...hydrated,
                schedule: data.schedule as LeagueSnapshot['schedule'],
              };
              scheduleLoaded = true;
              scheduleEnvelopeLoaded = true;
            } else {
              scheduleInvalid = true;
            }
          } else {
            scheduleInvalid = true;
          }
        } catch {
          scheduleInvalid = true;
        }
      } else {
        scheduleInvalid = true;
      }
      if (!scheduleLoaded) {
        if (hadInlineSchedule) {
          // Legacy inline schedule stays usable; the next save moves it out.
          needsResave = true;
        } else {
          hydrated = { ...hydrated, schedule: [] };
          needsResave = true;
          if (scheduleInvalid && hydrated.players.length > 0) {
            let keptBackup = false;
            if (scheduleRaw) {
              try {
                await AsyncStorage.setItem(SCHEDULE_BACKUP_KEY, scheduleRaw);
                keptBackup = true;
              } catch (err) {
                console.warn('[storage] failed to back up unreadable schedule:', err);
              }
            }
            warnings.push(
              keptBackup
                ? 'The saved schedule could not be read, so games and standings may be incomplete. A copy of the unreadable schedule was kept for recovery.'
                : 'The saved schedule could not be read, so games and standings may be incomplete.'
            );
          }
        }
      }

      // ---- Draft preview side key (envelope, validated against the league) ----
      let draftLoaded = false;
      let draftEnvelopeLoaded = false;
      let draftInvalid = false;
      const draftRaw = side.get(DRAFT_PREVIEW_KEY);
      if (draftRaw !== null && draftRaw !== undefined) {
        try {
          const data: unknown = JSON.parse(draftRaw);
          const isValidDraft = (value: unknown): boolean =>
            value === null ||
            (isRecord(value) &&
              typeof value.draftYear === 'number' &&
              Array.isArray(value.prospects));
          if (data === null) {
            // Older raw-null format: accept, then rewrite as an envelope.
            hydrated = { ...hydrated, draftPreview: null };
            draftLoaded = true;
            needsResave = true;
          } else if (
            isRecord(data) &&
            typeof data.leagueId === 'string' &&
            typeof data.draftYear === 'number' &&
            'draftPreview' in data
          ) {
            const expectedDraftYear = hadInlineDraftPreview
              ? parsed.draftPreview?.draftYear
              : hydrated.league.seasonYear + 1;
            if (
              data.leagueId === hydrated.league.id &&
              (expectedDraftYear === undefined || data.draftYear === expectedDraftYear) &&
              isValidDraft(data.draftPreview)
            ) {
              hydrated = {
                ...hydrated,
                draftPreview: data.draftPreview as LeagueSnapshot['draftPreview'],
              };
              draftLoaded = true;
              draftEnvelopeLoaded = true;
            } else {
              draftInvalid = true;
            }
          } else if (
            isRecord(data) &&
            typeof data.draftYear === 'number' &&
            Array.isArray(data.prospects)
          ) {
            // Older raw draft-preview format: accept, then rewrite as an envelope.
            hydrated = {
              ...hydrated,
              draftPreview: data as unknown as LeagueSnapshot['draftPreview'],
            };
            draftLoaded = true;
            needsResave = true;
          } else {
            draftInvalid = true;
          }
        } catch {
          draftInvalid = true;
        }
      }
      if (!draftLoaded) {
        if (hadInlineDraftPreview) {
          needsResave = true;
        } else if (draftInvalid) {
          hydrated = { ...hydrated, draftPreview: null };
          needsResave = true;
          if (hydrated.players.length > 0) {
            warnings.push('The saved draft preview could not be read.');
          }
        }
      }

      // ---- Personal prefs side key ----
      const prefsRaw = side.get(PREFS_KEY);
      if (prefsRaw) {
        try {
          const prefs: unknown = JSON.parse(prefsRaw);
          if (isRecord(prefs) && prefs.leagueId === hydrated.league.id) {
            if (isStringArray(prefs.watchlistIds)) {
              hydrated = { ...hydrated, watchlistIds: prefs.watchlistIds };
            }
            if (
              prefs.newsSeenKey === null ||
              typeof prefs.newsSeenKey === 'string'
            ) {
              hydrated = {
                ...hydrated,
                newsSeenKey: prefs.newsSeenKey ?? undefined,
              };
            }
          }
        } catch {
          // Ignore a corrupt prefs entry; the main snapshot still has its values.
        }
      }

      // ---- Cloud revision side key ----
      const revRaw = side.get(CLOUD_REV_KEY);
      if (revRaw) {
        try {
          const rev: unknown = JSON.parse(revRaw);
          if (
            isRecord(rev) &&
            rev.leagueId === hydrated.league.id &&
            typeof rev.cloudRev === 'number'
          ) {
            hydrated = { ...hydrated, cloudRev: rev.cloudRev };
          }
        } catch {
          // Ignore a corrupt cloud-rev entry; the main snapshot still has its value.
        }
      }

      const migrated = migrateSnapshot(hydrated);
      // Only trust the side-key caches when the key was in the current format:
      // legacy inline/raw data must be written out again on the next full save.
      lastSavedSchedule = scheduleEnvelopeLoaded ? migrated.schedule : null;
      lastSavedDraftPreview = draftEnvelopeLoaded
        ? migrated.draftPreview ?? null
        : null;
      return {
        snapshot: migrated,
        ...(needsResave ? { needsResave: true } : {}),
        ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
      };
    } catch (err) {
      // Corrupt save: stash it under a backup key before the app starts
      // fresh, so the data isn't silently destroyed.
      console.warn('[storage] corrupt snapshot — starting fresh after backup:', err);
      await AsyncStorage.setItem(`${SNAPSHOT_KEY}:corrupt-backup`, raw).catch(
        (backupErr) => {
          console.warn('[storage] could not write corrupt-save backup:', backupErr);
        }
      );
      return { snapshot: null };
    }
  } catch (err) {
    console.warn('[storage] failed to read local snapshot:', err);
    return { snapshot: null };
  }
}

/**
 * Persists the snapshot. History goes to per-season keys; everything else is
 * one JSON entry. Failures are logged and returned (never swallowed) so the
 * UI can tell the GM when progress stops saving.
 */
export async function saveLocalSnapshot(
  snapshot: LeagueSnapshot
): Promise<SaveSnapshotResult> {
  const prefsJson = JSON.stringify({
    leagueId: snapshot.league.id,
    watchlistIds: snapshot.watchlistIds ?? [],
    newsSeenKey: snapshot.newsSeenKey ?? null,
  });
  // Nothing changed since the last successful save.
  if (lastSavedSnapshot === snapshot) return { ok: true, bytes: 0 };
  // Watchlist/news taps and post-push cloudRev updates: only write the tiny
  // prefs/cloudrev entries instead of rewriting the full snapshot.
  if (lastSavedSnapshot && onlyPrefsOrCloudRevDiffer(lastSavedSnapshot, snapshot)) {
    const prefsChanged = prefsDiffer(lastSavedSnapshot, snapshot);
    const cloudRevChanged = lastSavedSnapshot.cloudRev !== snapshot.cloudRev;
    const pairs: [string, string][] = [];
    if (prefsChanged) pairs.push([PREFS_KEY, prefsJson]);
    if (cloudRevChanged && snapshot.cloudRev !== undefined) {
      pairs.push([
        CLOUD_REV_KEY,
        JSON.stringify({ leagueId: snapshot.league.id, cloudRev: snapshot.cloudRev }),
      ]);
    }
    try {
      if (pairs.length > 0) await AsyncStorage.multiSet(pairs);
      if (cloudRevChanged && snapshot.cloudRev === undefined) {
        await AsyncStorage.removeItem(CLOUD_REV_KEY);
      }
      lastSavedSnapshot = snapshot;
      const bytes = pairs.reduce((sum, [, value]) => sum + value.length, 0);
      return { ok: true, bytes };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.warn('[storage] failed to save local prefs:', err);
      return {
        ok: false,
        error,
        bytes: pairs.reduce((sum, [, value]) => sum + value.length, 0),
      };
    }
  }
  // History, schedule and draft preview live in their own keys, so the main
  // snapshot stays smaller and rarely-changing parts are only rewritten when
  // their array/object is replaced.
  const main: Partial<LeagueSnapshot> = { ...snapshot };
  delete main.history;
  delete main.schedule;
  delete main.draftPreview;
  let json = '';
  try {
    json = JSON.stringify(main);
    // Pure ASCII JSON is its own UTF-8 byte length. Also skip the scan when
    // even the worst case (3 bytes per code unit) is below the warning limit.
    const bytes =
      json.length * 3 <= SNAPSHOT_SIZE_WARN_BYTES || !NON_ASCII_PATTERN.test(json)
        ? json.length
        : utf8ByteLength(json);
    let warning: string | undefined;
    if (bytes > SNAPSHOT_SIZE_WARN_BYTES) {
      warning = `Local save size is ${(bytes / 1_000_000).toFixed(2)}MB, close to the ~2MB per-entry storage limit.`;
      console.warn(`[storage] ${warning}`);
    }
    const pairs: [string, string][] = [
      [SNAPSHOT_KEY, json],
      [PREFS_KEY, prefsJson],
    ];
    if (snapshot.cloudRev !== undefined) {
      pairs.push([
        CLOUD_REV_KEY,
        JSON.stringify({ leagueId: snapshot.league.id, cloudRev: snapshot.cloudRev }),
      ]);
    }
    if (lastSavedSchedule !== snapshot.schedule) {
      pairs.push([
        SCHEDULE_KEY,
        JSON.stringify({
          leagueId: snapshot.league.id,
          seasonYear: snapshot.league.seasonYear,
          schedule: snapshot.schedule,
        }),
      ]);
    }
    if (lastSavedDraftPreview !== (snapshot.draftPreview ?? null)) {
      pairs.push([
        DRAFT_PREVIEW_KEY,
        JSON.stringify({
          leagueId: snapshot.league.id,
          draftYear: snapshot.draftPreview?.draftYear ?? snapshot.league.seasonYear + 1,
          draftPreview: snapshot.draftPreview ?? null,
        }),
      ]);
    }
    await AsyncStorage.multiSet(pairs);
    if (snapshot.cloudRev === undefined) {
      await AsyncStorage.removeItem(CLOUD_REV_KEY);
    }
    await saveLocalHistory(snapshot.history ?? []);
    lastSavedSnapshot = snapshot;
    lastSavedSchedule = snapshot.schedule;
    lastSavedDraftPreview = snapshot.draftPreview ?? null;
    return { ok: true, bytes, warning };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn('[storage] failed to save local snapshot:', err);
    return { ok: false, error, bytes: json.length };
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
): Promise<string[] | null> {
  try {
    const entries = Object.entries(boxScores);

    let index = await loadBoxScoreIndex();
    let indexDirty = false;
    if (index.length === 0) {
      const migrated = await migrateLegacyBoxScores();
      if (migrated.length > 0) {
        index = migrated;
        indexDirty = true;
      }
    }
    const known = new Set(index);

    const toWrite = entries.filter(([id]) => !known.has(id));
    let nextIndex = [...index, ...toWrite.map(([id]) => id)];

    // Enforce the retention cap by dropping the oldest stored games
    if (nextIndex.length > MAX_STORED_BOX_SCORES) {
      const dropped = nextIndex.slice(0, nextIndex.length - MAX_STORED_BOX_SCORES);
      nextIndex = nextIndex.slice(-MAX_STORED_BOX_SCORES);
      await AsyncStorage.multiRemove(dropped.map((id) => BOXSCORE_PREFIX + id));
      indexDirty = true;
    }

    if (toWrite.length > 0) {
      await AsyncStorage.multiSet(
        toWrite.map(([id, box]) => [BOXSCORE_PREFIX + id, JSON.stringify(box)] as [string, string])
      );
      indexDirty = true;
    }
    if (indexDirty) {
      await AsyncStorage.setItem(BOXSCORE_INDEX_KEY, JSON.stringify(nextIndex));
    }
    return nextIndex;
  } catch (err) {
    console.warn('[storage] failed to save box scores:', err);
    return null;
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
  try {
    const keys = await AsyncStorage.getAllKeys();
    const historyKeys = keys.filter((k) => k.startsWith(HISTORY_PREFIX));
    if (historyKeys.length > 0) await AsyncStorage.multiRemove(historyKeys);
  } catch (err) {
    console.warn('[storage] failed to clear season history:', err);
  }
  lastSavedHistory = null;
  lastSavedSnapshot = null;
  lastSavedSchedule = null;
  lastSavedDraftPreview = null;
  await AsyncStorage.multiRemove([
    SNAPSHOT_KEY,
    SCHEDULE_KEY,
    SCHEDULE_BACKUP_KEY,
    DRAFT_PREVIEW_KEY,
    PREFS_KEY,
    CLOUD_REV_KEY,
  ]);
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
 * Pulls an existing multiplayer league from Supabase by ID and caches it locally.
 */
export async function pullLeagueFromCloud(
  leagueId: string,
  userTeamId: string
): Promise<{
  snapshot?: LeagueSnapshot;
  error?: string;
  /** Local cache save failed after the cloud pull succeeded */
  saveFailed?: boolean;
  saveError?: string;
}> {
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

    const snapshot = snapshotFromCloudRow(
      data as unknown as CloudLeagueRow,
      userTeamId,
      new Date().toISOString()
    );

    const migrated = migrateSnapshot(snapshot);
    const saved = await saveLocalSnapshot(migrated);
    if (!saved.ok) {
      return {
        snapshot: migrated,
        saveFailed: true,
        saveError: saved.error ?? 'Could not save the league on this device.',
      };
    }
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

    // Let the caller paint progress and yield between game days
    await onDay?.(`Simulating game day ${daysSimulated + 1} of up to 5...`);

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
  let saveFailed = false;
  let saveError: string | undefined;
  if (daysSimulated > 0) {
    const push = await pushSnapshotToCloud(current);
    cloudSynced = push.synced;
    if (push.synced && push.rev !== undefined) {
      current = { ...current, cloudRev: push.rev };
    }
    let pulledFresh = false;
    if (push.conflict) {
      // Cloud moved on — discard our simulated days and adopt the latest state.
      // Drop the discarded simulation's box scores too; they do not belong to
      // the pulled snapshot.
      conflict = true;
      mergedBoxes = { ...existingBoxScores };
      const pulled = await pullLeagueFromCloud(
        current.league.id,
        current.userTeamId
      );
      if (pulled.snapshot) {
        current = pulled.snapshot;
        cloudSynced = false;
        // pullLeagueFromCloud already saved this snapshot locally.
        pulledFresh = true;
        if (pulled.saveFailed) {
          saveFailed = true;
          saveError = pulled.saveError ?? 'Could not save the league on this device.';
        }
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
