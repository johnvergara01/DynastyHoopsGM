/**
 * Trade Finder: realistic valid trade packages for one player.
 * Split from gmActions.ts; gmActions re-exports every symbol.
 */

import { BASE_SALARY_CAP } from './contracts';
import {
  buildTradeContext,
  draftPickTradeValueForTeam,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  pickKey,
  playerTradeValue,
  playerTradeValueForTeam,
  tradeAssetWinNowWeight
} from './tradeValue';
import { validateTrade } from './tradeRules';
import { DraftPickMarket, FutureDraftPick, PickProtection, Player, Team } from './types';
import { pickStateKey } from './pickStateKey';

export interface TradeFinderPackage {
  partnerTeamId: string;
  userPlayerIds: string[];
  userPickIds: string[];
  partnerPlayerIds: string[];
  partnerPickIds: string[];
  /** Package values from the user's perspective (incoming / outgoing) */
  userIncomingValue: number;
  userOutgoingValue: number;
  /** Package values from the partner's perspective (incoming / outgoing) */
  partnerIncomingValue: number;
  partnerOutgoingValue: number;
  /** Swap rights in the package (pickId -> holder team id); the pick stays with its owner */
  pickSwaps?: Record<string, string>;
  /** Protections the CPU partner attaches to its own outgoing first-round picks */
  pickProtections?: Record<string, PickProtection>;
}

/**
 * Trade Finder: finds realistic valid trade packages for one player.
 *
 * If the player is on the user's team, packages send him out and bring back
 * assets from one CPU team. If he is on another team, packages bring him in
 * and send assets from the user's team. Every package must pass every hard
 * rule (validateTrade) and the full acceptance rule for the CPU partner, so
 * the CPU team says yes. The user's side must also get fair neutral market
 * value (95%-220% of what he gives up), so one-sided ripoffs are never shown.
 * Results are sorted by how balanced the values are and capped at maxResults.
 */
export function findTradePackages(
  userTeamId: string,
  playerId: string,
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  maxResults = 5,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false,
  /** First draft year the Stepien rule checks (current/past draft picks are ignored). */
  stepienFromYear?: number
): TradeFinderPackage[] {
  const target = players.find((p) => p.id === playerId);
  if (!target || !target.teamId) return [];
  if (!teams.some((t) => t.id === userTeamId)) return [];
  const userIsSelling = target.teamId === userTeamId;
  const partnerIds = userIsSelling
    ? teams.filter((t) => t.id !== userTeamId && !t.ownerUserId).map((t) => t.id)
    : teams
        .filter((t) => t.id === target.teamId && !t.ownerUserId)
        .map((t) => t.id);
  if (partnerIds.length === 0) return [];

  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);
  const playerVal = (p: Player, teamId: string) =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const pickVal = (fp: FutureDraftPick, teamId: string) =>
    draftPickTradeValueForTeam(fp, teamId, players, teams, seasonYear, salaryCap, ctx);
  // Neutral market values used for the user's side of the fairness check.
  // Cached by pick state so protected variants do not collide with the base pick.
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

  // Small pool of players to offer: the best tradeable players plus players
  // whose salary is closest to the target's (for salary matching).
  const bundlePlayerIds = (teamId: string, excludeId: string | undefined): Player[] => {
    const roster = (ctx.rosterByTeam.get(teamId) ?? []).filter((p) => p.id !== excludeId);
    // Untouchable players stay in the pool: the acceptance rule decides
    // whether a package is enough to move one.
    const offerable = roster;
    const byValue = [...offerable]
      .sort((a, b) => playerVal(b, teamId) - playerVal(a, teamId))
      .slice(0, 4);
    const bySalary = [...offerable]
      .sort(
        (a, b) =>
          Math.abs(a.contract.annualSalary - target.contract.annualSalary) -
          Math.abs(b.contract.annualSalary - target.contract.annualSalary)
      )
      .slice(0, 4);
    const out: Player[] = [];
    for (const p of [...byValue, ...bySalary]) {
      if (!out.some((x) => x.id === p.id)) out.push(p);
    }
    return out.slice(0, 8);
  };

  const bundlePickIds = (teamId: string): FutureDraftPick[] => {
    const owned = futurePicks
      .filter((fp) => fp.ownerTeamId === teamId)
      .sort((a, b) => pickVal(b, teamId) - pickVal(a, teamId));
    const out: FutureDraftPick[] = [];
    for (const fp of [...owned.slice(0, 3), owned[owned.length - 1]]) {
      if (fp && !out.some((x) => x.id === fp.id)) out.push(fp);
    }
    return out.slice(0, 4);
  };

  const bundlesFor = (teamId: string, excludeId: string | undefined) => {
    const pool = bundlePlayerIds(teamId, excludeId);
    const picks = bundlePickIds(teamId);
    const bundles: { players: string[]; picks: string[] }[] = [];
    for (const p of pool) bundles.push({ players: [p.id], picks: [] });
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        bundles.push({ players: [pool[i].id, pool[j].id], picks: [] });
      }
    }
    for (const p of pool.slice(0, 6)) {
      for (const fp of picks.slice(0, 3)) {
        bundles.push({ players: [p.id], picks: [fp.id] });
      }
    }
    for (const fp of picks) bundles.push({ players: [], picks: [fp.id] });
    if (picks.length >= 2) {
      bundles.push({ players: [], picks: picks.slice(0, 2).map((fp) => fp.id) });
    }
    if (picks.length >= 3) {
      bundles.push({ players: [], picks: picks.slice(0, 3).map((fp) => fp.id) });
    }
    return bundles;
  };

  interface Candidate {
    userPlayers: string[];
    userPicks: string[];
    partnerPlayers: string[];
    partnerPicks: string[];
    userIncomingValue: number;
    userOutgoingValue: number;
    partnerIncomingValue: number;
    partnerOutgoingValue: number;
    pickSwaps?: Record<string, string>;
    pickProtections?: Record<string, PickProtection>;
    balance: number;
  }

  const found: { pkg: TradeFinderPackage; balance: number }[] = [];
  const seen = new Set<string>();
  const targetNeutral = playerTradeValue(target);
  const encumbered = encumberedPickKeys(futurePicks);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  // Swap rights a team can grant: its own eligible firsts when the holder
  // also owns its own eligible first in the same draft.
  const swapGrantsFrom = (grantorId: string, holderId: string): FutureDraftPick[] =>
    futurePicks
      .filter(
        (fp) =>
          eligibleOwnFirst(fp, grantorId) &&
          futurePicks.some(
            (own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, holderId)
          )
      )
      .sort((a, b) => a.seasonYear - b.seasonYear)
      .slice(0, 2);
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
  // Protections the CPU partner can attach to its own outgoing first-round
  // pick (same options the CPU uses in its trade offers). A protected pick is
  // worth less to the user, but also costs the partner less to give up.
  const protectionOptions = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];

  for (const partnerId of partnerIds) {
    const targetValueForPartner = playerVal(target, partnerId);
    const partnerWinNow = tradeAssetWinNowWeight(ctx.directionByTeam.get(partnerId));
    const bundles = userIsSelling
      ? bundlesFor(partnerId, undefined)
      : bundlesFor(userTeamId, target.id);
    // Selling: other user assets the user can add alongside the shopped player
    // (best players by value, cheapest salary filler and best picks).
    const extraChoices: { players: string[]; picks: string[] }[] = [
      { players: [], picks: [] },
    ];
    if (userIsSelling) {
      const userPool = (ctx.rosterByTeam.get(userTeamId) ?? []).filter(
        (p) => p.id !== target.id
      );
      const topPlayers = [...userPool]
        .sort((a, b) => playerTradeValue(b) - playerTradeValue(a))
        .slice(0, 2);
      const cheapPlayer = [...userPool]
        .sort((a, b) => a.contract.annualSalary - b.contract.annualSalary)
        .slice(0, 1);
      const extraPlayers: Player[] = [];
      for (const p of [...topPlayers, ...cheapPlayer]) {
        if (!extraPlayers.some((x) => x.id === p.id)) extraPlayers.push(p);
      }
      const extraPicks = futurePicks
        .filter((fp) => fp.ownerTeamId === userTeamId)
        .sort((a, b) => neutralPickVal(b) - neutralPickVal(a))
        .slice(0, 2);
      for (const p of extraPlayers) extraChoices.push({ players: [p.id], picks: [] });
      for (const fp of extraPicks) extraChoices.push({ players: [], picks: [fp.id] });
    }
    // Extra-asset values for this partner, computed once.
    const extraInfo = extraChoices.map((extra) => ({
      extra,
      neutral:
        extra.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
        extra.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0),
      partnerValue:
        extra.players.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
        extra.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0),
    }));
    // Swap rights the other side can add: the CPU grants the user a swap on its
    // own first when the user is selling; the user grants the CPU a swap on its
    // own first when the user is buying.
    const swapHolder = userIsSelling ? userTeamId : partnerId;
    const swapChoices = swapGrantsFrom(userIsSelling ? partnerId : userTeamId, swapHolder);
    const candidates: Candidate[] = [];
    for (const bundle of bundles) {
      const bundleNeutral =
        bundle.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
        bundle.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0);
      const bundlePartnerValue =
        bundle.players.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
        bundle.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0);
      // The partner can also protect its own first-round picks it sends when
      // the user is selling (the protection travels with the pick).
      const protectionChoices = userIsSelling
        ? Array.from(new Set(bundle.picks))
            .map((id) => pickById.get(id))
            .filter((fp): fp is FutureDraftPick => fp !== undefined && eligibleOwnFirst(fp, partnerId))
            .slice(0, 2)
            .flatMap((fp) =>
              protectionOptions(fp).map((protection) => ({ protectPick: fp, protection }))
            )
        : [];
      const variants: {
        swapPick?: FutureDraftPick;
        protectPick?: FutureDraftPick;
        protection?: PickProtection;
      }[] = [{}, ...swapChoices.map((fp) => ({ swapPick: fp })), ...protectionChoices];
      for (const variant of variants) {
        const swapValue = variant.swapPick ? swapNeutralValue(variant.swapPick, swapHolder) : 0;
        const swapPartnerValue = swapValue * (1 - 0.4 * partnerWinNow);
        const pickSwaps = variant.swapPick ? { [variant.swapPick.id]: swapHolder } : undefined;
        let userBundleValue = bundleNeutral;
        let partnerBundleValue = bundlePartnerValue;
        let pickProtections: Record<string, PickProtection> | undefined;
        if (variant.protectPick && variant.protection) {
          const protectedPick: FutureDraftPick = {
            ...variant.protectPick,
            protection: { ...variant.protection },
          };
          userBundleValue =
            bundleNeutral -
            neutralPickVal(variant.protectPick) +
            neutralPickVal(protectedPick);
          partnerBundleValue =
            bundlePartnerValue -
            pickVal(variant.protectPick, partnerId) +
            neutralPickVal(protectedPick) * (1 - 0.4 * partnerWinNow);
          pickProtections = { [variant.protectPick.id]: { ...variant.protection } };
        }
        const userIncoming = userBundleValue + swapValue;
        const partnerOutgoing = partnerBundleValue + swapPartnerValue;
        for (const info of extraInfo) {
          const extra = info.extra;
          // Value prefilter: the user's side uses neutral market values and the
          // partner's side uses its own team-relative values. The full rules run
          // below only for the best-balanced candidates.
          const userIn = userIsSelling ? userIncoming : targetNeutral;
          const userOut = userIsSelling ? targetNeutral + info.neutral : userIncoming;
          const partnerIn = userIsSelling
            ? targetValueForPartner + info.partnerValue
            : partnerOutgoing;
          const partnerOut = userIsSelling
            ? partnerOutgoing
            : targetValueForPartner;
          if (userIn + 0.01 < userOut * 0.85) continue;
          if (partnerIn + 0.01 < partnerOut * 0.9) continue;
          if (userIn > userOut * 2.2 + 5) continue;
          if (partnerIn > partnerOut * 2.2 + 5) continue;
          const balance = Math.abs(userIn - userOut) + Math.abs(partnerIn - partnerOut);
          candidates.push(
            userIsSelling
              ? {
                  userPlayers: [target.id, ...extra.players],
                  userPicks: extra.picks,
                  partnerPlayers: bundle.players,
                  partnerPicks: bundle.picks,
                  userIncomingValue: userIn,
                  userOutgoingValue: userOut,
                  partnerIncomingValue: partnerIn,
                  partnerOutgoingValue: partnerOut,
                  ...(pickSwaps ? { pickSwaps } : {}),
                  ...(pickProtections ? { pickProtections } : {}),
                  balance,
                }
              : {
                  userPlayers: bundle.players,
                  userPicks: bundle.picks,
                  partnerPlayers: [target.id],
                  partnerPicks: [],
                  userIncomingValue: userIn,
                  userOutgoingValue: userOut,
                  partnerIncomingValue: partnerIn,
                  partnerOutgoingValue: partnerOut,
                  ...(pickSwaps ? { pickSwaps } : {}),
                  balance,
                }
          );
        }
      }
    }
    candidates.sort((a, b) => a.balance - b.balance);
    // Keep two slots for packages where the user adds assets alongside the
    // shopped player, so those are tried as well as one-for-one deals.
    const hasUserExtra = (c: Candidate) =>
      userIsSelling && c.userPlayers.length + c.userPicks.length > 1;
    const preferred: Candidate[] = [];
    if (userIsSelling) {
      for (const c of candidates) {
        if (preferred.length >= 2) break;
        if (hasUserExtra(c)) preferred.push(c);
      }
    }
    const preferredSet = new Set(preferred);
    const ordered = [...preferred, ...candidates.filter((c) => !preferredSet.has(c))];
    let checkedForPartner = 0;
    for (const c of ordered) {
      if (checkedForPartner >= 12) break;
      const swapKey = c.pickSwaps ? Object.keys(c.pickSwaps).join(',') : '';
      const protectionKey = c.pickProtections
        ? Object.entries(c.pickProtections)
            .map(([id, p]) => `${id}:${p.lottery ? 'L' : p.topN}`)
            .join(',')
        : '';
      const key = `${partnerId}:${c.userPlayers.join(',')}:${c.partnerPlayers.join(',')}:${c.userPicks.join(',')}:${c.partnerPicks.join(',')}:${swapKey}:${protectionKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checkedForPartner += 1;
      if (
        validateTrade(
          userTeamId,
          partnerId,
          c.userPlayers,
          c.partnerPlayers,
          players,
          teams,
          futurePicks,
          c.userPicks,
          c.partnerPicks,
          salaryCap,
          c.pickProtections ?? {},
          c.pickSwaps ?? {},
          undefined,
          isOffseason,
          stepienFromYear
        ) !== null
      ) {
        continue;
      }
      // Valuation sees the new protection on the pick the partner sends.
      const accPicks = c.pickProtections
        ? futurePicks.map((fp) =>
            c.pickProtections![fp.id]
              ? { ...fp, protection: { ...c.pickProtections![fp.id] } }
              : fp
          )
        : futurePicks;
      const accCtx = c.pickProtections
        ? { ...ctx, picks: accPicks, pickValues: new Map<string, number>() }
        : ctx;
      const partnerAcc = evaluateTradeAcceptance(
        partnerId,
        c.userPlayers,
        c.userPicks,
        c.partnerPlayers,
        c.partnerPicks,
        players,
        teams,
        accPicks,
        seasonYear,
        salaryCap,
        accCtx,
        c.pickSwaps ?? {}
      );
      if (!partnerAcc.accepted) continue;
      // The user's side must also get fair market value (at least 95% of what
      // he gives up, by neutral value). This keeps one-sided ripoffs out.
      if (c.userIncomingValue + 0.01 < c.userOutgoingValue * 0.95) continue;
      found.push({
        pkg: {
          partnerTeamId: partnerId,
          userPlayerIds: c.userPlayers,
          userPickIds: c.userPicks,
          partnerPlayerIds: c.partnerPlayers,
          partnerPickIds: c.partnerPicks,
          userIncomingValue: c.userIncomingValue,
          userOutgoingValue: c.userOutgoingValue,
          partnerIncomingValue: partnerAcc.incoming,
          partnerOutgoingValue: partnerAcc.outgoing,
          ...(c.pickSwaps ? { pickSwaps: c.pickSwaps } : {}),
          ...(c.pickProtections ? { pickProtections: c.pickProtections } : {}),
        },
        balance:
          Math.abs(c.userIncomingValue - c.userOutgoingValue) +
          Math.abs(partnerAcc.incoming - partnerAcc.outgoing),
      });
    }
  }

  found.sort((a, b) => a.balance - b.balance);
  const out: TradeFinderPackage[] = [];
  const isDuplicate = (x: TradeFinderPackage, p: TradeFinderPackage) =>
    x.partnerTeamId === p.partnerTeamId &&
    x.userPlayerIds.join(',') === p.userPlayerIds.join(',') &&
    x.partnerPlayerIds.join(',') === p.partnerPlayerIds.join(',') &&
    [...x.userPickIds].sort().join(',') === [...p.userPickIds].sort().join(',') &&
    [...x.partnerPickIds].sort().join(',') === [...p.partnerPickIds].sort().join(',') &&
    (x.pickSwaps ? Object.keys(x.pickSwaps).join(',') : '') ===
      (p.pickSwaps ? Object.keys(p.pickSwaps).join(',') : '') &&
    (x.pickProtections ? Object.entries(x.pickProtections).map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`).join(',') : '') ===
      (p.pickProtections ? Object.entries(p.pickProtections).map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`).join(',') : '');
  for (const f of found) {
    const p = f.pkg;
    // Avoid near-duplicate packages from the same partner.
    if (out.some((x) => isDuplicate(x, p))) continue;
    out.push(p);
    if (out.length >= maxResults) break;
  }
  // Reserve a result slot for a package type when the cut has none: when
  // selling, one for a package that sends other user assets along with the
  // shopped player, and one for a package with a protected partner pick.
  const reserve = (
    pred: (p: TradeFinderPackage) => boolean,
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
  if (maxResults >= 2 && userIsSelling) {
    reserve((p) => p.userPlayerIds.length + p.userPickIds.length > 1, out.length - 1);
    reserve(
      (p) => Boolean(p.pickProtections && Object.keys(p.pickProtections).length > 0),
      out.length >= 3 ? out.length - 2 : -1
    );
  }
  return out;
}

/**
 * Trade Finder for a custom user package: the user selects the players and
 * picks to send, and the finder looks for CPU partners that accept that
 * package and send back fair value.
 *
 * Every package must pass every hard rule (validateTrade) and the full
 * acceptance rule for the CPU partner, so the CPU team says yes. The user's
 * side must also get fair neutral market value (95%-220% of what he gives up),
 * so one-sided ripoffs are never shown. Results are sorted by how balanced the
 * values are and capped at maxResults.
 */
export function findTradePackagesForAssets(
  userTeamId: string,
  userPlayerIds: string[],
  userPickIds: string[],
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[] = [],
  seasonYear = 2026,
  salaryCap = BASE_SALARY_CAP,
  maxResults = 5,
  draftMarket?: DraftPickMarket | null,
  isOffseason = false,
  /** First draft year the Stepien rule checks (current/past draft picks are ignored). */
  stepienFromYear?: number
): TradeFinderPackage[] {
  if (!teams.some((t) => t.id === userTeamId)) return [];
  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);
  const playerById = ctx.playerById;
  const pickById = new Map(futurePicks.map((fp) => [fp.id, fp]));
  const userRosterIds = new Set((ctx.rosterByTeam.get(userTeamId) ?? []).map((p) => p.id));
  const sendPlayers = [...new Set(userPlayerIds)].filter((id) => userRosterIds.has(id));
  const sendPicks = [...new Set(userPickIds)].filter(
    (id) => pickById.get(id)?.ownerTeamId === userTeamId
  );
  if (sendPlayers.length + sendPicks.length === 0) return [];
  const partnerIds = teams
    .filter((t) => t.id !== userTeamId && !t.ownerUserId)
    .map((t) => t.id);
  if (partnerIds.length === 0) return [];

  const playerVal = (p: Player, teamId: string) =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const pickVal = (fp: FutureDraftPick, teamId: string) =>
    draftPickTradeValueForTeam(fp, teamId, players, teams, seasonYear, salaryCap, ctx);
  const neutralPickCache = new Map<string, number>();
  const neutralPickVal = (fp: FutureDraftPick): number => {
    const key = pickStateKey(fp);
    const cached = neutralPickCache.get(key);
    if (cached !== undefined) return cached;
    const value = evaluateDraftPickTradeValue(fp, teams, seasonYear, players, undefined, draftMarket);
    neutralPickCache.set(key, value);
    return value;
  };
  const encumbered = encumberedPickKeys(futurePicks);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  const swapGrantsFrom = (grantorId: string, holderId: string): FutureDraftPick[] =>
    futurePicks
      .filter(
        (fp) =>
          eligibleOwnFirst(fp, grantorId) &&
          futurePicks.some(
            (own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, holderId)
          )
      )
      .sort((a, b) => a.seasonYear - b.seasonYear)
      .slice(0, 2);
  const swapValueCache = new Map<string, number>();
  const swapNeutralValue = (fp: FutureDraftPick, holderId: string): number => {
    const key = `${pickStateKey(fp)}|${holderId}`;
    const cached = swapValueCache.get(key);
    if (cached !== undefined) return cached;
    const picksWithSwap = futurePicks.map((x) =>
      x.id === fp.id ? { ...x, swap: { holderTeamId: holderId } } : x
    );
    const value = evaluatePickSwapValue(
      fp,
      holderId,
      picksWithSwap,
      teams,
      seasonYear,
      players,
      draftMarket
    );
    swapValueCache.set(key, value);
    return value;
  };
  const protectionOptions = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];
  const userNeutral =
    sendPlayers.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
    sendPicks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0);
  const userSalary = sendPlayers.reduce(
    (s, id) => s + (playerById.get(id)?.contract.annualSalary ?? 0),
    0
  );

  interface PartnerBundle {
    players: string[];
    picks: string[];
  }
  const bundleKey = (b: PartnerBundle) =>
    `${[...b.players].sort().join(',')}|${[...b.picks].sort().join(',')}`;

  interface Candidate {
    partnerPlayers: string[];
    partnerPicks: string[];
    userIncomingValue: number;
    partnerOutgoingValue: number;
    pickSwaps?: Record<string, string>;
    pickProtections?: Record<string, PickProtection>;
    balance: number;
  }

  const found: { pkg: TradeFinderPackage; balance: number }[] = [];
  const seen = new Set<string>();

  for (const partnerId of partnerIds) {
    const roster = ctx.rosterByTeam.get(partnerId) ?? [];
    const byValue = [...roster]
      .sort((a, b) => playerVal(b, partnerId) - playerVal(a, partnerId))
      .slice(0, 4);
    const bySalary = [...roster]
      .sort(
        (a, b) =>
          Math.abs(a.contract.annualSalary - userSalary) -
          Math.abs(b.contract.annualSalary - userSalary)
      )
      .slice(0, 4);
    const pool: Player[] = [];
    for (const p of [...byValue, ...bySalary]) {
      if (!pool.some((x) => x.id === p.id)) pool.push(p);
    }
    const poolTrim = pool.slice(0, 8);
    const ownedPicks = futurePicks
      .filter((fp) => fp.ownerTeamId === partnerId)
      .sort((a, b) => pickVal(b, partnerId) - pickVal(a, partnerId));
    const pickPool: FutureDraftPick[] = [];
    for (const fp of [...ownedPicks.slice(0, 3), ownedPicks[ownedPicks.length - 1]]) {
      if (fp && !pickPool.some((x) => x.id === fp.id)) pickPool.push(fp);
    }
    const pickTrim = pickPool.slice(0, 4);
    const bundles: PartnerBundle[] = [];
    const addBundle = (b: PartnerBundle) => {
      const key = bundleKey(b);
      if (!bundles.some((x) => bundleKey(x) === key)) bundles.push(b);
    };
    for (const p of poolTrim) addBundle({ players: [p.id], picks: [] });
    for (let i = 0; i < poolTrim.length; i++) {
      for (let j = i + 1; j < poolTrim.length; j++) {
        addBundle({ players: [poolTrim[i].id, poolTrim[j].id], picks: [] });
      }
    }
    for (const p of poolTrim.slice(0, 6)) {
      for (const fp of pickTrim.slice(0, 3)) {
        addBundle({ players: [p.id], picks: [fp.id] });
      }
    }
    for (const fp of pickTrim) addBundle({ players: [], picks: [fp.id] });
    if (pickTrim.length >= 2) {
      addBundle({ players: [], picks: pickTrim.slice(0, 2).map((fp) => fp.id) });
    }
    if (pickTrim.length >= 3) {
      addBundle({ players: [], picks: pickTrim.slice(0, 3).map((fp) => fp.id) });
    }

    const partnerInValue =
      sendPlayers.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
      sendPicks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0);
    const partnerWinNow = tradeAssetWinNowWeight(ctx.directionByTeam.get(partnerId));
    const swapChoices = swapGrantsFrom(partnerId, userTeamId);
    const candidates: Candidate[] = [];
    for (const bundle of bundles) {
      const baseNeutral =
        bundle.players.reduce((s, id) => s + playerTradeValue(playerById.get(id)!), 0) +
        bundle.picks.reduce((s, id) => s + neutralPickVal(pickById.get(id)!), 0);
      const basePartner =
        bundle.players.reduce((s, id) => s + playerVal(playerById.get(id)!, partnerId), 0) +
        bundle.picks.reduce((s, id) => s + pickVal(pickById.get(id)!, partnerId), 0);
      const protectionChoices = bundle.picks
        .map((id) => pickById.get(id))
        .filter((fp): fp is FutureDraftPick => fp !== undefined && eligibleOwnFirst(fp, partnerId))
        .slice(0, 2)
        .flatMap((fp) =>
          protectionOptions(fp).map((protection) => ({ protectPick: fp, protection }))
        );
      const variants: {
        swapPick?: FutureDraftPick;
        protectPick?: FutureDraftPick;
        protection?: PickProtection;
      }[] = [
        {},
        ...swapChoices
          .filter((fp) => !bundle.picks.includes(fp.id))
          .map((fp) => ({ swapPick: fp })),
        ...protectionChoices,
      ];
      for (const variant of variants) {
        const swapValue = variant.swapPick
          ? swapNeutralValue(variant.swapPick, userTeamId)
          : 0;
        const swapPartnerValue = swapValue * (1 - 0.4 * partnerWinNow);
        const pickSwaps = variant.swapPick ? { [variant.swapPick.id]: userTeamId } : undefined;
        let userIncoming = baseNeutral + swapValue;
        let partnerOutgoing = basePartner + swapPartnerValue;
        let pickProtections: Record<string, PickProtection> | undefined;
        if (variant.protectPick && variant.protection) {
          const protectedPick: FutureDraftPick = {
            ...variant.protectPick,
            protection: { ...variant.protection },
          };
          userIncoming =
            baseNeutral - neutralPickVal(variant.protectPick) + neutralPickVal(protectedPick);
          partnerOutgoing =
            basePartner -
            pickVal(variant.protectPick, partnerId) +
            neutralPickVal(protectedPick) * (1 - 0.4 * partnerWinNow);
          pickProtections = { [variant.protectPick.id]: { ...variant.protection } };
        }
        if (userIncoming + 0.01 < userNeutral * 0.95) continue;
        if (userIncoming > userNeutral * 2.2 + 5) continue;
        if (partnerInValue + 0.01 < partnerOutgoing * 0.9) continue;
        if (partnerInValue > partnerOutgoing * 2.2 + 5) continue;
        candidates.push({
          partnerPlayers: bundle.players,
          partnerPicks: bundle.picks,
          userIncomingValue: userIncoming,
          partnerOutgoingValue: partnerOutgoing,
          ...(pickSwaps ? { pickSwaps } : {}),
          ...(pickProtections ? { pickProtections } : {}),
          balance:
            Math.abs(userIncoming - userNeutral) +
            Math.abs(partnerInValue - partnerOutgoing),
        });
      }
    }
    candidates.sort((a, b) => a.balance - b.balance);
    let checked = 0;
    for (const c of candidates) {
      if (checked >= 12) break;
      const swapKey = c.pickSwaps ? Object.keys(c.pickSwaps).join(',') : '';
      const protectionKey = c.pickProtections
        ? Object.entries(c.pickProtections)
            .map(([id, p]) => `${id}:${p.lottery ? 'L' : p.topN}`)
            .join(',')
        : '';
      const key = `${partnerId}:${sendPlayers.join(',')}:${c.partnerPlayers.join(',')}:${sendPicks.join(',')}:${c.partnerPicks.join(',')}:${swapKey}:${protectionKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checked += 1;
      if (
        validateTrade(
          userTeamId,
          partnerId,
          sendPlayers,
          c.partnerPlayers,
          players,
          teams,
          futurePicks,
          sendPicks,
          c.partnerPicks,
          salaryCap,
          c.pickProtections ?? {},
          c.pickSwaps ?? {},
          undefined,
          isOffseason,
          stepienFromYear
        ) !== null
      ) {
        continue;
      }
      const accPicks = c.pickProtections
        ? futurePicks.map((fp) =>
            c.pickProtections![fp.id]
              ? { ...fp, protection: { ...c.pickProtections![fp.id] } }
              : fp
          )
        : futurePicks;
      const accCtx = c.pickProtections
        ? { ...ctx, picks: accPicks, pickValues: new Map<string, number>() }
        : ctx;
      const partnerAcc = evaluateTradeAcceptance(
        partnerId,
        sendPlayers,
        sendPicks,
        c.partnerPlayers,
        c.partnerPicks,
        players,
        teams,
        accPicks,
        seasonYear,
        salaryCap,
        accCtx,
        c.pickSwaps ?? {}
      );
      if (!partnerAcc.accepted) continue;
      if (c.userIncomingValue + 0.01 < userNeutral * 0.95) continue;
      found.push({
        pkg: {
          partnerTeamId: partnerId,
          userPlayerIds: sendPlayers,
          userPickIds: sendPicks,
          partnerPlayerIds: c.partnerPlayers,
          partnerPickIds: c.partnerPicks,
          userIncomingValue: c.userIncomingValue,
          userOutgoingValue: userNeutral,
          partnerIncomingValue: partnerAcc.incoming,
          partnerOutgoingValue: partnerAcc.outgoing,
          ...(c.pickSwaps ? { pickSwaps: c.pickSwaps } : {}),
          ...(c.pickProtections ? { pickProtections: c.pickProtections } : {}),
        },
        balance:
          Math.abs(c.userIncomingValue - userNeutral) +
          Math.abs(partnerAcc.incoming - partnerAcc.outgoing),
      });
    }
  }

  found.sort((a, b) => a.balance - b.balance);
  const out: TradeFinderPackage[] = [];
  const isDuplicate = (x: TradeFinderPackage, p: TradeFinderPackage) =>
    x.partnerTeamId === p.partnerTeamId &&
    x.userPlayerIds.join(',') === p.userPlayerIds.join(',') &&
    x.partnerPlayerIds.join(',') === p.partnerPlayerIds.join(',') &&
    [...x.userPickIds].sort().join(',') === [...p.userPickIds].sort().join(',') &&
    [...x.partnerPickIds].sort().join(',') === [...p.partnerPickIds].sort().join(',') &&
    (x.pickSwaps ? Object.keys(x.pickSwaps).join(',') : '') ===
      (p.pickSwaps ? Object.keys(p.pickSwaps).join(',') : '') &&
    (x.pickProtections
      ? Object.entries(x.pickProtections)
          .map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`)
          .join(',')
      : '') ===
      (p.pickProtections
        ? Object.entries(p.pickProtections)
            .map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`)
            .join(',')
        : '');
  for (const f of found) {
    if (out.some((x) => isDuplicate(x, f.pkg))) continue;
    out.push(f.pkg);
    if (out.length >= maxResults) break;
  }
  return out;
}
