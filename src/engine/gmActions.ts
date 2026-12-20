import { FutureDraftPick, Player, Team } from './types';

export const MAX_ROSTER_SIZE = 15;
export const MIN_ROSTER_SIZE = 8;
export const MIN_VETERAN_SALARY = 2_100_000;
export const SALARY_FLOOR_RATIO = 0.9;
/** ~9% of the cap — the mid-level exception amount for over-cap teams. */
export const MID_LEVEL_EXCEPTION_RATIO = 0.09;
export const midLevelExceptionAmount = (salaryCap: number) =>
  Math.round(salaryCap * MID_LEVEL_EXCEPTION_RATIO);
/** The cap the salary curve was calibrated against; market prices scale with the cap. */
export const BASE_SALARY_CAP = 140_000_000;
export const capScaleFor = (salaryCap: number) => salaryCap / BASE_SALARY_CAP;

export function getSalaryFloor(salaryCap: number): number {
  return Math.round(salaryCap * SALARY_FLOOR_RATIO);
}

export interface ActionResult<T> {
  ok: boolean;
  error?: string;
  data?: T;
}

export function getTeamPayroll(teamId: string, players: Player[]): number {
  return players
    .filter((p) => p.teamId === teamId)
    .reduce((sum, p) => sum + p.contract.annualSalary, 0);
}

/**
 * The OVR a player is paid for: current overall plus a share of his
 * remaining upside when he's young. Prevents developed rookies from
 * being re-signed at stale below-market rates and keeps payroll from
 * deflating as the league's young core improves.
 */
function contractValueOvr(player: Player): number {
  const { overall, potential } = player.ratings;
  const upside = Math.max(0, potential - overall);
  const youth =
    player.age <= 23 ? 0.7 : player.age <= 25 ? 0.45 : player.age <= 27 ? 0.2 : 0;
  return Math.min(99, overall + upside * youth);
}

/**
 * Smooth market salary curve from $2.1M (<=66 OVR) to ~$46M (95+ OVR).
 * The ~2.0 exponent keeps mid-tier players expensive enough that a
 * 14-15 man roster can reach the 90% salary floor — a steeper curve
 * priced the OVR 70-84 bulk so cheaply that league payroll deflated
 * below the floor within a few seasons.
 */
export function estimateFreeAgentSalary(player: Player, capScale = 1): number {
  const ovr = contractValueOvr(player);
  if (ovr <= 66) return MIN_VETERAN_SALARY;
  const t = Math.min(1, (ovr - 66) / 28); // 66 -> 0, 94 -> 1
  const raw = MIN_VETERAN_SALARY + Math.pow(t, 2.0) * 44_000_000;
  return Math.max(
    MIN_VETERAN_SALARY,
    Math.round((raw * capScale) / 100_000) * 100_000
  );
}

/**
 * What a player wants on a new contract (re-signing or free agency): the market
 * tier, nudged up for high-potential youngsters and down for older veterans.
 */
export function getContractAsk(player: Player, capScale = 1): number {
  const base = estimateFreeAgentSalary(player, capScale);
  const { overall, potential } = player.ratings;
  let factor = 1;
  if (player.age <= 24) factor += Math.min(0.2, Math.max(0, potential - overall) * 0.02);
  if (player.age >= 32) factor -= 0.15;
  const ask = Math.round((base * factor) / 100_000) * 100_000;
  return Math.max(MIN_VETERAN_SALARY, ask);
}

export function signFreeAgent(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[],
  salaryCap: number,
  years = 2,
  useMidLevelException = false,
  /** Optional salary override (e.g. to beat a rival free-agency offer). */
  offerSalary?: number
): ActionResult<{ players: Player[]; teams: Team[] }> {
  const target = players.find((p) => p.id === playerId);
  if (!target) return { ok: false, error: 'Player not found.' };
  if (target.teamId !== null) {
    return { ok: false, error: 'Player is already on a roster.' };
  }
  if (target.onWaivers) {
    return { ok: false, error: 'Player is on waivers and cannot be signed yet.' };
  }

  const teamRoster = players.filter((p) => p.teamId === teamId);
  if (teamRoster.length >= MAX_ROSTER_SIZE) {
    return {
      ok: false,
      error: `Roster full (${MAX_ROSTER_SIZE} max). Waive a player first.`,
    };
  }

  const contractSalary =
    offerSalary !== undefined && offerSalary > 0
      ? Math.round(offerSalary)
      : estimateFreeAgentSalary(target, capScaleFor(salaryCap));
  const currentPayroll = getTeamPayroll(teamId, players);
  const canUseVetMin = contractSalary <= MIN_VETERAN_SALARY;
  const fitsUnderApron =
    canUseVetMin || currentPayroll + contractSalary <= salaryCap * 1.15;

  const signingTeam = teams.find((t) => t.id === teamId);
  let usedException: 'mle' | 'tpe' | null = null;
  if (!fitsUnderApron) {
    // Traded player exception: usable when the deal fits inside the exception
    const tpe = signingTeam?.tradeExceptionAmount ?? 0;
    if (tpe > 0 && contractSalary <= tpe) {
      usedException = 'tpe';
    } else {
      const mle = midLevelExceptionAmount(salaryCap);
      if (
        useMidLevelException &&
        signingTeam &&
        !signingTeam.usedMidLevelException &&
        contractSalary <= mle
      ) {
        usedException = 'mle';
      } else if (useMidLevelException && signingTeam?.usedMidLevelException) {
        return {
          ok: false,
          error: 'Mid-level exception already used this season.',
        };
      } else if (useMidLevelException && contractSalary > mle) {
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
  }

  const updated = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId,
          rotationMinutes: 8,
          contract: {
            annualSalary: contractSalary,
            yearsRemaining: Math.max(1, Math.min(4, Math.round(years))),
            playerOption: false,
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
            t.id === teamId ? { ...t, tradeExceptionAmount: 0 } : t
          )
        : teams;

  return { ok: true, data: { players: updated, teams: updatedTeams } };
}

export function waivePlayer(
  playerId: string,
  teamId: string,
  players: Player[],
  teams: Team[]
): ActionResult<{ players: Player[]; teams: Team[] }> {
  const teamRoster = players.filter((p) => p.teamId === teamId);
  if (teamRoster.length <= MIN_ROSTER_SIZE) {
    return {
      ok: false,
      error: `Must keep at least ${MIN_ROSTER_SIZE} players on the active roster.`,
    };
  }

  const target = players.find((p) => p.id === playerId && p.teamId === teamId);
  if (!target) {
    return { ok: false, error: 'Player is not on your roster.' };
  }

  const updatedPlayers = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          teamId: null,
          rotationMinutes: 0,
          onWaivers: true,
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
    return { ...t, startingLineupIds: filteredStarters };
  });

  return { ok: true, data: { players: updatedPlayers, teams: updatedTeams } };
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
 * Evaluates a future draft pick's trade value based on round, original team strength, and years out.
 */
export function evaluateDraftPickTradeValue(
  pick: FutureDraftPick,
  teams: Team[],
  currentSeasonYear = 2026
): number {
  const origTeam = teams.find((t) => t.id === pick.originalTeamId);
  const gp = origTeam ? origTeam.wins + origTeam.losses : 0;
  const pct = gp > 0 ? origTeam!.wins / gp : 0.5;
  const yearsOut = Math.max(1, pick.seasonYear - currentSeasonYear);

  if (pick.round === 1) {
    // Lottery equity dominates: a bad team's 1st (~60-76 pts) is worth roughly
    // double a contender's late 1st (~24-38 pts). Steep (1-pct)^1.8 curve.
    const base = 24 + Math.pow(1 - pct, 1.8) * 52;
    const discount = Math.max(0.55, 1 - (yearsOut - 1) * 0.08);
    return base * discount;
  }
  // 2nd rounders (~8-26 pts, same shape compressed)
  const base = 8 + Math.pow(1 - pct, 1.8) * 18;
  const discount = Math.max(0.6, 1 - (yearsOut - 1) * 0.07);
  return base * discount;
}

/**
 * Stepien-style check: a team cannot trade away its first-round picks in
 * consecutive future draft years (unless it still owns another 1st in at least one of those years).
 */
function violatesStepienRule(
  teamId: string,
  postTradePicks: FutureDraftPick[],
  outgoingPickIds: string[],
  allPicks: FutureDraftPick[]
): boolean {
  const outgoingFirsts = allPicks.filter(
    (p) => outgoingPickIds.includes(p.id) && p.round === 1
  );
  if (outgoingFirsts.length === 0) return false;

  const teamFirsts = postTradePicks.filter(
    (p) => p.ownerTeamId === teamId && p.round === 1
  );
  const yearsOwned = new Set(teamFirsts.map((p) => p.seasonYear));
  const futureYears = Array.from(new Set(postTradePicks.map((p) => p.seasonYear))).sort(
    (a, b) => a - b
  );

  for (let i = 0; i < futureYears.length - 1; i++) {
    const y1 = futureYears[i];
    const y2 = futureYears[i + 1];
    if (!yearsOwned.has(y1) && !yearsOwned.has(y2)) {
      return true;
    }
  }
  return false;
}

/**
 * Rough trade value of a player (mirrors the AI acceptance check).
 * Anchored so ~50 OVR is worth ~nothing, low-OVR/low-POT players go
 * negative, and low-OVR/high-POT youngsters keep real value. The curve
 * steepens above 70 OVR so stars stay worth multiple first-round picks.
 */
export function playerTradeValue(p: Player): number {
  const { overall, potential } = p.ratings;
  const base =
    overall <= 70
      ? (overall - 50) * 1.8
      : 36 + (overall - 70) * 2.6;
  // Upside premium only counts for young players, fading out by ~age 30
  const youth = Math.max(0, Math.min(1, (30 - p.age) / 12));
  const upside = Math.max(0, potential - overall) * youth * 1.4;
  return base + upside;
}

/**
 * Team-relative trade value. For an incoming player (p.teamId !== teamId)
 * the base value is scaled by positional need — a team thin at a position
 * or able to upgrade its starter values him more, a team that already has
 * someone as good (or better) at the spot values him less. For a player's
 * own team (the "give" side) team direction applies instead: contenders
 * demand a premium for core pieces, rebuilders discount movable veterans.
 */
export function playerTradeValueForTeam(
  p: Player,
  teamId: string,
  players: Player[],
  teams: Team[],
  salaryCap?: number
): number {
  let base = playerTradeValue(p);
  // Over-market contracts cost real value — roughly a first-round pick per
  // $10M/yr above the FA estimate. Expiring deals (0y) carry no drag.
  if (salaryCap && p.contract.yearsRemaining > 0) {
    const fair = estimateFreeAgentSalary(p, capScaleFor(salaryCap));
    base -= (Math.max(0, p.contract.annualSalary - fair) / 1e6) * 1.5;
  }
  const team = teams.find((t) => t.id === teamId);
  if (!team) return base;
  const roster = players.filter((pl) => pl.teamId === teamId);
  const gp = team.wins + team.losses;
  const pct = gp > 0 ? team.wins / gp : 0.5;

  if (p.teamId === teamId) {
    const isCore =
      (team.startingLineupIds ?? []).includes(p.id) ||
      [...roster]
        .sort((a, b) => b.ratings.overall - a.ratings.overall)
        .slice(0, 5)
        .some((x) => x.id === p.id);
    if (pct >= 0.58 && isCore) return base * 1.3;
    if (pct <= 0.42 && (p.age >= 29 || p.ratings.overall >= 78)) return base * 0.8;
    return base;
  }

  const peers = roster.filter((pl) => pl.position === p.position);
  if (peers.length === 0) return base * 1.35;
  const best = Math.max(...peers.map((pl) => pl.ratings.overall));
  const diff = p.ratings.overall - best;
  let need = Math.min(1.3, Math.max(0.35, 1 + diff * 0.035));
  if (p.ratings.overall <= best - 5) need = Math.min(need, 0.55);
  if (peers.filter((pl) => pl.ratings.overall >= 62).length >= 3) need *= 0.9;

  // Dead-weight discount: a player who wouldn't crack the rotation (below the
  // team's ~12th-best OVR) is worth little no matter his pedigree — and if
  // he's also overpaid he's a net negative (salary ballast in a trade).
  const rotationCutoff =
    [...roster].sort((a, b) => b.ratings.overall - a.ratings.overall)[11]
      ?.ratings.overall ?? 55;
  if (p.ratings.overall <= rotationCutoff - 1) {
    need *= 0.35;
    const scale = capScaleFor(salaryCap ?? BASE_SALARY_CAP);
    const overpay =
      p.contract.yearsRemaining > 0
        ? Math.max(0, p.contract.annualSalary - estimateFreeAgentSalary(p, scale)) / 1e6
        : 0;
    return base * need - overpay * 0.5;
  }
  return base * need;
}

/**
 * Pre-flight validation for a trade — runs every hard rule executeTrade
 * enforces (asset presence/ownership, roster limits, salary matching,
 * Stepien). Returns an error message, or null when the trade is valid.
 * The UI uses this to warn before proposing; executeTrade calls it too.
 */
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
  salaryCap = BASE_SALARY_CAP
): string | null {
  if (teamAId === teamBId) {
    return 'You cannot trade with your own team.';
  }
  const hasAssetsA = outgoingFromAIds.length > 0 || outgoingPicksFromAIds.length > 0;
  const hasAssetsB = outgoingFromBIds.length > 0 || outgoingPicksFromBIds.length > 0;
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

  const rosterA = players.filter((p) => p.teamId === teamAId);
  const rosterB = players.filter((p) => p.teamId === teamBId);

  // Every outgoing player must actually be on the team sending him
  const rosterAIds = new Set(rosterA.map((p) => p.id));
  const rosterBIds = new Set(rosterB.map((p) => p.id));
  if (
    !outgoingFromAIds.every((id) => rosterAIds.has(id)) ||
    !outgoingFromBIds.every((id) => rosterBIds.has(id))
  ) {
    return 'One or more players are not on the expected roster.';
  }

  // Every outgoing pick must actually be owned by the team sending it
  const picksAIds = new Set(
    futurePicks.filter((p) => p.ownerTeamId === teamAId).map((p) => p.id)
  );
  const picksBIds = new Set(
    futurePicks.filter((p) => p.ownerTeamId === teamBId).map((p) => p.id)
  );
  if (
    !outgoingPicksFromAIds.every((id) => picksAIds.has(id)) ||
    !outgoingPicksFromBIds.every((id) => picksBIds.has(id))
  ) {
    return 'One or more draft picks are not owned by the sending team.';
  }

  const newCountA = rosterA.length - outgoingFromAIds.length + outgoingFromBIds.length;
  const newCountB = rosterB.length - outgoingFromBIds.length + outgoingFromAIds.length;

  // A trade may not push a team past a limit, but it may move a team back toward it
  // (offseason rosters are often over or under the limits).
  if (
    (newCountA > MAX_ROSTER_SIZE && newCountA > rosterA.length) ||
    (newCountB > MAX_ROSTER_SIZE && newCountB > rosterB.length)
  ) {
    return `Trade exceeds max roster size (${MAX_ROSTER_SIZE}).`;
  }
  if (
    (newCountA < MIN_ROSTER_SIZE && newCountA < rosterA.length) ||
    (newCountB < MIN_ROSTER_SIZE && newCountB < rosterB.length)
  ) {
    return `Trade leaves a team below ${MIN_ROSTER_SIZE} players.`;
  }

  const outASalary = players
    .filter((p) => outgoingFromAIds.includes(p.id))
    .reduce((s, p) => s + p.contract.annualSalary, 0);
  const outBSalary = players
    .filter((p) => outgoingFromBIds.includes(p.id))
    .reduce((s, p) => s + p.contract.annualSalary, 0);

  const payrollAfter = (teamId: string, sentIds: string[], recvIds: string[]) => {
    const sent = players
      .filter((p) => sentIds.includes(p.id))
      .reduce((s, p) => s + p.contract.annualSalary, 0);
    const recv = players
      .filter((p) => recvIds.includes(p.id))
      .reduce((s, p) => s + p.contract.annualSalary, 0);
    return getTeamPayroll(teamId, players) - sent + recv;
  };
  const payrollBeforeA = getTeamPayroll(teamAId, players);
  const payrollBeforeB = getTeamPayroll(teamBId, players);
  const payrollAfterA = payrollAfter(teamAId, outgoingFromAIds, outgoingFromBIds);
  const payrollAfterB = payrollAfter(teamBId, outgoingFromBIds, outgoingFromAIds);

  // NBA-style salary matching: cap space absorbs mismatched salary, so the
  // 125% + $100K rule only binds a team whose post-trade payroll lands over
  // the cap. Under-cap teams can take on extra salary outright (real
  // "absorb a contract for assets" trades). Still only enforced when both
  // sides send players — pick-only deals let the pick side absorb salary.
  const bothSidesSendPlayers = outgoingFromAIds.length > 0 && outgoingFromBIds.length > 0;
  if (bothSidesSendPlayers && (outASalary > 0 || outBSalary > 0)) {
    if (
      payrollAfterA > salaryCap &&
      outBSalary > outASalary * 1.25 + 100_000
    ) {
      return 'Salaries do not match within the 125% + $100K trade rule — team A would be over the cap.';
    }
    if (
      payrollAfterB > salaryCap &&
      outASalary > outBSalary * 1.25 + 100_000
    ) {
      return 'Salaries do not match within the 125% + $100K trade rule — team B would be over the cap.';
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
    const tpe = teams.find((t) => t.id === teamId)?.tradeExceptionAmount ?? 0;
    const tpeUsed = Math.min(tpe, Math.max(0, incoming - capRoom));
    return { ok: incoming <= capRoom + tpe, tpeUsed };
  };
  const absorbA = absorption(teamAId, outgoingFromAIds.length, outBSalary, payrollBeforeA);
  const absorbB = absorption(teamBId, outgoingFromBIds.length, outASalary, payrollBeforeB);
  if (!absorbA.ok) {
    return 'Team A cannot absorb the incoming salary — no cap room or trade exception covers it.';
  }
  if (!absorbB.ok) {
    return 'Team B cannot absorb the incoming salary — no cap room or trade exception covers it.';
  }

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const updatedFuturePicks = futurePicks.map((fp) => {
    if (outPickASet.has(fp.id)) return { ...fp, ownerTeamId: teamBId };
    if (outPickBSet.has(fp.id)) return { ...fp, ownerTeamId: teamAId };
    return fp;
  });

  if (
    violatesStepienRule(teamAId, updatedFuturePicks, outgoingPicksFromAIds, futurePicks) ||
    violatesStepienRule(teamBId, updatedFuturePicks, outgoingPicksFromBIds, futurePicks)
  ) {
    return 'Stepien Rule: a team cannot trade consecutive future 1st-round picks.';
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
  salaryCap = BASE_SALARY_CAP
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
    salaryCap
  );
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const outASalary = players
    .filter((p) => outgoingFromAIds.includes(p.id))
    .reduce((s, p) => s + p.contract.annualSalary, 0);
  const outBSalary = players
    .filter((p) => outgoingFromBIds.includes(p.id))
    .reduce((s, p) => s + p.contract.annualSalary, 0);

  const outPickASet = new Set(outgoingPicksFromAIds);
  const outPickBSet = new Set(outgoingPicksFromBIds);
  const updatedFuturePicks = futurePicks.map((fp) => {
    if (outPickASet.has(fp.id)) return { ...fp, ownerTeamId: teamBId };
    if (outPickBSet.has(fp.id)) return { ...fp, ownerTeamId: teamAId };
    return fp;
  });

  const inferYear =
    currentSeasonYear ??
    (futurePicks.length > 0 ? Math.min(...futurePicks.map((p) => p.seasonYear)) - 1 : 2026);

  // AI trade acceptance check, valued from each team's own perspective:
  // what the partner receives is scored by its positional needs, what it
  // gives up by its direction/core retention. ~4 pts lowball slack;
  // overpayment is allowed — the user can fleece themselves if they want to.
  const playerValueOf = (ids: string[], forTeamId: string) =>
    players
      .filter((p) => ids.includes(p.id))
      .reduce(
        (s, p) => s + playerTradeValueForTeam(p, forTeamId, players, teams, salaryCap),
        0
      );

  const pickValueOf = (ids: string[]) =>
    futurePicks
      .filter((fp) => ids.includes(fp.id))
      .reduce((s, fp) => s + evaluateDraftPickTradeValue(fp, teams, inferYear), 0);

  const partnerTeam = teams.find((t) => t.id === teamBId);
  if (partnerTeam && !partnerTeam.ownerUserId) {
    const partnerReceives =
      playerValueOf(outgoingFromAIds, teamBId) + pickValueOf(outgoingPicksFromAIds);
    const partnerGives =
      playerValueOf(outgoingFromBIds, teamBId) + pickValueOf(outgoingPicksFromBIds);
    if (partnerReceives + 4 < partnerGives) {
      return {
        ok: false,
        error: `${partnerTeam.city} ${partnerTeam.name} declined: offer value is too low.`,
      };
    }
  }

  const outASet = new Set(outgoingFromAIds);
  const outBSet = new Set(outgoingFromBIds);

  const updatedPlayers = players.map((p) => {
    if (outASet.has(p.id)) return { ...p, teamId: teamBId };
    if (outBSet.has(p.id)) return { ...p, teamId: teamAId };
    return p;
  });

  // Traded player exceptions: a team that sends out more salary than it takes
  // back (and receives a player) earns an exception up to the mid-level amount.
  // An absorbing team (no players sent) spends the part of its exception that
  // covers salary above its cap room.
  const tpeCap = midLevelExceptionAmount(salaryCap);
  const tpeFor = (sent: number, received: number, gotPlayer: boolean) =>
    gotPlayer && sent > received ? Math.min(sent - received, tpeCap) : 0;
  const tpeA = tpeFor(outASalary, outBSalary, outgoingFromBIds.length > 0);
  const tpeB = tpeFor(outBSalary, outASalary, outgoingFromAIds.length > 0);
  const tpeUsedBy = (teamId: string, sentPlayerCount: number, incoming: number) => {
    if (sentPlayerCount > 0 || incoming <= 0) return 0;
    const capRoom = Math.max(0, salaryCap - getTeamPayroll(teamId, players));
    const tpe = teams.find((t) => t.id === teamId)?.tradeExceptionAmount ?? 0;
    return Math.min(tpe, Math.max(0, incoming - capRoom));
  };
  const tpeUsedA = tpeUsedBy(teamAId, outgoingFromAIds.length, outBSalary);
  const tpeUsedB = tpeUsedBy(teamBId, outgoingFromBIds.length, outASalary);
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
    const teamRoster = updatedPlayers
      .filter((p) => p.teamId === t.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall);
    const validStarters = t.startingLineupIds.filter((id) =>
      teamRoster.some((p) => p.id === id)
    );
    for (const candidate of teamRoster) {
      if (validStarters.length >= 5) break;
      if (!validStarters.includes(candidate.id)) validStarters.push(candidate.id);
    }
    return { ...t, startingLineupIds: validStarters };
  });

  return {
    ok: true,
    data: { players: updatedPlayers, teams: updatedTeams, futurePicks: updatedFuturePicks },
  };
}

export function getExtensionOffer(player: Player, capScale = 1): {
  annualSalary: number;
  yearsToAdd: number;
  newTotalYears: number;
} {
  const ask = getContractAsk(player, capScale);
  // Slight 5% hometown extension discount, floored at veteran minimum
  const annualSalary = Math.max(
    MIN_VETERAN_SALARY,
    Math.round((ask * 0.95) / 100_000) * 100_000
  );
  const yearsToAdd = player.age >= 32 ? 2 : 3;
  const newTotalYears = Math.min(5, player.contract.yearsRemaining + yearsToAdd);
  return { annualSalary, yearsToAdd, newTotalYears };
}

/**
 * Extends a player's contract on the user's roster (eligible when yearsRemaining <= 2).
 */
export function extendPlayerContract(
  playerId: string,
  teamId: string,
  players: Player[],
  salaryCap: number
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

  const offer = getExtensionOffer(target, capScaleFor(salaryCap));
  const currentPayroll = getTeamPayroll(teamId, players);
  const projectedPayroll =
    currentPayroll - target.contract.annualSalary + offer.annualSalary;

  // Bird-rights style extension allows up to 130% of cap (or min salary)
  if (offer.annualSalary > MIN_VETERAN_SALARY && projectedPayroll > salaryCap * 1.3) {
    return {
      ok: false,
      error: 'Extension exceeds luxury apron (130% of salary cap).',
    };
  }

  const updated = players.map((p) =>
    p.id === playerId
      ? {
          ...p,
          contract: {
            ...p.contract,
            annualSalary: offer.annualSalary,
            yearsRemaining: offer.newTotalYears,
          },
        }
      : p
  );

  return { ok: true, data: updated };
}
