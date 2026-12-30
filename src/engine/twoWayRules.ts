/**
 * Core two-way roster rules, kept in a dependency-free module so every engine
 * file can share them without import cycles.
 *
 * Two-way players do NOT count toward the 15-man roster limit. A team can
 * carry up to MAX_TWO_WAY_PLAYERS two-way players on top of its 15-man roster.
 * Their small salary still counts against the salary cap, and they can play
 * in regular-season games (not playoffs).
 */
import type { Player } from './types';

/** Most two-way players a team can carry on top of its 15-man roster. */
export const MAX_TWO_WAY_PLAYERS = 2;

/** True when the player's contract is a two-way deal. */
export function isTwoWayPlayer(player: Player): boolean {
  return player.contract.twoWay === true;
}

/** Rostered players who count toward the 15-man roster limit (excludes two-way). */
export function standardRosterPlayers(players: Player[], teamId: string): Player[] {
  return players.filter((p) => p.teamId === teamId && !isTwoWayPlayer(p));
}

/** Count of rostered players who count toward the 15-man roster limit. */
export function standardRosterCount(players: Player[], teamId: string): number {
  let count = 0;
  for (const p of players) {
    if (p.teamId === teamId && !isTwoWayPlayer(p)) count += 1;
  }
  return count;
}
