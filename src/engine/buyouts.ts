import { ActionResult, MIN_ROSTER_SIZE } from './gmActions';
import { sanitizeTradeBlock } from './tradeBlock';
import { isTwoWayPlayer } from './twoWayRules';
import type { Player, PlayerContract, Team } from './types';

/**
 * Contract buyouts: the team releases a player under contract and pays him a
 * reduced share of the remaining salary as dead money (spread over the same
 * years). The player becomes a free agent and cannot re-sign with the team that
 * bought him out for the rest of that season.
 */
export const BUYOUT_RATE = 0.75;

/** Dead-money amount for one year of a bought-out contract. */
export function buyoutDeadMoneyFor(contract: PlayerContract): number {
  return Math.round(contract.annualSalary * BUYOUT_RATE);
}

/** Drops every buyout block (called when a new league year starts). */
export function clearBuyoutBlocks(players: Player[]): Player[] {
  if (!players.some((p) => p.buyoutBlock)) return players;
  return players.map((p) => {
    if (!p.buyoutBlock) return p;
    const next = { ...p };
    delete next.buyoutBlock;
    return next;
  });
}

/**
 * Buys out a player's contract: the remaining salary stays on the team's cap
 * as dead money at BUYOUT_RATE of the original amount, the player is released
 * to free agency (with an empty contract, like an expiring or waived player),
 * and he cannot re-sign with this team for the rest of the season.
 */
export function buyoutPlayer(
  teams: Team[],
  players: Player[],
  teamId: string,
  playerId: string,
  seasonYear: number
): ActionResult<{ teams: Team[]; players: Player[] }> {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'Team not found.' };

  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) return { ok: false, error: 'Player is not on that roster.' };
  if (target.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be bought out.' };
  }
  // The roster minimum counts standard players only; releasing a two-way
  // player never changes that count.
  if (!isTwoWayPlayer(target)) {
    const standardCount = players.filter(
      (p) => p.teamId === teamId && !isTwoWayPlayer(p)
    ).length;
    if (standardCount <= MIN_ROSTER_SIZE) {
      return {
        ok: false,
        error: `Must keep at least ${MIN_ROSTER_SIZE} players on the active roster.`,
      };
    }
  }
  const contract = target.contract;
  if (contract.yearsRemaining <= 0) {
    return { ok: false, error: 'Player has no contract to buy out.' };
  }

  const updatedPlayers = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId: null,
          rotationMinutes: 0,
          fatigue: 0,
          onWaivers: false,
          buyoutBlock: { teamId, seasonYear },
          contract: {
            annualSalary: 0,
            yearsRemaining: 0,
            playerOption: false,
          },
        }
      : p
  );

  const updatedTeams = teams.map((t) => {
    if (t.id !== teamId) return t;
    const filteredStarters = t.startingLineupIds.filter((id) => id !== playerId);
    if (filteredStarters.length < 5) {
      const replacement = updatedPlayers
        .filter((p) => p.teamId === teamId && !filteredStarters.includes(p.id))
        .sort((a, b) => b.ratings.overall - a.ratings.overall)[0];
      if (replacement) filteredStarters.push(replacement.id);
    }
    // Mirror waivePlayer's dead-money convention, discounted by BUYOUT_RATE.
    const deadMoney = (t.deadMoney ?? []).filter((d) => d.playerId !== playerId);
    if (contract.over36) {
      const chargedYears = Math.max(0, contract.yearsRemaining - contract.over36.zeroYears);
      if (chargedYears > 0 && contract.over36.capHit > 0) {
        deadMoney.push({
          playerId: target.id,
          annualSalary: Math.round(contract.over36.capHit * BUYOUT_RATE),
          yearsRemaining: chargedYears,
        });
      }
    } else if (contract.annualSalary > 0) {
      deadMoney.push({
        playerId: target.id,
        annualSalary: buyoutDeadMoneyFor(contract),
        yearsRemaining: Math.max(1, contract.yearsRemaining),
      });
    }
    return {
      ...t,
      startingLineupIds: filteredStarters,
      ...(deadMoney.length > 0 || t.deadMoney ? { deadMoney } : {}),
    };
  });

  return {
    ok: true,
    data: {
      teams: sanitizeTradeBlock(updatedTeams, updatedPlayers),
      players: updatedPlayers,
    },
  };
}
