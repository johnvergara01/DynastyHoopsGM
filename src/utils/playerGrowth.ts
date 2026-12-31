import type { Player } from '../engine/types';

export interface PlayerGrowth {
  start: number;
  now: number;
  delta: number;
}

/**
 * Overall rating change from the player's season-start snapshot.
 * Returns null on older saves or when the snapshot is missing.
 */
export function playerGrowth(
  player: Pick<Player, 'ratings' | 'seasonStartRatings'>
): PlayerGrowth | null {
  const start = player.seasonStartRatings?.overall;
  if (typeof start !== 'number' || !Number.isFinite(start)) return null;
  const now = player.ratings.overall;
  return { start, now, delta: now - start };
}

/** Short display text for a growth delta: "▲ +3", "▼ -2" or "–". */
export function growthText(delta: number): string {
  if (delta > 0) return `▲ +${delta}`;
  if (delta < 0) return `▼ ${delta}`;
  return '–';
}

/** Screen-reader text for a growth delta. */
export function growthAccessibilityLabel(delta: number): string {
  if (delta > 0) return `Up ${delta} from season start`;
  if (delta < 0) return `Down ${Math.abs(delta)} from season start`;
  return 'No change from season start';
}
