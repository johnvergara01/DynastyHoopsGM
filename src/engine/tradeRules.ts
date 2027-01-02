/**
 * Trade rule validation and execution (protections, swaps, Stepien, salary
 * matching, cap/apron limits). Split from gmActions.ts; gmActions re-exports
 * every symbol.
 */


import {
  ActionResult,
  BASE_SALARY_CAP,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  getContractCapHit,
  getTeamPayroll,
  midLevelExceptionAmount,
  secondApronLine
} from './contracts';
import {
  TradeCounter,
  buildTradeContext,
  draftPickTradeValueForTeam,
  encumberedPickKeys,
  evaluateTradeAcceptance,
  pickKey,
  playerTradeValueForTeam,
  protectionTargets,
  violatesStepienRule
} from './tradeValue';
import { DraftPickMarket, FutureDraftPick, PickProtection, Player, Team } from './types';
import { ntcVetoedPlayers } from './noTradeClause';
import { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS } from './twoWayRules';
import { sanitizeTradeBlock } from './tradeBlock';
import { clampTeamRotationMinutes, repairStartingLineup } from './rotation';

/**
 * Hard rules for NBA-style pick protections in a trade (shared by the 2-team
 * and 3-team validators). `outgoingPicks` lists every pick sent in the deal
 * with the team sending it. Returns an error message, or null when valid.
 */
export function validateProtectionRules(
  outgoingPicks: { pickId: string; senderId: string }[],
  pickProtections: Record<string, PickProtection>,
  futurePicks: FutureDraftPick[],
  encumbered: Set<string> = encumberedPickKeys(futurePicks),
  /** Swap rights granted in the same deal (pick id -> holder); targets cannot conflict. */
  pickSwaps: Record<string, string> = {}
): string | null {
  for (const [pickId, protection] of Object.entries(pickProtections)) {
    if (protection === undefined) continue;
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) return 'A protected pick was not found.';
    if (fp.round !== 1) return 'Only first-round picks can be protected.';
    const sent = outgoingPicks.find((o) => o.pickId === pickId);
    if (!sent) {
      return 'A pick can only be protected when it is traded in the same deal.';
    }
    if (fp.ownerTeamId !== sent.senderId) {
      return 'One or more draft picks are not owned by the sending team.';
    }
    if (sent.senderId !== fp.originalTeamId) {
      return 'Only a team\'s own first-round pick can carry a protection.';
    }
    if (fp.protection !== undefined) {
      return 'That pick already carries a protection.';
    }
    if (fp.swap !== undefined) {
      return 'A pick with swap rights cannot carry a protection.';
    }
    if (pickSwaps[pickId] !== undefined) {
      return 'A pick traded with swap rights cannot carry a protection.';
    }
    const hasTopN = protection.topN !== undefined;
    const hasLottery = protection.lottery === true;
    if (hasTopN === hasLottery) {
      return 'Choose either a top-N or a lottery protection.';
    }
    if (hasTopN) {
      const topN = protection.topN as number;
      if (!Number.isInteger(topN) || topN < 1 || topN > 29) {
        return 'A top-N protection must protect between 1 and 29 picks.';
      }
      // 3-2-1 lottery rule: top-12 through top-15 protections are banned on
      // newly traded picks from the 2027 draft onward.
      if (fp.seasonYear >= 2027 && topN >= 12 && topN <= 15) {
        return 'Top-12 through top-15 protections are not allowed on traded picks from the 2027 draft (3-2-1 lottery rule).';
      }
    }
    if (protection.fallback !== 'unprotected' && protection.fallback !== 'second') {
      return 'A protection fallback must be unprotected or a second-round pick.';
    }
    if (
      !Number.isInteger(protection.throughYear) ||
      protection.throughYear < fp.seasonYear ||
      protection.throughYear > fp.seasonYear + 2
    ) {
      return 'A protection can cover only the next 1 to 3 drafts.';
    }
    for (const target of protectionTargets(fp.seasonYear, fp.originalTeamId, protection)) {
      const tp = futurePicks.find(
        (p) =>
          p.seasonYear === target.seasonYear &&
          p.round === target.round &&
          p.originalTeamId === target.originalTeamId
      );
      if (!tp) {
        return `No ${target.seasonYear} ${target.round === 1 ? 'first' : 'second'}-round pick is available for the protection rollover.`;
      }
      if (tp.ownerTeamId !== fp.originalTeamId) {
        return 'The original team must still own its next-year picks for the protection rollover.';
      }
      if (tp.swap !== undefined) {
        return 'A pick with swap rights cannot be a protection rollover target.';
      }
      if (tp.protection !== undefined) {
        return 'The protection rollover pick already carries a protection.';
      }
      // A rollover target cannot also be a swap pick or the holder's own pick
      // in the same deal (the two rights would collide when the draft resolves).
      if (pickSwaps[tp.id] !== undefined) {
        return 'A protection rollover pick cannot also carry swap rights in the same deal.';
      }
      const swapCounterparty = Object.entries(pickSwaps).some(([swapPickId, holderId]) => {
        if (tp.round !== 1 || holderId !== tp.originalTeamId) return false;
        const swapPick = futurePicks.find((p) => p.id === swapPickId);
        return swapPick !== undefined && swapPick.seasonYear === tp.seasonYear;
      });
      if (swapCounterparty) {
        return 'A protection rollover pick cannot also be used in a swap in the same deal.';
      }
      if (outgoingPicks.some((o) => o.pickId === tp.id)) {
        return 'A protection rollover pick cannot also be traded in the same deal.';
      }
      if (encumbered.has(pickKey(tp.seasonYear, tp.round, tp.originalTeamId))) {
        return 'The protection rollover pick is already committed to another protection.';
      }
    }
  }
  for (const { pickId, senderId } of outgoingPicks) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (fp && encumbered.has(pickKey(fp.seasonYear, fp.round, fp.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot be traded.';
    }
    if (fp && fp.swap !== undefined) {
      return 'A pick with swap rights cannot be traded.';
    }
    // A team that holds a swap right in a draft keeps its own first in that draft
    // so the swap always has a pick to swap with.
    if (
      fp &&
      fp.round === 1 &&
      fp.originalTeamId === senderId &&
      futurePicks.some(
        (p) =>
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          p.swap?.holderTeamId === senderId &&
          // The sender may trade the swap right away in the same deal.
          pickSwaps[p.id] === undefined
      )
    ) {
      return 'A team holding a swap right cannot trade its own first-round pick in that draft.';
    }
  }
  return null;
}

/**
 * Hard rules for pick swap rights in a trade (shared by the 2-team and 3-team
 * validators). A team grants the right to swap a first-round pick it owns
 * (the pick stays with it) to another team in the deal, which must still own
 * its own unprotected first-round pick in the same draft.
 */
export function validateSwapRules(
  teamIds: string[],
  outgoingPickIds: string[],
  pickSwaps: Record<string, string>,
  futurePicks: FutureDraftPick[],
  encumbered: Set<string> = encumberedPickKeys(futurePicks),
  /** Protections created in the same deal; a swap's picks cannot be rollover targets. */
  pickProtections: Record<string, PickProtection> = {}
): string | null {
  const isProtectionTarget = (pick: FutureDraftPick): boolean => {
    for (const [protectedId, protection] of Object.entries(pickProtections)) {
      if (!protection) continue;
      const protectedPick = futurePicks.find((p) => p.id === protectedId);
      if (!protectedPick) continue;
      const targets = protectionTargets(
        protectedPick.seasonYear,
        protectedPick.originalTeamId,
        protection
      );
      if (
        targets.some(
          (t) =>
            t.seasonYear === pick.seasonYear &&
            t.round === pick.round &&
            t.originalTeamId === pick.originalTeamId
        )
      ) {
        return true;
      }
    }
    return false;
  };
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) return 'A pick with swap rights was not found.';
    if (fp.round !== 1) return 'Only first-round picks can carry swap rights.';
    if (outgoingPickIds.includes(pickId)) {
      return 'A pick traded in the deal cannot also carry a swap right.';
    }
    if (fp.protection !== undefined) {
      return 'A protected pick cannot carry swap rights.';
    }
    if (encumbered.has(pickKey(fp.seasonYear, fp.round, fp.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot carry swap rights.';
    }
    // A team holding a swap right can trade it to another team in the deal;
    // the underlying pick stays with its owner.
    if (fp.swap !== undefined) {
      const currentHolder = fp.swap.holderTeamId;
      if (!teamIds.includes(currentHolder)) {
        return 'Only the team that holds a swap right can trade it.';
      }
      if (holderId === currentHolder) {
        return 'That pick already carries swap rights.';
      }
      if (!teamIds.includes(holderId)) {
        return teamIds.length === 2
          ? 'Swap rights must go to the other team in the deal.'
          : 'Swap rights must go to another team in the deal.';
      }
      if (holderId === fp.ownerTeamId) {
        return 'A team cannot swap its own first-round pick.';
      }
      const ownPick = futurePicks.find(
        (p) =>
          p.seasonYear === fp.seasonYear && p.round === 1 && p.originalTeamId === holderId
      );
      if (!ownPick) {
        return 'No matching first-round pick is available for the swap.';
      }
      if (ownPick.ownerTeamId !== holderId) {
        return 'The other team must still own its own first-round pick in that draft for the swap.';
      }
      if (ownPick.protection !== undefined || ownPick.swap !== undefined) {
        return 'The other team\'s pick must be unprotected and not already in a swap.';
      }
      if (encumbered.has(pickKey(ownPick.seasonYear, ownPick.round, ownPick.originalTeamId))) {
        return 'A pick committed as the rollover for a protected pick cannot be used in a swap.';
      }
      if (isProtectionTarget(ownPick)) {
        return 'A protection rollover pick cannot be used in a swap in the same deal.';
      }
      if (outgoingPickIds.includes(ownPick.id)) {
        return 'The team holding a swap cannot trade its own first-round pick in the same draft.';
      }
      if (
        futurePicks.some(
          (p) =>
            p.id !== fp.id &&
            p.seasonYear === fp.seasonYear &&
            p.round === 1 &&
            (p.swap?.holderTeamId === holderId || pickSwaps[p.id] === holderId)
        )
      ) {
        return 'A team can hold only one swap right in a draft.';
      }
      continue;
    }
    const grantorId = fp.ownerTeamId;
    if (!teamIds.includes(grantorId)) {
      return 'Only a team\'s own first-round pick can carry swap rights.';
    }
    if (!teamIds.includes(holderId) || holderId === grantorId) {
      return teamIds.length === 2
        ? 'Swap rights must go to the other team in the deal.'
        : 'Swap rights must go to another team in the deal.';
    }
    // Any first-round pick the grantor owns can carry swap rights, including a
    // pick acquired from another team; the holder swaps it with its own pick.
    if (isProtectionTarget(fp)) {
      return 'A pick carrying swap rights cannot be a protection rollover target in the same deal.';
    }
    const ownPick = futurePicks.find(
      (p) =>
        p.seasonYear === fp.seasonYear && p.round === 1 && p.originalTeamId === holderId
    );
    if (!ownPick) {
      return 'No matching first-round pick is available for the swap.';
    }
    if (ownPick.ownerTeamId !== holderId) {
      return 'The other team must still own its own first-round pick in that draft for the swap.';
    }
    if (ownPick.protection !== undefined || ownPick.swap !== undefined) {
      return 'The other team\'s pick must be unprotected and not already in a swap.';
    }
    if (encumbered.has(pickKey(ownPick.seasonYear, ownPick.round, ownPick.originalTeamId))) {
      return 'A pick committed as the rollover for a protected pick cannot be used in a swap.';
    }
    if (isProtectionTarget(ownPick)) {
      return 'A protection rollover pick cannot be used in a swap in the same deal.';
    }
    if (outgoingPickIds.includes(ownPick.id)) {
      return 'The team holding a swap cannot trade its own first-round pick in the same draft.';
    }
    if (
      futurePicks.some(
        (p) =>
          p.id !== fp.id &&
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          (p.swap?.holderTeamId === holderId || pickSwaps[p.id] === holderId)
      )
    ) {
      return 'A team can hold only one swap right in a draft.';
    }
    if (pickSwaps[ownPick.id] === grantorId) {
      return 'A swap between the same two picks cannot go both ways.';
    }
    // No multi-team swap chains: a team that already holds a swap right in a
    // draft cannot grant another swap in that same draft (directly or via a
    // swap in this deal). Otherwise the two swaps can move a slot neither team owns.
    const grantorHoldsSwap =
      futurePicks.some(
        (p) =>
          p.id !== fp.id &&
          p.seasonYear === fp.seasonYear &&
          p.round === 1 &&
          p.swap?.holderTeamId === grantorId
      ) ||
      Object.entries(pickSwaps).some(([otherId, otherHolder]) => {
        if (otherId === fp.id || otherHolder !== grantorId) return false;
        const other = futurePicks.find((p) => p.id === otherId);
        return (
          other !== undefined &&
          other.seasonYear === fp.seasonYear &&
          other.round === 1 &&
          other.ownerTeamId !== otherHolder
        );
      });
    if (grantorHoldsSwap) {
      return 'A team that holds a swap right in a draft cannot grant another swap in that draft.';
    }
  }
  return null;
}

export function validateTrade(
  teamAId: string,
  teamBId: string,
  outgoingFromAIds: string[],
  outgoingFromBIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  outgoingPicksFromAIds: string[] = [],
  outgoingPicksFromBIds: string[] = [],
  salaryCap = BASE_SALARY_CAP,
  pickProtections: Record<string, PickProtection> = {},
  pickSwaps: Record<string, string> = {},
  /** Draft in progress: picks in that draft cannot add protections or swap rights. */
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and carry up to 20 players. */
  isOffseason = false,
  /** First draft year the Stepien rule checks (see `stepienStartYear`). */
  stepienFromYear?: number
): string | null {
  if (teamAId === teamBId) {
    return 'You cannot trade with your own team.';
  }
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
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const teamA = teamById.get(teamAId);
  const teamB = teamById.get(teamBId);
  const teamLabel = (teamId: string) => {
    const t = teamById.get(teamId);
    return t ? `${t.city} ${t.name}` : 'the other team';
  };
  const teamALabel = teamLabel(teamAId);
  const teamBLabel = teamLabel(teamBId);
  const swapGrantors = new Set<string>();
  for (const [pickId, holderId] of Object.entries(pickSwaps)) {
    const fp = futurePicks.find((p) => p.id === pickId);
    if (!fp) continue;
    if (fp.swap) {
      // Existing swap right: the current holder is the team giving it up.
      // A no-op entry (holder unchanged) still counts both sides as present
      // so the swap rules report the real error.
      swapGrantors.add(fp.swap.holderTeamId);
      if (fp.swap.holderTeamId === holderId) swapGrantors.add(fp.ownerTeamId);
    } else if (fp.ownerTeamId !== holderId) {
      swapGrantors.add(fp.ownerTeamId);
    }
  }
  const hasAssetsA =
    outgoingFromAIds.length > 0 ||
    outgoingPicksFromAIds.length > 0 ||
    swapGrantors.has(teamAId);
  const hasAssetsB =
    outgoingFromBIds.length > 0 ||
    outgoingPicksFromBIds.length > 0 ||
    swapGrantors.has(teamBId);
  if (!hasAssetsA || !hasAssetsB) {
    return 'Select at least one player or draft pick from each team.';
  }
  if (
    new Set(outgoingFromAIds).size !== outgoingFromAIds.length ||
    new Set(outgoingFromBIds).size !== outgoingFromBIds.length ||
    new Set(outgoingPicksFromAIds).size !== outgoingPicksFromAIds.length ||
    new Set(outgoingPicksFromBIds).size !== outgoingPicksFromBIds.length
  ) {
    return 'Duplicate assets in trade.';
  }

  // One pass over the player pool collects both rosters' ids/counts, cap
  // hits (including outgoing salaries) and payroll before the trade.
  const outASet = new Set(outgoingFromAIds);
  const outBSet = new Set(outgoingFromBIds);
  const rosterAIds = new Set<string>();
  const rosterBIds = new Set<string>();
  let rosterCountA = 0;
  let rosterCountB = 0;
  let payrollBeforeA = 0;
  let payrollBeforeB = 0;
  let outASalary = 0;
  let outBSalary = 0;
  let standardOutA = 0;
  let standardOutB = 0;
  let twoWayCountA = 0;
  let twoWayCountB = 0;
  let twoWayOutA = 0;
  let twoWayOutB = 0;
  for (const p of players) {
    if (p.teamId === teamAId) {
      rosterAIds.add(p.id);
      const standard = !isTwoWayPlayer(p);
      if (standard) rosterCountA += 1;
      else twoWayCountA += 1;
      const hit = getContractCapHit(p.contract);
      payrollBeforeA += hit;
      if (outASet.has(p.id)) {
        outASalary += hit;
        if (standard) standardOutA += 1;
        else twoWayOutA += 1;
      }
    } else if (p.teamId === teamBId) {
      rosterBIds.add(p.id);
      const standard = !isTwoWayPlayer(p);
      if (standard) rosterCountB += 1;
      else twoWayCountB += 1;
      const hit = getContractCapHit(p.contract);
      payrollBeforeB += hit;
      if (outBSet.has(p.id)) {
        outBSalary += hit;
        if (standard) standardOutB += 1;
        else twoWayOutB += 1;
      }
    }
  }
  payrollBeforeA += (teamA?.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
  payrollBeforeB += (teamB?.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);

  // Every outgoing player must actually be on the team sending him
  if (
    !outgoingFromAIds.every((id) => rosterAIds.has(id)) ||
    !outgoingFromBIds.every((id) => rosterBIds.has(id))
  ) {
    return 'One or more players are not on the expected roster.';
  }

  // No-trade clauses: a player with one must approve the destination. He
  // compares the receiving team's record and roster strength to his current
  // situation and vetoes clearly worse landing spots.
  const vetoA = ntcVetoedPlayers(teamAId, teamBId, outgoingFromAIds, teams, players);
  const vetoB = ntcVetoedPlayers(teamBId, teamAId, outgoingFromBIds, teams, players);
  if (vetoA.length > 0 || vetoB.length > 0) {
    const veto = [...vetoA, ...vetoB][0];
    return veto.consent.reason;
  }

  // Every outgoing pick must actually be owned by the team sending it
  const picksAIds = new Set<string>();
  const picksBIds = new Set<string>();
  for (const fp of futurePicks) {
    if (fp.ownerTeamId === teamAId) picksAIds.add(fp.id);
    else if (fp.ownerTeamId === teamBId) picksBIds.add(fp.id);
  }
  if (
    !outgoingPicksFromAIds.every((id) => picksAIds.has(id)) ||
    !outgoingPicksFromBIds.every((id) => picksBIds.has(id))
  ) {
    return 'One or more draft picks are not owned by the sending team.';
  }

  // NBA-style pick protections and pick swaps (rules shared with the 3-team
  // validator). Protections: a team's own first-round pick traded in this deal
  // can carry a top-N or lottery protection for 1 to 3 drafts; the protection
  // travels with the pick and its next-year targets must exist, stay owned by
  // the original team and not be committed to another protection. Swaps: a
  // team can give the other team the right to swap a first-round pick it owns
  // with the other team's own first-round pick in the same draft; the granting
  // team keeps its pick.
  const encumbered = encumberedPickKeys(futurePicks);
  const protectionError = validateProtectionRules(
    [
      ...outgoingPicksFromAIds.map((pickId) => ({ pickId, senderId: teamAId })),
      ...outgoingPicksFromBIds.map((pickId) => ({ pickId, senderId: teamBId })),
    ],
    pickProtections,
    futurePicks,
    encumbered,
    pickSwaps
  );
  if (protectionError) return protectionError;
  const swapError = validateSwapRules(
    [teamAId, teamBId],
    [...outgoingPicksFromAIds, ...outgoingPicksFromBIds],
    pickSwaps,
    futurePicks,
    encumbered,
    pickProtections
  );
  if (swapError) return swapError;

  // Roster limits count standard players only (two-way deals are separate).
  const newCountA = rosterCountA - standardOutA + standardOutB;
  const newCountB = rosterCountB - standardOutB + standardOutA;

  // A trade may not push a team past a limit, but it may move a team back toward
  // it (the offseason limit is 20 standard players; the season limit is 15).
  const rosterLimit = isOffseason ? OFFSEASON_MAX_ROSTER_SIZE : MAX_ROSTER_SIZE;
  if (
    (newCountA > rosterLimit && newCountA > rosterCountA) ||
    (newCountB > rosterLimit && newCountB > rosterCountB)
  ) {
    const over = [
      newCountA > rosterLimit && newCountA > rosterCountA ? teamALabel : null,
      newCountB > rosterLimit && newCountB > rosterCountB ? teamBLabel : null,
    ]
      .filter(Boolean)
      .join(' and ');
    return `Trade exceeds max roster size (${rosterLimit}) for ${over}. Two-way players do not count toward the limit.`;
  }
  if (
    !isOffseason &&
    ((newCountA < MIN_ROSTER_SIZE && newCountA < rosterCountA) ||
      (newCountB < MIN_ROSTER_SIZE && newCountB < rosterCountB))
  ) {
    const under = [
      newCountA < MIN_ROSTER_SIZE && newCountA < rosterCountA ? teamALabel : null,
      newCountB < MIN_ROSTER_SIZE && newCountB < rosterCountB ? teamBLabel : null,
    ]
      .filter(Boolean)
      .join(' and ');
    return `Trade leaves ${under} below ${MIN_ROSTER_SIZE} players.`;
  }
  // Two-way deals are separate from the 15-man limit, but each team can carry
  // at most two of them. Like the standard roster limit, a trade can move a
  // team back toward the limit but not push it further past it.
  const newTwoWayA = twoWayCountA - twoWayOutA + twoWayOutB;
  const newTwoWayB = twoWayCountB - twoWayOutB + twoWayOutA;
  if (
    (newTwoWayA > MAX_TWO_WAY_PLAYERS && newTwoWayA > twoWayCountA) ||
    (newTwoWayB > MAX_TWO_WAY_PLAYERS && newTwoWayB > twoWayCountB)
  ) {
    return `Trade exceeds the two-way limit (${MAX_TWO_WAY_PLAYERS} per team).`;
  }

  const payrollAfterA = payrollBeforeA - outASalary + outBSalary;
  const payrollAfterB = payrollBeforeB - outBSalary + outASalary;

  // NBA-style salary matching: cap space absorbs mismatched salary, so the
  // 125% + $100K rule only binds a team whose post-trade payroll lands over
  // the cap. Under-cap teams can take on extra salary outright (real
  // "absorb a contract for assets" trades). Still only enforced when both
  // sides send players — pick-only deals let the pick side absorb salary.
  const bothSidesSendPlayers = outgoingFromAIds.length > 0 && outgoingFromBIds.length > 0;
  const secondApron = secondApronLine(salaryCap);
  if (bothSidesSendPlayers && (outASalary > 0 || outBSalary > 0)) {
    // Second apron: a team over 130% of the cap cannot take back more salary
    // than it sends (no 125% + $100K matching for it).
    if (payrollAfterA > secondApron && outBSalary > outASalary) {
      return `Second apron: ${teamALabel} cannot take back more salary than it sends.`;
    }
    if (payrollAfterB > secondApron && outASalary > outBSalary) {
      return `Second apron: ${teamBLabel} cannot take back more salary than it sends.`;
    }
    if (
      payrollAfterA > salaryCap &&
      outBSalary > outASalary * 1.25 + 100_000
    ) {
      return `Salaries do not match within the 125% + $100K trade rule — ${teamALabel} would be over the cap.`;
    }
    if (
      payrollAfterB > salaryCap &&
      outASalary > outBSalary * 1.25 + 100_000
    ) {
      return `Salaries do not match within the 125% + $100K trade rule — ${teamBLabel} would be over the cap.`;
    }
  }
  // Salary absorption (NBA-style): a team that takes back salary without
  // sending a player (pick-only return) can cover it only with its cap room
  // and/or its traded player exception. There is no other payroll ceiling on
  // trades — a team that sends players back is limited only by the
  // 125% + $100K match above, so over-cap teams can make salary-matched trades
  // and under-cap teams can absorb contracts outright.
  const absorption = (
    teamId: string,
    sentPlayerCount: number,
    incoming: number,
    payrollBefore: number
  ): { ok: boolean; tpeUsed: number } => {
    if (sentPlayerCount > 0 || incoming <= 0) return { ok: true, tpeUsed: 0 };
    const capRoom = Math.max(0, salaryCap - payrollBefore);
    // Second apron teams cannot use a traded player exception.
    const tpe =
      payrollBefore > secondApron
        ? 0
        : (teamById.get(teamId)?.tradeExceptionAmount ?? 0);
    const tpeUsed = Math.min(tpe, Math.max(0, incoming - capRoom));
    return { ok: incoming <= capRoom + tpe, tpeUsed };
  };
  const absorbA = absorption(teamAId, outgoingFromAIds.length, outBSalary, payrollBeforeA);
  const absorbB = absorption(teamBId, outgoingFromBIds.length, outASalary, payrollBeforeB);
  if (!absorbA.ok) {
    return `${teamALabel} cannot absorb the incoming salary — no cap room or trade exception covers it.`;
  }
  if (!absorbB.ok) {
    return `${teamBLabel} cannot absorb the incoming salary — no cap room or trade exception covers it.`;
  }

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const hasOutgoingFirst = futurePicks.some(
    (fp) => fp.round === 1 && (outPickASet.has(fp.id) || outPickBSet.has(fp.id))
  );
  if (hasOutgoingFirst) {
    // Match executeTrade: moved picks carry their new protection (and drop an
    // old one if they return to their original team), so protections created in
    // this deal encumber the sender's rollover targets for the Stepien check.
    const transferPick = (fp: FutureDraftPick, newOwner: string): FutureDraftPick => {
      const protection = pickProtections[fp.id];
      const nextPick: FutureDraftPick = { ...fp, ownerTeamId: newOwner };
      delete nextPick.protection;
      if (protection && newOwner !== fp.originalTeamId) {
        nextPick.protection = { ...protection };
      }
      return nextPick;
    };
    const updatedFuturePicks = futurePicks.map((fp) => {
      if (outPickASet.has(fp.id)) return transferPick(fp, teamBId);
      if (outPickBSet.has(fp.id)) return transferPick(fp, teamAId);
      return fp;
    });

    const stepienA = violatesStepienRule(
      teamAId,
      updatedFuturePicks,
      outgoingPicksFromAIds,
      futurePicks,
      stepienFromYear
    );
    const stepienB = violatesStepienRule(
      teamBId,
      updatedFuturePicks,
      outgoingPicksFromBIds,
      futurePicks,
      stepienFromYear
    );
    if (stepienA || stepienB) {
      const who = [stepienA ? teamALabel : null, stepienB ? teamBLabel : null]
        .filter(Boolean)
        .join(' and ');
      return `Stepien Rule: ${who} cannot trade consecutive future 1st-round picks.`;
    }
  }

  return null;
}

export function executeTrade(
  teamAId: string,
  teamBId: string,
  outgoingFromAIds: string[],
  outgoingFromBIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  outgoingPicksFromAIds: string[] = [],
  outgoingPicksFromBIds: string[] = [],
  currentSeasonYear?: number,
  salaryCap = BASE_SALARY_CAP,
  pickProtections: Record<string, PickProtection> = {},
  pickSwaps: Record<string, string> = {},
  draftMarket?: DraftPickMarket | null,
  lockedPickRightsSeasonYear?: number,
  /** Offseason: teams may trade below the minimum roster size and fill later. */
  isOffseason = false,
  /** First draft year the Stepien rule checks (see `stepienStartYear`). */
  stepienFromYear?: number
): ActionResult<{ players: Player[]; teams: Team[]; futurePicks: FutureDraftPick[] }> {
  const validationError = validateTrade(
    teamAId,
    teamBId,
    outgoingFromAIds,
    outgoingFromBIds,
    players,
    teams,
    futurePicks,
    outgoingPicksFromAIds,
    outgoingPicksFromBIds,
    salaryCap,
    pickProtections,
    pickSwaps,
    lockedPickRightsSeasonYear,
    isOffseason,
    stepienFromYear
  );
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const outASalary = players
    .filter((p) => outgoingFromAIds.includes(p.id))
    .reduce((s, p) => s + getContractCapHit(p.contract), 0);
  const outBSalary = players
    .filter((p) => outgoingFromBIds.includes(p.id))
    .reduce((s, p) => s + getContractCapHit(p.contract), 0);

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const transferPick = (fp: FutureDraftPick, newOwner: string): FutureDraftPick => {
    const protection = pickProtections[fp.id];
    const nextPick: FutureDraftPick = { ...fp, ownerTeamId: newOwner };
    // A pick sent back to its original team loses its old protection (it only
    // applies while another team holds the pick); a new protection is ignored.
    delete nextPick.protection;
    if (protection && newOwner !== fp.originalTeamId) {
      nextPick.protection = { ...protection };
    }
    return nextPick;
  };
  const updatedFuturePicks = futurePicks.map((fp) => {
    const swapHolder = pickSwaps[fp.id];
    if (outPickASet.has(fp.id)) return transferPick(fp, teamBId);
    if (outPickBSet.has(fp.id)) return transferPick(fp, teamAId);
    if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
    return fp;
  });

  const inferYear =
    currentSeasonYear ??
    (futurePicks.length > 0 ? Math.min(...futurePicks.map((p) => p.seasonYear)) - 1 : 2026);

  // AI trade acceptance, valued from the partner's own perspective (needs,
  // direction, contracts, age/injury risk, pick timing). See
  // evaluateTradeAcceptance — the Trade screen uses the same function, so the
  // verdict banner always matches what executeTrade will do.
  const partnerTeam = teams.find((t) => t.id === teamBId);
  if (partnerTeam && !partnerTeam.ownerUserId) {
    // Attach any new protections to the picks the CPU partner evaluates, so
    // a protected first-round pick counts at its protected (lower) value.
    const picksForAcceptance = futurePicks.map((fp) => {
      const protection = pickProtections[fp.id];
      return protection ? { ...fp, protection: { ...protection } } : fp;
    });
    const acceptanceCtx = buildTradeContext(
      teams,
      players,
      picksForAcceptance,
      inferYear,
      salaryCap,
      draftMarket
    );
    const acceptance = evaluateTradeAcceptance(
      teamBId,
      outgoingFromAIds,
      outgoingPicksFromAIds,
      outgoingFromBIds,
      outgoingPicksFromBIds,
      players,
      teams,
      picksForAcceptance,
      inferYear,
      salaryCap,
      acceptanceCtx,
      pickSwaps
    );
    if (!acceptance.accepted) {
      return {
        ok: false,
        error: `${partnerTeam.city} ${partnerTeam.name} declined: ${
          acceptance.reasons[0] ?? 'offer value is too low'
        }.`,
      };
    }
  }

  const outASet = new Set(outgoingFromAIds);
  const outBSet = new Set(outgoingFromBIds);

  const movedPlayers = players.map((p) => {
    if (outASet.has(p.id)) return { ...p, teamId: teamBId };
    if (outBSet.has(p.id)) return { ...p, teamId: teamAId };
    return p;
  });
  const updatedPlayers = clampTeamRotationMinutes(
    clampTeamRotationMinutes(movedPlayers, teamAId),
    teamBId
  );

  // Traded player exceptions: a team that sends out more salary than it takes
  // back (and receives a player) earns an exception up to the mid-level amount.
  // An absorbing team (no players sent) spends the part of its exception that
  // covers salary above its cap room.
  const tpeCap = midLevelExceptionAmount(salaryCap);
  const tpeFor = (sent: number, received: number, gotPlayer: boolean) =>
    gotPlayer && sent > received ? Math.min(sent - received, tpeCap) : 0;
  const tpeA = tpeFor(outASalary, outBSalary, outgoingFromBIds.length > 0);
  const tpeB = tpeFor(outBSalary, outASalary, outgoingFromAIds.length > 0);
  const tpeUsedBy = (
    payrollBefore: number,
    sentPlayerCount: number,
    incoming: number,
    teamId: string
  ) => {
    if (sentPlayerCount > 0 || incoming <= 0) return 0;
    const capRoom = Math.max(0, salaryCap - payrollBefore);
    // Second apron teams cannot use a traded player exception.
    const tpe =
      payrollBefore > secondApronLine(salaryCap)
        ? 0
        : (teams.find((t) => t.id === teamId)?.tradeExceptionAmount ?? 0);
    return Math.min(tpe, Math.max(0, incoming - capRoom));
  };
  // Payroll before the trade (players have not moved yet in this array).
  const payrollBeforeA = getTeamPayroll(teamAId, players, teams);
  const payrollBeforeB = getTeamPayroll(teamBId, players, teams);
  const tpeUsedA = tpeUsedBy(payrollBeforeA, outgoingFromAIds.length, outBSalary, teamAId);
  const tpeUsedB = tpeUsedBy(payrollBeforeB, outgoingFromBIds.length, outASalary, teamBId);
  const nextTpe = (current: number | undefined, grant: number, used: number) => {
    const remaining = Math.max(0, (current ?? 0) - used);
    return grant > 0 ? Math.max(remaining, grant) : remaining;
  };

  // Ensure both teams still have valid starters
  const updatedTeams = teams.map((t) => {
    if (t.id === teamAId && (tpeA > 0 || tpeUsedA > 0)) {
      t = { ...t, tradeExceptionAmount: nextTpe(t.tradeExceptionAmount, tpeA, tpeUsedA) };
    }
    if (t.id === teamBId && (tpeB > 0 || tpeUsedB > 0)) {
      t = { ...t, tradeExceptionAmount: nextTpe(t.tradeExceptionAmount, tpeB, tpeUsedB) };
    }
    if (t.id !== teamAId && t.id !== teamBId) return t;
    return repairStartingLineup(t, updatedPlayers);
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


/**
 * Builds a counteroffer for a declined proposal: keeps the partner's outgoing
 * assets the user asked for and adds the cheapest user assets (players and/or
 * picks) that make the partner accept and the deal pass every hard rule.
 * Returns null when no simple add-on makes the deal work (for example when the
 * partner will not move a core piece at any price).
 */
export function buildTradeCounterOffer(
  userTeamId: string,
  partnerTeamId: string,
  userOutgoingPlayerIds: string[],
  partnerOutgoingPlayerIds: string[],
  userOutgoingPickIds: string[],
  partnerOutgoingPickIds: string[],
  players: Player[],
  teams: Team[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false,
  stepienFromYear?: number
): TradeCounter | null {
  const partner = teams.find((t) => t.id === partnerTeamId);
  if (!partner || partner.ownerUserId) return null;
  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);

  const accepts = (userPlayers: string[], userPicks: string[]): boolean => {
    const verdict = evaluateTradeAcceptance(
      partnerTeamId,
      userPlayers,
      userPicks,
      partnerOutgoingPlayerIds,
      partnerOutgoingPickIds,
      players,
      teams,
      futurePicks,
      seasonYear,
      salaryCap,
      ctx
    );
    if (!verdict.accepted) return false;
    return (
      validateTrade(
        userTeamId,
        partnerTeamId,
        userPlayers,
        partnerOutgoingPlayerIds,
        players,
        teams,
        futurePicks,
        userPicks,
        partnerOutgoingPickIds,
        salaryCap,
        {},
        {},
        undefined,
        isOffseason,
        stepienFromYear
      ) === null
    );
  };
  // A valid, accepted offer needs no counter.
  if (accepts(userOutgoingPlayerIds, userOutgoingPickIds)) return null;

  const playerValue = (p: Player) => playerTradeValueForTeam(p, partnerTeamId, players, teams, salaryCap, ctx);
  const pickValue = (fp: FutureDraftPick) =>
    draftPickTradeValueForTeam(fp, partnerTeamId, players, teams, seasonYear, salaryCap, ctx);

  const userRoster = ctx.rosterByTeam.get(userTeamId) ?? [];
  const addPlayers = userRoster
    .filter((p) => !userOutgoingPlayerIds.includes(p.id))
    .sort((a, b) => playerValue(a) - playerValue(b))
    .slice(0, 8);
  const addPicks = futurePicks
    .filter((fp) => fp.ownerTeamId === userTeamId && !userOutgoingPickIds.includes(fp.id))
    .sort((a, b) => pickValue(a) - pickValue(b))
    .slice(0, 4);

  const combos: { players: Player[]; picks: FutureDraftPick[]; cost: number }[] = [];
  for (const p of addPlayers) {
    combos.push({ players: [p], picks: [], cost: playerValue(p) });
  }
  for (const fp of addPicks) {
    combos.push({ players: [], picks: [fp], cost: pickValue(fp) });
  }
  for (const p of addPlayers) {
    for (const fp of addPicks) {
      combos.push({ players: [p], picks: [fp], cost: playerValue(p) + pickValue(fp) });
    }
  }
  for (let i = 0; i < addPlayers.length; i++) {
    for (let j = i + 1; j < addPlayers.length; j++) {
      combos.push({
        players: [addPlayers[i], addPlayers[j]],
        picks: [],
        cost: playerValue(addPlayers[i]) + playerValue(addPlayers[j]),
      });
    }
  }
  for (let i = 0; i < addPicks.length; i++) {
    for (let j = i + 1; j < addPicks.length; j++) {
      combos.push({
        players: [],
        picks: [addPicks[i], addPicks[j]],
        cost: pickValue(addPicks[i]) + pickValue(addPicks[j]),
      });
    }
  }
  combos.sort((a, b) => a.cost - b.cost);

  for (const c of combos.slice(0, 60)) {
    const userPlayers = [...userOutgoingPlayerIds, ...c.players.map((p) => p.id)];
    const userPicks = [...userOutgoingPickIds, ...c.picks.map((fp) => fp.id)];
    if (!accepts(userPlayers, userPicks)) continue;
    return {
      userPlayerIds: userPlayers,
      userPickIds: userPicks,
      partnerPlayerIds: partnerOutgoingPlayerIds,
      partnerPickIds: partnerOutgoingPickIds,
      addedPlayerIds: c.players.map((p) => p.id),
      addedPickIds: c.picks.map((fp) => fp.id),
    };
  }
  return null;
}

/** One realistic trade package found for a player. */
