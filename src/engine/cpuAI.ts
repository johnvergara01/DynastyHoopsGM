import { isHumanTeam } from './teamControl';
import {
  buildContract,
  buildTradeContext,
  capScaleFor,
  draftPickTradeValueForTeam,
  encumberedPickKeys,
  evaluateDraftPickTradeValue,
  evaluatePickSwapValue,
  evaluateTradeAcceptance,
  pickKey,
  executeTrade,
  firstYearCapHit,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getTeamDirection,
  getSalaryFloor,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  MIN_ROSTER_SIZE,
  minimumSalaryFor,
  playerTradeValueForTeam,
  secondApronLine,
  TRADE_STAR_OVR,
  TradeContext,
  validateProtectionRules,
  validateSwapRules,
  validateTrade,
  waivePlayer,
} from './gmActions';
import { DraftPickMarket, FranchiseDirection, FutureDraftPick, PendingTradeOffer, PickProtection, Player, Position, Team } from './types';
import { pickStateKey } from './pickStateKey';
import { isTwoWayPlayer } from './twoWayRules';
import { executeThreeTeamTrade, ThreeTeamTradeInput } from './threeTeamTrades';
import { scoutTeam } from './scouting';
import { cpuWantsNoTradeClause } from './noTradeClause';
import { coachNudge, profileForRotation, schemeFitForPlayer, suggestedStrategy } from './teamStyle';

const STARTER_POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const MINUTE_DISTRIBUTION = [35, 35, 33, 31, 30, 22, 17, 14, 13, 10]; // Sums to 240

/** Years a CPU team puts on a free-agent signing: shorter for veterans, longer for young core players. */
function cpuOfferYears(p: Player): number {
  const pref = getContractLengthPreference(p).preferredYears;
  let years = pref > 1 && Math.random() < 0.4 ? pref - 1 : pref;
  if (p.age <= 25 && pref < 3) years = pref + 1;
  if (p.age >= 33) years = 1;
  else if (p.age >= 30) years = Math.min(years, 2);
  return Math.max(1, Math.min(4, years));
}

/** Project next-year guaranteed charges using the league cap rollover rules. */
export function projectedPayroll(team: Team, players: Player[], yearsAhead: number): number {
  return players.filter((p) => p.teamId === team.id && p.contract.yearsRemaining > yearsAhead)
    .reduce((sum, p) => {
      const c = p.contract;
      const charge = c.over36 && c.yearsRemaining - c.over36.zeroYears <= yearsAhead
        ? 0 : getContractCapHit(c);
      return sum + charge;
    }, 0) + (team.deadMoney ?? []).reduce(
      (sum, d) => sum + (d.yearsRemaining > yearsAhead ? d.annualSalary : 0), 0
    );
}

export function nextYearPayroll(team: Team, players: Player[]): number {
  return projectedPayroll(team, players, 1);
}

/**
 * True when a new multi-year charge would push a team that is currently under
 * the second apron over it in a later season. Used to avoid long deals that
 * block future roster building; minimum deals are exempt.
 */
function strainsFutureApron(
  team: Team,
  players: Player[],
  charge: number,
  years: number,
  salaryCap: number,
  minCharge = 0
): boolean {
  if (years <= 1 || charge <= minCharge) return false;
  for (let year = 1; year < Math.min(years, 4); year++) {
    const futurePayroll = projectedPayroll(team, players, year);
    const futureApron = secondApronLine(salaryCap * Math.pow(1.03, year));
    if (futurePayroll <= futureApron && futurePayroll + charge > futureApron) return true;
  }
  return false;
}

/**
 * Optimizes a team's starting 5 by position fit + OVR, and distributes 240
 * rotation minutes across the top 10 players.
 */
export function optimizeTeamLineupAndRotation(
  team: Team,
  allPlayers: Player[],
  direction?: FranchiseDirection
): { team: Team; players: Player[] } {
  const roster = allPlayers
    .filter((p) => p.teamId === team.id && !(p.injury && p.injury.daysRemaining > 0))
    .sort((a, b) => b.ratings.overall - a.ratings.overall);

  if (roster.length === 0) {
    if (!allPlayers.some((p) => p.teamId === team.id)) return { team, players: allPlayers };
    return {
      team: { ...team, startingLineupIds: [] },
      players: allPlayers.map((p) => p.teamId === team.id ? { ...p, rotationMinutes: 0 } : p),
    };
  }

  const starterIds: string[] = [];
  const used = new Set<string>();
  const availabilityPenalty = (p: Player) =>
    Math.max(0, (p.fatigue ?? 0) - 25) * 0.08 +
    ((p.injuryReturnGames ?? 0) > 0 ? 6 : 0) +
    (p.ratings.durability < 50 ? 1 : 0);

  // 1. Pick the best player at each position, favoring players whose primary
  // spot matches the slot (position fit and freshness break close OVR ties).
  for (const pos of STARTER_POSITIONS) {
    const candidates = roster.filter(
      (p) => !used.has(p.id) && (p.position === pos || p.secondaryPosition === pos)
    );
    const candidate = [...candidates].sort(
      (a, b) =>
        b.ratings.overall + (b.position === pos ? 2 : 0) - availabilityPenalty(b) -
        (a.ratings.overall + (a.position === pos ? 2 : 0) - availabilityPenalty(a))
    )[0];
    if (candidate) {
      starterIds.push(candidate.id);
      used.add(candidate.id);
    }
  }

  // 2. Fill any remaining starter spots with highest-OVR players
  for (const p of roster) {
    if (starterIds.length >= 5) break;
    if (!used.has(p.id)) {
      starterIds.push(p.id);
      used.add(p.id);
    }
  }

  // Keep role promises when the player is close enough to the starter he
  // would replace; a clearly better bench player can still break the promise.
  const promises = team.rolePromises ?? [];
  for (const promise of promises) {
    if (promise.role !== 'starter' || starterIds.includes(promise.playerId)) continue;
    const promised = roster.find((p) => p.id === promise.playerId);
    if (!promised || starterIds.length === 0) continue;
    let worstIdx = 0;
    for (let i = 1; i < starterIds.length; i++) {
      const current = roster.find((p) => p.id === starterIds[i]);
      const worst = roster.find((p) => p.id === starterIds[worstIdx]);
      if (current && worst && current.ratings.overall < worst.ratings.overall) worstIdx = i;
    }
    const worst = roster.find((p) => p.id === starterIds[worstIdx]);
    if (worst && promised.ratings.overall + 8 >= worst.ratings.overall) {
      used.delete(worst.id);
      used.add(promised.id);
      starterIds[worstIdx] = promised.id;
    }
  }

  const bench = roster.filter((p) => !used.has(p.id));
  const orderedRotation = [
    ...starterIds
      .map((id) => roster.find((p) => p.id === id)!)
      .sort((a, b) => b.ratings.overall - a.ratings.overall),
    ...bench,
  ];

  // Rebuilding and selling teams give real minutes to young players and rest
  // older veterans; contending and buying teams stick to their best lineup.
  const developing = direction === 'rebuilding' || direction === 'selling';
  const devMinuteScore = (p: Player) =>
    p.ratings.overall -
    availabilityPenalty(p) +
    (p.age <= 25 ? Math.min(4, Math.max(0, p.ratings.potential - p.ratings.overall) * 0.4 + 2) : 0) -
    (p.age >= 31 ? 2.5 : 0);
  const sortByAvailability = (list: Player[]) =>
    [...list].sort(
      (a, b) =>
        b.ratings.overall - availabilityPenalty(b) -
        (a.ratings.overall - availabilityPenalty(a))
    );
  const starts = orderedRotation.slice(0, starterIds.length);
  const reserves = orderedRotation.slice(starterIds.length);
  const minuteOrder = developing
    ? [...orderedRotation].sort((a, b) => devMinuteScore(b) - devMinuteScore(a))
    : [...sortByAvailability(starts), ...sortByAvailability(reserves)];
  // A promised sixth man gets at least the sixth rotation slot (22 minutes).
  for (const promise of promises) {
    if (promise.role !== 'sixthMan') continue;
    const idx = minuteOrder.findIndex((p) => p.id === promise.playerId);
    if (idx > 5) {
      const [sixth] = minuteOrder.splice(idx, 1);
      minuteOrder.splice(5, 0, sixth);
    }
  }
  const minuteMap = new Map<string, number>();
  minuteOrder.forEach((p, idx) => {
    minuteMap.set(p.id, idx < MINUTE_DISTRIBUTION.length ? MINUTE_DISTRIBUTION[idx] : 0);
  });

  const updatedPlayers = allPlayers.map((p) =>
    p.teamId === team.id
      ? { ...p, rotationMinutes: minuteMap.get(p.id) ?? 0 }
      : p
  );

  return {
    team: { ...team, startingLineupIds: starterIds },
    players: updatedPlayers,
  };
}

/**
 * Runs CPU AI roster management for all non-user teams:
 * - Signs Free Agents when roster < 13 (within cap or vet min)
 * - Upgrades end-of-bench if a significantly better (+5 OVR) FA is available
 * - Optimizes starting lineups & rotation minutes
 */
export function runCpuRosterManagement(
  teams: Team[],
  players: Player[],
  salaryCap: number,
  userTeamId: string,
  futurePicks: FutureDraftPick[] = []
): { teams: Team[]; players: Player[]; waivedPlayerIds: string[] } {
  let currentPlayers = players.map((p) => ({ ...p }));
  const waivedPlayerIds: string[] = [];
  const updatedTeams: Team[] = [];
  const capScale = capScaleFor(salaryCap);

  for (const team of teams) {
    // Skip human-controlled teams (the local user's team, or any team claimed by a user)
    if (isHumanTeam(team, userTeamId)) {
      updatedTeams.push(team);
      continue;
    }

    let roster = currentPlayers
      .filter((p) => p.teamId === team.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall);

    const observed = getTeamDirection(
      team.id,
      teams.map((t) => (t.id === team.id ? { ...t, franchisePlan: undefined } : t)),
      currentPlayers,
      { salaryCap, futurePicks }
    )?.mode ?? 'buying';
    const previous = team.franchisePlan;
    const rawPreviousDirection = previous?.direction as string | undefined;
    const previousDirection = (
      rawPreviousDirection === 'contender' ? 'contending' :
      rawPreviousDirection === 'bubble' ? undefined :
      rawPreviousDirection
    ) as FranchiseDirection | undefined;
    const rank: Record<FranchiseDirection, number> = {
      rebuilding: 0, selling: 1, buying: 2, contending: 3,
    };
    // Small status shifts wait one cycle for hysteresis; a big jump (for
    // example a healthy contender falling to selling) switches at once so the
    // plan keeps up with record and injury changes.
    const plan: NonNullable<Team['franchisePlan']> =
      !previousDirection ||
      previousDirection === observed ||
      previous?.pending === observed ||
      Math.abs(rank[observed] - rank[previousDirection]) >= 2
        ? { direction: observed }
        : { direction: previousDirection, pending: observed, observations: 1 };
    let freeAgents = currentPlayers
      .filter((p) => p.teamId === null && !p.onWaivers)
      .sort((a, b) => {
        const fitValue = (p: Player) => {
          const covers = (r: Player) =>
            r.position === p.position || r.secondaryPosition === p.position;
          const depth = roster.filter(covers).length;
          const developingPlan = plan.direction === 'rebuilding' || plan.direction === 'selling';
          const winningPlan = plan.direction === 'contending' || plan.direction === 'buying';
          const youth = developingPlan ? Math.max(-1, Math.min(2, (27 - p.age) * 0.4)) : 0;
          // Ready veterans (including bought-out players) fit win-now teams;
          // rebuilding teams avoid a veteran who would block a young starter.
          const readyVet =
            winningPlan
              ? (p.age >= 24 && p.age <= 34 ? 1 : 0) + (p.buyoutBlock ? 1.5 : 0)
              : 0;
          const youngAtPosition = roster.some(
            (r) =>
              covers(r) &&
              r.age <= 24 &&
              (r.ratings.potential >= 78 || r.ratings.overall >= 74)
          );
          const blocksYoung =
            developingPlan && youngAtPosition && p.age >= 27 && p.ratings.overall <= 79;
          const schemeFit = (schemeFitForPlayer(p, team.strategy) - 1) * 30;
          return (
            p.ratings.overall +
            Math.max(-2, 2 - depth) +
            youth +
            readyVet +
            schemeFit -
            (blocksYoung ? 3 : 0)
          );
        };
        return fitValue(b) - fitValue(a);
      });

    // Teams carry their exceptions through this function; they are reset each startNextSeason.
    const mle = midLevelExceptionAmount(salaryCap);
    let teamState: Team = { ...team, franchisePlan: plan };
    // True cap room only (or a minimum deal at the player's own minimum) —
    // over-cap signings must use an exception.
    // `charge` is the first-season cap charge (over-36 deals charge early years more).
    const fitsCapRoom = (charge: number, payroll: number, player: Player) =>
      charge <= minimumSalaryFor(player) || payroll + charge <= salaryCap;
    // Exception a team can use for a charge it cannot fit under the apron (mirrors signFreeAgent).
    // Second apron teams (payroll over 130% of the cap) cannot use an exception.
    const exceptionFor = (charge: number, payroll: number): 'tpe' | 'mle' | null => {
      if (payroll > secondApronLine(salaryCap)) return null;
      if ((teamState.tradeExceptionAmount ?? 0) >= charge) return 'tpe';
      if (!teamState.usedMidLevelException && charge <= mle) return 'mle';
      return null;
    };
    const consumeException = (ex: 'tpe' | 'mle' | null, charge: number) => {
      if (ex === 'tpe') {
        teamState = {
          ...teamState,
          tradeExceptionAmount: Math.max(0, (teamState.tradeExceptionAmount ?? 0) - charge),
        };
      } else if (ex === 'mle') teamState = { ...teamState, usedMidLevelException: true };
    };

    // Payroll is computed once per team and kept in step with this team's
    // signings, instead of re-scanning every player on each signing attempt.
    const salaryFloor = getSalaryFloor(salaryCap);
    let payroll =
      currentPlayers.reduce(
        (sum, p) => (p.teamId === team.id ? sum + getContractCapHit(p.contract) : sum),
        0
      ) + (team.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    // 1. Fill roster to at least 13 players (14 normally, full 15 while under the 90% salary floor)
    const underFloor = payroll < salaryFloor;
    const targetCount = underFloor ? MAX_ROSTER_SIZE : 13;
    while (roster.length < targetCount && freeAgents.length > 0) {
      let affordable: Player | undefined;
      let affordableYears = 1;
      let usedException: 'tpe' | 'mle' | null = null;
      for (const fa of freeAgents) {
        const years = cpuOfferYears(fa);
        const sal = getContractAsk(fa, capScale, years);
        const charge = firstYearCapHit(fa.age, sal, years);
        if (strainsFutureApron(teamState, currentPlayers, charge, years, salaryCap, minimumSalaryFor(fa))) continue;
        if (fitsCapRoom(charge, payroll, fa)) {
          affordable = fa;
          affordableYears = years;
          break;
        }
      }
      if (!affordable) {
        // No cap room: fall back to the traded-player exception or the mid-level exception
        for (const fa of freeAgents) {
          const years = cpuOfferYears(fa);
          const sal = getContractAsk(fa, capScale, years);
          const charge = firstYearCapHit(fa.age, sal, years);
          if (strainsFutureApron(teamState, currentPlayers, charge, years, salaryCap, minimumSalaryFor(fa))) continue;
          const ex = exceptionFor(charge, payroll);
          if (ex !== null) {
            affordable = fa;
            affordableYears = years;
            usedException = ex;
            break;
          }
        }
      }
      if (!affordable) break;

      const picked = affordable;
      const pickedYears = affordableYears;
      const sal = getContractAsk(picked, capScale, pickedYears);
      const pickedContract = buildContract(picked.age, sal, pickedYears);
      const pickedNtc = cpuWantsNoTradeClause(
        picked,
        pickedContract,
        salaryCap,
        team.lastActionSeasonYear ?? 0
      );
      const charge = firstYearCapHit(picked.age, sal, pickedYears);
      consumeException(usedException, charge);
      payroll += charge;
      currentPlayers = currentPlayers.map((p) =>
        p.id === picked.id
          ? {
              ...p,
              teamId: team.id,
              contract: {
                ...pickedContract,
                ...(pickedNtc ? { noTrade: true } : {}),
                signedThisOffseason: true,
              },
            }
          : p
      );
      roster = currentPlayers
        .filter((p) => p.teamId === team.id)
        .sort((a, b) => b.ratings.overall - a.ratings.overall);
      freeAgents = freeAgents.filter((fa) => fa.id !== picked.id);
    }

    // 2. Opportunistic upgrade if an affordable FA is +5 OVR better than worst bench player
    if (roster.length >= 12 && freeAgents.length > 0) {
      const worstPlayer = roster[roster.length - 1];
      let upgrade: Player | undefined;
      let upgradeException: 'tpe' | 'mle' | null = null;
      let upgradeYears = 1;
      for (const fa of freeAgents) {
        if (fa.ratings.overall < worstPlayer.ratings.overall + 5) continue;
        const years = cpuOfferYears(fa);
        const sal = getContractAsk(fa, capScale, years);
        const charge = firstYearCapHit(fa.age, sal, years);
        const projected = payroll + charge;
        if (strainsFutureApron(teamState, currentPlayers, sal, years, salaryCap, minimumSalaryFor(fa))) continue;
        if (fitsCapRoom(charge, projected, fa)) {
          upgrade = fa;
          upgradeYears = years;
          break;
        }
        const ex = exceptionFor(charge, projected);
        if (ex) {
          upgrade = fa;
          upgradeException = ex;
          upgradeYears = years;
          break;
        }
      }

      if (upgrade && roster.length <= MAX_ROSTER_SIZE) {
        const years = upgradeYears;
        const sal = getContractAsk(upgrade, capScale, years);
        const released = waivePlayer(worstPlayer.id, team.id, currentPlayers, [teamState]);
        if (released.ok && released.data) {
          teamState = released.data.teams[0];
          consumeException(upgradeException, firstYearCapHit(upgrade.age, sal, years));
          waivedPlayerIds.push(worstPlayer.id);
          // The caller registers the waiver window for in-season releases.
          currentPlayers = released.data.players.map((p) => {
            if (p.id === worstPlayer.id) {
              return p;
            }
            if (p.id === upgrade!.id) {
              const upgradeContract = buildContract(upgrade!.age, sal, years);
              const upgradeNtc = cpuWantsNoTradeClause(
                upgrade!,
                upgradeContract,
                salaryCap,
                team.lastActionSeasonYear ?? 0
              );
              return { ...p, teamId: team.id, contract: {
                ...upgradeContract,
                ...(upgradeNtc ? { noTrade: true } : {}),
                signedThisOffseason: true,
              } };
            }
            return p;
          });
        }
      }
    }

    // 3. Optimize lineup & rotation, and let the coaching staff nudge the
    // team style toward what the roster is built for
    const optimized = optimizeTeamLineupAndRotation(team, currentPlayers, plan.direction);
    currentPlayers = optimized.players;
    const rosterNow = currentPlayers.filter((p) => p.teamId === team.id);
    const rosterIds = new Set(rosterNow.map((p) => p.id));
    let rolePromises = (team.rolePromises ?? []).filter((promise) =>
      rosterIds.has(promise.playerId)
    );
    if (rolePromises.length === 0 && optimized.team.startingLineupIds.length > 0) {
      const starters = optimized.team.startingLineupIds.slice(0, 5);
      const bestBench = rosterNow
        .filter((p) => !starters.includes(p.id) && p.rotationMinutes > 0)
        .sort(
          (a, b) =>
            b.rotationMinutes - a.rotationMinutes || b.ratings.overall - a.ratings.overall
        )[0];
      rolePromises = [
        ...starters.map((playerId) => ({ playerId, role: 'starter' as const })),
        ...(bestBench ? [{ playerId: bestBench.id, role: 'sixthMan' as const }] : []),
      ];
    }
    const prof = profileForRotation(rosterNow);
    updatedTeams.push({
      ...teamState,
      startingLineupIds: optimized.team.startingLineupIds,
      strategy: coachNudge(team.strategy, suggestedStrategy(prof), { adaptIdentity: false }),
      ...(rolePromises.length > 0 ? { rolePromises } : {}),
    });
  }

  return { teams: updatedTeams, players: currentPlayers, waivedPlayerIds };
}

export interface CpuTradeOutcome {
  teams: Team[];
  players: Player[];
  futurePicks: FutureDraftPick[];
  /** Human-readable descriptions for the news ticker */
  trades: string[];
}

interface CpuTradePackage {
  buyerPlayers: string[];
  buyerPicks: string[];
  sellerPicks: string[];
  /** Protections the buyer ties to its own outgoing first-round picks */
  pickProtections?: Record<string, PickProtection>;
  /** Swap right the seller grants the buyer on the seller's own first (pickId -> buyer) */
  pickSwaps?: Record<string, string>;
}

/** One asset bundle (players and/or picks) used in the three-team search. */
interface CpuAssetBundle {
  players: string[];
  picks: string[];
}

interface CpuThreeTeamDeal {
  input: ThreeTeamTradeInput;
  result: { players: Player[]; teams: Team[]; futurePicks: FutureDraftPick[] };
}

/** Runs the shared trade acceptance check with a prebuilt context. */
function acceptsWith(
  ctx: TradeContext,
  teamId: string,
  incomingPlayers: string[],
  incomingPicks: string[],
  outgoingPlayers: string[],
  outgoingPicks: string[],
  pickSwaps: Record<string, string> = {}
): boolean {
  return evaluateTradeAcceptance(
    teamId,
    incomingPlayers,
    incomingPicks,
    outgoingPlayers,
    outgoingPicks,
    ctx.players,
    ctx.teams,
    ctx.picks,
    ctx.seasonYear,
    ctx.salaryCap,
    ctx,
    pickSwaps
  ).accepted;
}

/**
 * Builds candidate packages for a buyer acquiring `chip` from a seller. Both
 * teams must pass the shared acceptance rule; packages are ordered by the
 * buyer's cost (cheapest first). Caps are small (2 players, 3 picks) so the
 * search stays quick on a phone.
 */
function buildCpuPackages(
  ctx: TradeContext,
  sellerId: string,
  buyerId: string,
  chip: Player
): CpuTradePackage[] {
  const sellerDir = ctx.directionByTeam.get(sellerId);
  const buyerDir = ctx.directionByTeam.get(buyerId);
  if (!sellerDir || !buyerDir) return [];
  const buyerRoster = ctx.rosterByTeam.get(buyerId) ?? [];
  const sellerRoster = ctx.rosterByTeam.get(sellerId) ?? [];

  // The buyer can offer non-untouchable players: its best bench players plus
  // two cheap contracts that can make the salaries work. For a star, one core
  // player may be included (the acceptance rule requires a star back).
  const offerable = buyerRoster.filter((p) => !buyerDir.untouchableIds.includes(p.id));
  const cheap = [...offerable]
    .sort((a, b) => a.contract.annualSalary - b.contract.annualSalary)
    .slice(0, 2);
  const pool: Player[] = [];
  const addToPool = (p: Player) => {
    if (!pool.some((x) => x.id === p.id)) pool.push(p);
  };
  for (const p of [...offerable.slice(0, 5), ...cheap]) addToPool(p);
  // Salary-matching candidates: non-untouchable players whose salary is close
  // to the chip's, so over-cap buyers can send a legal salary back.
  const chipSalaryHint = getContractCapHit(chip.contract);
  for (const p of [...offerable]
    .sort(
      (a, b) =>
        Math.abs(getContractCapHit(a.contract) - chipSalaryHint) -
        Math.abs(getContractCapHit(b.contract) - chipSalaryHint)
    )
    .slice(0, 3)) {
    addToPool(p);
  }
  // Low-value fillers: cheap production players whose value can fit a small
  // return without overpaying.
  for (const p of [...offerable]
    .sort(
      (a, b) =>
        playerTradeValueForTeam(a, buyerId, ctx.players, ctx.teams, ctx.salaryCap, ctx) -
        playerTradeValueForTeam(b, buyerId, ctx.players, ctx.teams, ctx.salaryCap, ctx)
    )
    .slice(0, 2)) {
    addToPool(p);
  }
  if (chip.ratings.overall >= TRADE_STAR_OVR) {
    const core = buyerRoster.find(
      (p) => buyerDir.untouchableIds.includes(p.id) && p.ratings.overall >= 82
    );
    if (core && !pool.some((p) => p.id === core.id)) pool.unshift(core);
  }
  if (pool.length === 0) return [];

  const rawPickCache = new Map<string, number>();
  const pickValue = (fp: FutureDraftPick) => {
    const key = pickStateKey(fp);
    let value = rawPickCache.get(key);
    if (value === undefined) {
      value = evaluateDraftPickTradeValue(fp, ctx.teams, ctx.seasonYear, ctx.players, undefined, ctx.draftMarket);
      rawPickCache.set(key, value);
    }
    return value;
  };
  // Best picks first (first-rounders are the currency rebuilding sellers
  // want); candidate packages are still ordered by the buyer's cost.
  const chipIsStar = chip.ratings.overall >= TRADE_STAR_OVR;
  const buyerPicks = ctx.picks
    .filter((fp) => fp.ownerTeamId === buyerId)
    .sort((a, b) => pickValue(b) - pickValue(a))
    .slice(0, 5);

  const playerPlans: string[][] = [[]];
  for (let i = 0; i < pool.length; i++) {
    playerPlans.push([pool[i].id]);
    for (let j = i + 1; j < pool.length; j++) {
      playerPlans.push([pool[i].id, pool[j].id]);
    }
  }
  const pickPlans: string[][] = [[]];
  for (let i = 0; i < buyerPicks.length; i++) {
    pickPlans.push([buyerPicks[i].id]);
    for (let j = i + 1; j < buyerPicks.length; j++) {
      pickPlans.push([buyerPicks[i].id, buyerPicks[j].id]);
      for (let k = j + 1; k < buyerPicks.length; k++) {
        pickPlans.push([buyerPicks[i].id, buyerPicks[j].id, buyerPicks[k].id]);
      }
    }
  }

  const chipBuyerValue = playerTradeValueForTeam(
    chip,
    buyerId,
    ctx.players,
    ctx.teams,
    ctx.salaryCap,
    ctx
  );
  const playerById = new Map(ctx.players.map((p) => [p.id, p]));
  const pickById = new Map(ctx.picks.map((fp) => [fp.id, fp]));
  const playerCost = (ids: string[], teamId: string) =>
    ids.reduce((s, id) => {
      const p = playerById.get(id);
      return (
        s +
        (p ? playerTradeValueForTeam(p, teamId, ctx.players, ctx.teams, ctx.salaryCap, ctx) : 0)
      );
    }, 0);
  const pickCost = (ids: string[], teamId: string) =>
    ids.reduce((s, id) => {
      const fp = pickById.get(id);
      return (
        s +
        (fp
          ? draftPickTradeValueForTeam(
              fp,
              teamId,
              ctx.players,
              ctx.teams,
              ctx.seasonYear,
              ctx.salaryCap,
              ctx
            )
          : 0)
      );
    }, 0);

  const sellerChipValue = playerTradeValueForTeam(
    chip,
    sellerId,
    ctx.players,
    ctx.teams,
    ctx.salaryCap,
    ctx
  );
  // Lower bound for the seller's value rule (tolerances never go below 0.97);
  // used only to skip hopeless candidates before the full acceptance check.
  const minSellerValue = sellerChipValue * 0.96;
  // Salary matching (mirrors validateTrade): a plan is only worth checking
  // when both teams can legally take on the incoming salary. Most CPU teams
  // sit over the cap, so plans that ignore salary matching always fail.
  const buyerTeam = ctx.teamById.get(buyerId);
  const sellerTeam = ctx.teamById.get(sellerId);
  const teamPayroll = (teamId: string, team: Team | undefined) =>
    (ctx.rosterByTeam.get(teamId) ?? []).reduce(
      (s, p) => s + getContractCapHit(p.contract),
      0
    ) + (team?.deadMoney ?? []).reduce((s, d) => s + d.annualSalary, 0);
  const buyerPayroll = teamPayroll(buyerId, buyerTeam);
  const sellerPayroll = teamPayroll(sellerId, sellerTeam);
  const cap = ctx.salaryCap;
  const apron = secondApronLine(cap);
  const chipSalary = getContractCapHit(chip.contract);
  const salaryOk = (playerIds: string[]): boolean => {
    const outBuyer = playerIds.reduce(
      (s, id) => s + getContractCapHit(playerById.get(id)!.contract),
      0
    );
    if (playerIds.length === 0) {
      // Pick-only return: the buyer can only absorb the chip's salary with cap
      // room and/or a traded player exception (no TPE above the second apron).
      const capRoom = Math.max(0, cap - buyerPayroll);
      const tpe = buyerPayroll > apron ? 0 : (buyerTeam?.tradeExceptionAmount ?? 0);
      return chipSalary <= capRoom + tpe;
    }
    const afterBuyer = buyerPayroll - outBuyer + chipSalary;
    const afterSeller = sellerPayroll - chipSalary + outBuyer;
    if (afterBuyer > apron && chipSalary > outBuyer) return false;
    if (afterSeller > apron && outBuyer > chipSalary) return false;
    if (afterBuyer > cap && chipSalary > outBuyer * 1.25 + 100_000) return false;
    if (afterSeller > cap && outBuyer > chipSalary * 1.25 + 100_000) return false;
    return true;
  };
  const encumberedForDeal = encumberedPickKeys(ctx.picks);
  interface PackagePlan {
    pkg: CpuTradePackage;
    cost: number;
    sellerValue: number;
  }
  // Picks as they would look with the plan's protections and swap rights.
  const pickWithTerms = (
    pickProtections?: Record<string, PickProtection>,
    pickSwaps?: Record<string, string>
  ): FutureDraftPick[] =>
    ctx.picks.map((fp) => {
      const protection = pickProtections?.[fp.id];
      if (protection) return { ...fp, protection: { ...protection } };
      const holder = pickSwaps?.[fp.id];
      if (holder) return { ...fp, swap: { holderTeamId: holder } };
      return fp;
    });
  const seenPlans = new Set<string>();
  const planCtxCache = new Map<string, TradeContext>();
  const checkPlans = (plans: PackagePlan[], maxAccepted = 5): CpuTradePackage[] => {
    plans.sort((a, b) => a.cost - b.cost);
    const accepted: CpuTradePackage[] = [];
    let checked = 0;
    for (const { pkg } of plans) {
      // Keep the search bounded on slow phones (the list is cost-ordered).
      if (checked >= 80) break;
      const termKey = `${
        pkg.pickProtections
          ? Object.entries(pkg.pickProtections)
              .map(([id, pr]) => `${id}:${pr.lottery ? 'L' : pr.topN}`)
              .join(',')
          : ''
      }|${pkg.pickSwaps ? Object.keys(pkg.pickSwaps).join(',') : ''}`;
      const key = `${pkg.buyerPlayers.join(',')}:${pkg.buyerPicks.join(',')}:${termKey}`;
      if (seenPlans.has(key)) continue;
      seenPlans.add(key);
      checked += 1;
      const validationError = validateTrade(
        sellerId,
        buyerId,
        [chip.id],
        pkg.buyerPlayers,
        ctx.players,
        ctx.teams,
        ctx.picks,
        pkg.sellerPicks,
        pkg.buyerPicks,
        ctx.salaryCap,
        pkg.pickProtections ?? {},
        pkg.pickSwaps ?? {}
      );
      if (validationError) continue;
      let planCtx: TradeContext;
      if (pkg.pickProtections || pkg.pickSwaps) {
        const cachedCtx = planCtxCache.get(termKey);
        if (cachedCtx) {
          planCtx = cachedCtx;
        } else {
          planCtx = {
            ...ctx,
            picks: pickWithTerms(pkg.pickProtections, pkg.pickSwaps),
            pickValues: new Map<string, number>(),
          };
          planCtxCache.set(termKey, planCtx);
        }
      } else {
        planCtx = ctx;
      }
      if (
        !acceptsWith(
          planCtx,
          sellerId,
          pkg.buyerPlayers,
          pkg.buyerPicks,
          [chip.id],
          pkg.sellerPicks,
          pkg.pickSwaps ?? {}
        ) ||
        !acceptsWith(
          planCtx,
          buyerId,
          [chip.id],
          pkg.sellerPicks,
          pkg.buyerPlayers,
          pkg.buyerPicks,
          pkg.pickSwaps ?? {}
        )
      ) {
        continue;
      }
      accepted.push(pkg);
      if (accepted.length >= maxAccepted) break;
    }
    return accepted;
  };

  // Protections on the buyer's own outgoing first-round picks and swap rights
  // the seller grants the buyer on the seller's own first-round pick.
  const encumbered = encumberedPickKeys(ctx.picks);
  const eligibleOwnFirst = (fp: FutureDraftPick, teamId: string) =>
    fp.round === 1 &&
    fp.originalTeamId === teamId &&
    fp.ownerTeamId === teamId &&
    fp.protection === undefined &&
    fp.swap === undefined &&
    !encumbered.has(pickKey(fp.seasonYear, 1, teamId));
  const protectionOptions = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];
  // Pick value for a team with a specific protection applied; keyed by the
  // full pick state so protected variants never collide with the base pick.
  const teamPickCache = new Map<string, number>();
  const pickValFor = (fp: FutureDraftPick, teamId: string) => {
    const key = `${teamId}|${pickStateKey(fp)}`;
    let value = teamPickCache.get(key);
    if (value === undefined) {
      const winNow = ctx.directionByTeam.get(teamId)?.winNowWeight ?? 0.5;
      value = pickValue(fp) * (1 - 0.4 * winNow);
      teamPickCache.set(key, value);
    }
    return value;
  };
  const sellerSwapPicks = ctx.picks
    .filter(
      (fp) =>
        eligibleOwnFirst(fp, sellerId) &&
        ctx.picks.some(
          (own) => own.seasonYear === fp.seasonYear && eligibleOwnFirst(own, buyerId)
        )
    )
    .sort((a, b) => a.seasonYear - b.seasonYear)
    .slice(0, 2);
  // Swap values do not depend on the package loop, so compute them once.
  const sellerSwapValues = sellerSwapPicks
    .map((fp) => ({
      fp,
      value: evaluatePickSwapValue(
        fp,
        buyerId,
        pickWithTerms(undefined, { [fp.id]: buyerId }),
        ctx.teams,
        ctx.seasonYear,
        ctx.players,
        ctx.draftMarket
      ),
    }))
    .filter((entry) => entry.value > 0);

  const basePlans: PackagePlan[] = [];
  const termPlans: PackagePlan[] = [];
  for (const pp of playerPlans) {
    if (!salaryOk(pp)) continue;
    const pc = playerCost(pp, buyerId);
    const ps = playerCost(pp, sellerId);
    for (const kp of pickPlans) {
      // A trade needs at least one outgoing asset from the buyer.
      if (pp.length + kp.length === 0) continue;
      // Roster bounds: the buyer takes the chip in and the seller takes the
      // buyer's players in (a trade may move a team toward a limit, not past it).
      // Both limits count standard players only (two-way deals are separate).
      const chipStandard = isTwoWayPlayer(chip) ? 0 : 1;
      const ppStandard = pp.filter((id) => {
        const p = playerById.get(id);
        return p ? !isTwoWayPlayer(p) : false;
      }).length;
      const buyerStandard = buyerRoster.filter((p) => !isTwoWayPlayer(p)).length;
      const sellerStandard = sellerRoster.filter((p) => !isTwoWayPlayer(p)).length;
      const buyerNewStandard = buyerStandard + chipStandard - ppStandard;
      const sellerNewStandard = sellerStandard - chipStandard + ppStandard;
      if (buyerNewStandard > MAX_ROSTER_SIZE && buyerNewStandard > buyerStandard) continue;
      if (buyerNewStandard < MIN_ROSTER_SIZE && buyerNewStandard < buyerStandard) continue;
      if (sellerNewStandard > MAX_ROSTER_SIZE && sellerNewStandard > sellerStandard) continue;
      if (sellerNewStandard < MIN_ROSTER_SIZE && sellerNewStandard < sellerStandard) continue;
      const baseCost = pc + pickCost(kp, buyerId);
      const baseSeller = ps + pickCost(kp, sellerId);
      // Plain package. The buyer must also accept the deal: the incoming
      // chip value must cover the package. A non-star return never costs the
      // buyer an unprotected first-round pick (protected-first and swap
      // variants below still apply).
      const costsUnprotectedFirst =
        !chipIsStar &&
        kp.some((id) => {
          const fp = pickById.get(id);
          return fp?.round === 1 && fp.protection === undefined;
        });
      if (!costsUnprotectedFirst && baseCost <= chipBuyerValue + 0.01 && baseSeller + 0.01 >= minSellerValue) {
        basePlans.push({
          pkg: { buyerPlayers: pp, buyerPicks: kp, sellerPicks: [] },
          cost: baseCost,
          sellerValue: baseSeller,
        });
      }
      // Term variants only for near-miss pairs (bounded search).
      if (baseCost > chipBuyerValue * 1.15 + 5) continue;
      // Protect the first unprotected buyer own first-round pick in the plan.
      const protPick = kp
        .map((id) => pickById.get(id))
        .find((fp): fp is FutureDraftPick => fp !== undefined && eligibleOwnFirst(fp, buyerId));
      if (protPick) {
        const oldBuyerVal = pickValFor(protPick, buyerId);
        const oldSellerVal = pickValFor(protPick, sellerId);
        const outgoingForBuyer = kp.map((pickId) => ({ pickId, senderId: buyerId }));
        for (const protection of protectionOptions(protPick)) {
          // Skip protected variants that break the rollover rules.
          if (
            validateProtectionRules(
              outgoingForBuyer,
              { [protPick.id]: protection },
              ctx.picks,
              encumberedForDeal
            )
          ) {
            continue;
          }
          const protectedPick: FutureDraftPick = { ...protPick, protection: { ...protection } };
          const cost = baseCost - oldBuyerVal + pickValFor(protectedPick, buyerId);
          const sellerValue = baseSeller - oldSellerVal + pickValFor(protectedPick, sellerId);
          if (cost > chipBuyerValue + 0.01 || sellerValue + 0.01 < minSellerValue) continue;
          termPlans.push({
            pkg: {
              buyerPlayers: pp,
              buyerPicks: kp,
              sellerPicks: [],
              pickProtections: { [protPick.id]: protection },
            },
            cost,
            sellerValue,
          });
        }
      }
      // Swap rights: the seller grants the buyer a swap on the seller's own first.
      for (const { fp: swapPick, value: sv } of sellerSwapValues) {
        // Skip variants that break the swap rules (for example, the buyer also
        // sending its own first in that draft, or an already-encumbered pick).
        if (
          validateSwapRules(
            [sellerId, buyerId],
            kp,
            { [swapPick.id]: buyerId },
            ctx.picks,
            encumberedForDeal
          )
        ) {
          continue;
        }
        const cost = baseCost - sv;
        const sellerValue = baseSeller + sv * 0.8;
        if (cost > chipBuyerValue + 0.01 || sellerValue + 0.01 < minSellerValue) continue;
        termPlans.push({
          pkg: {
            buyerPlayers: pp,
            buyerPicks: kp,
            sellerPicks: [],
            pickSwaps: { [swapPick.id]: buyerId },
          },
          cost,
          sellerValue,
        });
      }
    }
  }
  const protPlans = termPlans.filter((pl) => pl.pkg.pickProtections);
  const swapPlans = termPlans.filter((pl) => pl.pkg.pickSwaps);
  const baseAccepted = checkPlans(basePlans, 5);
  if (baseAccepted.length > 0) {
    // When plain deals work, also return a couple of accepted protection and
    // swap variants so those terms show up in CPU trades (runCpuTrades picks
    // one package at random).
    return [
      ...baseAccepted,
      ...checkPlans(protPlans, 2),
      ...checkPlans(swapPlans, 2),
    ];
  }
  return [...checkPlans(protPlans, 3), ...checkPlans(swapPlans, 3)];
}

/** Finds a near-even 1-for-1 swap, using second-round picks to cover small gaps. */
function findEvenSwap(
  ctx: TradeContext,
  aId: string,
  bId: string,
  pA: Player,
  pB: Player
): { aPicks: string[]; bPicks: string[] } | null {
  const pickValue = (fp: FutureDraftPick) =>
    draftPickTradeValueForTeam(
      fp,
      aId,
      ctx.players,
      ctx.teams,
      ctx.seasonYear,
      ctx.salaryCap,
      ctx
    );
  const seconds = (teamId: string) =>
    ctx.picks
      .filter((fp) => fp.ownerTeamId === teamId && fp.round === 2)
      .sort((a, b) => pickValue(a) - pickValue(b))
      .slice(0, 2);
  const options = (teamId: string): string[][] => {
    const secs = seconds(teamId);
    const out: string[][] = [[]];
    for (const fp of secs) out.push([fp.id]);
    if (secs.length === 2) out.push([secs[0].id, secs[1].id]);
    return out;
  };
  const pickById = new Map(ctx.picks.map((fp) => [fp.id, fp]));
  const combos: { aPicks: string[]; bPicks: string[]; cost: number }[] = [];
  for (const aPicks of options(aId)) {
    for (const bPicks of options(bId)) {
      const cost = [...aPicks, ...bPicks].reduce((s, id) => {
        const fp = pickById.get(id);
        return s + (fp ? pickValue(fp) : 0);
      }, 0);
      combos.push({ aPicks, bPicks, cost });
    }
  }
  combos.sort((a, b) => a.cost - b.cost);
  for (const c of combos) {
    // A gives [pA] + aPicks and receives [pB] + bPicks; B is the mirror.
    const validationError = validateTrade(
      aId,
      bId,
      [pA.id],
      [pB.id],
      ctx.players,
      ctx.teams,
      ctx.picks,
      c.aPicks,
      c.bPicks,
      ctx.salaryCap
    );
    if (validationError) continue;
    if (
      acceptsWith(ctx, aId, [pB.id], c.bPicks, [pA.id], c.aPicks) &&
      acceptsWith(ctx, bId, [pA.id], c.aPicks, [pB.id], c.bPicks)
    ) {
      return { aPicks: c.aPicks, bPicks: c.bPicks };
    }
  }
  return null;
}

/**
 * Bounded search for a legal, accepted CPU-to-CPU three-team deal.
 * Shape: seller S sends a veteran chip to buyer B. Buyer B pays S with a
 * bundle of players and/or picks and pays third team T with one asset. T
 * sends one asset to S. Every team sends and receives at least one asset.
 * The hard rules and the shared acceptance rule are enforced by
 * executeThreeTeamTrade, so a failed candidate leaves the state untouched.
 */
function findCpuThreeTeamDeal(
  ctx: TradeContext,
  triple: [string, string, string],
  userTeamId: string
): CpuThreeTeamDeal | null {
  const [sellerId, buyerId, thirdId] = triple;
  const sellerDir = ctx.directionByTeam.get(sellerId);
  const buyerDir = ctx.directionByTeam.get(buyerId);
  if (!sellerDir || !buyerDir) return null;
  const { players, teams, picks: futurePicks, seasonYear, salaryCap } = ctx;
  const sellerRoster = ctx.rosterByTeam.get(sellerId) ?? [];
  const buyerRoster = ctx.rosterByTeam.get(buyerId) ?? [];
  const thirdRoster = ctx.rosterByTeam.get(thirdId) ?? [];
  if (sellerRoster.length === 0 || buyerRoster.length === 0 || thirdRoster.length === 0) {
    return null;
  }
  const thirdDir = ctx.directionByTeam.get(thirdId);

  const playerVal = (p: Player, teamId: string): number =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const pickVal = (fp: FutureDraftPick, teamId: string): number =>
    draftPickTradeValueForTeam(fp, teamId, players, teams, seasonYear, salaryCap, ctx);
  const pickById = new Map(futurePicks.map((fp) => [fp.id, fp]));
  const picksOf = (teamId: string) => futurePicks.filter((fp) => fp.ownerTeamId === teamId);
  const bundleValue = (b: CpuAssetBundle, teamId: string): number =>
    b.players.reduce((s, id) => s + playerVal(ctx.playerById.get(id)!, teamId), 0) +
    b.picks.reduce((s, id) => {
      const fp = pickById.get(id);
      return s + (fp ? pickVal(fp, teamId) : 0);
    }, 0);
  const isFutureBundle = (b: CpuAssetBundle) =>
    b.picks.length > 0 || b.players.some((id) => (ctx.playerById.get(id)?.age ?? 99) <= 25);
  const hasFirstOrYoung = (b: CpuAssetBundle) =>
    b.picks.some((id) => pickById.get(id)?.round === 1) ||
    b.players.some((id) => (ctx.playerById.get(id)?.age ?? 99) <= 25);

  const overlaps = (a: CpuAssetBundle, b: CpuAssetBundle) =>
    a.players.some((id) => b.players.includes(id)) ||
    a.picks.some((id) => b.picks.includes(id));
  const capHitOf = (id: string) => getContractCapHit(ctx.playerById.get(id)!.contract);
  const salarySum = (ids: string[]) => ids.reduce((s, id) => s + capHitOf(id), 0);
  const payrollCache = new Map<string, number>();
  const payrollOf = (teamId: string): number => {
    let value = payrollCache.get(teamId);
    if (value === undefined) {
      const dead = (ctx.teamById.get(teamId)?.deadMoney ?? []).reduce(
        (s, d) => s + d.annualSalary,
        0
      );
      value =
        (ctx.rosterByTeam.get(teamId) ?? []).reduce((s, p) => s + getContractCapHit(p.contract), 0) +
        dead;
      payrollCache.set(teamId, value);
    }
    return value;
  };
  const secondApron = secondApronLine(salaryCap);
  // Cheap copies of the validateThreeTeamTrade salary/roster rules, used to
  // skip candidates that would be rejected before paying for a full execute.
  const salaryOk = (teamId: string, outPlayers: string[], inPlayers: string[]): boolean => {
    const outSalary = salarySum(outPlayers);
    const inSalary = salarySum(inPlayers);
    const payrollBefore = payrollOf(teamId);
    const payrollAfter = payrollBefore - outSalary + inSalary;
    if (outPlayers.length > 0) {
      if (inSalary > 0) {
        if (payrollAfter > secondApron && inSalary > outSalary) return false;
        if (payrollAfter > salaryCap && inSalary > outSalary * 1.25 + 100_000) return false;
      }
      return true;
    }
    if (inSalary > 0) {
      const capRoom = Math.max(0, salaryCap - payrollBefore);
      const tpe = payrollBefore > secondApron ? 0 : (ctx.teamById.get(teamId)?.tradeExceptionAmount ?? 0);
      if (inSalary > capRoom + tpe) return false;
    }
    return true;
  };
  const rosterOk = (teamId: string, outPlayers: string[], inPlayers: string[]): boolean => {
    const roster = ctx.rosterByTeam.get(teamId) ?? [];
    // Both the 8-man minimum and the 15-man maximum count standard players only.
    const standardCount = roster.filter((p) => !isTwoWayPlayer(p)).length;
    const isStandardId = (id: string) => {
      const p = ctx.playerById.get(id);
      return p ? !isTwoWayPlayer(p) : false;
    };
    const nextStandard =
      standardCount -
      outPlayers.filter(isStandardId).length +
      inPlayers.filter(isStandardId).length;
    if (nextStandard > MAX_ROSTER_SIZE && nextStandard > standardCount) return false;
    if (nextStandard < MIN_ROSTER_SIZE && nextStandard < standardCount) return false;
    return true;
  };

  // Seller chips: movable veterans/stars, best first.
  const sellerUntouchable = new Set(sellerDir.untouchableIds);
  const chips = sellerRoster
    .filter(
      (p) =>
        !sellerUntouchable.has(p.id) &&
        (sellerDir.shoppingIds.includes(p.id) || p.age >= 26 || p.ratings.overall >= 78)
    )
    .slice(0, 4);
  if (chips.length === 0) return null;

  // Third-team assets (T -> S): a cheap pick or a cheap player/young piece.
  const thirdUntouchable = new Set(thirdDir?.untouchableIds ?? []);
  const thirdMovable = thirdRoster.filter((p) => !thirdUntouchable.has(p.id));
  const thirdAssets: CpuAssetBundle[] = [
    ...[...picksOf(thirdId)]
      .sort((a, b) => pickVal(a, thirdId) - pickVal(b, thirdId))
      .slice(0, 2)
      .map((fp) => ({ players: [], picks: [fp.id] })),
    ...[...thirdMovable]
      .sort(
        (a, b) =>
          (a.age <= 25 ? 0 : 1) - (b.age <= 25 ? 0 : 1) ||
          a.contract.annualSalary - b.contract.annualSalary
      )
      .slice(0, 3)
      .map((p) => ({ players: [p.id], picks: [] })),
  ];
  if (thirdAssets.length === 0) return null;

  // Buyer assets that can go out (untouchables excluded).
  const buyerUntouchable = new Set(buyerDir.untouchableIds);
  const buyerAssets: CpuAssetBundle[] = [
    ...buyerRoster
      .filter((p) => !buyerUntouchable.has(p.id))
      .slice(0, 8)
      .map((p) => ({ players: [p.id], picks: [] })),
    ...[...picksOf(buyerId)]
      .sort((a, b) => pickVal(a, buyerId) - pickVal(b, buyerId))
      .slice(0, 3)
      .map((fp) => ({ players: [], picks: [fp.id] })),
  ];
  if (buyerAssets.length < 2) return null;

  const sellerWantsFuture = sellerDir.winNowWeight <= 0.3;
  const thirdWantsFuture = thirdDir !== undefined && thirdDir.winNowWeight <= 0.3;
  let executes = 0;

  const chipStart = Math.floor(Math.random() * Math.min(2, chips.length));
  const chipOrder = [
    ...chips.slice(chipStart, chipStart + 2),
    ...chips.slice(0, chipStart),
  ].slice(0, 2);
  for (const chip of chipOrder) {
    if (executes >= 6) break;
    const chipForSeller = bundleValue({ players: [chip.id], picks: [] }, sellerId);
    const chipForBuyer = playerVal(chip, buyerId);
    if (chipForBuyer + 0.01 < chipForSeller) continue;

    const thirdStart = Math.floor(Math.random() * thirdAssets.length);
    for (let tOffset = 0; tOffset < Math.min(3, thirdAssets.length); tOffset++) {
      if (executes >= 6) break;
      const tAsset = thirdAssets[(thirdStart + tOffset) % thirdAssets.length];
      const tValueForThird = bundleValue(tAsset, thirdId);
      const tValueForSeller = bundleValue(tAsset, sellerId);

      // The buyer's payment to T must satisfy T, stay legal and stay cheap.
      // Try a few options: the cheapest one can be a pick that leaves the
      // buyer unable to match salary or send a future asset to the seller.
      const qAssets = buyerAssets
        .filter((a) => bundleValue(a, thirdId) + 0.01 >= tValueForThird * 0.98)
        .filter((a) => !thirdWantsFuture || isFutureBundle(a) || isFutureBundle(tAsset))
        .filter((a) => !thirdWantsFuture || tAsset.players.length === 0 || hasFirstOrYoung(a))
        .filter((a) => salaryOk(thirdId, tAsset.players, a.players))
        .filter((a) => rosterOk(thirdId, tAsset.players, a.players))
        .sort((a, b) => bundleValue(a, buyerId) - bundleValue(b, buyerId))
        .slice(0, 3);
      if (qAssets.length === 0) continue;
      // The buyer's payment to S: aim at the seller's remaining value need while
      // keeping the buyer's total cost within the chip's value.
      const targetForSeller = Math.max(0, chipForSeller - tValueForSeller);
      for (const qAsset of qAssets) {
        if (executes >= 6) break;
        const qValueForBuyer = bundleValue(qAsset, buyerId);
        const buyerBudget = chipForBuyer - qValueForBuyer;
        if (buyerBudget < 0) continue;

        const remaining = buyerAssets.filter((a) => !overlaps(a, qAsset));
        const bundles: CpuAssetBundle[] = [...remaining];
        for (let i = 0; i < remaining.length; i++) {
          for (let j = i + 1; j < remaining.length; j++) {
            const a = remaining[i];
            const b = remaining[j];
            bundles.push({
              players: [...a.players, ...b.players],
              picks: [...a.picks, ...b.picks],
            });
            for (let k = j + 1; k < remaining.length; k++) {
              const c = remaining[k];
              bundles.push({
                players: [...a.players, ...b.players, ...c.players],
                picks: [...a.picks, ...b.picks, ...c.picks],
              });
            }
          }
        }
        const xCandidates = bundles
          .filter((b) => bundleValue(b, buyerId) <= buyerBudget + 0.01)
          .filter((b) => bundleValue(b, sellerId) + 0.01 >= targetForSeller)
          .filter(
            (b) =>
              !sellerWantsFuture ||
              hasFirstOrYoung({
                players: [...b.players, ...tAsset.players],
                picks: [...b.picks, ...tAsset.picks],
              })
          )
          .filter((b) =>
            salaryOk(sellerId, [chip.id], [...b.players, ...tAsset.players])
          )
          .filter((b) => salaryOk(buyerId, [...b.players, ...qAsset.players], [chip.id]))
          .filter((b) => rosterOk(sellerId, [chip.id], [...b.players, ...tAsset.players]))
          .filter((b) => rosterOk(buyerId, [...b.players, ...qAsset.players], [chip.id]))
          .sort(
            (a, b) =>
              Math.abs(bundleValue(a, sellerId) - targetForSeller) -
              Math.abs(bundleValue(b, sellerId) - targetForSeller)
          )
          .slice(0, 2);
        for (const xBundle of xCandidates) {
          executes += 1;
          const input: ThreeTeamTradeInput = {
            teamIds: triple,
            legs: [
              { fromTeamId: sellerId, toTeamId: buyerId, playerIds: [chip.id], pickIds: [] },
              {
                fromTeamId: buyerId,
                toTeamId: sellerId,
                playerIds: xBundle.players,
                pickIds: xBundle.picks,
              },
              {
                fromTeamId: thirdId,
                toTeamId: sellerId,
                playerIds: tAsset.players,
                pickIds: tAsset.picks,
              },
              {
                fromTeamId: buyerId,
                toTeamId: thirdId,
                playerIds: qAsset.players,
                pickIds: qAsset.picks,
              },
            ],
          };
          const res = executeThreeTeamTrade(
            input,
            players,
            teams,
            futurePicks,
            seasonYear,
            salaryCap,
            userTeamId
          );
          if (res.ok && res.data) return { input, result: res.data };
        }
      }
    }
  }
  return null;
}

/** Human-readable news line for a CPU three-team deal. */
function describeThreeTeamDeal(
  input: ThreeTeamTradeInput,
  teams: Team[],
  players: Player[],
  picks: FutureDraftPick[]
): string {
  const teamLabel = (id: string) => {
    const t = teams.find((x) => x.id === id);
    return t ? `${t.city} ${t.name}` : id;
  };
  const playerById = new Map(players.map((p) => [p.id, p]));
  const pickById = new Map(picks.map((fp) => [fp.id, fp]));
  const names = (ids: string[], pickIds: string[]) =>
    [
      ...ids.map((id) => {
        const p = playerById.get(id);
        return p ? `${p.firstName} ${p.lastName}` : id;
      }),
      ...pickIds.map((id) => {
        const fp = pickById.get(id);
        return fp ? `${fp.seasonYear} ${fp.round === 1 ? '1st' : '2nd'}-round pick` : id;
      }),
    ].join(', ');
  const parts = input.legs
    .filter((leg) => leg.playerIds.length + leg.pickIds.length > 0)
    .map(
      (leg) =>
        `${teamLabel(leg.fromTeamId)} sends ${names(leg.playerIds, leg.pickIds)} to ${teamLabel(
          leg.toTeamId
        )}`
    );
  return `TRADE: three-team deal — ${parts.join('; ')}`;
}

/**
 * CPU-vs-CPU trades. Uses the shared team direction (contending/buying teams
 * buy, selling/rebuilding teams sell) and the shared acceptance rule on both sides, so CPU
 * deals follow the same value, contract, age and direction logic as user
 * offers. The user's team is never a participant.
 */
export function runCpuTrades(
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[],
  userTeamId: string,
  seasonYear: number,
  maxTrades = 2,
  salaryCap = 140_000_000,
  gameDay = 0,
  draftMarket?: DraftPickMarket | null
): CpuTradeOutcome {
  let curTeams = teams;
  let curPlayers = players;
  let curPicks = futurePicks;
  const trades: string[] = [];

  const cpuIds = curTeams
    .filter((t) => !isHumanTeam(t, userTeamId))
    .map((t) => t.id);
  if (cpuIds.length < 2) {
    return { teams: curTeams, players: curPlayers, futurePicks: curPicks, trades };
  }

  const fullName = (p: Player) => `${p.firstName} ${p.lastName}`;
  const teamName = (id: string) => {
    const t = curTeams.find((x) => x.id === id);
    return t ? `${t.city} ${t.name}` : id;
  };
  const randOf = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

  let ctx = buildTradeContext(curTeams, curPlayers, curPicks, seasonYear, salaryCap, draftMarket);
  // Deterministic package/swap lookups repeat across random attempts while the
  // working state is unchanged; clear them whenever a trade rebuilds the state.
  const packageCache = new Map<string, CpuTradePackage[]>();
  const evenSwapCache = new Map<string, { aPicks: string[]; bPicks: string[] } | null>();
  let threeTeamTries = 0;
  const rebuild = () => {
    ctx = buildTradeContext(curTeams, curPlayers, curPicks, seasonYear, salaryCap, draftMarket);
    packageCache.clear();
    evenSwapCache.clear();
  };
  const rosterOf = (id: string) => (ctx.rosterByTeam.get(id) ?? []).filter((p) =>
    !p.cpuTradeCooldown || p.cpuTradeCooldown.seasonYear !== seasonYear ||
    p.cpuTradeCooldown.throughDay < gameDay
  );
  const acceptMovedPlayers = (next: Player[]): Player[] | null => {
    const before = new Map(curPlayers.map((p) => [p.id, p]));
    for (const p of next) {
      const old = before.get(p.id);
      if (old && old.teamId !== p.teamId && old.cpuTradeCooldown?.seasonYear === seasonYear &&
          old.cpuTradeCooldown.throughDay >= gameDay) return null;
    }
    return next.map((p) => before.get(p.id)?.teamId !== p.teamId
      ? { ...p, cpuTradeCooldown: { seasonYear, throughDay: gameDay + 20 } } : p);
  };
  const dirOf = (id: string) => ctx.directionByTeam.get(id);

  const applyResult = (res: {
    ok: boolean;
    data?: { players: Player[]; teams: Team[]; futurePicks: FutureDraftPick[] };
  }): boolean => {
    if (!res.ok || !res.data) return false;
    const moved = acceptMovedPlayers(res.data.players);
    if (!moved) return false;
    curPlayers = moved;
    curTeams = res.data.teams;
    curPicks = res.data.futurePicks;
    rebuild();
    return true;
  };

  for (let attempt = 0; attempt < 140 && trades.length < maxTrades; attempt++) {
    const buyers = cpuIds.filter((id) => {
      const d = dirOf(id);
      return d !== undefined && (d.mode === 'contending' || d.mode === 'buying');
    });
    const sellers = cpuIds.filter((id) => {
      const d = dirOf(id);
      return d !== undefined && (d.mode === 'selling' || d.mode === 'rebuilding');
    });
    // Occasionally look for a CPU three-team deal (bounded to two tries per call).
    if (
      threeTeamTries < 2 &&
      cpuIds.length >= 3 &&
      buyers.length > 0 &&
      sellers.length > 0 &&
      Math.random() < 0.2
    ) {
      const sellerId = randOf(sellers);
      const buyerPool = buyers.filter((id) => id !== sellerId);
      const buyerId = buyerPool.length > 0 ? randOf(buyerPool) : '';
      const thirdPool = cpuIds.filter((id) => id !== sellerId && id !== buyerId);
      if (buyerId && thirdPool.length > 0) {
        threeTeamTries += 1;
        const thirdId = randOf(thirdPool);
        const deal = findCpuThreeTeamDeal(ctx, [sellerId, buyerId, thirdId], userTeamId);
        const moved = deal ? acceptMovedPlayers(deal.result.players) : null;
        if (deal && moved) {
          curPlayers = moved;
          curTeams = deal.result.teams;
          curPicks = deal.result.futurePicks;
          rebuild();
          trades.push(describeThreeTeamDeal(deal.input, ctx.teams, ctx.players, ctx.picks));
          continue;
        }
      }
    }
    let aId: string;
    let bId: string;
    let directional = false;
    if (buyers.length > 0 && sellers.length > 0 && Math.random() < 0.75) {
      aId = randOf(buyers);
      bId = randOf(sellers);
      if (aId === bId) continue;
      directional = true;
    } else {
      aId = randOf(cpuIds);
      bId = randOf(cpuIds);
      if (aId === bId) continue;
    }

    if (directional) {
      const buyerId = aId;
      const sellerId = bId;
      const sellerDir = dirOf(sellerId);
      const buyerDir = dirOf(buyerId);
      if (!sellerDir || !buyerDir) continue;
      // Sellers move veterans, expiring deals, and good players outside their
      // young core; the shopping list comes first.
      const chips = rosterOf(sellerId).filter(
        (p) =>
          !sellerDir.untouchableIds.includes(p.id) &&
          (sellerDir.shoppingIds.includes(p.id) ||
            p.contract.yearsRemaining <= 1 ||
            p.age >= 26 ||
            p.ratings.overall >= 80)
      );
      if (chips.length === 0) continue;
      // Pick the chip the buyer values most relative to what the seller asks
      // for him, so both sides are close on value before building packages.
      const chipPool = chips.slice(0, 12);
      const chipScores = chipPool
        .map((p) => {
          const buyerVal = playerTradeValueForTeam(
            p, buyerId, ctx.players, ctx.teams, ctx.salaryCap, ctx
          );
          const sellerVal = playerTradeValueForTeam(
            p, sellerId, ctx.players, ctx.teams, ctx.salaryCap, ctx
          );
          return { p, score: buyerVal / Math.max(1, sellerVal) };
        })
        .sort((a, b) => b.score - a.score);
      const topChips = chipScores.slice(0, Math.min(3, chipScores.length));
      const chip = randOf(topChips).p;

      const packageKey = `${sellerId}|${buyerId}|${chip.id}`;
      let packages = packageCache.get(packageKey);
      if (!packages) {
        packages = buildCpuPackages(ctx, sellerId, buyerId, chip);
        packageCache.set(packageKey, packages);
      }
      if (packages.length === 0) continue;
      // Pick one accepted package at random so protections and swap rights
      // show up alongside plain player/pick deals.
      const pkg = packages[Math.floor(Math.random() * packages.length)];
      const res = executeTrade(
        sellerId,
        buyerId,
        [chip.id],
        pkg.buyerPlayers,
        curPlayers,
        curTeams,
        curPicks,
        pkg.sellerPicks,
        pkg.buyerPicks,
        seasonYear,
        salaryCap,
        pkg.pickProtections ?? {},
        pkg.pickSwaps ?? {}
      );
      if (applyResult(res)) {
        const chipName = fullName(curPlayers.find((p) => p.id === chip.id) ?? chip);
        const returnNames = pkg.buyerPlayers
          .map((id) => curPlayers.find((p) => p.id === id))
          .filter((p): p is Player => Boolean(p))
          .map(fullName)
          .join(', ');
        const pickCount = pkg.buyerPicks.length + pkg.sellerPicks.length;
        const protectedCount = pkg.pickProtections
          ? Object.keys(pkg.pickProtections).length
          : 0;
        const swapCount = pkg.pickSwaps ? Object.keys(pkg.pickSwaps).length : 0;
        const termsNote = [
          protectedCount > 0
            ? `${protectedCount} protected pick${protectedCount === 1 ? '' : 's'}`
            : '',
          swapCount > 0 ? 'swap rights' : '',
        ]
          .filter(Boolean)
          .join(', ');
        const pickNote =
          pickCount > 0 || termsNote
            ? ` (with ${[
                pickCount > 0
                  ? `${pickCount} draft pick${pickCount === 1 ? '' : 's'}`
                  : '',
                termsNote,
              ]
                .filter(Boolean)
                .join(', ')})`
            : '';
        trades.push(
          `TRADE: ${teamName(buyerId)} acquires ${chipName} from ${teamName(
            sellerId
          )} for ${returnNames || 'draft picks'}${pickNote}`
        );
      }
      continue;
    }

    // Other pairings: near-even swap of two non-untouchable players.
    const rosterA = rosterOf(aId)
      .filter((p) => !(dirOf(aId)?.untouchableIds ?? []).includes(p.id))
      .slice(0, 12);
    const rosterB = rosterOf(bId)
      .filter((p) => !(dirOf(bId)?.untouchableIds ?? []).includes(p.id))
      .slice(0, 12);
    if (rosterA.length === 0 || rosterB.length === 0) continue;
    // Try the value-closest 1-for-1 pairs first instead of a random pair;
    // random pairs almost never match on value for both teams.
    const pairValue = (p: Player, teamId: string) =>
      playerTradeValueForTeam(p, teamId, ctx.players, ctx.teams, ctx.salaryCap, ctx);
    const pairs: { pA: Player; pB: Player; score: number }[] = [];
    for (const pA of rosterA) {
      const aOut = pairValue(pA, aId);
      const bIn = pairValue(pA, bId);
      for (const pB of rosterB) {
        const aIn = pairValue(pB, aId);
        const bOut = pairValue(pB, bId);
        pairs.push({ pA, pB, score: Math.abs(aIn - aOut) + Math.abs(bIn - bOut) });
      }
    }
    pairs.sort((a, b) => a.score - b.score);
    for (const { pA, pB } of pairs.slice(0, 6)) {
      const swapKey = `${aId}|${bId}|${pA.id}|${pB.id}`;
      let swap = evenSwapCache.get(swapKey);
      if (swap === undefined) {
        swap = findEvenSwap(ctx, aId, bId, pA, pB);
        evenSwapCache.set(swapKey, swap);
      }
      if (!swap) continue;
      const res = executeTrade(
        aId,
        bId,
        [pA.id],
        [pB.id],
        curPlayers,
        curTeams,
        curPicks,
        swap.aPicks,
        swap.bPicks,
        seasonYear,
        salaryCap
      );
      if (!applyResult(res)) continue;
      const pickNote =
        swap.aPicks.length + swap.bPicks.length > 0 ? ' (with a future pick)' : '';
      trades.push(
        `TRADE: ${teamName(aId)} sends ${fullName(pA)} to ${teamName(bId)} for ${fullName(
          pB
        )}${pickNote}`
      );
      break;
    }
  }

  return { teams: curTeams, players: curPlayers, futurePicks: curPicks, trades };
}

/**
 * Builds a CPU-initiated trade offer for the user's team. The CPU targets a
 * position of need (from the shared scouting report), offers a non-untouchable
 * player, and passes the same acceptance rule the user's own offers face. A
 * single pick from either side can sweeten the deal; the user's side of the
 * deal stays within a loose fairness band. Returns null when no valid offer
 * exists.
 */
export function generateCpuTradeOffer(
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[],
  userTeamId: string,
  seasonYear: number,
  gameDay: number,
  salaryCap = 140_000_000,
  draftMarket?: DraftPickMarket | null,
  options?: { avoidPlayerIds?: string[] }
): PendingTradeOffer | null {
  const cpuTeams = teams.filter((t) => !isHumanTeam(t, userTeamId));
  if (cpuTeams.length === 0) return null;
  const userTeam = teams.find((t) => t.id === userTeamId);
  if (!userTeam) return null;
  const ctx = buildTradeContext(teams, players, futurePicks, seasonYear, salaryCap, draftMarket);
  const fullUserRoster = ctx.rosterByTeam.get(userTeamId) ?? [];
  if (fullUserRoster.length === 0) return null;
  const userRoster = fullUserRoster.slice(0, 10);
  // Players the user placed on the trade block are the CPU's preferred targets.
  const blockIds = new Set(userTeam.tradeBlockIds ?? []);
  const userBlockPool = fullUserRoster.filter((p) => blockIds.has(p.id));

  const rawPickValues = new Map<string, number>();
  const pickValue = (fp: FutureDraftPick): number => {
    const key = pickStateKey(fp);
    let value = rawPickValues.get(key);
    if (value === undefined) {
      value = evaluateDraftPickTradeValue(fp, teams, seasonYear, players, undefined, draftMarket);
      rawPickValues.set(key, value);
    }
    return value;
  };
  // Team-relative value for a pick, keyed by full pick state (protection/swap)
  // so protected and swap variants never collide in the cache.
  const teamPickValues = new Map<string, number>();
  const pickForTeam = (fp: FutureDraftPick, teamId: string): number => {
    const key = `${teamId}|${pickStateKey(fp)}`;
    let value = teamPickValues.get(key);
    if (value === undefined) {
      const winNow = ctx.directionByTeam.get(teamId)?.winNowWeight ?? 0.5;
      value = pickValue(fp) * (1 - 0.4 * winNow);
      teamPickValues.set(key, value);
    }
    return value;
  };
  const swapValues = new Map<string, number>();
  const swapValueFor = (fp: FutureDraftPick, holderId: string): number => {
    const key = `${holderId}|${pickStateKey(fp)}`;
    let value = swapValues.get(key);
    if (value === undefined) {
      const picksWithSwap = futurePicks.map((x) =>
        x.id === fp.id ? { ...x, swap: { holderTeamId: holderId } } : x
      );
      value = evaluatePickSwapValue(fp, holderId, picksWithSwap, teams, seasonYear, players, draftMarket);
      swapValues.set(key, value);
    }
    return value;
  };
  // These depend only on the snapshot, not on the random attempt, so compute
  // them once and reuse them across attempts and both passes.
  const scoutByCpu = new Map<string, ReturnType<typeof scoutTeam>>();
  const targetIdsByCpu = new Map<string, Set<string>>();
  const targetIdsFor = (cpuId: string): Set<string> => {
    let ids = targetIdsByCpu.get(cpuId);
    if (!ids) {
      if (!scoutByCpu.has(cpuId)) {
        scoutByCpu.set(cpuId, scoutTeam(cpuId, teams, players, { salaryCap, futurePicks }));
      }
      const report = scoutByCpu.get(cpuId) ?? null;
      ids = new Set(
        (report?.targets ?? [])
          .filter((t) => t.fromTeamId === userTeamId)
          .map((t) => t.player.id)
      );
      targetIdsByCpu.set(cpuId, ids);
    }
    return ids;
  };
  const userPicks = futurePicks
    .filter((fp) => fp.ownerTeamId === userTeamId)
    .sort((a, b) => pickValue(a) - pickValue(b))
    .slice(0, 2);
  const encumbered = encumberedPickKeys(futurePicks);
  interface OfferPlan {
    cpu: string[];
    user: string[];
    protections?: Record<string, PickProtection>;
    swaps?: Record<string, string>;
    planPicks: FutureDraftPick[];
    planCtx: TradeContext;
  }
  interface CpuOfferInfo {
    wantPool: Player[];
    /** User players on the trade block (preferred offer targets) */
    blockPool: Player[];
    givePool: Player[];
    normalPlans: OfferPlan[];
    swapPlans: OfferPlan[];
  }
  const protectionOptionsFor = (fp: FutureDraftPick): PickProtection[] => [
    { topN: 4, throughYear: fp.seasonYear, fallback: 'unprotected' },
    { topN: 8, throughYear: fp.seasonYear, fallback: 'second' },
    { lottery: true, throughYear: fp.seasonYear, fallback: 'second' },
  ];
  const cpuOfferInfoCache = new Map<string, CpuOfferInfo | null>();
  // Everything here depends only on the CPU team and the snapshot, not on the
  // random attempt, so build it once per CPU and reuse it across attempts and
  // both the normal and swap-right passes.
  const getCpuOfferInfo = (cpu: Team): CpuOfferInfo | null => {
    const cached = cpuOfferInfoCache.get(cpu.id);
    if (cached !== undefined) return cached;
    const cpuDir = ctx.directionByTeam.get(cpu.id);
    if (!cpuDir) {
      cpuOfferInfoCache.set(cpu.id, null);
      return null;
    }
    const cpuRoster = (ctx.rosterByTeam.get(cpu.id) ?? []).filter(
      (p) => !cpuDir.untouchableIds.includes(p.id)
    );
    if (cpuRoster.length === 0) {
      cpuOfferInfoCache.set(cpu.id, null);
      return null;
    }
    // Target a position of need: the scout report names user players who would
    // upgrade the CPU's weakest spots; fall back to any of the user's top 10.
    // Trade-block players are always in the pool so any CPU can bid for them.
    const targetIds = targetIdsFor(cpu.id);
    const avoided = new Set(options?.avoidPlayerIds ?? []);
    const wantPool: Player[] = [];
    const addWant = (p: Player) => {
      if (!wantPool.some((x) => x.id === p.id)) wantPool.push(p);
    };
    // Explicit trade-block targets always stay eligible; recent targets are
    // skipped so CPU teams do not send the same offer again and again.
    for (const p of userBlockPool) addWant(p);
    for (const p of userRoster) if (!avoided.has(p.id) && targetIds.has(p.id)) addWant(p);
    for (const p of userRoster) if (!avoided.has(p.id)) addWant(p);
    if (wantPool.length === 0) {
      for (const p of userBlockPool) addWant(p);
      for (const p of userRoster) addWant(p);
    }
    if (wantPool.length === 0) {
      cpuOfferInfoCache.set(cpu.id, null);
      return null;
    }
    const givePool = cpuRoster.slice(0, 8);

    // Cheapest CPU picks plus up to two of its own unprotected firsts, which
    // can be offered with an NBA-style protection attached.
    const allCpuPicks = futurePicks.filter((fp) => fp.ownerTeamId === cpu.id);
    const cheapestCpuPicks = [...allCpuPicks]
      .sort((a, b) => pickValue(a) - pickValue(b))
      .slice(0, 2);
    const ownFirsts = allCpuPicks
      .filter(
        (fp) =>
          fp.round === 1 &&
          fp.originalTeamId === cpu.id &&
          fp.protection === undefined &&
          fp.swap === undefined &&
          !encumbered.has(pickKey(fp.seasonYear, 1, cpu.id))
      )
      .sort((a, b) => a.seasonYear - b.seasonYear)
      .slice(0, 2);
    const cpuPickPool: FutureDraftPick[] = [];
    for (const fp of [...cheapestCpuPicks, ...ownFirsts]) {
      if (!cpuPickPool.some((x) => x.id === fp.id)) cpuPickPool.push(fp);
    }
    // Swap rights the CPU can grant the user on its own first: the user must
    // still own its own unprotected first in the same draft.
    const userOwnFirst = (draftYear: number) =>
      futurePicks.find(
        (fp) =>
          fp.seasonYear === draftYear &&
          fp.round === 1 &&
          fp.originalTeamId === userTeamId &&
          fp.ownerTeamId === userTeamId &&
          fp.protection === undefined &&
          fp.swap === undefined &&
          !encumbered.has(pickKey(fp.seasonYear, 1, userTeamId))
      );
    const swapGrantFirsts = ownFirsts.filter((fp) => Boolean(userOwnFirst(fp.seasonYear)));
    // Plans that share the same pick terms share one pick array and context.
    const termCache = new Map<
      string,
      { planPicks: FutureDraftPick[]; planCtx: TradeContext }
    >();
    const resolvePlan = (
      base: Omit<OfferPlan, 'planPicks' | 'planCtx'>
    ): OfferPlan => {
      const { protections, swaps } = base;
      if (!protections && !swaps) {
        return { ...base, planPicks: futurePicks, planCtx: ctx };
      }
      const termKey = `${
        protections
          ? Object.entries(protections)
              .map(
                ([id, pr]) =>
                  `${id}:${pr.lottery ? 'L' : pr.topN}:${pr.throughYear}:${pr.fallback}`
              )
              .join(',')
          : ''
      }|${
        swaps ? Object.entries(swaps).map(([id, holder]) => `${id}:${holder}`).join(',') : ''
      }`;
      let term = termCache.get(termKey);
      if (!term) {
        const planPicks = futurePicks.map((fp) => {
          if (protections?.[fp.id]) return { ...fp, protection: { ...protections[fp.id] } };
          const holder = swaps?.[fp.id];
          if (holder) return { ...fp, swap: { holderTeamId: holder } };
          return fp;
        });
        term = {
          planPicks,
          planCtx: { ...ctx, picks: planPicks, pickValues: new Map<string, number>() },
        };
        termCache.set(termKey, term);
      }
      return { ...base, ...term };
    };
    const swapPlans = [
      ...swapGrantFirsts.map((fp) => ({ cpu: [], user: [], swaps: { [fp.id]: userTeamId } })),
      ...swapGrantFirsts.flatMap((fp) =>
        userPicks.map((up) => ({ cpu: [], user: [up.id], swaps: { [fp.id]: userTeamId } }))
      ),
    ].map(resolvePlan);
    const normalPlans = [
      { cpu: [], user: [] },
      ...cpuPickPool.map((fp) => ({ cpu: [fp.id], user: [] })),
      ...ownFirsts.flatMap((fp) =>
        protectionOptionsFor(fp).map((protection) => ({
          cpu: [fp.id],
          user: [],
          protections: { [fp.id]: protection },
        }))
      ),
      ...userPicks.map((fp) => ({ cpu: [], user: [fp.id] })),
    ].map(resolvePlan);
    const info: CpuOfferInfo = {
      wantPool: wantPool.slice(0, 12),
      blockPool: userBlockPool,
      givePool,
      normalPlans,
      swapPlans,
    };
    cpuOfferInfoCache.set(cpu.id, info);
    return info;
  };

  // Swap-right offers are a second pass: a CPU only offers swap rights when no
  // normal offer is found at all, so they never push out conventional offers.
  const buildOffer = (allowSwaps: boolean): PendingTradeOffer | null => {
  for (let attempt = 0; attempt < 40; attempt++) {
    const cpu = cpuTeams[Math.floor(Math.random() * cpuTeams.length)];
    const info = getCpuOfferInfo(cpu);
    if (!info) continue;
    const want =
      info.blockPool.length > 0 && Math.random() < 0.4
        ? info.blockPool[Math.floor(Math.random() * info.blockPool.length)]
        : info.wantPool[Math.floor(Math.random() * info.wantPool.length)];
    const give = info.givePool[Math.floor(Math.random() * info.givePool.length)];
    if (!want || !give) continue;
    const plans = allowSwaps ? info.swapPlans : info.normalPlans;

    interface BestOffer {
      cpuPicks: string[];
      userPicks: string[];
      gap: number;
      protections?: Record<string, PickProtection>;
      swaps?: Record<string, string>;
    }
    const bestRef: { value: BestOffer | null } = { value: null };
    const tryPlan = (plan: OfferPlan): void => {
      const protections = plan.protections;
      const swaps = plan.swaps;
      const planPicks = plan.planPicks;
      const planCtx = plan.planCtx;
      if (
        !acceptsWith(planCtx, cpu.id, [want.id], plan.user, [give.id], plan.cpu, swaps ?? {})
      ) {
        return;
      }
      if (
        validateTrade(
          userTeamId,
          cpu.id,
          [want.id],
          [give.id],
          players,
          teams,
          futurePicks,
          plan.user,
          plan.cpu,
          salaryCap,
          protections,
          swaps
        ) !== null
      ) {
        return;
      }
      const userRecv =
        playerTradeValueForTeam(give, userTeamId, players, teams, salaryCap, ctx) +
        plan.cpu.reduce((s, id) => {
          const fp = planPicks.find((x) => x.id === id)!;
          return s + pickForTeam(fp, userTeamId);
        }, 0) +
        (swaps
          ? Object.keys(swaps).reduce((s, id) => {
              const fp = planPicks.find((x) => x.id === id)!;
              return s + swapValueFor(fp, userTeamId);
            }, 0)
          : 0);
      const userGive =
        playerTradeValueForTeam(want, userTeamId, players, teams, salaryCap, ctx) +
        plan.user.reduce(
          (s, id) => s + pickForTeam(futurePicks.find((fp) => fp.id === id)!, userTeamId),
          0
        );
      const gap = Math.abs(userRecv - userGive);
      if (gap > 10) return;
      const current = bestRef.value;
      if (!current || gap < current.gap) {
        bestRef.value = {
          cpuPicks: plan.cpu,
          userPicks: plan.user,
          gap,
          ...(protections ? { protections } : {}),
          ...(swaps ? { swaps } : {}),
        };
      }
    };
    const currentBest = (): BestOffer | null => bestRef.value;
    for (const plan of plans) {
      tryPlan(plan);
      const c = currentBest();
      if (c && c.gap <= 4) break;
    }
    const best = currentBest();
    if (!best) continue;

    return {
      id: `offer-${gameDay}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      fromTeamId: cpu.id,
      toTeamId: userTeamId,
      cpuPlayerIds: [give.id],
      userPlayerIds: [want.id],
      cpuPickIds: best.cpuPicks,
      userPickIds: best.userPicks,
      ...(best.protections ? { pickProtections: best.protections } : {}),
      ...(best.swaps ? { pickSwaps: best.swaps } : {}),
      createdGameDay: gameDay,
    };
  }
  return null;
  };
  return buildOffer(false) ?? buildOffer(true);
}
