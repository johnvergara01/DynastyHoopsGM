/**
 * Roster actions (sign, waive, minutes, starters) and contract extensions.
 * Cap and contract rules live in contracts.ts; trade logic lives in
 * tradeValue.ts, tradeRules.ts and tradePackages.ts. All are re-exported here.
 */

import {
  ActionResult,
  MAX_EXTENSION_TOTAL_YEARS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  buildContract,
  buildContractFromSchedule,
  capScaleFor,
  estimateFreeAgentSalary,
  firstApronLine,
  firstYearCapHit,
  getCareerHorizonYears,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getTeamPayroll,
  isBlockedFromTeam,
  maxSalaryFor,
  midLevelExceptionAmount,
  minimumSalaryError,
  minimumSalaryFor,
  secondApronLine
} from './contracts';
import { Player, Team } from './types';
import { refusesContract } from './morale';
import { motivationWantsOutReason } from './motivation';
import { ntcAdjustedSalary } from './noTradeClause';
import { isTwoWayPlayer } from './twoWayRules';
import { sanitizeTradeBlock } from './tradeBlock';
import { addRotationMinutes, repairStartingLineup } from './rotation';

export * from './contracts';
export * from './tradeValue';
export * from './tradePackages';
export * from './tradeRules';

export function signFreeAgent(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[],
  salaryCap: number,
  years = 2,
  useMidLevelException = false,
  /** Optional salary override (e.g. to beat a rival free-agency offer). */
  offerSalary?: number,
  /** Current league year, for the same-season buyout block check. */
  seasonYear?: number,
  /** Stamp a no-trade clause on the new deal (caller pays the premium). */
  noTrade = false,
  /** Offseason: teams may carry more than the 15-man roster limit until the season starts. */
  isOffseason = false
): ActionResult<{ players: Player[]; teams: Team[] }> {
  if (!Number.isFinite(years) || (offerSalary !== undefined && !Number.isFinite(offerSalary))) {
    return { ok: false, error: 'Enter a valid salary and contract length.' };
  }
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

  const teamRoster = players.filter((p) => p.teamId === teamId);
  // Two-way players do not count toward the roster limit. Teams may carry up
  // to 20 standard players in the offseason, then 15 during the season.
  const rosterLimit = isOffseason ? OFFSEASON_MAX_ROSTER_SIZE : MAX_ROSTER_SIZE;
  if (teamRoster.filter((p) => !isTwoWayPlayer(p)).length >= rosterLimit) {
    return {
      ok: false,
      error: `Roster full (${rosterLimit} max). Waive a player first.`,
    };
  }

  // Any 1-4 year deal can be signed; the ask rises away from his preferred length.
  const contractYears = Math.max(1, Math.min(4, Math.round(years)));
  const contractSalary =
    offerSalary !== undefined && offerSalary > 0
      ? Math.round(offerSalary)
      : estimateFreeAgentSalary(target, capScaleFor(salaryCap));
  if (contractSalary < minimumSalaryFor(target)) {
    return { ok: false, error: minimumSalaryError(target) };
  }
  if (contractSalary > maxSalaryFor(salaryCap)) {
    return {
      ok: false,
      error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(salaryCap) / 1_000_000).toFixed(1)}M).`,
    };
  }
  // Over-36 deals count part of the salary up front; the cap checks use the
  // first-season charge, not the flat annual salary.
  const capCharge = firstYearCapHit(target.age, contractSalary, contractYears);
  const currentPayroll = getTeamPayroll(teamId, players, teams);
  // A contract at the player's own minimum ($1M, or $2.1M for a veteran) is a
  // minimum deal and fits without cap room or an exception.
  const canUseMin = capCharge <= minimumSalaryFor(target);
  const fitsUnderApron =
    canUseMin || currentPayroll + capCharge <= firstApronLine(salaryCap);

  const signingTeam = teams.find((t) => t.id === teamId);
  let usedException: 'mle' | 'tpe' | null = null;
  // Second apron: a team over 130% of the cap can only sign minimum deals.
  if (!fitsUnderApron && currentPayroll > secondApronLine(salaryCap)) {
    return {
      ok: false,
      error: `Second apron: payroll over $${(secondApronLine(salaryCap) / 1e6).toFixed(0)}M can only sign minimum deals.`,
    };
  }
  if (!fitsUnderApron) {
    const tpe = signingTeam?.tradeExceptionAmount ?? 0;
    const mle = midLevelExceptionAmount(salaryCap);
    // A requested mid-level exception is honoured first; otherwise a traded
    // player exception that covers the cap charge is used.
    if (
      useMidLevelException &&
      signingTeam &&
      !signingTeam.usedMidLevelException &&
      capCharge <= mle
    ) {
      usedException = 'mle';
    } else if (tpe > 0 && capCharge <= tpe) {
      usedException = 'tpe';
    } else if (useMidLevelException && signingTeam?.usedMidLevelException) {
      return {
        ok: false,
        error: 'Mid-level exception already used this season.',
      };
    } else if (useMidLevelException && capCharge > mle) {
      return {
        ok: false,
        error: `Player salary exceeds the mid-level exception (~$${(mle / 1e6).toFixed(1)}M).`,
      };
    } else {
      return {
        ok: false,
        error: 'Insufficient cap space for this signing.',
      };
    }
  }

  const updated = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId,
          rotationMinutes: addRotationMinutes(players, teamId, 8),
          contract: {
            ...buildContract(target.age, contractSalary, contractYears),
            ...(noTrade ? { noTrade: true } : {}),
            signedThisOffseason: true,
          },
        }
      : p
  );

  const updatedTeams =
    usedException === 'mle'
      ? teams.map((t) =>
          t.id === teamId ? { ...t, usedMidLevelException: true } : t
        )
      : usedException === 'tpe'
        ? teams.map((t) =>
            t.id === teamId
              ? {
                  ...t,
                  tradeExceptionAmount: Math.max(
                    0,
                    (t.tradeExceptionAmount ?? capCharge) - capCharge
                  ),
                }
              : t
          )
        : teams;

  return { ok: true, data: { players: updated, teams: updatedTeams } };
}

export function waivePlayer(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[],
  /** Offseason: teams may go below the minimum roster size and fill later. */
  isOffseason = false
): ActionResult<{ players: Player[]; teams: Team[] }> {
  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) {
    return { ok: false, error: 'Player is not on your roster.' };
  }
  // The roster minimum counts standard players only; waiving a two-way player
  // never changes that count.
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

  // The waived contract stays on the team's cap as dead money until it expires
  // or another team claims the player off waivers (see waivers.ts).
  const updatedPlayers = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId: null,
          rotationMinutes: 0,
          onWaivers: true,
        }
      : p
  );

  const updatedTeams = teams.map((t) => {
    if (t.id !== teamId) return t;
    const deadMoney = (t.deadMoney ?? []).filter((d) => d.playerId !== playerId);
    const contract = target.contract;
    if (contract.over36) {
      // Only the seasons that still carry a cap hit become dead money.
      const chargedYears = Math.max(0, contract.yearsRemaining - contract.over36.zeroYears);
      if (chargedYears > 0 && contract.over36.capHit > 0) {
        deadMoney.push({
          playerId: target.id,
          annualSalary: contract.over36.capHit,
          yearsRemaining: chargedYears,
        });
      }
    } else if (contract.yearsRemaining > 0) {
      const schedule = Array.from(
        { length: contract.yearsRemaining },
        (_, i) => contract.salaryByYear?.[i] ?? contract.annualSalary
      );
      if (schedule.some((salary) => salary > 0)) {
        deadMoney.push({
          playerId: target.id,
          annualSalary: schedule[0],
          yearsRemaining: schedule.length,
          ...(contract.salaryByYear && schedule.length > 1 ? { salaryByYear: schedule } : {}),
        });
      }
    }
    return repairStartingLineup(
      {
        ...t,
        ...(t.tradeBlockIds?.includes(playerId)
          ? { tradeBlockIds: t.tradeBlockIds.filter((id) => id !== playerId) }
          : {}),
        ...(deadMoney.length > 0 || t.deadMoney ? { deadMoney } : {}),
      },
      updatedPlayers
    );
  });

  return {
    ok: true,
    data: { players: updatedPlayers, teams: sanitizeTradeBlock(updatedTeams, updatedPlayers) },
  };
}

export function updatePlayerMinutes(
  playerId: string,
  minutes: number,
  players: Player[]
): Player[] {
  const clamped = Math.max(0, Math.min(42, Math.round(minutes)));
  return players.map((p) =>
    p.id === playerId ? { ...p, rotationMinutes: clamped } : p
  );
}

export function toggleStarter(
  playerId: string,
  teamId: string,
  teams: Team[]
): ActionResult<Team[]> {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'Team not found.' };

  const isStarter = team.startingLineupIds.includes(playerId);
  if (!isStarter && team.startingLineupIds.length >= 5) {
    return {
      ok: false,
      error: 'Starting lineup already has 5 players. Remove a starter first.',
    };
  }

  const updatedTeams = teams.map((t) => {
    if (t.id !== teamId) return t;
    const nextStarters = isStarter
      ? t.startingLineupIds.filter((id) => id !== playerId)
      : [...t.startingLineupIds, playerId];
    return { ...t, startingLineupIds: nextStarters };
  });

  return { ok: true, data: updatedTeams };
}

/**
 * Most years an extension can add to the player's current contract: the 5-year
 * extension limit or his current career horizon, whichever is smaller, minus
 * the years already on the deal. No fixed age cutoff applies: a 37-year-old
 * who intends to keep playing into his 40s can extend; a player who intends to
 * stop when this deal ends gets 0.
 */
export function getExtensionMaxYearsToAdd(player: Player): number {
  const seasonsLeft = getCareerHorizonYears(player);
  const maxTotalYears = Math.min(MAX_EXTENSION_TOTAL_YEARS, seasonsLeft);
  return Math.max(0, maxTotalYears - player.contract.yearsRemaining);
}

/**
 * Annual salary a player wants for an extension that adds `yearsToAdd` years:
 * the asking price for that length (higher away from his preferred length)
 * with the 5% hometown extension discount, floored at his minimum salary.
 */
export function getExtensionAsk(player: Player, capScale = 1, yearsToAdd?: number): number {
  const pref = getContractLengthPreference(player);
  const added =
    yearsToAdd === undefined
      ? Math.max(1, Math.min(pref.preferredYears, Math.max(1, getExtensionMaxYearsToAdd(player))))
      : Math.max(1, Math.round(yearsToAdd));
  const ask = getContractAsk(player, capScale, added);
  return Math.max(minimumSalaryFor(player), Math.round((ask * 0.95) / 100_000) * 100_000);
}

/** The default extension: his preferred years added, at the discounted asking price. */
export function getExtensionOffer(player: Player, capScale = 1): {
  annualSalary: number;
  yearsToAdd: number;
  newTotalYears: number;
} {
  const pref = getContractLengthPreference(player);
  const maxAdded = getExtensionMaxYearsToAdd(player);
  const yearsToAdd = Math.min(pref.preferredYears, maxAdded);
  const newTotalYears = player.contract.yearsRemaining + yearsToAdd;
  const annualSalary = getExtensionAsk(
    player,
    capScale,
    yearsToAdd > 0 ? yearsToAdd : pref.preferredYears
  );
  return { annualSalary, yearsToAdd, newTotalYears };
}

export interface ExtensionTerms {
  /** Years added to the current contract (1 .. getExtensionMaxYearsToAdd(player)) */
  years: number;
  /** Offered annual salary for the new contract */
  salary: number;
  /** Ask for a no-trade clause (adds the NTC salary premium to the ask) */
  noTrade?: boolean;
}

/**
 * Extends a player's contract on the user's roster (eligible when yearsRemaining <= 2).
 * Pass `terms` to negotiate the added years and salary: the player accepts when
 * the offered salary is at least his extension ask for those years. Without
 * `terms` he signs his preferred extension at the asking price.
 */
export function extendPlayerContract(
  playerId: string,
  teamId: string,
  players: Player[],
  salaryCap: number,
  teams?: Team[],
  terms?: ExtensionTerms
): ActionResult<Player[]> {
  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) {
    return { ok: false, error: 'Player is not on your roster.' };
  }
  if (target.contract.yearsRemaining > 2) {
    return {
      ok: false,
      error: 'Only players with 2 or fewer years remaining are extension-eligible.',
    };
  }
  if (refusesContract(target)) {
    return { ok: false, error: 'He refuses to re-sign because his morale is too low.' };
  }
  const wantsOut = motivationWantsOutReason(target, teams?.find((t) => t.id === teamId));
  if (wantsOut) {
    return { ok: false, error: `He will not re-sign: ${wantsOut}.` };
  }

  const capScale = capScaleFor(salaryCap);
  const maxAdded = getExtensionMaxYearsToAdd(target);
  if (maxAdded <= 0) {
    return {
      ok: false,
      error: 'Player does not plan to play beyond his current contract.',
    };
  }
  const pref = getContractLengthPreference(target);
  const added = terms ? Math.round(terms.years) : Math.min(pref.preferredYears, maxAdded);
  if (!Number.isFinite(added) || added < 1 || added > maxAdded) {
    return {
      ok: false,
      error: `Extensions can add 1 to ${maxAdded} year${maxAdded === 1 ? '' : 's'}.`,
    };
  }
  // A no-trade clause costs the player security, so he asks for a premium.
  const wantsNTC = Boolean(terms?.noTrade);
  const baseAsk = getExtensionAsk(target, capScale, added);
  const requiredSalary = Math.min(
    maxSalaryFor(salaryCap),
    wantsNTC ? ntcAdjustedSalary(baseAsk) : baseAsk
  );
  let annualSalary = requiredSalary;
  if (terms) {
    const offered = Math.round(terms.salary / 100_000) * 100_000;
    if (!Number.isFinite(offered) || offered < minimumSalaryFor(target)) {
      return { ok: false, error: minimumSalaryError(target) };
    }
    if (offered > maxSalaryFor(salaryCap)) {
      return {
        ok: false,
        error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(salaryCap) / 1_000_000).toFixed(1)}M).`,
      };
    }
    if (offered < requiredSalary) {
      return {
        ok: false,
        error: `Offer rejected. He wants at least $${(requiredSalary / 1_000_000).toFixed(1)}M/yr for ${added} more year${added === 1 ? '' : 's'}.`,
      };
    }
    annualSalary = offered;
  }
  // Keep the current contract's price for its remaining years and start the
  // extension salary after them. Each season has its own exact amount.
  const oldSalaries = Array.from(
    { length: target.contract.yearsRemaining },
    (_, i) => target.contract.salaryByYear?.[i] ?? target.contract.annualSalary
  );
  const salaryByYear = [
    ...oldSalaries,
    ...Array.from({ length: added }, () => annualSalary),
  ];
  const newContract = {
    ...buildContractFromSchedule(
      target.age,
      salaryByYear,
      target.contract.playerOption,
      Boolean(target.contract.teamOption)
    ),
    ...(wantsNTC ? { noTrade: true } : {}),
  };
  const currentPayroll = getTeamPayroll(teamId, players, teams);
  const extensionCapCharge = Math.max(annualSalary, getContractCapHit(newContract));
  const projectedPayroll =
    currentPayroll - getContractCapHit(target.contract) + extensionCapCharge;

  // Bird-rights style extension allows up to 130% of cap (or a minimum salary)
  if (annualSalary > minimumSalaryFor(target) && projectedPayroll > secondApronLine(salaryCap)) {
    return {
      ok: false,
      error: 'Extension exceeds the second apron (130% of salary cap).',
    };
  }

  const updated = players.map((p) =>
    p.id === playerId ? { ...p, contract: newContract } : p
  );

  return { ok: true, data: updated };
}
