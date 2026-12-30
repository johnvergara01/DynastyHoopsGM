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
import {
  clearLocalBoxScores,
  trimLocalBoxScoresToBudget,
} from './boxScoreStore';
import { CURRENT_SCHEMA_VERSION, migrateSnapshot } from './migrations';
import { getActiveStorageNamespace } from './namespace';
import { onlyPrefsOrCloudRevDiffer, prefsDiffer } from './snapshotDiff';

/** Every league-scoped key is `<ns><name>`; 'dynastyhoopsgm:' reproduces the legacy layout. */
interface StoreKeys {
  snapshot: string;
  historyPrefix: string;
  historyIndex: string;
  schedule: string;
  scheduleBackup: string;
  draftPreview: string;
  prefs: string;
  cloudRev: string;
  /** Envelope ({leagueId, chunks}) for the chunked shared-box-score side keys. */
  sharedBox: string;
  /** Prefix for the chunk rows (`<sharedBox>:<index>`). */
  sharedBoxPrefix: string;
}

function keysFor(ns: string): StoreKeys {
  return {
    snapshot: `${ns}snapshot:v1`,
    historyPrefix: `${ns}history:`,
    historyIndex: `${ns}history:index`,
    schedule: `${ns}schedule:v1`,
    scheduleBackup: `${ns}schedule:corrupt-backup`,
    draftPreview: `${ns}draftpreview:v1`,
    prefs: `${ns}prefs:v1`,
    cloudRev: `${ns}cloudrev:v1`,
    sharedBox: `${ns}sharedbox:v1`,
    sharedBoxPrefix: `${ns}sharedbox:v1:`,
  };
}
/** Android AsyncStorage rows have a ~2MB CursorWindow limit; warn before we get there. */
export const SNAPSHOT_SIZE_WARN_BYTES = 1_500_000;
/**
 * Shared box scores (up to ~120 full game sims with play-by-play) can reach
 * several MB, so they persist as chunked side keys well under the row limit.
 */
const SHARED_BOX_CHUNK_CHARS = 400_000;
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

/** Save caches are kept per namespace so switching leagues never confuses them. */
const lastSavedHistory = new Map<string, SeasonHistoryEntry[]>();
const lastSavedSnapshot = new Map<string, LeagueSnapshot | null>();
const lastSavedSchedule = new Map<string, LeagueSnapshot['schedule'] | null>();
const lastSavedDraftPreview = new Map<string, LeagueSnapshot['draftPreview'] | null>();
/** Last shared-box-score JSON written per namespace (null = none stored). */
const lastSavedSharedBox = new Map<string, string | null>();

/** Drops cached write-state for a namespace (after its data was deleted). */
export function invalidateLocalCaches(ns: string): void {
  lastSavedHistory.delete(ns);
  lastSavedSnapshot.delete(ns);
  lastSavedSchedule.delete(ns);
  lastSavedDraftPreview.delete(ns);
  lastSavedSharedBox.delete(ns);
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
async function saveLocalHistory(
  history: SeasonHistoryEntry[],
  ns: string
): Promise<void> {
  const keys = keysFor(ns);
  if (lastSavedHistory.get(ns) === history) return;
  if (history.length === 0) {
    await AsyncStorage.removeItem(keys.historyIndex);
    lastSavedHistory.set(ns, history);
    return;
  }
  const years: number[] = [];
  const pairs: [string, string][] = [];
  for (const entry of history) {
    if (years.includes(entry.seasonYear)) continue;
    years.push(entry.seasonYear);
    pairs.push([`${keys.historyPrefix}${entry.seasonYear}`, JSON.stringify(entry)]);
  }
  await AsyncStorage.multiSet(pairs);
  await AsyncStorage.setItem(keys.historyIndex, JSON.stringify(years));
  lastSavedHistory.set(ns, history);
}

async function loadLocalHistory(ns: string): Promise<SeasonHistoryEntry[]> {
  const keys = keysFor(ns);
  try {
    const rawIndex = await AsyncStorage.getItem(keys.historyIndex);
    if (!rawIndex) return [];
    const parsed = JSON.parse(rawIndex) as unknown;
    if (!Array.isArray(parsed)) return [];
    const years = parsed.filter((y): y is number => typeof y === 'number');
    if (years.length === 0) return [];
    const rows = await AsyncStorage.multiGet(
      years.map((y) => `${keys.historyPrefix}${y}`)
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

export async function loadLocalSnapshot(
  ns: string = getActiveStorageNamespace()
): Promise<LoadLocalSnapshotResult> {
  const keys = keysFor(ns);
  try {
    const raw = await AsyncStorage.getItem(keys.snapshot);
    if (!raw) return { snapshot: null };
    // Repair stores that grew past the box-score size budget (old saves could
    // fill localStorage, which made every later snapshot save fail).
    await trimLocalBoxScoresToBudget(ns);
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
          : loadLocalHistory(ns),
        AsyncStorage.multiGet([
          keys.schedule,
          keys.draftPreview,
          keys.prefs,
          keys.cloudRev,
          keys.sharedBox,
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
      const scheduleRaw = side.get(keys.schedule);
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
                await AsyncStorage.setItem(keys.scheduleBackup, scheduleRaw);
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
      const draftRaw = side.get(keys.draftPreview);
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
      const prefsRaw = side.get(keys.prefs);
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
      const revRaw = side.get(keys.cloudRev);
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

      // ---- Shared box scores: chunked side keys (kept out of the main row) ----
      // Old saves may still carry them inline; chunk data wins when present.
      const sharedEnvRaw = side.get(keys.sharedBox);
      if (sharedEnvRaw) {
        try {
          const env: unknown = JSON.parse(sharedEnvRaw);
          if (
            isRecord(env) &&
            env.leagueId === hydrated.league.id &&
            typeof env.chunks === 'number' &&
            Number.isInteger(env.chunks) &&
            env.chunks > 0
          ) {
            const chunkKeys = Array.from(
              { length: env.chunks },
              (_, i) => `${keys.sharedBoxPrefix}${i}`
            );
            const rows = await AsyncStorage.multiGet(chunkKeys);
            if (rows.every(([, value]) => typeof value === 'string')) {
              const rawShared = rows.map(([, value]) => value as string).join('');
              lastSavedSharedBox.set(ns, rawShared);
              try {
                hydrated = {
                  ...hydrated,
                  sharedBoxScores: JSON.parse(rawShared) as LeagueSnapshot['sharedBoxScores'],
                };
              } catch {
                // Corrupt chunk payload: keep any inline value and let the next
                // cloud pull repopulate the shared box scores.
              }
            }
          }
        } catch {
          // Ignore a corrupt shared-box envelope; the snapshot still loads.
        }
      }

      const migrated = migrateSnapshot(hydrated);
      // Only trust the side-key caches when the key was in the current format:
      // legacy inline/raw data must be written out again on the next full save.
      lastSavedSchedule.set(ns, scheduleEnvelopeLoaded ? migrated.schedule : null);
      lastSavedDraftPreview.set(ns, draftEnvelopeLoaded
        ? migrated.draftPreview ?? null
        : null);
      // History loaded from the split keys already matches disk, so the next
      // full save does not rewrite every season key. (Legacy inline history or
      // a migration that rebuilt the array still gets written out.)
      if (!hadInlineHistory && migrated.history === hydrated.history) {
        lastSavedHistory.set(ns, migrated.history ?? []);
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
      await AsyncStorage.setItem(`${keys.snapshot}:corrupt-backup`, raw).catch(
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
  snapshot: LeagueSnapshot,
  ns: string = getActiveStorageNamespace()
): Promise<SaveSnapshotResult> {
  const keys = keysFor(ns);
  const prefsJson = JSON.stringify({
    leagueId: snapshot.league.id,
    watchlistIds: snapshot.watchlistIds ?? [],
    newsSeenKey: snapshot.newsSeenKey ?? null,
  });
  // Nothing changed since the last successful save.
  if (lastSavedSnapshot.get(ns) === snapshot) return { ok: true, bytes: 0 };
  // Watchlist/news taps and post-push cloudRev updates: only write the tiny
  // prefs/cloudrev entries instead of rewriting the full snapshot.
  const prevSnapshot = lastSavedSnapshot.get(ns) ?? null;
  if (prevSnapshot && onlyPrefsOrCloudRevDiffer(prevSnapshot, snapshot)) {
    const prefsChanged = prefsDiffer(prevSnapshot, snapshot);
    const cloudRevChanged = prevSnapshot.cloudRev !== snapshot.cloudRev;
    const pairs: [string, string][] = [];
    if (prefsChanged) pairs.push([keys.prefs, prefsJson]);
    if (cloudRevChanged && snapshot.cloudRev !== undefined) {
      pairs.push([
        keys.cloudRev,
        JSON.stringify({ leagueId: snapshot.league.id, cloudRev: snapshot.cloudRev }),
      ]);
    }
    try {
      if (pairs.length > 0) await AsyncStorage.multiSet(pairs);
      if (cloudRevChanged && snapshot.cloudRev === undefined) {
        await AsyncStorage.removeItem(keys.cloudRev);
      }
      lastSavedSnapshot.set(ns, snapshot);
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
  delete main.sharedBoxScores;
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
      [keys.snapshot, json],
      [keys.prefs, prefsJson],
    ];
    if (snapshot.cloudRev !== undefined) {
      pairs.push([
        keys.cloudRev,
        JSON.stringify({ leagueId: snapshot.league.id, cloudRev: snapshot.cloudRev }),
      ]);
    }
    const prevSchedule = lastSavedSchedule.get(ns);
    if (prevSchedule !== snapshot.schedule) {
      pairs.push([
        keys.schedule,
        JSON.stringify({
          leagueId: snapshot.league.id,
          seasonYear: snapshot.league.seasonYear,
          schedule: snapshot.schedule,
        }),
      ]);
    }
    const prevDraftPreview = lastSavedDraftPreview.get(ns);
    if (prevDraftPreview !== (snapshot.draftPreview ?? null)) {
      pairs.push([
        keys.draftPreview,
        JSON.stringify({
          leagueId: snapshot.league.id,
          draftYear: snapshot.draftPreview?.draftYear ?? snapshot.league.seasonYear + 1,
          draftPreview: snapshot.draftPreview ?? null,
        }),
      ]);
    }
    await AsyncStorage.multiSet(pairs);
    if (snapshot.cloudRev === undefined) {
      await AsyncStorage.removeItem(keys.cloudRev);
    }
    await saveLocalHistory(snapshot.history ?? [], ns);

    // Shared box scores (up to ~120 full game sims) can reach several MB —
    // persist them as chunked side keys so the main snapshot row stays under
    // Android's ~2MB CursorWindow limit. Skipped entirely when unchanged.
    const sharedJson =
      snapshot.sharedBoxScores && Object.keys(snapshot.sharedBoxScores).length > 0
        ? JSON.stringify(snapshot.sharedBoxScores)
        : null;
    if (sharedJson !== lastSavedSharedBox.get(ns)) {
      const chunkCount =
        sharedJson === null ? 0 : Math.ceil(sharedJson.length / SHARED_BOX_CHUNK_CHARS);
      const allKeys = await AsyncStorage.getAllKeys();
      const staleChunks = allKeys.filter((k) => {
        if (!k.startsWith(keys.sharedBoxPrefix)) return false;
        const index = Number(k.slice(keys.sharedBoxPrefix.length));
        return !Number.isInteger(index) || index >= chunkCount;
      });
      if (staleChunks.length > 0) await AsyncStorage.multiRemove(staleChunks);
      if (sharedJson === null) {
        await AsyncStorage.removeItem(keys.sharedBox);
      } else {
        const chunkPairs: [string, string][] = [];
        for (let i = 0; i < chunkCount; i++) {
          chunkPairs.push([
            `${keys.sharedBoxPrefix}${i}`,
            sharedJson.slice(i * SHARED_BOX_CHUNK_CHARS, (i + 1) * SHARED_BOX_CHUNK_CHARS),
          ]);
        }
        chunkPairs.push([
          keys.sharedBox,
          JSON.stringify({ leagueId: snapshot.league.id, chunks: chunkCount }),
        ]);
        await AsyncStorage.multiSet(chunkPairs);
      }
      lastSavedSharedBox.set(ns, sharedJson);
    }
    lastSavedSnapshot.set(ns, snapshot);
    lastSavedSchedule.set(ns, snapshot.schedule);
    lastSavedDraftPreview.set(ns, snapshot.draftPreview ?? null);
    return { ok: true, bytes, warning };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn('[storage] failed to save local snapshot:', err);
    return { ok: false, error, bytes: json.length };
  }
}

/**
 * Durable dirty marker for a cloud league whose last local change has not
 * reached the cloud yet. Scoped to the active storage namespace so startup
 * can retry the push before pulling a newer remote row over it.
 */
function unsyncedFlagKey(ns: string = getActiveStorageNamespace()): string {
  return `${ns}snapshot:unsynced`;
}

export async function setUnsyncedCloudFlag(leagueId: string | null): Promise<void> {
  try {
    if (leagueId) await AsyncStorage.setItem(unsyncedFlagKey(), leagueId);
    else await AsyncStorage.removeItem(unsyncedFlagKey());
  } catch (err) {
    console.warn('[storage] failed to save unsynced marker:', err);
  }
}

export async function getUnsyncedCloudFlag(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(unsyncedFlagKey());
  } catch {
    return null;
  }
}

/** A new multiplayer league whose league-admin creation has not landed yet. */
export interface PendingLeagueCreation {
  /** Temporary local id (`pending-...`) the league was built with. */
  leagueId: string;
  /** Optional password chosen when the league was created. */
  password?: string;
}

/**
 * Durable per-namespace marker for a multiplayer league that still needs its
 * server row. Retried on startup, foreground, sync and every persist; the
 * temporary id never reaches cloud tables.
 */
function pendingCreationKey(ns: string = getActiveStorageNamespace()): string {
  return `${ns}cloud:create-pending`;
}

export async function setPendingLeagueCreation(
  value: PendingLeagueCreation
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      pendingCreationKey(),
      JSON.stringify({ leagueId: value.leagueId, password: value.password ?? null })
    );
  } catch (err) {
    console.warn('[storage] failed to save pending league creation:', err);
  }
}

export async function getPendingLeagueCreation(): Promise<PendingLeagueCreation | null> {
  try {
    const raw = await AsyncStorage.getItem(pendingCreationKey());
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      typeof parsed.leagueId !== 'string' ||
      !parsed.leagueId.startsWith('pending-')
    ) {
      return null;
    }
    return {
      leagueId: parsed.leagueId,
      ...(typeof parsed.password === 'string' ? { password: parsed.password } : {}),
    };
  } catch {
    return null;
  }
}

export async function clearPendingLeagueCreation(): Promise<void> {
  try {
    await AsyncStorage.removeItem(pendingCreationKey());
  } catch (err) {
    console.warn('[storage] failed to clear pending league creation:', err);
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

export async function clearLocalData(
  ns: string = getActiveStorageNamespace()
): Promise<void> {
  const keys = keysFor(ns);
  await clearLocalBoxScores(ns);
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const sideKeys = allKeys.filter(
      (k) =>
        k.startsWith(keys.historyPrefix) ||
        k.startsWith(keys.sharedBoxPrefix) ||
        k === keys.sharedBox
    );
    if (sideKeys.length > 0) await AsyncStorage.multiRemove(sideKeys);
  } catch (err) {
    console.warn('[storage] failed to clear side keys:', err);
  }
  invalidateLocalCaches(ns);
  await AsyncStorage.multiRemove([
    keys.snapshot,
    keys.schedule,
    keys.scheduleBackup,
    keys.draftPreview,
    keys.prefs,
    keys.cloudRev,
    `${keys.snapshot}:corrupt-backup`,
    `${keys.snapshot}:unsynced`,
    pendingCreationKey(),
  ]);
}
