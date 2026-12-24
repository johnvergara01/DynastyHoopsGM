import type { GameSimulationResult } from '../engine/simulateGame';

/** Keeps only the most recent box scores (insertion order is chronological). */
export function pruneBoxScores(
  boxes: Record<string, GameSimulationResult>,
  maxBoxScores: number
): Record<string, GameSimulationResult> {
  const entries = Object.entries(boxes);
  if (entries.length <= maxBoxScores) return boxes;
  return Object.fromEntries(entries.slice(-maxBoxScores));
}

/** Merges newly-produced box score ids into the known-id set. */
export function mergeBoxIds(
  prev: ReadonlySet<string>,
  record: Record<string, GameSimulationResult>
): ReadonlySet<string> {
  const next = new Set(prev);
  for (const id of Object.keys(record)) next.add(id);
  return next.size === prev.size ? prev : next;
}
