import {
  ActionResult,
  MIN_SALARY,
  buildContract,
  capScaleFor,
  getYearsInLeague,
  isBlockedFromTeam,
} from './gmActions';
import { refusesContract } from './morale';
import { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS } from './twoWayRules';
import { addRotationMinutes } from './rotation';
import type { Player, Team } from './types';

export { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS };

/**
 * Two-way contracts: a low-cost, one-year development deal for a young player.
 * The signed model here is intentionally simple:
 *  - up to 2 two-way players per team;
 *  - only free agents aged 24 or younger with 2 or fewer years in the league;
 *  - the player does NOT count toward the 15-man roster limit (two-way slots
 *    are separate), but his salary counts against the cap like any other deal;
 *  - a two-way player cannot play in playoff games (regular season is normal).
 */
/** Two-way salary as a share of the non-veteran minimum salary. */
export const TWO_WAY_SALARY_RATIO = 0.5;

/** Annual salary of a two-way deal at this cap: half the minimum, cap-scaled. */
export function twoWaySalaryFor(salaryCap: number): number {
  const base = MIN_SALARY * capScaleFor(salaryCap) * TWO_WAY_SALARY_RATIO;
  return Math.max(0, Math.round(base / 10_000) * 10_000);
}

/** Eligible for a two-way deal: a free agent 24 or younger with at most 2 years pro. */
export function isTwoWayEligible(player: Player): boolean {
  // getYearsInLeague keeps the legacy-save fallback (age - 21) in step with
  // the rest of the contract rules when yearsPro is missing.
  return player.age <= 24 && getYearsInLeague(player) <= 2;
}

/** Two-way players currently on a team's roster. */
export function countTwoWayPlayers(teamId: string, players: Player[]): number {
  let count = 0;
  for (const p of players) {
    if (p.teamId === teamId && isTwoWayPlayer(p)) count += 1;
  }
  return count;
}

/** Two-way players are not eligible to play in the playoffs. */
export function isPlayoffEligible(player: Player): boolean {
  return !isTwoWayPlayer(player);
}

/**
 * Signs a free agent to a one-year two-way contract. Validates the team, the
 * player's free-agent status, two-way eligibility, the two-way slot limit, the
 * normal roster limit, and the same-season buyout block. Pure: returns new
 * player and team arrays.
 */
export function signTwoWayContract(
  teams: Team[],
  players: Player[],
  teamId: string,
  playerId: string,
  seasonYear: number,
  salaryCap: number
): ActionResult<{ teams: Team[]; players: Player[] }> {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'Team not found.' };

  const target = players.find((p) => p.id === playerId);
  if (!target) return { ok: false, error: 'Player not found.' };
  if (target.teamId !== null) {
    return { ok: false, error: 'Player is already on a roster.' };
  }
  if (target.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be signed yet.' };
  }
  if (target.injury && target.injury.daysRemaining > 0) {
    return { ok: false, error: 'Injured players cannot be signed until they recover.' };
  }
  if (isBlockedFromTeam(target, teamId, seasonYear)) {
    return { ok: false, error: 'You cannot re-sign a player you bought out this season.' };
  }
  if (refusesContract(target)) {
    return { ok: false, error: 'He refuses to sign because his morale is too low.' };
  }
  if (!isTwoWayEligible(target)) {
    return {
      ok: false,
      error: 'Two-way deals are for players aged 24 or younger with 2 or fewer years in the league.',
    };
  }
  if (countTwoWayPlayers(teamId, players) >= MAX_TWO_WAY_PLAYERS) {
    return { ok: false, error: `Two-way slots full (${MAX_TWO_WAY_PLAYERS} max).` };
  }
  const salary = twoWaySalaryFor(salaryCap);
  const updatedPlayers = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId,
          rotationMinutes: addRotationMinutes(players, teamId, 8),
          fatigue: 0,
          contract: {
            ...buildContract(p.age, salary, 1),
            twoWay: true,
            signedThisOffseason: true,
          },
        }
      : p
  );
  return { ok: true, data: { teams, players: updatedPlayers } };
}
