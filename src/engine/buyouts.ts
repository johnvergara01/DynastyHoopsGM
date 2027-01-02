import { ActionResult, MIN_ROSTER_SIZE } from './gmActions';
import { sanitizeTradeBlock } from './tradeBlock';
import { repairStartingLineup } from './rotation';
import { isTwoWayPlayer } from './twoWayRules';
import type { Player, PlayerContract, Team } from './types';

/**
 * Contract buyouts: the team releases a player under contract and pays him a
 * reduced share of the remaining salary as dead money (spread over the same
 * years). The player becomes a free agent and cannot re-sign with the team that
 * bought him out for the rest of that season.
 */
export const BUYOUT_RATE = 0.75;

export interface BuyoutDeadMoneyTerms {
  annualSalary: number;
  yearsRemaining: number;
  salaryByYear?: number[];
}

/**
 * Dead-money terms the team takes on if it buys out this contract: the first
 * charged year's amount, the number of charged years, and (for a scheduled
 * contract) each year's amount. Mirrors the logic in buyoutPlayer.
 */
export function buyoutDeadMoneyTerms(contract: PlayerContract): BuyoutDeadMoneyTerms | null {
  if (contract.yearsRemaining <= 0) return null;
  if (contract.over36) {
    const chargedYears = Math.max(0, contract.yearsRemaining - contract.over36.zeroYears);
    if (chargedYears <= 0 || contract.over36.capHit <= 0) return null;
    return {
      annualSalary: Math.round(contract.over36.capHit * BUYOUT_RATE),
      yearsRemaining: chargedYears,
    };
  }
  const fullSchedule = Array.from(
    { length: Math.max(1, contract.yearsRemaining) },
    (_, i) => contract.salaryByYear?.[i] ?? contract.annualSalary
  );
  if (!fullSchedule.some((salary) => salary > 0)) return null;
  const schedule = fullSchedule.map((salary) => Math.round(salary * BUYOUT_RATE));
  return {
    annualSalary: schedule[0],
    yearsRemaining: schedule.length,
    ...(contract.salaryByYear && schedule.length > 1 ? { salaryByYear: schedule } : {}),
  };
}

/** Dead-money amount for the first charged year of a bought-out contract. */
export function buyoutDeadMoneyFor(contract: PlayerContract): number {
  return buyoutDeadMoneyTerms(contract)?.annualSalary ?? 0;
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
  seasonYear: number,
  /** Offseason: teams may go below the minimum roster size and fill later. */
  isOffseason = false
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
  if (!isOffseason && !isTwoWayPlayer(target)) {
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
    // Mirror waivePlayer's dead-money convention, discounted by BUYOUT_RATE.
    const deadMoney = (t.deadMoney ?? []).filter((d) => d.playerId !== playerId);
    const terms = buyoutDeadMoneyTerms(contract);
    if (terms) deadMoney.push({ playerId: target.id, ...terms });
    return repairStartingLineup(
      {
        ...t,
        ...(deadMoney.length > 0 || t.deadMoney ? { deadMoney } : {}),
      },
      updatedPlayers
    );
  });

  return {
    ok: true,
    data: {
      teams: sanitizeTradeBlock(updatedTeams, updatedPlayers),
      players: updatedPlayers,
    },
  };
}
