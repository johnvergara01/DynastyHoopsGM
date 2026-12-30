/**
 * Per-game box-score persistence: one AsyncStorage row per game plus an
 * ordered index, capped at MAX_STORED_BOX_SCORES. Also migrates the legacy
 * single-blob `boxscores:v1` key on first use. All keys live under the active
 * storage namespace so each saved league keeps its own box scores.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GameSimulationResult } from '../engine/simulateGame';
import { getActiveStorageNamespace } from './namespace';

/** Hard cap on stored games (older games drop first). */
export const MAX_STORED_BOX_SCORES = 1600;
/**
 * Character budget for all stored box scores in one league namespace. A full
 * game with play-by-play is ~20KB of JSON, so a count-only cap of 1600 games
 * (~32MB) fills web localStorage (5MB total) and hits Android's storage limit
 * long before the count is reached. Keeping box scores around 2MB leaves room
 * for the snapshot, schedule and history, and recent games still open.
 */
export const MAX_LOCAL_BOX_SCORE_CHARS = 2_000_000;

function keysFor(ns: string) {
  return {
    legacyBlob: `${ns}boxscores:v1`,
    prefix: `${ns}box:`,
    index: `${ns}box:index`,
  };
}

async function loadBoxScoreIndex(ns: string): Promise<string[]> {
  const keys = keysFor(ns);
  try {
    const raw = await AsyncStorage.getItem(keys.index);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Drops the oldest ids from an oldest-first index until the stored JSON fits
 * inside MAX_LOCAL_BOX_SCORE_CHARS. `pending` holds JSON for boxes not written
 * yet (their sizes count toward the budget); stored boxes are measured from
 * AsyncStorage. Always keeps the newest box so one oversized game stays open.
 */
async function trimIndexToBudget(
  keys: { prefix: string },
  index: string[],
  pending?: Map<string, string>
): Promise<{ index: string[]; dropped: string[] }> {
  const kept = [...index];
  if (kept.length === 0) return { index: kept, dropped: [] };
  const sizes = new Map<string, number>();
  if (pending) {
    for (const [id, json] of pending) {
      sizes.set(id, keys.prefix.length + id.length + json.length);
    }
  }
  const toMeasure = kept.filter((id) => !sizes.has(id));
  if (toMeasure.length > 0) {
    const rows = await AsyncStorage.multiGet(toMeasure.map((id) => keys.prefix + id));
    for (const [key, value] of rows) {
      if (typeof value !== 'string') continue;
      const id = key.slice(keys.prefix.length);
      sizes.set(id, key.length + value.length);
    }
  }
  let total = 0;
  for (const id of kept) total += sizes.get(id) ?? 0;
  const dropped: string[] = [];
  while (total > MAX_LOCAL_BOX_SCORE_CHARS && kept.length > 1) {
    const oldest = kept.shift() as string;
    total -= sizes.get(oldest) ?? 0;
    dropped.push(oldest);
  }
  return { index: kept, dropped };
}

/**
 * Trims already-stored box scores to the character budget (used on league
 * load so a save that filled storage before this budget existed is repaired).
 */
export async function trimLocalBoxScoresToBudget(
  ns: string = getActiveStorageNamespace()
): Promise<string[]> {
  const keys = keysFor(ns);
  try {
    const index = await loadBoxScoreIndex(ns);
    if (index.length === 0) return [];
    const { index: kept, dropped } = await trimIndexToBudget(keys, index);
    if (dropped.length > 0) {
      await AsyncStorage.multiRemove(dropped.map((id) => keys.prefix + id));
      await AsyncStorage.setItem(keys.index, JSON.stringify(kept));
    }
    return kept;
  } catch (err) {
    console.warn('[storage] failed to trim box scores:', err);
    return [];
  }
}

/**
 * One-time migration from the legacy single-blob `boxscores:v1` key to
 * per-game keys. Old saves keep their box scores; the blob is removed after.
 */
async function migrateLegacyBoxScores(ns: string): Promise<string[]> {
  const keys = keysFor(ns);
  try {
    const raw = await AsyncStorage.getItem(keys.legacyBlob);
    if (!raw) return [];
    const legacy = JSON.parse(raw) as Record<string, GameSimulationResult>;
    const entries = Object.entries(legacy).slice(-MAX_STORED_BOX_SCORES);
    if (entries.length > 0) {
      await AsyncStorage.multiSet(
        entries.map(([id, box]) => [keys.prefix + id, JSON.stringify(box)] as [string, string])
      );
    }
    await AsyncStorage.removeItem(keys.legacyBlob);
    return entries.map(([id]) => id);
  } catch {
    return [];
  }
}

/** Ids of every stored box score, oldest first (runs the legacy migration). */
export async function listStoredBoxScoreIds(
  ns: string = getActiveStorageNamespace()
): Promise<string[]> {
  try {
    let index = await loadBoxScoreIndex(ns);
    if (index.length === 0) {
      index = await migrateLegacyBoxScores(ns);
      if (index.length > 0) {
        await AsyncStorage.setItem(keysFor(ns).index, JSON.stringify(index));
      }
    }
    return index;
  } catch {
    return [];
  }
}

/** Loads a single game's box score on demand (keeps startup memory flat). */
export async function loadLocalBoxScore(
  gameId: string,
  ns: string = getActiveStorageNamespace()
): Promise<GameSimulationResult | null> {
  try {
    const raw = await AsyncStorage.getItem(keysFor(ns).prefix + gameId);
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
  boxScores: Record<string, GameSimulationResult>,
  ns: string = getActiveStorageNamespace()
): Promise<string[] | null> {
  const keys = keysFor(ns);
  try {
    const entries = Object.entries(boxScores);

    let index = await loadBoxScoreIndex(ns);
    let indexDirty = false;
    if (index.length === 0) {
      const migrated = await migrateLegacyBoxScores(ns);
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
      await AsyncStorage.multiRemove(dropped.map((id) => keys.prefix + id));
      indexDirty = true;
    }

    // Serialize new boxes once, then enforce the storage size budget by
    // dropping the oldest games before writing any keys.
    const pending = new Map(
      toWrite.map(([id, box]) => [id, JSON.stringify(box)] as [string, string])
    );
    const trimmed = await trimIndexToBudget(keys, nextIndex, pending);
    if (trimmed.dropped.length > 0) {
      nextIndex = trimmed.index;
      await AsyncStorage.multiRemove(trimmed.dropped.map((id) => keys.prefix + id));
      indexDirty = true;
    }
    const keptIds = new Set(nextIndex);
    const writes = toWrite.filter(([id]) => keptIds.has(id));
    if (writes.length > 0) {
      await AsyncStorage.multiSet(
        writes.map(([id]) => [keys.prefix + id, pending.get(id) as string] as [string, string])
      );
      indexDirty = true;
    }
    if (indexDirty) {
      await AsyncStorage.setItem(keys.index, JSON.stringify(nextIndex));
    }
    return nextIndex;
  } catch (err) {
    console.warn('[storage] failed to save box scores:', err);
    return null;
  }
}

export async function clearLocalBoxScores(
  ns: string = getActiveStorageNamespace()
): Promise<void> {
  const keys = keysFor(ns);
  const allKeys = await AsyncStorage.getAllKeys();
  const boxKeys = allKeys.filter(
    (k) => k.startsWith(keys.prefix) || k === keys.index || k === keys.legacyBlob
  );
  if (boxKeys.length > 0) await AsyncStorage.multiRemove(boxKeys);
}
