/** Pure rotation-minutes rules shared by the Roster editor and App handlers. */
import type { Player } from '../engine/types';
import {
  MAX_PLAYER_ROTATION_MINUTES,
  TEAM_ROTATION_MINUTES,
} from '../engine/rotation';

export const MAX_PLAYER_MINUTES = MAX_PLAYER_ROTATION_MINUTES;
export const GAME_TEAM_MINUTES = TEAM_ROTATION_MINUTES;

/** Rounds and clamps one player's rotation target to the 0-42 range. */
export function clampRotationMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return 0;
  return Math.max(0, Math.min(MAX_PLAYER_MINUTES, Math.round(minutes)));
}

/** Sum of the rotation minutes of every player on one team. */
export function teamRotationTotal(players: readonly Player[], teamId: string): number {
  return players.reduce(
    (sum, p) => (p.teamId === teamId ? sum + p.rotationMinutes : sum),
    0
  );
}

/**
 * Applies one or more minutes targets for a team. Each player is clamped to
 * 0-42 and the team total is capped at 240: decreases run first so they free
 * room for increases, then each increase takes only the room that is left.
 * Returns null when nothing changes.
 */
export function applyMinutesChanges(
  players: readonly Player[],
  teamId: string,
  targets: Record<string, number>
): Player[] | null {
  let total = teamRotationTotal(players, teamId);
  const nextById = new Map<string, number>();

  for (const p of players) {
    if (p.teamId !== teamId || !(p.id in targets)) continue;
    const next = clampRotationMinutes(targets[p.id]);
    if (next < p.rotationMinutes) {
      nextById.set(p.id, next);
      total -= p.rotationMinutes - next;
    }
  }
  for (const p of players) {
    if (p.teamId !== teamId || !(p.id in targets)) continue;
    const next = clampRotationMinutes(targets[p.id]);
    if (next <= p.rotationMinutes) continue;
    const room = Math.max(0, GAME_TEAM_MINUTES - total);
    const delta = Math.min(next - p.rotationMinutes, room);
    if (delta > 0) {
      nextById.set(p.id, p.rotationMinutes + delta);
      total += delta;
    }
  }

  if (nextById.size === 0) return null;
  return players.map((p) => {
    const next = nextById.get(p.id);
    return next === undefined ? p : { ...p, rotationMinutes: next };
  });
}

/**
 * Applies one player's minutes target. This is all-or-nothing: returns null
 * on a no-op, or when the increase would push the team over 240 minutes.
 */
export function applyMinutesChange(
  players: readonly Player[],
  teamId: string,
  playerId: string,
  minutes: number
): Player[] | null {
  const player = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!player) return null;
  const next = clampRotationMinutes(minutes);
  if (next === player.rotationMinutes) return null;
  if (next > player.rotationMinutes) {
    const room = GAME_TEAM_MINUTES - teamRotationTotal(players, teamId);
    if (next - player.rotationMinutes > room) return null;
  }
  return players.map((p) =>
    p.id === playerId ? { ...p, rotationMinutes: next } : p
  );
}
