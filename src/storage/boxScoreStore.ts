/**
 * Per-game box-score persistence: one AsyncStorage row per game plus an
 * ordered index, capped at MAX_STORED_BOX_SCORES. Also migrates the legacy
 * single-blob `boxscores:v1` key on first use.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GameSimulationResult } from '../engine/simulateGame';

const BOXSCORES_KEY = 'dynastyhoopsgm:boxscores:v1'; // legacy single-blob key (migration only)
const BOXSCORE_PREFIX = 'dynastyhoopsgm:box:';
const BOXSCORE_INDEX_KEY = 'dynastyhoopsgm:box:index';
/** Covers a full 82-game season (~1230 games) plus playoffs with headroom. */
export const MAX_STORED_BOX_SCORES = 1600;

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

export async function clearLocalBoxScores(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const boxKeys = keys.filter(
    (k) => k.startsWith(BOXSCORE_PREFIX) || k === BOXSCORE_INDEX_KEY || k === BOXSCORES_KEY
  );
  if (boxKeys.length > 0) await AsyncStorage.multiRemove(boxKeys);
}
