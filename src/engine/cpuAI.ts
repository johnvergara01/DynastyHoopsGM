import {
  capScaleFor,
  estimateFreeAgentSalary,
  evaluateDraftPickTradeValue,
  executeTrade,
  getSalaryFloor,
  getTeamPayroll,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  MIN_VETERAN_SALARY,
  playerTradeValueForTeam,
} from './gmActions';
import { FutureDraftPick, PendingTradeOffer, Player, Position, Team } from './types';
import { coachNudge, profileForRoster, suggestedStrategy } from './teamStyle';

const STARTER_POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const MINUTE_DISTRIBUTION = [35, 34, 32, 31, 30, 22, 18, 15, 13, 10]; // Sums to 240

/**
 * Optimizes a team's starting 5 by position fit + OVR, and distributes 240
 * rotation minutes across the top 10 players.
 */
export function optimizeTeamLineupAndRotation(
  team: Team,
  allPlayers: Player[]
): { team: Team; players: Player[] } {
  const roster = allPlayers
    .filter((p) => p.teamId === team.id)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);

  if (roster.length === 0) {
    return { team, players: allPlayers };
  }

  const starterIds: string[] = [];
  const used = new Set<string>();

  // 1. Pick best player at each primary position
  for (const pos of STARTER_POSITIONS) {
    const candidate = roster.find(
      (p) => !used.has(p.id) && (p.position === pos || p.secondaryPosition === pos)
    );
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

  const bench = roster.filter((p) => !used.has(p.id));
  const orderedRotation = [
    ...starterIds
      .map((id) => roster.find((p) => p.id === id)!)
      .sort((a, b) => b.ratings.overall - a.ratings.overall),
    ...bench,
  ];

  const minuteMap = new Map<string, number>();
  orderedRotation.forEach((p, idx) => {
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
  userTeamId: string
): { teams: Team[]; players: Player[] } {
  let currentPlayers = players.map((p) => ({ ...p }));
  const updatedTeams: Team[] = [];
  const capScale = capScaleFor(salaryCap);

  for (const team of teams) {
    // Skip human-controlled teams (the local user's team, or any team claimed by a user)
    if (team.id === userTeamId || team.ownerUserId) {
      updatedTeams.push(team);
      continue;
    }

    let roster = currentPlayers
      .filter((p) => p.teamId === team.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall);

    let freeAgents = currentPlayers
      .filter((p) => p.teamId === null && !p.onWaivers)
      .sort((a, b) => b.ratings.overall - a.ratings.overall);

    // Teams carry their exceptions through this function; they are reset each startNextSeason.
    const mle = midLevelExceptionAmount(salaryCap);
    let teamState = team;
    // True cap room only (or the vet minimum) — over-cap signings must use an exception.
    const fitsCapRoom = (sal: number, payroll: number) =>
      sal <= MIN_VETERAN_SALARY || payroll + sal <= salaryCap;
    // Exception a team can use for a salary it cannot fit under the apron (mirrors signFreeAgent).
    const exceptionFor = (sal: number): 'tpe' | 'mle' | null => {
      if ((teamState.tradeExceptionAmount ?? 0) >= sal) return 'tpe';
      if (!teamState.usedMidLevelException && sal <= mle) return 'mle';
      return null;
    };
    const consumeException = (ex: 'tpe' | 'mle' | null) => {
      if (ex === 'tpe') teamState = { ...teamState, tradeExceptionAmount: 0 };
      else if (ex === 'mle') teamState = { ...teamState, usedMidLevelException: true };
    };

    // 1. Fill roster to at least 13 players (14 normally, full 15 while under the 90% salary floor)
    const salaryFloor = getSalaryFloor(salaryCap);
    const underFloor = getTeamPayroll(team.id, currentPlayers) < salaryFloor;
    const targetCount = underFloor ? MAX_ROSTER_SIZE : 13;
    while (roster.length < targetCount && freeAgents.length > 0) {
      const payroll = getTeamPayroll(team.id, currentPlayers);
      let affordable = freeAgents.find((fa) =>
        fitsCapRoom(estimateFreeAgentSalary(fa, capScale), payroll)
      );
      let usedException: 'tpe' | 'mle' | null = null;
      if (!affordable) {
        // No cap room: fall back to the traded-player exception or the mid-level exception
        affordable = freeAgents.find((fa) =>
          exceptionFor(estimateFreeAgentSalary(fa, capScale)) !== null
        );
        if (affordable) {
          usedException = exceptionFor(estimateFreeAgentSalary(affordable, capScale));
        }
      }
      if (!affordable) break;

      const sal = estimateFreeAgentSalary(affordable, capScale);
      consumeException(usedException);
      currentPlayers = currentPlayers.map((p) =>
        p.id === affordable.id
          ? {
              ...p,
              teamId: team.id,
              contract: {
                annualSalary: sal,
                yearsRemaining: 2,
                playerOption: false,
              },
            }
          : p
      );
      roster = currentPlayers
        .filter((p) => p.teamId === team.id)
        .sort((a, b) => b.ratings.overall - a.ratings.overall);
      freeAgents = freeAgents.filter((fa) => fa.id !== affordable.id);
    }

    // 2. Opportunistic upgrade if an affordable FA is +5 OVR better than worst bench player
    if (roster.length >= 12 && freeAgents.length > 0) {
      const worstPlayer = roster[roster.length - 1];
      const payroll = getTeamPayroll(team.id, currentPlayers);
      let upgrade: Player | undefined;
      let upgradeException: 'tpe' | 'mle' | null = null;
      for (const fa of freeAgents) {
        if (fa.ratings.overall < worstPlayer.ratings.overall + 5) continue;
        const sal = estimateFreeAgentSalary(fa, capScale);
        const projected = payroll - worstPlayer.contract.annualSalary + sal;
        if (fitsCapRoom(sal, projected)) {
          upgrade = fa;
          break;
        }
        const ex = exceptionFor(sal);
        if (ex) {
          upgrade = fa;
          upgradeException = ex;
          break;
        }
      }

      if (upgrade && roster.length <= MAX_ROSTER_SIZE) {
        const sal = estimateFreeAgentSalary(upgrade, capScale);
        consumeException(upgradeException);
        currentPlayers = currentPlayers.map((p) => {
          if (p.id === worstPlayer.id) {
            return {
              ...p,
              teamId: null,
              rotationMinutes: 0,
              contract: { annualSalary: 0, yearsRemaining: 0, playerOption: false },
            };
          }
          if (p.id === upgrade!.id) {
            return {
              ...p,
              teamId: team.id,
              contract: { annualSalary: sal, yearsRemaining: 2, playerOption: false },
            };
          }
          return p;
        });
      }
    }

    // 3. Optimize lineup & rotation, and let the coaching staff nudge the
    // team style toward what the roster is built for
    const optimized = optimizeTeamLineupAndRotation(team, currentPlayers);
    currentPlayers = optimized.players;
    const prof = profileForRoster(
      currentPlayers.filter((p) => p.teamId === team.id)
    );
    updatedTeams.push({
      ...teamState,
      startingLineupIds: optimized.team.startingLineupIds,
      strategy: coachNudge(team.strategy, suggestedStrategy(prof)),
    });
  }

  return { teams: updatedTeams, players: currentPlayers };
}

export interface CpuTradeOutcome {
  teams: Team[];
  players: Player[];
  futurePicks: FutureDraftPick[];
  /** Human-readable descriptions for the news ticker */
  trades: string[];
}

/**
 * CPU-vs-CPU trades: contenders chase veterans, rebuilders move them for youth
 * and picks. Packages are kept near value-neutral (same ~4-point tolerance the
 * AI uses when judging user offers, checked in both directions) and every deal
 * still goes through `executeTrade` for roster/salary/Stepien validation.
 * The user's team is never a participant — CPU teams only deal with each other.
 */
export function runCpuTrades(
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[],
  userTeamId: string,
  seasonYear: number,
  maxTrades = 2,
  salaryCap?: number
): CpuTradeOutcome {
  let curTeams = teams;
  let curPlayers = players;
  let curPicks = futurePicks;
  const trades: string[] = [];

  const cpuIds = curTeams
    .filter((t) => t.id !== userTeamId && !t.ownerUserId)
    .map((t) => t.id);
  if (cpuIds.length < 2) {
    return { teams: curTeams, players: curPlayers, futurePicks: curPicks, trades };
  }

  const fullName = (p: Player) => `${p.firstName} ${p.lastName}`;
  const teamName = (id: string) => {
    const t = curTeams.find((x) => x.id === id);
    return t ? `${t.city} ${t.name}` : id;
  };
  const pickValue = (fp: FutureDraftPick) =>
    evaluateDraftPickTradeValue(fp, curTeams, seasonYear);
  const teamById = (id: string) => curTeams.find((t) => t.id === id)!;

  // Team direction from the standings: contenders buy, losers sell, .500 teams wait
  type Mode = 'buyer' | 'seller' | 'neutral';
  const modeOf = (id: string): Mode => {
    const t = teamById(id);
    const gp = t.wins + t.losses;
    if (gp < 10) return 'neutral';
    const pct = t.wins / gp;
    return pct >= 0.58 ? 'buyer' : pct <= 0.4 ? 'seller' : 'neutral';
  };

  const valueOfPlayers = (ids: string[], forTeamId: string) =>
    curPlayers
      .filter((p) => ids.includes(p.id))
      .reduce((s, p) => s + playerTradeValueForTeam(p, forTeamId, curPlayers, curTeams, salaryCap), 0);
  const valueOfPicks = (ids: string[]) =>
    curPicks.filter((fp) => ids.includes(fp.id)).reduce((s, fp) => s + pickValue(fp), 0);

  const rosterOf = (id: string) =>
    curPlayers
      .filter((p) => p.teamId === id)
      .sort((x, y) => y.ratings.overall - x.ratings.overall);

  const randOf = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

  for (let attempt = 0; attempt < 120 && trades.length < maxTrades; attempt++) {
    // Prefer pairing a buyer with a seller — those are the deals that matter
    let aId: string;
    let bId: string;
    const buyers = cpuIds.filter((id) => modeOf(id) === 'buyer');
    const sellers = cpuIds.filter((id) => modeOf(id) === 'seller');
    if (Math.random() < 0.7 && buyers.length > 0 && sellers.length > 0) {
      aId = randOf(buyers);
      bId = randOf(sellers);
      if (aId === bId) continue;
    } else {
      aId = randOf(cpuIds);
      bId = randOf(cpuIds);
      if (aId === bId) continue;
    }

    const modeA = modeOf(aId);
    const modeB = modeOf(bId);
    const rosterA = rosterOf(aId).slice(0, 12);
    const rosterB = rosterOf(bId).slice(0, 12);
    if (rosterA.length === 0 || rosterB.length === 0) continue;

    // Directional deal: seller moves a vet/star, buyer pays in youth or picks
    if ((modeA === 'seller' && modeB === 'buyer') || (modeA === 'buyer' && modeB === 'seller')) {
      const sellerId = modeA === 'seller' ? aId : bId;
      const buyerId = modeA === 'seller' ? bId : aId;
      const sellerRoster = rosterOf(sellerId).slice(0, 10);
      const buyerRoster = rosterOf(buyerId).slice(0, 12);
      if (sellerRoster.length === 0 || buyerRoster.length === 0) continue;

      // Sellers prefer moving veterans (age 28+) or their best player
      const vets = sellerRoster.filter((p) => p.age >= 28);
      const chip =
        vets.length > 0 && Math.random() < 0.65 ? randOf(vets.slice(0, 6)) : sellerRoster[0];

      // What the chip is worth to the buyer specifically (positional need)
      const chipValue = playerTradeValueForTeam(chip, buyerId, curPlayers, curTeams, salaryCap);
      const buyerPicks = curPicks
        .filter((fp) => fp.ownerTeamId === buyerId)
        .sort((x, y) => x.seasonYear - y.seasonYear || x.round - y.round);
      const sellerPicks = curPicks
        .filter((fp) => fp.ownerTeamId === sellerId)
        .sort((x, y) => x.seasonYear - y.seasonYear || x.round - y.round);

      const outSellerPlayers = [chip.id];
      const outBuyerPlayers: string[] = [];
      const outSellerPicks: string[] = [];
      const outBuyerPicks: string[] = [];
      let starPackage = false;

      // Stars can be bought with a 1st-round pick + filler instead of matching salary
      const firstRounder = buyerPicks.find((fp) => fp.round === 1);
      if (chip.ratings.overall >= 85 && firstRounder && Math.random() < 0.4) {
        const filler = [...buyerRoster].reverse()[0]; // cheapest of the top-12
        outBuyerPlayers.push(filler.id);
        outBuyerPicks.push(firstRounder.id);
        starPackage = true;
      } else {
        // Buyer sends one player; a 2nd-rounder covers small value gaps.
        // Both sides valued from the buyer's perspective (what it gets vs gives).
        const give = randOf(buyerRoster);
        outBuyerPlayers.push(give.id);
        let sendBuyer = playerTradeValueForTeam(give, buyerId, curPlayers, curTeams, salaryCap);
        let sendSeller = chipValue;
        const gap = sendSeller - sendBuyer; // >0 means buyer is short
        if (gap > 2) {
          const cover = buyerPicks.find(
            (fp) => fp.round === 2 && pickValue(fp) >= gap - 2 && pickValue(fp) <= gap + 4
          );
          if (cover && gap <= 9) {
            outBuyerPicks.push(cover.id);
            sendBuyer += pickValue(cover);
          }
        }
      }

      // Sellers sometimes throw in a distant 2nd to sweeten a star deal
      if (starPackage && chip.ratings.overall >= 87 && sellerPicks.length > 0 && Math.random() < 0.4) {
        outSellerPicks.push(sellerPicks[sellerPicks.length - 1].id);
      }

      // Each side's net is valued from its own perspective: what it receives
      // by its needs, what it gives up by its direction/core retention.
      const sellerNet =
        valueOfPlayers(outBuyerPlayers, sellerId) +
        valueOfPicks(outBuyerPicks) -
        (valueOfPlayers(outSellerPlayers, sellerId) + valueOfPicks(outSellerPicks));
      const buyerNet =
        valueOfPlayers(outSellerPlayers, buyerId) +
        valueOfPicks(outSellerPicks) -
        (valueOfPlayers(outBuyerPlayers, buyerId) + valueOfPicks(outBuyerPicks));

      const sellerOk =
        sellerNet >= -8 ||
        outBuyerPicks.some((id) => curPicks.find((fp) => fp.id === id)?.round === 1) ||
        (curPlayers.find((p) => p.id === outBuyerPlayers[0])?.ratings.potential ?? 0) -
          chip.ratings.potential >=
          6;
      const buyerOk = buyerNet >= (chip.ratings.overall >= 85 ? -10 : -3);
      if (!sellerOk || !buyerOk) continue;

      const res = executeTrade(
        sellerId,
        buyerId,
        outSellerPlayers,
        outBuyerPlayers,
        curPlayers,
        curTeams,
        curPicks,
        outSellerPicks,
        outBuyerPicks,
        seasonYear,
        salaryCap
      );
      if (!res.ok || !res.data) continue;

      curPlayers = res.data.players;
      curTeams = res.data.teams;
      curPicks = res.data.futurePicks;

      const chipName = fullName(curPlayers.find((p) => p.id === chip.id) ?? chip);
      const returnNames = outBuyerPlayers
        .map((id) => curPlayers.find((p) => p.id === id))
        .filter(Boolean)
        .map((p) => fullName(p!))
        .join(', ');
      const pickNote =
        outBuyerPicks.length + outSellerPicks.length > 0 ? ' (with draft picks)' : '';
      trades.push(
        `TRADE: ${teamName(buyerId)} acquires ${chipName} from ${teamName(sellerId)} for ${returnNames}${pickNote}`
      );
      continue;
    }

    // Neutral teams: near-even swap, same as before
    const pA = randOf(rosterA);
    const pB = randOf(rosterB);

    // Each player is valued by the team that would receive him
    let sendA = playerTradeValueForTeam(pA, bId, curPlayers, curTeams, salaryCap);
    let sendB = playerTradeValueForTeam(pB, aId, curPlayers, curTeams, salaryCap);
    const picksFromA: string[] = [];
    const picksFromB: string[] = [];

    const gap = sendA - sendB; // >0 means A gives more
    if (Math.abs(gap) > 4) {
      const lighter = gap > 0 ? 'B' : 'A';
      const needed = Math.abs(gap) - 4;
      const donorId = lighter === 'B' ? bId : aId;
      const donorPicks = curPicks
        .filter((fp) => fp.ownerTeamId === donorId && fp.round === 2)
        .sort((x, y) => x.seasonYear - y.seasonYear);
      const cover = donorPicks.find((fp) => pickValue(fp) >= needed - 1);
      if (!cover || needed > 9) continue;
      if (lighter === 'B') {
        picksFromB.push(cover.id);
        sendB += pickValue(cover);
      } else {
        picksFromA.push(cover.id);
        sendA += pickValue(cover);
      }
      if (sendA > sendB + 4 || sendB > sendA + 4) continue;
    }

    const res = executeTrade(
      aId,
      bId,
      [pA.id],
      [pB.id],
      curPlayers,
      curTeams,
      curPicks,
      picksFromA,
      picksFromB,
      seasonYear,
      salaryCap
    );
    if (!res.ok || !res.data) continue;

    curPlayers = res.data.players;
    curTeams = res.data.teams;
    curPicks = res.data.futurePicks;

    const pickNote =
      picksFromA.length + picksFromB.length > 0 ? ' (with a future pick)' : '';
    trades.push(
      `TRADE: ${teamName(aId)} sends ${fullName(pA)} to ${teamName(bId)} for ${fullName(pB)}${pickNote}`
    );
  }

  return { teams: curTeams, players: curPlayers, futurePicks: curPicks, trades };
}

/**
 * Builds a CPU-initiated trade offer for the user's team: one player each way,
 * optionally sweetened by a future 2nd-round pick so both sides land within the
 * same ~4-point tolerance used everywhere else. Returns null when no balanced
 * package can be found.
 */
export function generateCpuTradeOffer(
  teams: Team[],
  players: Player[],
  futurePicks: FutureDraftPick[],
  userTeamId: string,
  seasonYear: number,
  gameDay: number,
  salaryCap?: number
): PendingTradeOffer | null {
  const cpuTeams = teams.filter((t) => t.id !== userTeamId && !t.ownerUserId);
  if (cpuTeams.length === 0) return null;
  const userTeam = teams.find((t) => t.id === userTeamId);
  if (!userTeam) return null;

  const cpu = cpuTeams[Math.floor(Math.random() * cpuTeams.length)];
  const cpuRoster = players
    .filter((p) => p.teamId === cpu.id)
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 10);
  const userRoster = players
    .filter((p) => p.teamId === userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall)
    .slice(0, 10);
  if (cpuRoster.length === 0 || userRoster.length === 0) return null;

  const pickValOf = (fp: FutureDraftPick) =>
    evaluateDraftPickTradeValue(fp, teams, seasonYear);

  for (let attempt = 0; attempt < 25; attempt++) {
    const give = cpuRoster[Math.floor(Math.random() * cpuRoster.length)];
    const want = userRoster[Math.floor(Math.random() * userRoster.length)];

    // What the CPU receives vs gives up, each valued by the CPU's own
    // needs/direction — this is what executeTrade's acceptance check sees.
    let cpuRecv = playerTradeValueForTeam(want, cpu.id, players, teams, salaryCap);
    let cpuGive = playerTradeValueForTeam(give, cpu.id, players, teams, salaryCap);
    const cpuPickIds: string[] = [];
    const userPickIds: string[] = [];

    const addCoverPick = (donorIsCpu: boolean, needed: number): number | null => {
      const donorId = donorIsCpu ? cpu.id : userTeamId;
      const donorPicks = futurePicks
        .filter((fp) => fp.ownerTeamId === donorId && fp.round === 2)
        .sort((a, b) => a.seasonYear - b.seasonYear);
      const cover = donorPicks.find((fp) => pickValOf(fp) >= needed - 1);
      if (!cover || needed > 9) return null;
      const val = pickValOf(cover);
      (donorIsCpu ? cpuPickIds : userPickIds).push(cover.id);
      return val;
    };

    const gap = cpuRecv - cpuGive; // >0 means the CPU gets the better deal
    if (Math.abs(gap) > 4) {
      // The side getting the better deal adds a 2nd-rounder to its outgoing
      const added = addCoverPick(gap > 0, Math.abs(gap) - 4);
      if (added === null) continue;
      if (gap > 0) cpuGive += added;
      else cpuRecv += added;
      if (cpuRecv > cpuGive + 4 || cpuGive > cpuRecv + 4) continue;
    }

    // The user should also see a roughly fair deal (looser bound)
    const pickSum = (ids: string[]) =>
      ids.reduce((s, id) => {
        const fp = futurePicks.find((x) => x.id === id);
        return s + (fp ? pickValOf(fp) : 0);
      }, 0);
    const userRecv =
      playerTradeValueForTeam(give, userTeamId, players, teams, salaryCap) + pickSum(cpuPickIds);
    const userGive =
      playerTradeValueForTeam(want, userTeamId, players, teams, salaryCap) + pickSum(userPickIds);
    if (Math.abs(userRecv - userGive) > 10) continue;

    return {
      id: `offer-${gameDay}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      fromTeamId: cpu.id,
      toTeamId: userTeamId,
      cpuPlayerIds: [give.id],
      userPlayerIds: [want.id],
      cpuPickIds,
      userPickIds,
      createdGameDay: gameDay,
    };
  }
  return null;
}
