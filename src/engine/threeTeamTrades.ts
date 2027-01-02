import { isHumanTeam } from './teamControl';
import { ntcVetoedPlayers } from './noTradeClause';
import {
  buildTradeContext,
  draftPickTradeValueForTeam,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  getContractCapHit,
  getTeamPayroll,
  MAX_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  MIN_ROSTER_SIZE,
  pickKey,
  playerTradeValue,
  playerTradeValueForTeam,
  secondApronLine,
  validateProtectionRules,
  validateSwapRules,
  violatesStepienRule,
  type ActionResult,
  type TradeAcceptance,
  type TradeContext,
} from './gmActions';
import type { DraftPickMarket, FutureDraftPick, PickProtection, Player, Team } from './types';
import { pickStateKey } from './pickStateKey';
import { sanitizeTradeBlock } from './tradeBlock';
import { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS } from './twoWayRules';
import { clampTeamRotationMinutes, repairStartingLineup } from './rotation';

const CAP = 140_000_000;

// ---------------------------------------------------------------------------
// Three-team trades
// ---------------------------------------------------------------------------

/** One directed asset flow between two of the three teams in a three-team trade. */
export interface ThreeTeamLeg {
  fromTeamId: string;
  toTeamId: string;
  playerIds: string[];
  pickIds: string[];
}

/** A three-team trade: three teams and the directed asset moves between them. */
export interface ThreeTeamTradeInput {
  teamIds: [string, string, string];
  legs: ThreeTeamLeg[];
  pickProtections?: Record<string, PickProtection>;
  pickSwaps?: Record<string, string>;
}

interface ThreeTeamFlows {
  outPlayers: Map<string, string[]>;
  inPlayers: Map<string, string[]>;
  outPicks: Map<string, string[]>;
  inPicks: Map<string, string[]>;
}

/** Flattens the directed legs into per-team incoming and outgoing asset lists. */
function collectThreeTeamFlows(teamIds: string[], legs: ThreeTeamLeg[]): ThreeTeamFlows {
  const flows: ThreeTeamFlows = {
    outPlayers: new Map(teamIds.map((id) => [id, []])),
    inPlayers: new Map(teamIds.map((id) => [id, []])),
    outPicks: new Map(teamIds.map((id) => [id, []])),
    inPicks: new Map(teamIds.map((id) => [id, []])),
  };
  for (const leg of legs) {
    if (!flows.outPlayers.has(leg.fromTeamId) || !flows.outPlayers.has(leg.toTeamId)) continue;
    if (leg.fromTeamId === leg.toTeamId) continue;
    flows.outPlayers.get(leg.fromTeamId)!.push(...leg.playerIds);
    flows.inPlayers.get(leg.toTeamId)!.push(...leg.playerIds);
    flows.outPicks.get(leg.fromTeamId)!.push(...leg.pickIds);
    flows.inPicks.get(leg.toTeamId)!.push(...leg.pickIds);
  }
  return flows;
}

/**
 * Hard rules for a three-team trade. Mirrors validateTrade (asset ownership,
 * duplicates, roster limits, salary matching / aprons / absorption, the
 * Stepien rule, pick protections and pick swaps), applied per team across all
 * of its legs. Returns an error message, or null when the deal is legal.
 */
export function validateThreeTeamTrade(
  input: ThreeTeamTradeInput,
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  salaryCap = CAP,
  /** Draft in progress: picks in that draft cannot add protections or swap rights. */
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and carry up to 20 players. */
  isOffseason = false,
  /** First draft year the Stepien rule checks (see `stepienStartYear`). */
  stepienFromYear?: number
): string | null {
  const teamIds = input.teamIds;
  if (new Set(teamIds).size !== 3) return 'A three-team trade needs three different teams.';
  for (const id of teamIds) {
    if (!teams.some((t) => t.id === id)) {
      return 'One of the teams in the trade was not found.';
    }
  }
  for (const leg of input.legs) {
    if (!teamIds.includes(leg.fromTeamId) || !teamIds.includes(leg.toTeamId)) {
      return 'Every leg of a three-team trade must be between two of the three teams.';
    }
    if (leg.fromTeamId === leg.toTeamId) {
      return 'A team cannot send assets to itself.';
    }
  }
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const teamLabel = (teamId: string) => {
    const t = teamById.get(teamId);
    return t ? `${t.city} ${t.name}` : teamId;
  };
  const flows = collectThreeTeamFlows(teamIds, input.legs);
  const pickSwaps = input.pickSwaps ?? {};
  const pickProtections = input.pickProtections ?? {};
  if (lockedPickRightsSeasonYear !== undefined) {
    const rightIds = [...Object.keys(pickProtections), ...Object.keys(pickSwaps)];
    if (
      rightIds.some(
        (id) => futurePicks.find((fp) => fp.id === id)?.seasonYear === lockedPickRightsSeasonYear
      )
    ) {
      return 'Protections and swap rights cannot be added to picks in the current draft.';
    }
  }

  // One pass over the player pool collects each team's roster ids/count, cap
  // hits (for salary matching) and payroll before the trade.
  const teamIdSet = new Set(teamIds);
  const rosterIdsByTeam = new Map(teamIds.map((id) => [id, new Set<string>()]));
  // Roster counts cover standard players only; two-way deals are separate.
  const rosterCountByTeam = new Map(teamIds.map((id) => [id, 0]));
  const twoWayCountByTeam = new Map(teamIds.map((id) => [id, 0]));
  const twoWayIds = new Set<string>();
  const payrollBeforeByTeam = new Map(teamIds.map((id) => [id, 0]));
  const capHitById = new Map<string, number>();
  for (const p of players) {
    if (!p.teamId || !teamIdSet.has(p.teamId)) continue;
    rosterIdsByTeam.get(p.teamId)!.add(p.id);
    if (isTwoWayPlayer(p)) {
      twoWayIds.add(p.id);
      twoWayCountByTeam.set(p.teamId, (twoWayCountByTeam.get(p.teamId) ?? 0) + 1);
    } else rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    const hit = getContractCapHit(p.contract);
    payrollBeforeByTeam.set(p.teamId, (payrollBeforeByTeam.get(p.teamId) ?? 0) + hit);
    capHitById.set(p.id, hit);
  }
  for (const id of teamIds) {
    const dead = (teamById.get(id)?.deadMoney ?? []).reduce(
      (sum, d) => sum + d.annualSalary,
      0
    );
    if (dead > 0) payrollBeforeByTeam.set(id, (payrollBeforeByTeam.get(id) ?? 0) + dead);
  }

  // Every asset may move only once.
  const allOutPlayers = teamIds.flatMap((id) => flows.outPlayers.get(id) ?? []);
  const allOutPicks = teamIds.flatMap((id) => flows.outPicks.get(id) ?? []);
  if (new Set(allOutPlayers).size !== allOutPlayers.length) return 'Duplicate assets in trade.';
  if (new Set(allOutPicks).size !== allOutPicks.length) return 'Duplicate assets in trade.';

  // Each team must send and receive at least one asset (player, pick or swap right).
  const swapGrantors = new Set<string>();
  const swapHolders = new Set<string>();
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) continue;
    if (fp.swap) {
      // Existing swap right: the current holder is the team giving it up.
      if (fp.swap.holderTeamId !== holderId) {
        swapGrantors.add(fp.swap.holderTeamId);
        swapHolders.add(holderId);
      }
    } else if (fp.ownerTeamId !== holderId) {
      swapGrantors.add(fp.ownerTeamId);
      swapHolders.add(holderId);
    }
  }
  for (const id of teamIds) {
    const sends =
      (flows.outPlayers.get(id)?.length ?? 0) +
      (flows.outPicks.get(id)?.length ?? 0) +
      (swapGrantors.has(id) ? 1 : 0);
    const receives =
      (flows.inPlayers.get(id)?.length ?? 0) +
      (flows.inPicks.get(id)?.length ?? 0) +
      (swapHolders.has(id) ? 1 : 0);
    if (sends === 0 || receives === 0) {
      return 'Each team in a three-team trade must send and receive at least one asset.';
    }
  }

  // Ownership of every outgoing player and pick.
  const ownedPickIdsByTeam = new Map(teamIds.map((id) => [id, new Set<string>()]));
  for (const fp of futurePicks) {
    ownedPickIdsByTeam.get(fp.ownerTeamId)?.add(fp.id);
  }
  for (const id of teamIds) {
    const rosterIds = rosterIdsByTeam.get(id)!;
    if (!(flows.outPlayers.get(id) ?? []).every((pid) => rosterIds.has(pid))) {
      return 'One or more players are not on the expected roster.';
    }
    const ownedPickIds = ownedPickIdsByTeam.get(id)!;
    if (!(flows.outPicks.get(id) ?? []).every((pid) => ownedPickIds.has(pid))) {
      return 'One or more draft picks are not owned by the sending team.';
    }
  }

  // No-trade clauses: each leg's destination must pass the player's consent
  // check, same as a two-team deal.
  for (const leg of input.legs) {
    const veto = ntcVetoedPlayers(leg.fromTeamId, leg.toTeamId, leg.playerIds, teams, players);
    if (veto.length > 0) return veto[0].consent.reason;
  }

  // Pick protections and pick swaps use the same rules as a two-team deal.
  const encumbered = encumberedPickKeys(futurePicks);
  const protectionError = validateProtectionRules(
    teamIds.flatMap((id) =>
      (flows.outPicks.get(id) ?? []).map((pickId) => ({ pickId, senderId: id }))
    ),
    pickProtections,
    futurePicks,
    encumbered,
    pickSwaps
  );
  if (protectionError) return protectionError;
  const swapError = validateSwapRules(
    teamIds,
    allOutPicks,
    pickSwaps,
    futurePicks,
    encumbered,
    pickProtections
  );
  if (swapError) return swapError;

  // Roster sizes: a trade may move a team back toward the limits, not past them
  // (offseason limit 20 standard players; season limit 15 and minimum 8).
  for (const id of teamIds) {
    const rosterCount = rosterCountByTeam.get(id) ?? 0;
    const standardOut = (flows.outPlayers.get(id) ?? []).filter((pid) => !twoWayIds.has(pid)).length;
    const standardIn = (flows.inPlayers.get(id) ?? []).filter((pid) => !twoWayIds.has(pid)).length;
    const newCount = rosterCount - standardOut + standardIn;
    const rosterLimit = isOffseason ? OFFSEASON_MAX_ROSTER_SIZE : MAX_ROSTER_SIZE;
    if (newCount > rosterLimit && newCount > rosterCount) {
      return `Trade exceeds max roster size (${rosterLimit}) for ${teamLabel(id)}. Two-way players do not count toward the limit.`;
    }
    if (!isOffseason && newCount < MIN_ROSTER_SIZE && newCount < rosterCount) {
      return `Trade leaves ${teamLabel(id)} below ${MIN_ROSTER_SIZE} players.`;
    }
    const twoWayCount = twoWayCountByTeam.get(id) ?? 0;
    const twoWayOut = (flows.outPlayers.get(id) ?? []).filter((pid) => twoWayIds.has(pid)).length;
    const twoWayIn = (flows.inPlayers.get(id) ?? []).filter((pid) => twoWayIds.has(pid)).length;
    const newTwoWayCount = twoWayCount - twoWayOut + twoWayIn;
    if (newTwoWayCount > MAX_TWO_WAY_PLAYERS && newTwoWayCount > twoWayCount) {
      return `Trade exceeds the two-way limit (${MAX_TWO_WAY_PLAYERS} per team) for ${teamLabel(id)}.`;
    }
  }

  // Salary rules per team: 125% + $100K matching when the team sends and
  // receives players and lands over the cap; hard cap over the second apron;
  // pick-only absorption needs cap room and/or a traded player exception.
  const secondApron = secondApronLine(salaryCap);
  // Matching and absorption use the cap hit (over-36 deals charge early years more).
  const salaryOf = (ids: string[]) =>
    ids.reduce((s, pid) => s + (capHitById.get(pid) ?? 0), 0);
  for (const id of teamIds) {
    const outPlayers = flows.outPlayers.get(id) ?? [];
    const inPlayers = flows.inPlayers.get(id) ?? [];
    const outSalary = salaryOf(outPlayers);
    const inSalary = salaryOf(inPlayers);
    const payrollBefore = payrollBeforeByTeam.get(id) ?? 0;
    const payrollAfter = payrollBefore - outSalary + inSalary;
    if (outPlayers.length > 0) {
      if (inSalary > 0) {
        if (payrollAfter > secondApron && inSalary > outSalary) {
          return `Second apron: ${teamLabel(id)} cannot take back more salary than it sends.`;
        }
        if (payrollAfter > salaryCap && inSalary > outSalary * 1.25 + 100_000) {
          return `Salaries do not match within the 125% + $100K trade rule — ${teamLabel(id)} would be over the cap.`;
        }
      }
    } else if (inSalary > 0) {
      const capRoom = Math.max(0, salaryCap - payrollBefore);
      const tpe =
        payrollBefore > secondApron
          ? 0
          : (teamById.get(id)?.tradeExceptionAmount ?? 0);
      if (inSalary > capRoom + tpe) {
        return `${teamLabel(id)} cannot absorb the incoming salary — no cap room or trade exception covers it.`;
      }
    }
  }

  // Stepien rule per team on the post-trade pick ownership. Build the moved-pick
  // map only when a first-round pick actually changes hands.
  const pickDestination = new Map<string, string>();
  for (const leg of input.legs) {
    for (const pickId of leg.pickIds) pickDestination.set(pickId, leg.toTeamId);
  }
  const hasOutgoingFirst = futurePicks.some(
    (fp) => fp.round === 1 && pickDestination.has(fp.id)
  );
  if (hasOutgoingFirst) {
    // Match executeThreeTeamTrade: moved picks carry their new protection (and
    // drop an old one when they return to their original team), so protections
    // created in this deal encumber the sender's rollover targets for Stepien.
    const updatedFuturePicks = futurePicks.map((fp) => {
      const toTeamId = pickDestination.get(fp.id);
      if (toTeamId === undefined) return fp;
      const protection = pickProtections[fp.id];
      const nextPick: FutureDraftPick = { ...fp, ownerTeamId: toTeamId };
      delete nextPick.protection;
      if (protection && toTeamId !== fp.originalTeamId) {
        nextPick.protection = { ...protection };
      }
      return nextPick;
    });
    for (const id of teamIds) {
      if (
        violatesStepienRule(
          id,
          updatedFuturePicks,
          flows.outPicks.get(id) ?? [],
          futurePicks,
          stepienFromYear
        )
      ) {
        return `Stepien Rule: ${teamLabel(id)} cannot trade consecutive future 1st-round picks.`;
      }
    }
  }
  return null;
}

/** The shared acceptance rule for one team in a three-team deal. */
function threeTeamAcceptanceFor(
  teamId: string,
  input: ThreeTeamTradeInput,
  flows: ThreeTeamFlows,
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[],
  seasonYear: number,
  salaryCap: number,
  ctx: TradeContext
): TradeAcceptance {
  const protections = input.pickProtections ?? {};
  const pickSwaps = input.pickSwaps ?? {};
  const accPicks = futurePicks.map((fp) => {
    const protection = protections[fp.id];
    return protection ? { ...fp, protection: { ...protection } } : fp;
  });
  const accCtx =
    Object.keys(protections).length > 0
      ? { ...ctx, picks: accPicks, pickValues: new Map<string, number>() }
      : ctx;
  return evaluateTradeAcceptance(
    teamId,
    flows.inPlayers.get(teamId) ?? [],
    flows.inPicks.get(teamId) ?? [],
    flows.outPlayers.get(teamId) ?? [],
    flows.outPicks.get(teamId) ?? [],
    players,
    teams,
    accPicks,
    seasonYear,
    salaryCap,
    accCtx,
    pickSwaps
  );
}

/**
 * Executes a validated three-team trade. Every CPU team in the deal must pass
 * the shared acceptance rule (same rule as a two-team deal); the user's team
 * is not checked. Players and picks move to the destination named by their
 * leg, protections travel with the picks, swap rights are added, traded player
 * exceptions update, and each team keeps a valid starting five.
 */
export function executeThreeTeamTrade(
  input: ThreeTeamTradeInput,
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = CAP,
  /** The human team in the deal; its acceptance is never checked */
  userTeamId?: string,
  approvedTeamIds: string[] = userTeamId ? [userTeamId] : [],
  draftMarket?: DraftPickMarket | null,
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and fill later. */
  isOffseason = false,
  /** First draft year the Stepien rule checks (see `stepienStartYear`). */
  stepienFromYear?: number
): ActionResult<{ players: Player[]; teams: Team[]; futurePicks: FutureDraftPick[] }> {
  const validationError = validateThreeTeamTrade(
    input,
    players,
    teams,
    futurePicks,
    salaryCap,
    lockedPickRightsSeasonYear,
    isOffseason,
    stepienFromYear
  );
  if (validationError) return { ok: false, error: validationError };
  const teamIds = input.teamIds;
  const flows = collectThreeTeamFlows(teamIds, input.legs);
  const protections = input.pickProtections ?? {};
  const pickSwaps = input.pickSwaps ?? {};
  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);

  for (const id of teamIds) {
    const team = teams.find((t) => t.id === id);
    if (!team) continue;
    if (isHumanTeam(team, userTeamId ?? '') && id !== userTeamId && !approvedTeamIds.includes(id)) {
      return { ok: false, error: `${team.city} ${team.name} must approve this trade.` };
    }
    if (isHumanTeam(team, userTeamId ?? '')) continue;
    const verdict = threeTeamAcceptanceFor(
      id,
      input,
      flows,
      players,
      teams,
      futurePicks,
      seasonYear,
      salaryCap,
      ctx
    );
    if (!verdict.accepted) {
      return {
        ok: false,
        error: `${team.city} ${team.name} declined: ${
          verdict.reasons[0] ?? 'offer value is too low'
        }.`,
      };
    }
  }

  // Move players and picks to the destination named by their leg.
  const playerDest = new Map<string, string>();
  const pickDest = new Map<string, string>();
  for (const leg of input.legs) {
    for (const pid of leg.playerIds) playerDest.set(pid, leg.toTeamId);
    for (const pk of leg.pickIds) pickDest.set(pk, leg.toTeamId);
  }
  const movedPlayers = players.map((p) => {
    const dest = playerDest.get(p.id);
    return dest ? { ...p, teamId: dest } : p;
  });
  const updatedPlayers = teamIds.reduce(
    (list, teamId) => clampTeamRotationMinutes(list, teamId),
    movedPlayers
  );
  const updatedFuturePicks = futurePicks.map((fp) => {
    const dest = pickDest.get(fp.id);
    if (dest) {
      const protection = protections[fp.id];
      const nextPick: FutureDraftPick = { ...fp, ownerTeamId: dest };
      delete nextPick.protection;
      if (protection && dest !== fp.originalTeamId) {
        nextPick.protection = { ...protection };
      }
      return nextPick;
    }
    const holder = pickSwaps[fp.id];
    if (holder) return { ...fp, swap: { holderTeamId: holder } };
    return fp;
  });

  // Traded player exceptions (same rule as the two-team deal).
  const tpeCap = midLevelExceptionAmount(salaryCap);
  const secondApron = secondApronLine(salaryCap);
  const salaryFrom = (ids: string[]) =>
    players.filter((p) => ids.includes(p.id)).reduce((s, p) => s + getContractCapHit(p.contract), 0);
  const updatedTeams = teams.map((t) => {
    if (!teamIds.includes(t.id)) return t;
    const sent = flows.outPlayers.get(t.id) ?? [];
    const recv = flows.inPlayers.get(t.id) ?? [];
    const sentSalary = salaryFrom(sent);
    const recvSalary = salaryFrom(recv);
    const grant =
      recv.length > 0 && sentSalary > recvSalary
        ? Math.min(sentSalary - recvSalary, tpeCap)
        : 0;
    let used = 0;
    if (sent.length === 0 && recvSalary > 0) {
      const payrollBefore = getTeamPayroll(t.id, players, teams);
      const capRoom = Math.max(0, salaryCap - payrollBefore);
      const tpe =
        payrollBefore > secondApron ? 0 : (t.tradeExceptionAmount ?? 0);
      used = Math.min(tpe, Math.max(0, recvSalary - capRoom));
    }
    let next = t;
    if (grant > 0 || used > 0) {
      const remaining = Math.max(0, (t.tradeExceptionAmount ?? 0) - used);
      next = {
        ...t,
        tradeExceptionAmount: grant > 0 ? Math.max(remaining, grant) : remaining,
      };
    }
    return repairStartingLineup(next, updatedPlayers);
  });

  return {
    ok: true,
    data: {
      players: updatedPlayers,
      teams: sanitizeTradeBlock(updatedTeams, updatedPlayers),
      futurePicks: updatedFuturePicks,
    },
  };
}

// ---------------------------------------------------------------------------
// Three-team Trade Finder
// ---------------------------------------------------------------------------

/** One realistic three-team trade package found for a player. */
export interface ThreeTeamTradeFinderPackage {
  /** All three teams in the deal, user team included */
  teamIds: [string, string, string];
  /**
   * The two CPU partners. partners[0] is the primary team: it receives the
   * target when the user sells him and sends him when the user buys him.
   */
  partnerTeamIds: [string, string];
  /** Directed asset flows between the three teams */
  legs: ThreeTeamLeg[];
  /** User-side assets (derived from the legs) and neutral market values */
  userPlayerIds: string[];
  userPickIds: string[];
  userIncomingValue: number;
  userOutgoingValue: number;
  /** Protections attached to CPU first-round picks sent to the user */
  pickProtections?: Record<string, PickProtection>;
  /** Swap rights in the package (pickId -> holder team id); the pick stays with its owner */
  pickSwaps?: Record<string, string>;
}

interface AssetBundle {
  players: string[];
  picks: string[];
}

/**
 * Three-team Trade Finder: finds realistic valid three-team packages for one
 * player. If the player is on the user's team, the user sends him to a team
 * that wants him, a third team takes an asset from that team and pays the
 * user, and the first team may also pay the user. If the player is on another
 * team, the user buys him: the user pays his team and a third team, which
 * sends an extra asset to his team.
 *
 * Every package must pass validateThreeTeamTrade and the shared acceptance
 * rule for both CPU teams, and the user's side must get fair neutral market
 * value (95%-220% of what he gives up). The search is bounded to the most
 * likely partners and bundles so it stays quick on a phone; results come back
 * sorted by value balance and capped at maxResults.
 */
export function findThreeTeamPackages(
  userTeamId: string,
  playerId: string,
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = CAP,
  maxResults = 3,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false,
  stepienFromYear?: number
): ThreeTeamTradeFinderPackage[] {
  const target = players.find((p) => p.id === playerId);
  if (!target || !target.teamId) return [];
  if (!teams.some((t) => t.id === userTeamId)) return [];
  const targetTeam = teams.find((t) => t.id === target.teamId);
  if (!targetTeam) return [];
  const selling = target.teamId === userTeamId;
  // Buying: the target's team must be a CPU team (it is the primary partner).
  if (!selling && targetTeam.ownerUserId) return [];
  const cpuTeams = teams.filter((t) => t.id !== userTeamId && !t.ownerUserId);
  if (cpuTeams.length < (selling ? 2 : 1)) return [];
  // A team cannot be both a partner and the user; teams claimed by other GMs stay out.

  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);
  const playerVal = (p: Player, teamId: string) =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const pickVal = (fp: FutureDraftPick, teamId: string) =>
    draftPickTradeValueForTeam(fp, teamId, players, teams, seasonYear, salaryCap, ctx);
  // Pick states differ by protection and swap, so cache on all of them.
  const neutralPickCache = new Map<string, number>();
  const neutralPickVal = (fp: FutureDraftPick): number => {
    const key = pickStateKey(fp);
    const cached = neutralPickCache.get(key);
    if (cached !== undefined) return cached;
    const value = evaluateDraftPickTradeValue(fp, teams, seasonYear, players, undefined, draftMarket);
    neutralPickCache.set(key, value);
    return value;
  };
  const playerById = ctx.playerById;
  const pickById = new Map(futurePicks.map((fp) => [fp.id, fp]));
  const encumbered = encumberedPickKeys(futurePicks);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  // Protections a CPU team can attach to its own outgoing first-round picks.
  const protectionOptions = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];
  // Neutral market value of a swap right for the holder.
  const swapValueCache = new Map<string, number>();
  const swapNeutralValue = (fp: FutureDraftPick, holderId: string): number => {
    const key = `${pickStateKey(fp)}|${holderId}`;
    const cached = swapValueCache.get(key);
    if (cached !== undefined) return cached;
    const picksWithSwap = futurePicks.map((x) =>
      x.id === fp.id ? { ...x, swap: { holderTeamId: holderId } } : x
    );
    const value = evaluatePickSwapValue(fp, holderId, picksWithSwap, teams, seasonYear, players, draftMarket);
    swapValueCache.set(key, value);
    return value;
  };
  const sameBundle = (a: AssetBundle, b: AssetBundle) =>
    [...a.players].sort().join(',') === [...b.players].sort().join(',') &&
    [...a.picks].sort().join(',') === [...b.picks].sort().join(',');

  const neutralValue = (b: AssetBundle): number =>
    b.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
    b.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0);
  const valueFor = (b: AssetBundle, teamId: string): number =>
    b.players.reduce((s, id) => s + playerVal(playerById.get(id)!, teamId), 0) +
    b.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, teamId), 0);
  const rosterOf = (teamId: string) => ctx.rosterByTeam.get(teamId) ?? [];
  const picksByTeam = new Map<string, FutureDraftPick[]>();
  const picksOf = (teamId: string): FutureDraftPick[] => {
    const cached = picksByTeam.get(teamId);
    if (cached) return cached;
    const picks = futurePicks.filter((fp) => fp.ownerTeamId === teamId);
    picksByTeam.set(teamId, picks);
    return picks;
  };
  // Tradeable assets of a team: its non-untouchable players plus its picks.
  const singlesCache = new Map<string, AssetBundle[]>();
  const tradableSingles = (teamId: string, forTeamId: string): AssetBundle[] => {
    const cacheKey = `${teamId}:${forTeamId}`;
    const cached = singlesCache.get(cacheKey);
    if (cached) return cached;
    const dir = ctx.directionByTeam.get(teamId);
    const untouchable = new Set(dir?.untouchableIds ?? []);
    const pool = rosterOf(teamId).filter((p) => !untouchable.has(p.id));
    const picked = [...pool]
      .sort((a, b) => playerVal(b, forTeamId) - playerVal(a, forTeamId))
      .slice(0, 3);
    const cheap = [...pool]
      .sort((a, b) => a.contract.annualSalary - b.contract.annualSalary)
      .slice(0, 1);
    const outP: Player[] = [];
    for (const p of [...picked, ...cheap]) {
      if (!outP.some((x) => x.id === p.id)) outP.push(p);
    }
    const picks = [...picksOf(teamId)]
      .sort((a, b) => pickVal(b, forTeamId) - pickVal(a, forTeamId))
      .slice(0, 3);
    const singles: AssetBundle[] = [];
    for (const p of outP) singles.push({ players: [p.id], picks: [] });
    for (const fp of picks) singles.push({ players: [], picks: [fp.id] });
    singlesCache.set(cacheKey, singles);
    return singles;
  };
  // Tradeable assets of a team as single assets, two-asset packages
  // (player + player, player + pick or pick + pick) and three-asset packages
  // (three players, two players + pick, player + two picks or three picks)
  // for multi-asset payments.
  const bundlesCache = new Map<string, AssetBundle[]>();
  const tradableBundles = (teamId: string, forTeamId: string): AssetBundle[] => {
    const cacheKey = `${teamId}:${forTeamId}`;
    const cached = bundlesCache.get(cacheKey);
    if (cached) return cached;
    const singles = tradableSingles(teamId, forTeamId);
    const dir = ctx.directionByTeam.get(teamId);
    const untouchable = new Set(dir?.untouchableIds ?? []);
    const pool = rosterOf(teamId).filter((p) => !untouchable.has(p.id));
    const topPlayers = [...pool]
      .sort((a, b) => playerVal(b, forTeamId) - playerVal(a, forTeamId))
      .slice(0, 3);
    const cheapest = [...pool]
      .sort((a, b) => a.contract.annualSalary - b.contract.annualSalary)
      .slice(0, 1);
    const payPlayers: Player[] = [];
    for (const p of [...topPlayers, ...cheapest]) {
      if (!payPlayers.some((x) => x.id === p.id)) payPlayers.push(p);
    }
    payPlayers.splice(3);
    const payPicks = [...picksOf(teamId)]
      .sort((a, b) => pickVal(b, forTeamId) - pickVal(a, forTeamId))
      .slice(0, 3);
    const bundles: AssetBundle[] = [];
    const add = (bundle: AssetBundle) => {
      if (!bundles.some((b) => sameBundle(b, bundle))) bundles.push(bundle);
    };
    singles.forEach(add);
    // Two-asset packages.
    if (payPlayers.length >= 2) {
      add({ players: [payPlayers[0].id, payPlayers[1].id], picks: [] });
    }
    if (payPlayers.length >= 1 && payPicks.length >= 1) {
      add({ players: [payPlayers[0].id], picks: [payPicks[0].id] });
    }
    if (payPlayers.length >= 2 && payPicks.length >= 1) {
      add({ players: [payPlayers[1].id], picks: [payPicks[0].id] });
    }
    if (payPicks.length >= 2) {
      add({ players: [], picks: [payPicks[0].id, payPicks[1].id] });
    }
    if (payPlayers.length >= 1 && payPicks.length >= 2) {
      add({ players: [payPlayers[0].id], picks: [payPicks[1].id] });
    }
    // Three-asset packages.
    if (payPlayers.length >= 3) {
      add({ players: [payPlayers[0].id, payPlayers[1].id, payPlayers[2].id], picks: [] });
    }
    if (payPlayers.length >= 2 && payPicks.length >= 1) {
      add({ players: [payPlayers[0].id, payPlayers[1].id], picks: [payPicks[0].id] });
    }
    if (payPlayers.length >= 1 && payPicks.length >= 2) {
      add({ players: [payPlayers[0].id], picks: [payPicks[0].id, payPicks[1].id] });
    }
    if (payPicks.length >= 3) {
      add({ players: [], picks: [payPicks[0].id, payPicks[1].id, payPicks[2].id] });
    }
    bundlesCache.set(cacheKey, bundles);
    return bundles;
  };
  const disjoint = (a: AssetBundle, b: AssetBundle) =>
    !a.players.some((id) => b.players.includes(id)) &&
    !a.picks.some((id) => b.picks.includes(id));
  // Closest bundles to a value target, keeping the best of each asset count
  // (one asset, two assets, three assets) so larger payments are searched too.
  const closestBySize = (
    list: AssetBundle[],
    target: number,
    vf: (b: AssetBundle) => number,
    perClass: number
  ): AssetBundle[] => {
    const out: AssetBundle[] = [];
    for (const size of [1, 2, 3]) {
      const cls = list
        .filter((b) => b.players.length + b.picks.length === size)
        .sort((a, b) => Math.abs(vf(a) - target) - Math.abs(vf(b) - target))
        .slice(0, perClass);
      out.push(...cls);
    }
    return out;
  };
  const legAssetCount = (legs: ThreeTeamLeg[]): number =>
    Math.max(0, ...legs.map((l) => l.playerIds.length + l.pickIds.length));

  interface Candidate {
    legs: ThreeTeamLeg[];
    userPlayers: string[];
    userPickIds: string[];
    userIncomingValue: number;
    userOutgoingValue: number;
    partnerIds: [string, string];
    balance: number;
  }

  const found: { pkg: ThreeTeamTradeFinderPackage; balance: number }[] = [];
  const seen = new Set<string>();
  const targetNeutral = playerTradeValue(target);
  const legsOf = (teamIds: [string, string, string], moves: ThreeTeamLeg[]): ThreeTeamLeg[] =>
    moves
      .filter((leg) => leg.playerIds.length + leg.pickIds.length > 0)
      .sort((a, b) => teamIds.indexOf(a.fromTeamId) - teamIds.indexOf(b.fromTeamId));

  const pushIfValid = (
    teamIds: [string, string, string],
    partnerIds: [string, string],
    legs: ThreeTeamLeg[],
    options: {
      userPlayers: string[];
      userPickIds: string[];
      userIncomingValue: number;
      userOutgoingValue: number;
      balance: number;
      pickProtections?: Record<string, PickProtection>;
      pickSwaps?: Record<string, string>;
    }
  ): boolean => {
    // User side must get fair neutral market value (no ripoffs either way).
    if (options.userIncomingValue + 0.01 < options.userOutgoingValue * 0.95) return false;
    if (options.userIncomingValue > options.userOutgoingValue * 2.2 + 5) return false;
    const input: ThreeTeamTradeInput = {
      teamIds,
      legs,
      ...(options.pickProtections ? { pickProtections: options.pickProtections } : {}),
      ...(options.pickSwaps ? { pickSwaps: options.pickSwaps } : {}),
    };
    if (
      validateThreeTeamTrade(
        input,
        players,
        teams,
        futurePicks,
        salaryCap,
        undefined,
        isOffseason,
        stepienFromYear
      ) !== null
    ) {
      return false;
    }
    const flows = collectThreeTeamFlows(teamIds, legs);
    for (const pid of partnerIds) {
      const verdict = threeTeamAcceptanceFor(
        pid,
        input,
        flows,
        players,
        teams,
        futurePicks,
        seasonYear,
        salaryCap,
        ctx
      );
      if (!verdict.accepted) return false;
    }
    found.push({
      pkg: {
        teamIds,
        partnerTeamIds: partnerIds,
        legs,
        userPlayerIds: options.userPlayers,
        userPickIds: options.userPickIds,
        userIncomingValue: options.userIncomingValue,
        userOutgoingValue: options.userOutgoingValue,
        ...(options.pickProtections ? { pickProtections: options.pickProtections } : {}),
        ...(options.pickSwaps ? { pickSwaps: options.pickSwaps } : {}),
      },
      balance: options.balance,
    });
    return true;
  };

  const checkCandidates = (
    teamIds: [string, string, string],
    partnerIds: [string, string],
    candidates: Candidate[],
    perGroupCap: number
  ) => {
    candidates.sort((a, b) => a.balance - b.balance);
    // Keep one slot for the best three-asset candidate in this group so large
    // payments are tried as well as one- and two-asset ones, and when selling
    // one slot for a package where the user adds assets with the target.
    const order: Candidate[] = [];
    const picked = new Set<Candidate>();
    const addFirst = (pred: (c: Candidate) => boolean) => {
      const hit = candidates.find((c) => !picked.has(c) && pred(c));
      if (hit) {
        picked.add(hit);
        order.push(hit);
      }
    };
    addFirst((c) => legAssetCount(c.legs) >= 3);
    if (selling) {
      addFirst((c) =>
        c.legs.some(
          (l) => l.fromTeamId === userTeamId && l.playerIds.length + l.pickIds.length > 1
        )
      );
    }
    for (const c of candidates) {
      if (!picked.has(c)) {
        picked.add(c);
        order.push(c);
      }
    }
    let checked = 0;
    for (const c of order) {
      if (checked >= perGroupCap) break;
      const key = `${teamIds.join(',')}:${c.legs
        .map((l) => `${l.fromTeamId}>${l.toTeamId}:${l.playerIds.join(',')}:${l.pickIds.join(',')}`)
        .join('|')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checked += 1;
      const base = {
        userPlayers: c.userPlayers,
        userPickIds: c.userPickIds,
        userIncomingValue: c.userIncomingValue,
        userOutgoingValue: c.userOutgoingValue,
        balance: c.balance + Math.abs(c.userIncomingValue - c.userOutgoingValue),
      };
      if (!pushIfValid(teamIds, partnerIds, c.legs, base)) continue;

      const allTradedPicks = c.legs.flatMap((l) => l.pickIds);
      // Protection variants: a CPU team's own first-round pick sent to the
      // user can carry a protection (the CPU values it as protected).
      const userBoundCpuPicks = c.legs
        .filter((l) => l.toTeamId === userTeamId && l.fromTeamId !== userTeamId)
        .flatMap((l) => l.pickIds)
        .map((id) => pickById.get(id))
        .filter((fp): fp is FutureDraftPick => fp !== undefined && eligibleOwnFirst(fp, fp.ownerTeamId))
        .slice(0, 2);
      for (const fp of userBoundCpuPicks) {
        for (const protection of protectionOptions(fp)) {
          const protectedPick: FutureDraftPick = { ...fp, protection: { ...protection } };
          const delta = neutralPickVal(protectedPick) - neutralPickVal(fp);
          pushIfValid(teamIds, partnerIds, c.legs, {
            ...base,
            userIncomingValue: base.userIncomingValue + delta,
            balance: base.balance + Math.abs(delta),
            pickProtections: { [fp.id]: { ...protection } },
          });
        }
      }
      // Swap variants: a pick that stays with its owner carries swap rights
      // for another team in the deal. When selling, a CPU partner grants the
      // user a swap; when buying, the user grants a CPU partner a swap.
      const swapOptions: { fp: FutureDraftPick; holderId: string }[] = [];
      const cpuPartners = teamIds.filter((id) => id !== userTeamId);
      if (selling) {
        for (const grantorId of cpuPartners) {
          const fp = futurePicks
            .filter(
              (x) =>
                !allTradedPicks.includes(x.id) &&
                eligibleOwnFirst(x, grantorId) &&
                futurePicks.some(
                  (own) => own.seasonYear === x.seasonYear && eligibleOwnFirst(own, userTeamId)
                )
            )
            .sort((a, b) => a.seasonYear - b.seasonYear)[0];
          if (fp) swapOptions.push({ fp, holderId: userTeamId });
        }
      } else {
        for (const holderId of cpuPartners) {
          const fp = futurePicks
            .filter(
              (x) =>
                !allTradedPicks.includes(x.id) &&
                eligibleOwnFirst(x, userTeamId) &&
                futurePicks.some(
                  (own) => own.seasonYear === x.seasonYear && eligibleOwnFirst(own, holderId)
                )
            )
            .sort((a, b) => a.seasonYear - b.seasonYear)[0];
          if (fp && !swapOptions.some((o) => o.fp.id === fp.id && o.holderId === holderId)) {
            swapOptions.push({ fp, holderId });
          }
        }
      }
      for (const { fp, holderId } of swapOptions) {
        const swapValue = swapNeutralValue(fp, holderId);
        if (swapValue <= 0) continue;
        const pickSwaps = { [fp.id]: holderId };
        if (selling) {
          pushIfValid(teamIds, partnerIds, c.legs, {
            ...base,
            userIncomingValue: base.userIncomingValue + swapValue,
            balance: base.balance + swapValue,
            pickSwaps,
          });
        } else {
          pushIfValid(teamIds, partnerIds, c.legs, {
            ...base,
            userOutgoingValue: base.userOutgoingValue + swapValue,
            balance: base.balance + swapValue,
            pickSwaps,
          });
        }
      }
    }
  };

  if (selling) {
    // Primary partner: the teams that value the target the most.
    const primaryIds = [...cpuTeams]
      .sort((a, b) => playerVal(target, b.id) - playerVal(target, a.id))
      .slice(0, 5)
      .map((t) => t.id);
    // Extra user assets the user can send to the primary partner alongside
    // the shopped player: up to two players and two picks from the rest of
    // the user roster.
    const userSingleExtras = tradableSingles(userTeamId, userTeamId).filter(
      (a) => !(a.players.length === 1 && a.players[0] === target.id)
    );
    const userExtras: AssetBundle[] = [
      { players: [], picks: [] },
      ...userSingleExtras.filter((a) => a.players.length > 0).slice(0, 2),
      ...userSingleExtras.filter((a) => a.picks.length > 0).slice(0, 2),
    ];
    for (const bId of primaryIds) {
      const bDir = ctx.directionByTeam.get(bId);
      if (!bDir) continue;
      // What B can send to the third team: a tradeable player or a pick.
      const bAssets = tradableBundles(bId, bId);
      const bPlayer = bAssets.find((a) => a.players.length === 1 && a.picks.length === 0);
      const bPick = bAssets.find((a) => a.players.length === 0 && a.picks.length === 1);
      const bPairs = bAssets.filter((a) => a.players.length + a.picks.length >= 2).slice(0, 3);
      const bundleDs = [bPlayer, bPick, ...bPairs].filter((x): x is AssetBundle => Boolean(x));
      const targetForB = playerVal(target, bId);
      // Extra-asset values for this partner, computed once.
      const userExtraInfo = userExtras.map((bundle) => ({
        bundle,
        neutral: neutralValue(bundle),
        forB: valueFor(bundle, bId),
      }));
      for (const bundleD of bundleDs) {
        const dValueForB = valueFor(bundleD, bId);
        // Third team: the CPU teams that value what B sends the most.
        const thirdIds = cpuTeams
          .filter((t) => t.id !== bId)
          .sort((a, b) => valueFor(bundleD, b.id) - valueFor(bundleD, a.id))
          .slice(0, 2)
          .map((t) => t.id);
        for (const cId of thirdIds) {
          const cDir = ctx.directionByTeam.get(cId);
          if (!cDir) continue;
          const dValueForC = valueFor(bundleD, cId);
          // What C pays the user: its tradeable bundles within range, the
          // closest of each asset count first.
          const cBundles = closestBySize(
            [...tradableBundles(cId, cId)]
              .filter((a) => disjoint(a, bundleD))
              .filter((a) => {
                const v = valueFor(a, cId);
                return v <= dValueForC * 2.2 + 5 && v * 2.2 + 5 >= dValueForC;
              }),
            dValueForC,
            (a) => valueFor(a, cId),
            2
          );
          // What B adds to the user: nothing, or one bundle toward the gap.
          const gapForB = Math.max(0, targetForB - dValueForB);
          const bExtras: AssetBundle[] = [{ players: [], picks: [] }];
          const singleExtras = closestBySize(
            [...tradableBundles(bId, bId)].filter((a) => disjoint(a, bundleD)),
            gapForB,
            (a) => valueFor(a, bId),
            1
          );
          bExtras.push(...singleExtras);
          const teamIds: [string, string, string] = [userTeamId, bId, cId];
          const candidates: Candidate[] = [];
          for (const bundleC of cBundles) {
            for (const info of userExtraInfo) {
              const bundleU = info.bundle;
              const extraNeutral = info.neutral;
              const extraForB = info.forB;
              for (const bundleB of bExtras) {
                if (!disjoint(bundleB, bundleD)) continue;
                const userIncomingValue = neutralValue(bundleB) + neutralValue(bundleC);
                const userOutgoingValue = targetNeutral + extraNeutral;
                if (userIncomingValue + 0.01 < userOutgoingValue * 0.85) continue;
                if (userIncomingValue > userOutgoingValue * 2.2 + 5) continue;
                const bIn = targetForB + extraForB;
                const bOut = valueFor(bundleB, bId) + dValueForB;
                if (bIn + 0.01 < bOut * 0.85) continue;
                const cIn = dValueForC;
                const cOut = valueFor(bundleC, cId);
                if (cIn + 0.01 < cOut * 0.85) continue;
                const legs = legsOf(teamIds, [
                  {
                    fromTeamId: userTeamId,
                    toTeamId: bId,
                    playerIds: [target.id, ...bundleU.players],
                    pickIds: bundleU.picks,
                  },
                  { fromTeamId: bId, toTeamId: userTeamId, playerIds: bundleB.players, pickIds: bundleB.picks },
                  { fromTeamId: cId, toTeamId: userTeamId, playerIds: bundleC.players, pickIds: bundleC.picks },
                  { fromTeamId: bId, toTeamId: cId, playerIds: bundleD.players, pickIds: bundleD.picks },
                ]);
                candidates.push({
                  legs,
                  userPlayers: [target.id, ...bundleU.players],
                  userPickIds: bundleU.picks,
                  userIncomingValue,
                  userOutgoingValue,
                  partnerIds: [bId, cId],
                  balance:
                    Math.abs(userIncomingValue - userOutgoingValue) +
                    Math.abs(bIn - bOut) +
                    Math.abs(cIn - cOut),
                });
              }
            }
          }
          checkCandidates(teamIds, [bId, cId], candidates, 5);
        }
      }
    }
  } else {
    // Buying: primary partner B owns the target.
    const bId = targetTeam.id;
    if (!cpuTeams.some((t) => t.id === bId)) return [];
    const bDir = ctx.directionByTeam.get(bId);
    if (!bDir) return [];
    const targetForB = playerVal(target, bId);
    // What the user can offer: its top three players and three best picks,
    // alone or in two- and three-asset packages.
    const userRoster = rosterOf(userTeamId);
    const userTopPlayers = [...userRoster]
      .sort((a, b) => playerTradeValue(b) - playerTradeValue(a))
      .slice(0, 3);
    const userTopPicks = [...picksOf(userTeamId)]
      .sort((a, b) => neutralPickVal(b) - neutralPickVal(a))
      .slice(0, 3);
    const uPlayerAssets: AssetBundle[] = userTopPlayers.map((p) => ({
      players: [p.id],
      picks: [],
    }));
    const uPickAssets: AssetBundle[] = userTopPicks.map((fp) => ({ players: [], picks: [fp.id] }));
    const uPairs: AssetBundle[] = [];
    if (userTopPlayers.length >= 2) {
      uPairs.push({ players: [userTopPlayers[0].id, userTopPlayers[1].id], picks: [] });
    }
    if (userTopPlayers.length >= 1 && userTopPicks.length >= 1) {
      uPairs.push({ players: [userTopPlayers[0].id], picks: [userTopPicks[0].id] });
    }
    if (userTopPlayers.length >= 2 && userTopPicks.length >= 1) {
      uPairs.push({ players: [userTopPlayers[1].id], picks: [userTopPicks[0].id] });
    }
    if (userTopPicks.length >= 2) {
      uPairs.push({ players: [], picks: [userTopPicks[0].id, userTopPicks[1].id] });
    }
    if (userTopPlayers.length >= 1 && userTopPicks.length >= 2) {
      uPairs.push({ players: [userTopPlayers[0].id], picks: [userTopPicks[1].id] });
    }
    const uTriples: AssetBundle[] = [];
    if (userTopPlayers.length >= 3) {
      uTriples.push({
        players: [userTopPlayers[0].id, userTopPlayers[1].id, userTopPlayers[2].id],
        picks: [],
      });
    }
    if (userTopPlayers.length >= 2 && userTopPicks.length >= 1) {
      uTriples.push({
        players: [userTopPlayers[0].id, userTopPlayers[1].id],
        picks: [userTopPicks[0].id],
      });
    }
    if (userTopPlayers.length >= 1 && userTopPicks.length >= 2) {
      uTriples.push({
        players: [userTopPlayers[0].id],
        picks: [userTopPicks[0].id, userTopPicks[1].id],
      });
    }
    if (userTopPicks.length >= 3) {
      uTriples.push({ players: [], picks: [userTopPicks[0].id, userTopPicks[1].id, userTopPicks[2].id] });
    }
    const userAssets = [...uPlayerAssets, ...uPickAssets, ...uPairs, ...uTriples];
    // What the user pays the third team: one asset, or a two- or three-asset package.
    const userPayC = userAssets;
    for (const bundleUC of userPayC) {
      // Third team: the CPU teams that value what the user would send most.
      const thirdIds = cpuTeams
        .filter((t) => t.id !== bId)
        .sort((a, b) => valueFor(bundleUC, b.id) - valueFor(bundleUC, a.id))
        .slice(0, 2)
        .map((t) => t.id);
      for (const cId of thirdIds) {
        const cDir = ctx.directionByTeam.get(cId);
        if (!cDir) continue;
        const ucValueForC = valueFor(bundleUC, cId);
        // What C sends B: tradeable assets C would accept what it gets for,
        // and that B values most among those.
        const cToB = [...tradableBundles(cId, bId)]
          .filter((a) => disjoint(a, bundleUC))
          .filter((a) => valueFor(a, cId) <= ucValueForC * 1.15 + 3)
          .sort((a, b) => valueFor(b, bId) - valueFor(a, bId))
          .slice(0, 4);
        // What the user adds to B: nothing, or one asset toward the gap.
        const baseGap = (cb: AssetBundle) => Math.max(0, targetForB - valueFor(cb, bId));
        const teamIds: [string, string, string] = [userTeamId, bId, cId];
        const candidates: Candidate[] = [];
        for (const bundleCB of cToB) {
          const cbValueForB = valueFor(bundleCB, bId);
          const cbValueForC = valueFor(bundleCB, cId);
          if (ucValueForC + 0.01 < cbValueForC * 0.85) continue;
          const gap = baseGap(bundleCB);
          const uBundles: AssetBundle[] = [{ players: [], picks: [] }];
          const extras = closestBySize(
            [...userAssets].filter((a) => disjoint(a, bundleUC)),
            gap,
            (a) => valueFor(a, bId),
            1
          );
          uBundles.push(...extras);
          for (const bundleUB of uBundles) {
            if (!disjoint(bundleUB, bundleUC)) continue;
            const userIncomingValue = targetNeutral;
            const userOutgoingValue = neutralValue(bundleUB) + neutralValue(bundleUC);
            if (userIncomingValue + 0.01 < userOutgoingValue * 0.85) continue;
            if (userIncomingValue > userOutgoingValue * 2.2 + 5) continue;
            const bIn = valueFor(bundleUB, bId) + cbValueForB;
            const bOut = targetForB;
            if (bIn + 0.01 < bOut * 0.85) continue;
            if (bIn > bOut * 2.2 + 5) continue;
            const legs = legsOf(teamIds, [
              { fromTeamId: bId, toTeamId: userTeamId, playerIds: [target.id], pickIds: [] },
              { fromTeamId: userTeamId, toTeamId: bId, playerIds: bundleUB.players, pickIds: bundleUB.picks },
              { fromTeamId: userTeamId, toTeamId: cId, playerIds: bundleUC.players, pickIds: bundleUC.picks },
              { fromTeamId: cId, toTeamId: bId, playerIds: bundleCB.players, pickIds: bundleCB.picks },
            ]);
            candidates.push({
              legs,
              userPlayers: [...bundleUB.players, ...bundleUC.players],
              userPickIds: [...bundleUB.picks, ...bundleUC.picks],
              userIncomingValue,
              userOutgoingValue,
              partnerIds: [bId, cId],
              balance:
                Math.abs(userIncomingValue - userOutgoingValue) +
                Math.abs(bIn - bOut) +
                Math.abs(valueFor(bundleUC, cId) - cbValueForC),
            });
          }
        }
        checkCandidates(teamIds, [bId, cId], candidates, 5);
      }
    }
  }

  const protKey = (pkg: ThreeTeamTradeFinderPackage): string =>
    pkg.pickProtections
      ? Object.entries(pkg.pickProtections)
          .map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}:${pr.throughYear}:${pr.fallback}`)
          .sort()
          .join(',')
      : '';
  const swapKey = (pkg: ThreeTeamTradeFinderPackage): string =>
    pkg.pickSwaps
      ? Object.entries(pkg.pickSwaps)
          .map(([id, holder]) => `${id}:${holder}`)
          .sort()
          .join(',')
      : '';
  found.sort((a, b) => a.balance - b.balance);
  const out: ThreeTeamTradeFinderPackage[] = [];
  const isDuplicate = (
    x: ThreeTeamTradeFinderPackage,
    p: ThreeTeamTradeFinderPackage
  ): boolean =>
    x.teamIds.join(',') === p.teamIds.join(',') &&
    x.userPlayerIds.join(',') === p.userPlayerIds.join(',') &&
    x.userPickIds.join(',') === p.userPickIds.join(',') &&
    protKey(x) === protKey(p) &&
    swapKey(x) === swapKey(p);
  for (const f of found) {
    const p = f.pkg;
    if (out.some((x) => isDuplicate(x, p))) continue;
    out.push(p);
    if (out.length >= maxResults) break;
  }
  // Reserve a result slot for a package type when the cut has none: a
  // three-asset package (large payments), and when selling a package where the
  // user adds other assets along with the shopped player.
  const reserve = (
    pred: (p: ThreeTeamTradeFinderPackage) => boolean,
    slot: number
  ) => {
    if (slot < 0 || slot >= out.length) return;
    if (out.some(pred)) return;
    const kept = out.filter((_, i) => i !== slot);
    const hit = found.find(
      (f) => pred(f.pkg) && !kept.some((x) => isDuplicate(x, f.pkg))
    );
    if (hit) out[slot] = hit.pkg;
  };
  if (maxResults >= 2) {
    reserve((p) => legAssetCount(p.legs) >= 3, out.length - 1);
    if (selling) {
      reserve(
        (p) =>
          p.legs.some(
            (l) =>
              l.fromTeamId === userTeamId && l.playerIds.length + l.pickIds.length > 1
          ),
        out.length >= 3 ? out.length - 2 : out.length - 1
      );
    }
  }
  return out;
}

