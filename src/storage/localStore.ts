/**
 * Local snapshot persistence: main entry + split side keys (history per
 * season, schedule, draft preview, prefs, cloud rev), validated envelopes,
 * prefs/cloudRev fast paths, and local reset. Box scores live in
 * boxScoreStore.ts; cloud sync lives in cloudSync.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  LeagueSnapshot,
  SeasonHistoryEntry,
} from '../engine/types';
import { clearLocalBoxScores } from './boxScoreStore';
import { CURRENT_SCHEMA_VERSION, migrateSnapshot } from './migrations';
import { onlyPrefsOrCloudRevDiffer, prefsDiffer } from './snapshotDiff';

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
const PLAYER_ID_KEY = 'dynastyhoopsgm:player-id';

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
      // Old saves keep history inline; new saves use per-season keys. Load the
      // split history and the side-key entries in parallel to save a round trip.
      const [splitHistory, sideRows] = await Promise.all([
        hadInlineHistory
          ? Promise.resolve<SeasonHistoryEntry[] | null>(null)
          : loadLocalHistory(),
        AsyncStorage.multiGet([
          SCHEDULE_KEY,
          DRAFT_PREVIEW_KEY,
          PREFS_KEY,
          CLOUD_REV_KEY,
        ]),
      ]);
      const withHistory = hadInlineHistory
        ? parsed
        : { ...parsed, history: splitHistory ?? [] };
      // New saves split schedule, draft preview, prefs and cloud rev into their
      // own keys; old saves keep schedule/draft preview inline.
      const side = new Map(sideRows);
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
      // History loaded from the split keys already matches disk, so the next
      // full save does not rewrite every season key. (Legacy inline history or
      // a migration that rebuilt the array still gets written out.)
      if (!hadInlineHistory && migrated.history === hydrated.history) {
        lastSavedHistory = migrated.history ?? [];
      }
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
