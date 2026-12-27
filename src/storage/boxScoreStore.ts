/**
 * Per-game box-score persistence: one AsyncStorage row per game plus an
 * ordered index, capped at MAX_STORED_BOX_SCORES. Also migrates the legacy
 * single-blob `boxscores:v1` key on first use. All keys live under the active
 * storage namespace so each saved league keeps its own box scores.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GameSimulationResult } from '../engine/simulateGame';
import { getActiveStorageNamespace } from './namespace';

/** Covers a full 82-game season (~1230 games) plus playoffs with headroom. */
export const MAX_STORED_BOX_SCORES = 1600;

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

    if (toWrite.length > 0) {
      await AsyncStorage.multiSet(
        toWrite.map(([id, box]) => [keys.prefix + id, JSON.stringify(box)] as [string, string])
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
