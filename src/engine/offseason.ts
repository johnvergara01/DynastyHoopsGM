import { isHumanTeam } from './teamControl';
import { simulateAllStarGame } from './allStarGame';
import { decidePlayerOption } from './playerOptions';
import { cpuWantsNoTradeClause, ntcAdjustedSalary } from './noTradeClause';
import { generateCpuTradeOffer, projectedPayroll, runCpuRosterManagement, runCpuTrades } from './cpuAI';
import {
  computeDraftOrder,
  draftClassSizeFor,
  draftPickMarket,
  ensureFutureDraftPicks,
  FUTURE_DRAFT_YEARS,
  generateDraftClass,
  getTradeableDraftPicks,
  lockedPickRightsSeasonYear,
  simulateDraft,
  syncDraftOrderWithPicks,
} from './draft';
import { clearBuyoutBlocks } from './buyouts';
import {
  defensivePoyScore,
  defensivePoyStatsLine,
  isRookieForAwards,
  pickTopByScore,
  rookieOfYearScore,
  seasonPerformanceScore,
  statsLineFor,
} from './awardRace';
import { refusesContract } from './morale';
import {
  motivationResignFactor,
  motivationWantsOutReason,
} from './motivation';
import { isTwoWayPlayer } from './twoWayRules';
import { clampTeamRotationMinutes, repairStartingLineup } from './rotation';
import { FREE_AGENCY_DAYS, simulateFreeAgencyDay } from './freeAgency';
import { emptyStats, recalculateOverall } from './generateLeague';
import {
  ActionResult,
  advanceContractAtSeasonEnd,
  advanceDeadMoneyEntry,
  buildContract,
  capScaleFor,
  getAcceptableSalary,
  getContractAsk,
  getContractCapHit,
  getContractLengthPreference,
  getSalaryFloor,
  getTeamDirection,
  getTeamPayroll,
  isBlockedFromTeam,
  maxSalaryFor,
  getYearsInLeague,
  startSeasonContract,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  OFFSEASON_MAX_ROSTER_SIZE,
  minimumSalaryError,
  minimumSalaryFor,
  shouldPlayerRetire,
  shouldRetire,
  secondApronLine,
  signFreeAgent,
  TRADE_STAR_OVR,
  waivePlayer,
} from './gmActions';
import { autoCompletePlayoffs } from './leagueDay';
import { describeSeasonResult, sortStandings } from './playoffs';
import { generateSeasonSchedule } from './schedule';
import { evaluateSeasonGoals, generateSeasonGoals } from './seasonGoals';
import {
  HallOfFameEntry,
  LeagueSnapshot,
  OffseasonPhase,
  OffseasonProgressionEntry,
  OffseasonReport,
  OffseasonRetirement,
  OffseasonState,
  Player,
  PlayerAwards,
  PlayerContract,
  PlayerRatings,
  Position,
  SeasonHistoryEntry,
  SeasonStats,
  Team,
} from './types';

// Kept here so existing imports (`from './offseason'`) keep working
export { isRegularSeasonComplete } from './schedule';

const clamp = (val: number, min: number, max: number) =>
  Math.max(min, Math.min(max, val));

const randRange = (min: number, max: number) =>
  min + Math.floor(Math.random() * (max - min + 1));

/** Pick an index from a weight table (weights are relative, need not sum to 1). */
const weightedIndex = (weights: number[]): number => {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i;
  }
  return weights.length - 1;
};

/**
 * Potential-drop weights by injury severity (longest injury this season): the
 * array index is the drop in points and the value is its relative chance.
 * Shorter absences lean heavily to little or no drop; season-ending injuries
 * spread close to evenly across 0-10.
 */
const INJURY_POTENTIAL_DROP_WEIGHTS: { minDays: number; weights: number[] }[] = [
  { minDays: 90, weights: [14, 13, 12, 11, 11, 10, 9, 8, 5, 4, 3] }, // 0-10
  { minDays: 45, weights: [35, 25, 17, 12, 7, 4] }, // 0-5
  { minDays: 21, weights: [60, 30, 10] }, // 0-2
];

/** Unsigned free agents beyond this many leave the league at the end of each season. */
export const MAX_LEFTOVER_FREE_AGENTS = 60;

const NO_CONTRACT = { annualSalary: 0, yearsRemaining: 0, playerOption: false };
const fmtM = (n: number) => `$${(n / 1e6).toFixed(1)}M`;

function addSeasonToCareer(
  career: SeasonStats | undefined,
  season: SeasonStats
): SeasonStats {
  const base = career ?? emptyStats();
  return {
    gamesPlayed: base.gamesPlayed + season.gamesPlayed,
    minutes: base.minutes + season.minutes,
    points: base.points + season.points,
    rebounds: base.rebounds + season.rebounds,
    assists: base.assists + season.assists,
    steals: base.steals + season.steals,
    blocks: base.blocks + season.blocks,
    turnovers: base.turnovers + season.turnovers,
    fgMade: base.fgMade + season.fgMade,
    fgAttempted: base.fgAttempted + season.fgAttempted,
    threePtMade: base.threePtMade + season.threePtMade,
    threePtAttempted: base.threePtAttempted + season.threePtAttempted,
    ftMade: base.ftMade + season.ftMade,
    ftAttempted: base.ftAttempted + season.ftAttempted,
  };
}

function isHallOfFameWorthy(
  career: SeasonStats,
  awards: PlayerAwards,
  peakOverall: number
): boolean {
  // Full-career body of work: at least ~5 seasons played.
  if (career.gamesPlayed < 400) return false;
  if (awards.mvps > 0 || awards.finalsMvps > 0) return true;
  if ((awards.allNba ?? 0) >= 5) return true;
  if ((awards.dpoy ?? 0) >= 3) return true;
  if (awards.championships >= 2 && career.points >= 8_000) return true;
  if (career.points >= 15_000) return true;
  if (peakOverall >= 86 && career.points >= 10_000) return true;
  return false;
}

function pickSeasonMvp(teams: Team[], players: Player[]): {
  player: Player;
  statsLine: string;
  runnerUp: Player | null;
} {
  const teamWins = new Map(teams.map((t) => [t.id, t.wins]));
  const eligible = players.filter((p) => p.seasonStats.gamesPlayed >= 50);
  const played = players.filter((p) => p.seasonStats.gamesPlayed > 0);
  const pool = eligible.length > 0 ? eligible : played.length > 0 ? played : players;

  const ranked = [...pool].sort(
    (a, b) => seasonPerformanceScore(b, teamWins) - seasonPerformanceScore(a, teamWins)
  );
  const best = ranked[0];
  return { player: best, statsLine: statsLineFor(best), runnerUp: ranked[1] ?? null };
}

/** Rookie of the Year: best first-year player (no prior career games). */
function pickRookieOfYear(
  players: Player[],
  teamWins: Map<string, number>
): { player: Player; statsLine: string; runnerUp: Player | null } | null {
  const pool = players.filter(
    (p) => p.seasonStats.gamesPlayed >= 30 && isRookieForAwards(p)
  );
  if (pool.length === 0) return null;
  const ranked = pickTopByScore(pool, (p) => rookieOfYearScore(p, teamWins), 2);
  const best = ranked[0];
  return { player: best, statsLine: statsLineFor(best), runnerUp: ranked[1] ?? null };
}

/** Defensive Player of the Year: stocks + team success, min 50 games. */
function pickDefensivePoy(
  players: Player[],
  teamWins: Map<string, number>
): { player: Player; statsLine: string; runnerUp: Player | null } | null {
  const pool = players.filter((p) => p.seasonStats.gamesPlayed >= 50);
  if (pool.length === 0) return null;
  const ranked = pickTopByScore(pool, (p) => defensivePoyScore(p, teamWins), 2);
  const best = ranked[0];
  const statsLine = defensivePoyStatsLine(best);
  return { player: best, statsLine, runnerUp: ranked[1] ?? null };
}

function pickAllNbaAndAllStar(
  teams: Team[],
  players: Player[],
  teamWins: Map<string, number>
): {
  allNba: Set<string>;
  allStar: Set<string>;
  allNbaTeams: { first: Player[]; second: Player[]; third: Player[] };
  allStarEast: Player[];
  allStarWest: Player[];
} {
  const confOf = new Map(teams.map((t) => [t.id, t.conference]));
  const score = (p: Player) => seasonPerformanceScore(p, teamWins);

  const allNbaPool = players.filter((p) => p.seasonStats.gamesPlayed >= 40);
  const top15 = pickTopByScore(allNbaPool, score, 15);
  const allNba = new Set(top15.map((p) => p.id));
  const allNbaTeams = {
    first: top15.slice(0, 5),
    second: top15.slice(5, 10),
    third: top15.slice(10, 15),
  };

  const allStar = new Set<string>();
  const allStarByConf: Record<'East' | 'West', Player[]> = { East: [], West: [] };
  for (const conf of ['East', 'West'] as const) {
    const confPool = players.filter(
      (p) =>
        p.seasonStats.gamesPlayed >= 20 &&
        p.teamId !== null &&
        confOf.get(p.teamId) === conf
    );
    const picks = pickTopByScore(confPool, score, 12);
    for (const p of picks) {
      allStar.add(p.id);
      allStarByConf[conf].push(p);
    }
  }
  return { allNba, allStar, allNbaTeams, allStarEast: allStarByConf.East, allStarWest: allStarByConf.West };
}

interface PotentialContext {
  /** Age during the season just played. */
  age: number;
  overall: number;
  potential: number;
  seasonStats: SeasonStats;
  careerStats?: SeasonStats;
  /** Longest injury this season in days (0 if none). */
  longestInjuryDays: number;
  firstTimeAllStar: boolean;
  firstTimeAllNba: boolean;
  isRoy: boolean;
  isMvp: boolean;
}

/**
 * Dynamic potential ("ceiling"). Real-life inspiration:
 * - Major injuries can cut a ceiling: Derrick Rose (torn ACL at 23) and
 *   Victor Oladipo (quad tendon at 27) never got back to their best, while
 *   Paul George (leg fracture at 24) and Kevin Durant (Achilles at 30) came
 *   back near their old level — so recovery has a roll.
 * - Big minutes and breakout seasons raise it: Giannis Antetokounmpo, Jimmy
 *   Butler and Pascal Siakam turned starter minutes into All-Star ceilings.
 * - First-time awards confirm the leap (first All-Star or All-NBA nod).
 * The ceiling never drops below the player's current overall and caps at 99.
 */
function dynamicPotential(ctx: PotentialContext): {
  potential: number;
  change: number;
  reason: 'injury' | 'breakout' | null;
} {
  const { age, overall, potential, seasonStats: s } = ctx;
  let drop = 0;
  let gain = 0;

  // --- Injuries: the ceiling drop is a weighted roll based on severity
  // (days out). Short absences mostly cost nothing; season-ending injuries
  // spread close to evenly over 0-10. Injuries under 21 days cost nothing.
  const days = ctx.longestInjuryDays;
  const injuryRule = INJURY_POTENTIAL_DROP_WEIGHTS.find((r) => days >= r.minDays);
  if (injuryRule) drop = weightedIndex(injuryRule.weights);

  // --- Breakout seasons and heavy minutes (young players only).
  if (age <= 26 && s.gamesPlayed > 0) {
    const gp = s.gamesPlayed;
    const priorGp = ctx.careerStats?.gamesPlayed ?? 0;
    const priorMin = ctx.careerStats?.minutes ?? 0;
    const priorMpg = priorGp > 0 ? priorMin / priorGp : 0;
    const mpg = s.minutes / gp;
    // Per-game production with the same weights as the awards score.
    const impact =
      (s.points + 0.7 * s.rebounds + 0.8 * s.assists + 0.5 * (s.steals + s.blocks)) / gp;
    // A full-time starter at this overall produces about (overall - 59).
    // Outproducing that by 1.5+ (with big minutes) is a breakout season.
    const expectedImpact = Math.max(0, overall - 59);
    const playedEnough = gp >= 50 && mpg >= 24;
    const breakout = playedEnough && impact - expectedImpact >= 1.5;
    // A bench player who became a big-minutes starter (e.g., Siakam, Butler).
    const roleLeap =
      playedEnough && priorGp >= 20 && priorMpg >= 8 && mpg >= priorMpg + 7;

    if (breakout) gain += randRange(2, 4);
    if (roleLeap) gain += randRange(1, 3);
    if (breakout && roleLeap) gain += 1;
    if (breakout && age <= 22) gain += randRange(0, 2);
    // Reliable heavy minutes earn trust even without a statistical leap.
    if (gain === 0 && gp >= 60 && mpg >= 30 && Math.random() < 0.35) gain += 1;
    if (ctx.isRoy) gain += randRange(2, 3);
    if (ctx.firstTimeAllStar) gain += randRange(1, 2);
    if (ctx.firstTimeAllNba) gain += randRange(1, 2);
    if (ctx.isMvp) gain += randRange(1, 2);
    gain = Math.min(7, gain);
  }

  const nextPotential = Math.max(overall, Math.min(99, potential + gain - drop));
  const change = nextPotential - potential;
  const reason: 'injury' | 'breakout' | null =
    drop > gain ? 'injury' : gain > drop ? 'breakout' : null;
  return { potential: nextPotential, change, reason };
}

const PROGRESSION_SKILL_KEYS: (keyof Omit<PlayerRatings, 'overall' | 'potential'>)[] = [
  'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow',
  'passing', 'ballHandling', 'offensiveRebounding', 'offenseIQ',
  'perimeterDefense', 'interiorDefense', 'steals', 'blocks',
  'defensiveRebounding', 'defenseIQ', 'speed', 'strength',
  'vertical', 'hustle', 'stamina', 'durability',
];

/**
 * Applies an offseason progression result (computed from the player's
 * start-of-season ratings) on top of his current ratings, so in-season
 * training gains are kept. The overall is recomputed, capped at potential
 * through age 27, and potential never sits below overall.
 */
function applyProgressionDelta(
  start: PlayerRatings,
  current: PlayerRatings,
  target: PlayerRatings,
  age: number,
  position: Position
): PlayerRatings {
  const next: PlayerRatings = { ...current, potential: target.potential };
  for (const key of PROGRESSION_SKILL_KEYS) {
    next[key] = clamp(current[key] + (target[key] - start[key]), 35, 99);
  }
  next.overall = recalculateOverall(next, position);
  if (age <= 27 && next.overall > next.potential) next.overall = next.potential;
  if (next.potential < next.overall) next.potential = next.overall;
  return next;
}

function progressPlayerRatings(
  ratings: PlayerRatings,
  age: number,
  position: Position,
  majorInjury = false,
  gamesPlayed = 0,
  minutesPlayed = 0
): PlayerRatings {
  const next = { ...ratings };
  const skillKeys: (keyof Omit<PlayerRatings, 'overall' | 'potential'>)[] = [
    'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow',
    'passing', 'ballHandling', 'offensiveRebounding', 'offenseIQ',
    'perimeterDefense', 'interiorDefense', 'steals', 'blocks',
    'defensiveRebounding', 'defenseIQ', 'speed', 'strength',
    'vertical', 'hustle', 'stamina', 'durability',
  ];
  const physicals: (keyof Omit<PlayerRatings, 'overall' | 'potential'>)[] = [
    'speed', 'vertical', 'stamina', 'durability', 'finishing', 'perimeterDefense',
  ];

  // Development depends on playing time: players who log more games and more
  // minutes grow more; players who barely played (injured or parked on the
  // bench) grow less than full-season regulars.
  const participation = clamp(
    0.3 +
      0.4 * Math.min(1, Math.max(0, gamesPlayed) / 60) +
      0.3 * Math.min(1, Math.max(0, minutesPlayed) / 1800),
    0.3,
    1
  );
  const gap = Math.max(0, ratings.potential - ratings.overall);
  if (age <= 24) {
    if (gap > 0) {
      const maxStep = Math.min(3, Math.ceil(gap * 0.28));
      const prob = Math.min(0.65, 0.25 + gap * 0.04) * participation;
      for (const key of skillKeys) {
        if (Math.random() < prob) {
          next[key] = clamp(next[key] + Math.ceil(Math.random() * maxStep), 40, 99);
        }
      }
    }
  } else if (age <= 27 && gap > 0) {
    // Late bloomers (25-27) still grow toward an updated potential, slower than
    // players 24 and under (e.g., Victor Oladipo, Lauri Markkanen).
    const maxStep = Math.min(2, Math.ceil(gap * 0.2));
    const prob = Math.min(0.4, 0.12 + gap * 0.03) * participation;
    for (const key of skillKeys) {
      if (Math.random() < prob) {
        next[key] = clamp(next[key] + Math.ceil(Math.random() * maxStep), 40, 99);
      }
    }
  } else if (age <= 29) {
    // Prime years: minor skill polish or slight physical variance, net neutral
    for (const key of skillKeys) {
      if (Math.random() < 0.15) {
        const delta = Math.random() < 0.5 ? 1 : -1;
        next[key] = clamp(next[key] + delta, 40, 99);
      }
    }
  } else {
    const maxDecline = age >= 35 ? 4 : age >= 33 ? 3 : 2;
    const declineProb = age >= 34 ? 0.75 : 0.55;
    for (const key of physicals) {
      if (Math.random() < declineProb) {
        next[key] = clamp(next[key] - Math.ceil(Math.random() * maxDecline), 35, 99);
      }
    }
    if (age >= 34) {
      for (const key of ['midRange', 'closeRange', 'steals', 'blocks'] as const) {
        if (Math.random() < 0.4) {
          next[key] = clamp(next[key] - 1, 35, 99);
        }
      }
    }
  }

  // Significant injuries (3+ weeks missed) cost athleticism the following offseason
  if (majorInjury) {
    next.speed = clamp(next.speed - (Math.random() < 0.5 ? 2 : 1), 35, 99);
    next.durability = clamp(next.durability - (Math.random() < 0.5 ? 2 : 1), 35, 99);
    if (Math.random() < 0.3) {
      next.vertical = clamp(next.vertical - 1, 35, 99);
    }
  }

  next.overall = recalculateOverall(next, position);
  // Cap growth at potential through age 27 unless the player already exceeded it
  if (age <= 27 && next.overall > ratings.potential) {
    next.overall = ratings.potential;
  }
  // Veterans' ceilings shrink with age; potential never sits below overall.
  if (age >= 30 && next.potential > next.overall) {
    next.potential = Math.max(next.overall, next.potential - randRange(0, 2));
  }
  if (next.potential < next.overall) next.potential = next.overall;
  return next;
}


const withNews = (off: OffseasonState, ...lines: string[]): OffseasonState => ({
  ...off,
  news: [...lines.reverse(), ...off.news].slice(0, 100),
});

function wrongPhase(snapshot: LeagueSnapshot, phase: OffseasonPhase): string | null {
  const off = snapshot.offseason;
  if (!off) return 'The offseason has not started.';
  if (off.phase !== phase) return 'That step is not available in the current offseason phase.';
  return null;
}

/** Re-sign actions and team options work in every offseason phase. */
function offseasonOpen(snapshot: LeagueSnapshot): string | null {
  return snapshot.offseason ? null : 'The offseason has not started.';
}

const abbrOf = (teams: Team[], id: string | null): string =>
  teams.find((t) => t.id === id)?.abbreviation ?? 'FA';

// ---------------------------------------------------------------------------
// 1. Season wrap-up: awards, aging, progression, retirement, expiring contracts
// ---------------------------------------------------------------------------

/**
 * Closes the season: records the champion/MVP, ages and progresses every player,
 * retires veterans, and flags expiring contracts for the re-sign phase.
 */
export function* beginOffseasonSteps(
  input: LeagueSnapshot
): Generator<OffseasonStep, { snapshot: LeagueSnapshot; summary: SeasonHistoryEntry }, void> {
  if (input.offseason) {
    // Already begun: never run awards, aging or the floor penalty twice.
    yield { label: 'Offseason already started', snapshot: input };
    const existing = (input.history ?? []).find(
      (h) => h.seasonYear === input.league.seasonYear
    ) ?? input.history?.[0];
    return { snapshot: input, summary: existing as SeasonHistoryEntry };
  }
  yield { label: 'Offseason: awards and season recap...', snapshot: input };
  // Make sure a champion exists (plays out anything the GM skipped)
  const snapshot = autoCompletePlayoffs(input);
  const { league, teams, players, userTeamId } = snapshot;
  const playoffs = snapshot.playoffs ?? null;

  const champion =
    teams.find((t) => t.id === playoffs?.championId) ?? sortStandings(teams, snapshot.schedule)[0];
  const finals = playoffs?.series.find((s) => s.round === 4);
  const runnerUpId =
    finals && finals.winnerId
      ? finals.winnerId === finals.highSeedId
        ? finals.lowSeedId
        : finals.highSeedId
      : undefined;
  const runnerUp = teams.find((t) => t.id === runnerUpId);
  const champIsHigh = finals?.winnerId === finals?.highSeedId;
  const finalsScore = finals
    ? champIsHigh
      ? `${finals.highWins}-${finals.lowWins}`
      : `${finals.lowWins}-${finals.highWins}`
    : '-';

  const mvp = pickSeasonMvp(teams, players);
  const userTeam = teams.find((t) => t.id === userTeamId) ?? teams[0];
  // Shared-league steps run with no user team: personal goals belong to a
  // device, not the shared snapshot, so skip them there.
  const goalResults = userTeamId ? evaluateSeasonGoals(snapshot) : [];

  // Expanded season awards
  const teamWins = new Map(teams.map((t) => [t.id, t.wins]));
  const roy = pickRookieOfYear(players, teamWins);
  const dpoy = pickDefensivePoy(players, teamWins);
  const { allNba, allStar, allNbaTeams, allStarEast, allStarWest } = pickAllNbaAndAllStar(teams, players, teamWins);
  const allNbaPlayers = players.filter((p) => allNba.has(p.id));
  const allStarPlayers = players.filter((p) => allStar.has(p.id));
  const playerName = (p: Player) => `${p.firstName} ${p.lastName}`;
  const honoreeName = (p: Player) =>
    `${playerName(p)} (${p.position}/${p.teamId ? abbrOf(teams, p.teamId) : 'FA'})`;
  // Awards talk: top players left off the All-NBA and All-Star lists.
  const snubName = (p: Player) =>
    `${playerName(p)} (${p.teamId ? abbrOf(teams, p.teamId) : 'FA'})`;
  const snubScore = (p: Player) => seasonPerformanceScore(p, teamWins);
  const allNbaSnubs = pickTopByScore(
    players.filter((p) => p.seasonStats.gamesPlayed >= 40 && !allNba.has(p.id)),
    snubScore,
    3
  );
  const allStarSnubs = pickTopByScore(
    players.filter(
      (p) => p.seasonStats.gamesPlayed >= 20 && p.teamId !== null && !allStar.has(p.id)
    ),
    snubScore,
    3
  );

  // All-Star exhibition: East vs West showcase. Cosmetic only — no standings,
  // records or player stats are affected; the result is stored on the season
  // history entry and announced in the news.
  const allStarGame = simulateAllStarGame(allStarEast, allStarWest);

  const summary: SeasonHistoryEntry = {
    seasonYear: league.seasonYear,
    championTeamId: champion.id,
    championName: `${champion.city} ${champion.name}`,
    runnerUpName: runnerUp ? `${runnerUp.city} ${runnerUp.name}` : 'N/A',
    finalsScore,
    mvpPlayerId: mvp.player.id,
    mvpName: `${mvp.player.firstName} ${mvp.player.lastName}`,
    mvpStatsLine: mvp.statsLine,
    userRecord: `${userTeam.wins}-${userTeam.losses}`,
    teamRecords: Object.fromEntries(teams.map((t) => [t.id, `${t.wins}-${t.losses}`])),
    teamPlayoffResults: Object.fromEntries(
      teams.map((t) => [t.id, describeSeasonResult(playoffs, t.id)])
    ),
    finalsMvpName: playoffs?.finalsMvp?.name,
    finalsMvpStatsLine: playoffs?.finalsMvp?.statsLine,
    royName: roy ? playerName(roy.player) : undefined,
    royStatsLine: roy?.statsLine,
    dpoyName: dpoy ? playerName(dpoy.player) : undefined,
    dpoyStatsLine: dpoy?.statsLine,
    allNbaNames: allNbaPlayers.map(honoreeName),
    allNbaFirstTeam: allNbaTeams.first.map(honoreeName),
    allNbaSecondTeam: allNbaTeams.second.map(honoreeName),
    allNbaThirdTeam: allNbaTeams.third.map(honoreeName),
    allStarNames: allStarPlayers.map(honoreeName),
    allStarEast: allStarEast.map(honoreeName),
    allStarWest: allStarWest.map(honoreeName),
    allStarGame: allStarGame
      ? {
          eastScore: allStarGame.eastScore,
          westScore: allStarGame.westScore,
          mvpName: allStarGame.mvpName,
          mvpStatsLine: allStarGame.mvpStatsLine,
          overtimes: allStarGame.overtimes,
        }
      : undefined,
    userPlayoffResult: describeSeasonResult(playoffs, userTeam.id),
    goalResults: goalResults.length > 0 ? goalResults : undefined,
  };

  const progression: OffseasonProgressionEntry[] = [];
  const retired: OffseasonRetirement[] = [];
  const newHofEntries: HallOfFameEntry[] = [];
  const retiredNumbersByTeam = new Map<string, Set<number>>();
  const expiringPlayerIds: string[] = [];
  const teamOptionIds: string[] = [];
  const releasedByOption = new Set<string>();
  const optionNews: string[] = [];
  const potentialNews: string[] = [];
  const nextPlayers: Player[] = [];

  // Only the best leftover free agents stay in the league; the rest quietly leave
  // (otherwise the pool would grow by ~30 players every year).
  const faValue = (p: Player) => p.ratings.overall + Math.max(0, p.ratings.potential - p.ratings.overall) * 0.3;
  const staying = new Set(
    players
      .filter((p) => p.teamId === null)
      .sort((a, b) => faValue(b) - faValue(a))
      .slice(0, MAX_LEFTOVER_FREE_AGENTS)
      .map((p) => p.id)
  );

  for (let playerIdx = 0; playerIdx < players.length; playerIdx++) {
    if (playerIdx > 0 && playerIdx % 100 === 0) {
      yield {
        label: `Offseason: player progression (${playerIdx}/${players.length})...`,
        snapshot: input,
      };
    }
    const p = players[playerIdx];
    if (p.teamId === null && !staying.has(p.id)) continue;

    const updatedCareer = addSeasonToCareer(p.careerStats, p.seasonStats);
    const updatedAwards: PlayerAwards = {
      mvps: (p.awards?.mvps ?? 0) + (p.id === mvp.player.id ? 1 : 0),
      finalsMvps:
        (p.awards?.finalsMvps ?? 0) +
        (p.id === playoffs?.finalsMvp?.playerId ? 1 : 0),
      championships:
        (p.awards?.championships ?? 0) + (p.teamId === champion.id ? 1 : 0),
      roy: (p.awards?.roy ?? 0) + (roy && p.id === roy.player.id ? 1 : 0),
      dpoy: (p.awards?.dpoy ?? 0) + (dpoy && p.id === dpoy.player.id ? 1 : 0),
      allStar: (p.awards?.allStar ?? 0) + (allStar.has(p.id) ? 1 : 0),
      allNba: (p.awards?.allNba ?? 0) + (allNba.has(p.id) ? 1 : 0),
    };

    const nextAge = p.age + 1;
    const longestInjuryDays = (p.injuryHistory ?? [])
      .filter((h) => h.seasonYear === league.seasonYear)
      .reduce((max, h) => Math.max(max, h.daysOut), 0);
    const majorInjury = longestInjuryDays >= 21;
    // Dynamic potential: a major injury lowers the ceiling; a big role or a
    // breakout season raises it.
    // Growth/decline is decided from the ratings at the start of the season,
    // not from where in-season training moved them; old saves (no snapshot)
    // and players added mid-season fall back to their current ratings.
    const startRatings = p.seasonStartRatings ?? p.ratings;
    const potentialUpdate = dynamicPotential({
      age: p.age,
      overall: startRatings.overall,
      potential: startRatings.potential,
      seasonStats: p.seasonStats,
      careerStats: p.careerStats,
      longestInjuryDays,
      firstTimeAllStar: (p.awards?.allStar ?? 0) === 0 && allStar.has(p.id),
      firstTimeAllNba: (p.awards?.allNba ?? 0) === 0 && allNba.has(p.id),
      isRoy: !!roy && roy.player.id === p.id,
      isMvp: p.id === mvp.player.id,
    });
    const progressTarget = progressPlayerRatings(
      { ...startRatings, potential: potentialUpdate.potential },
      nextAge,
      p.position,
      majorInjury,
      p.seasonStats.gamesPlayed,
      p.seasonStats.minutes
    );
    const nextRatings = applyProgressionDelta(
      startRatings,
      p.ratings,
      progressTarget,
      nextAge,
      p.position
    );
    if (potentialUpdate.reason === 'injury' && potentialUpdate.change <= -2) {
      potentialNews.push(
        `${p.firstName} ${p.lastName}: major injury lowers his potential to ${nextRatings.potential}`
      );
    } else if (potentialUpdate.reason === 'breakout' && potentialUpdate.change >= 2) {
      potentialNews.push(
        `${p.firstName} ${p.lastName}: breakout season raises his potential to ${nextRatings.potential}`
      );
    }
    // Career peak rating (includes this season's rating and the progression result).
    const peakOverall = Math.max(
      p.peakOverall ?? p.ratings.overall,
      p.ratings.overall,
      nextRatings.overall
    );

    if (shouldPlayerRetire(nextAge, nextRatings.overall)) {
      retired.push({
        name: `${p.firstName} ${p.lastName}`,
        age: nextAge,
        overall: p.ratings.overall,
        teamId: p.teamId,
      });
      if (isHallOfFameWorthy(updatedCareer, updatedAwards, peakOverall)) {
        newHofEntries.push({
          playerId: p.id,
          name: `${p.firstName} ${p.lastName}`,
          position: p.position,
          retiredYear: league.seasonYear,
          peakOverall,
          careerGames: updatedCareer.gamesPlayed,
          careerPoints: updatedCareer.points,
          careerRebounds: updatedCareer.rebounds,
          careerAssists: updatedCareer.assists,
          mvps: updatedAwards.mvps,
          finalsMvps: updatedAwards.finalsMvps,
          championships: updatedAwards.championships,
          teamId: p.teamId,
          jerseyNumber: p.jerseyNumber,
        });
        // Franchise legends get their number retired
        if (p.teamId) {
          const set = retiredNumbersByTeam.get(p.teamId) ?? new Set<number>();
          set.add(p.jerseyNumber);
          retiredNumbersByTeam.set(p.teamId, set);
        }
      }
      continue;
    }

    progression.push({
      playerId: p.id,
      name: `${p.firstName} ${p.lastName}`,
      teamId: p.teamId,
      age: nextAge,
      // Start-of-season overall -> overall after in-season training and
      // offseason progression.
      before: startRatings.overall,
      after: nextRatings.overall,
    });

    const onTeam = p.teamId !== null;
    // A per-year salary schedule moves forward one season here; normal deals
    // keep the same salary until the start-of-season escalator.
    const contractAtSeasonEnd = onTeam ? advanceContractAtSeasonEnd(p.contract) : null;
    const yearsLeft = contractAtSeasonEnd?.yearsRemaining ?? 0;
    const currentOptionSalary =
      contractAtSeasonEnd?.annualSalary ?? p.contract.annualSalary;
    const expiring = onTeam && yearsLeft <= 0;
    if (expiring) expiringPlayerIds.push(p.id);

    // Final-year player options are the player's own call, for every team
    // (including the user's): he stays on the option salary or hits free agency.
    const playerOptionYear = onTeam && yearsLeft === 1 && p.contract.playerOption;
    let nextPlayerOption = p.contract.playerOption;
    if (playerOptionYear) {
      const name = `${p.firstName} ${p.lastName}`;
      const team = teams.find((t) => t.id === p.teamId);
      const ask = getContractAsk(
        { ...p, ratings: nextRatings },
        capScaleFor(league.salaryCap)
      );
      // The player decides: money, winning, role, morale and age all feed the
      // stay/leave score, and the news explains his reasoning.
      const decision = decidePlayerOption(
        { ...p, ratings: nextRatings },
        {
          marketAsk: ask,
          optionSalary: currentOptionSalary,
          teamWins: team?.wins ?? 0,
          teamLosses: team?.losses ?? 0,
          playoffResult: describeSeasonResult(playoffs, p.teamId ?? ''),
        }
      );
      nextPlayerOption = false;
      if (decision.optsOut) {
        releasedByOption.add(p.id);
        optionNews.push(
          `${name} opts out of his player option — ${decision.reason}`
        );
      } else {
        optionNews.push(
          `${name} exercises his player option — ${decision.reason}`
        );
      }
    }

    // Final-year team options: the team decides. CPU teams pick up the option
    // when the salary is at most 115% of the player's market ask; otherwise
    // they decline. The user's team decides in the re-sign phase.
    const teamOptionYear =
      onTeam && yearsLeft === 1 && !p.contract.playerOption && Boolean(p.contract.teamOption);
    let nextTeamOption = Boolean(p.contract.teamOption);
    if (teamOptionYear) {
      const name = `${p.firstName} ${p.lastName}`;
      const ask = getContractAsk(
        { ...p, ratings: nextRatings },
        capScaleFor(league.salaryCap)
      );
      const optionTeam = teams.find((t) => t.id === p.teamId);
      if (isHumanTeam(optionTeam, userTeamId)) {
        teamOptionIds.push(p.id);
      } else {
        const abbr = abbrOf(teams, p.teamId);
        nextTeamOption = false;
        const direction = optionTeam
          ? getTeamDirection(
              optionTeam.id,
              teams.map((t) =>
                t.id === optionTeam.id ? { ...t, franchisePlan: undefined } : t
              ),
              snapshot.players,
              { salaryCap: league.salaryCap, futurePicks: snapshot.futurePicks ?? [] }
            )?.mode
          : undefined;
        const askRatio = currentOptionSalary / Math.max(1, ask);
        const youngUpside =
          p.age <= 25 &&
          (p.ratings.potential >= 78 || p.ratings.potential - p.ratings.overall >= 3);
        const developingTeam = direction === 'rebuilding' || direction === 'selling';
        const winningTeam = direction === 'contending' || direction === 'buying';
        const pickUp = developingTeam
          ? askRatio <= 1.15 || (youngUpside && askRatio <= 1.5)
          : winningTeam
            ? askRatio <= (youngUpside ? 1.15 : 1.05)
            : askRatio <= 1.1;
        if (pickUp) {
          optionNews.push(`${abbr} picks up ${name}'s team option and he stays`);
        } else {
          releasedByOption.add(p.id);
          optionNews.push(`${abbr} declines ${name}'s team option; he hits free agency`);
        }
      }
    }

    // A season only counts toward years in the league when the player got on
    // the court (at least one minute); a DNP season does not add a year.
    const playedThisSeason = p.seasonStats.minutes > 0;
    // The season-start snapshot is captured again when the next season starts.
    const playerFields: Player = { ...p };
    delete playerFields.seasonStartRatings;
    nextPlayers.push({
      ...playerFields,
      age: nextAge,
      yearsPro: getYearsInLeague(p) + (playedThisSeason ? 1 : 0),
      fatigue: 0,
      injury: null,
      injuryReturnGames: 0,
      // Waivers are a regular-season mechanism; everyone unsigned hits the open market
      onWaivers: false,
      ratings: nextRatings,
      peakOverall,
      contract: contractAtSeasonEnd
        ? (() => {
            const { teamOption: _oldTeamOption, ...rest } = contractAtSeasonEnd;
            return {
              ...rest,
              playerOption: nextPlayerOption,
              ...(nextTeamOption ? { teamOption: true } : {}),
            };
          })()
        : // Unsigned free agents carry no contract into the new league year.
          { ...NO_CONTRACT },
      // Keep the season that just ended on display through the offseason
      // (stats and games missed). startNextSeason resets both when the new
      // season officially starts.
      seasonStats: { ...p.seasonStats },
      careerStats: updatedCareer,
      awards: updatedAwards,
      gamesMissed: p.gamesMissed ?? 0,
    });
  }

  // Players who opted out are released to free agency (but survive the
  // leftover-FA trim since they were on a roster this season)
  const finalPlayers = nextPlayers.map((p) =>
    releasedByOption.has(p.id) ? releaseToFreeAgency(p) : p
  );

  // Salary-floor rule: a team that ends the season below the 90% floor pays the
  // shortfall to its players. The game has no owner cash, so the shortfall is
  // charged as dead money on the next season's cap sheet for one season.
  const salaryFloor = getSalaryFloor(league.salaryCap);
  const floorShortfalls = new Map<string, number>();
  for (const t of teams) {
    const payroll = getTeamPayroll(t.id, players, teams);
    if (payroll < salaryFloor) floorShortfalls.set(t.id, salaryFloor - payroll);
  }
  const floorNews: string[] = [];
  const userShortfall = floorShortfalls.get(userTeamId) ?? 0;
  if (userShortfall > 0) {
    floorNews.push(
      `You finished $${(userShortfall / 1e6).toFixed(1)}M below the $${(salaryFloor / 1e6).toFixed(0)}M salary floor; the shortfall counts as dead money next season`
    );
  }
  const cpuShortfalls = [...floorShortfalls.entries()].filter(([id]) => id !== userTeamId);
  if (cpuShortfalls.length > 0) {
    const total = cpuShortfalls.reduce((sum, [, amount]) => sum + amount, 0);
    floorNews.push(
      `${cpuShortfalls.length} other team${cpuShortfalls.length === 1 ? '' : 's'} finished below the salary floor; their $${(total / 1e6).toFixed(1)}M shortfall counts as dead money next season`
    );
  }

  const delta = (e: OffseasonProgressionEntry) => e.after - e.before;
  const report: OffseasonReport = {
    risers: [...progression].sort((a, b) => delta(b) - delta(a)).filter((e) => delta(e) > 0).slice(0, 5),
    fallers: [...progression].sort((a, b) => delta(a) - delta(b)).filter((e) => delta(e) < 0).slice(0, 5),
    userTeam: progression.filter((e) => e.teamId === userTeamId).sort((a, b) => b.after - a.after),
    // Shared leagues store every team's list so each GM sees his own team.
    teamProgression: Object.fromEntries(
      [...new Set(progression.map((e) => e.teamId).filter((id): id is string => Boolean(id)))].map(
        (id) => [id, progression.filter((e) => e.teamId === id).sort((a, b) => b.after - a.after)]
      )
    ),
    retired: [...retired].sort((a, b) => b.overall - a.overall).slice(0, 10),
    retiredCount: retired.length,
  };

  // End-of-season awards news: winners, runner-up debates, and snubs.
  const seasonYear = league.seasonYear;
  const awardNews: { text: string; seasonYear: number }[] = [];
  const newsTeam = (p: Player) => {
    const t = p.teamId ? teams.find((team) => team.id === p.teamId) : undefined;
    return t ? `${t.city} ${t.name}` : null;
  };
  const runnerUpName = (p: Player) => {
    const team = newsTeam(p);
    return team ? `${playerName(p)} (${team})` : playerName(p);
  };
  const pushAwardNews = (text: string) => awardNews.push({ text, seasonYear });
  const finalsMvpLine = playoffs?.finalsMvp
    ? `${playoffs.finalsMvp.name} wins Finals MVP after averaging ${playoffs.finalsMvp.statsLine}`
    : null;
  // The live wire already announces Finals MVP when the Finals end; only add
  // it here when the snapshot does not have it yet (legacy saves, direct calls).
  if (finalsMvpLine && !(snapshot.news ?? []).some((n) => n.text === finalsMvpLine)) {
    pushAwardNews(finalsMvpLine);
  }
  pushAwardNews(`${playerName(mvp.player)} wins ${seasonYear} MVP after averaging ${mvp.statsLine}`);
  if (mvp.runnerUp) {
    pushAwardNews(
      `MVP debate: ${runnerUpName(mvp.runnerUp)} made a strong case with ${statsLineFor(mvp.runnerUp)}`
    );
  }
  if (roy) {
    pushAwardNews(
      `${playerName(roy.player)} wins ${seasonYear} Rookie of the Year after averaging ${roy.statsLine}`
    );
    if (roy.runnerUp) {
      pushAwardNews(
        `Rookie of the Year debate: ${runnerUpName(roy.runnerUp)} made the race close with ${statsLineFor(roy.runnerUp)}`
      );
    }
  }
  if (dpoy) {
    pushAwardNews(
      `${playerName(dpoy.player)} wins ${seasonYear} Defensive Player of the Year after averaging ${dpoy.statsLine}`
    );
    if (dpoy.runnerUp) {
      pushAwardNews(
        `DPOY debate: ${runnerUpName(dpoy.runnerUp)} had a strong case with ${defensivePoyStatsLine(dpoy.runnerUp)}`
      );
    }
  }
  if (allNbaTeams.first.length > 0) {
    pushAwardNews(`All-NBA First Team: ${allNbaTeams.first.map(playerName).join(', ')}`);
  }
  if (allNbaSnubs.length > 0) {
    pushAwardNews(
      `All-NBA snubs: ${allNbaSnubs.map(snubName).join(', ')} left out after strong seasons`
    );
  }
  const eastLeaders = allStarEast.slice(0, 2).map(playerName).join(' and ');
  const westLeaders = allStarWest.slice(0, 2).map(playerName).join(' and ');
  if (eastLeaders || westLeaders) {
    pushAwardNews(
      `All-Star rosters set: ${eastLeaders || 'TBD'} lead the East; ${westLeaders || 'TBD'} lead the West`
    );
  }
  if (allStarSnubs.length > 0) {
    pushAwardNews(
      `All-Star snubs: ${allStarSnubs.map(snubName).join(', ')} left off the roster, and fans are debating it`
    );
  }
  if (allStarGame) {
    const winner = allStarGame.eastScore > allStarGame.westScore ? 'East' : 'West';
    const loser = winner === 'East' ? 'West' : 'East';
    const wScore = winner === 'East' ? allStarGame.eastScore : allStarGame.westScore;
    const lScore = winner === 'East' ? allStarGame.westScore : allStarGame.eastScore;
    pushAwardNews(
      `All-Star Game: ${winner} ${wScore}, ${loser} ${lScore}${allStarGame.overtimes ? ` (${allStarGame.overtimes}OT)` : ''} — ${allStarGame.mvpName} wins All-Star Game MVP (${allStarGame.mvpStatsLine})`
    );
  }
  pushAwardNews(
    `${allNba.size} All-NBA and ${allStar.size} All-Star selections announced for ${seasonYear}`
  );

  const offseason: OffseasonState = {
    seasonYear: league.seasonYear,
    phase: 'resign',
    report,
    expiringPlayerIds,
    teamOptionIds: teamOptionIds.length > 0 ? teamOptionIds : undefined,
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: FREE_AGENCY_DAYS,
    news: [
      `${summary.championName} won the ${league.seasonYear} championship (${finalsScore})`,
      `${summary.mvpName} wins MVP${roy ? `; ${playerName(roy.player)} wins ROY` : ''}${dpoy ? `; ${playerName(dpoy.player)} wins DPOY` : ''}`,
      `${allNba.size} All-NBA and ${allStar.size} All-Star selections announced`,
      `${retired.length} player${retired.length === 1 ? '' : 's'} retired; ${expiringPlayerIds.length} contracts expired league-wide`,
      ...goalResults.map(
        (g) => `${g.met ? 'Goal met' : 'Goal missed'}: ${g.text}${g.resultText ? ` (${g.resultText})` : ''}`
      ),
      ...(teamOptionIds.length > 0
        ? [
            `${teamOptionIds.length} team option${teamOptionIds.length === 1 ? '' : 's'} on your roster need${teamOptionIds.length === 1 ? 's' : ''} a decision`,
          ]
        : []),
      ...potentialNews.slice(0, 30),
      ...optionNews.slice(0, 30),
      ...floorNews,
    ],
  };

  return {
    snapshot: {
      ...snapshot,
      teams: snapshot.teams.map((t) => {
        const nums = retiredNumbersByTeam.get(t.id);
        // Dead money (waived contracts) ticks down one year like active deals.
        const oldDeadMoney = (t.deadMoney ?? [])
          .map((d) => advanceDeadMoneyEntry(d))
          .filter((d) => d.yearsRemaining > 0 && d.annualSalary > 0);
        // The salary-floor shortfall from the season that just ended becomes
        // dead money for the next season only.
        const shortfall = floorShortfalls.get(t.id) ?? 0;
        const deadMoney = [
          ...oldDeadMoney,
          ...(shortfall > 0
            ? [{ playerId: `floor-${league.seasonYear}`, annualSalary: shortfall, yearsRemaining: 1 }]
            : []),
        ];
        if (!nums && !t.deadMoney && shortfall <= 0) return t;
        return {
          ...t,
          ...(nums
            ? {
                retiredNumbers: [...new Set([...(t.retiredNumbers ?? []), ...nums])].sort(
                  (a, b) => a - b
                ),
              }
            : {}),
          deadMoney,
        };
      }),
      players: finalPlayers,
      seasonGoals: goalResults.length > 0 ? goalResults : snapshot.seasonGoals,
      history: [
        summary,
        ...(snapshot.history ?? []).filter((h) => h.seasonYear !== summary.seasonYear),
      ],
      hallOfFame: [...newHofEntries, ...(snapshot.hallOfFame ?? [])],
      news: [
        ...newHofEntries.map((h) => ({
          text: `${h.name} elected to the Hall of Fame`,
          seasonYear: league.seasonYear,
        })),
        ...awardNews,
        ...(snapshot.news ?? []),
      ].slice(0, 100),
      offseason,
      // Waivers are a regular-season mechanism; expired wire entries do not
      // carry into the offseason.
      waivers: [],
      lastSyncedAt: new Date().toISOString(),
    },
    summary,
  };
}

/**
 * Closes the season: records the champion/MVP, ages and progresses every player,
 * retires veterans, and flags expiring contracts for the re-sign phase.
 */
export function beginOffseason(input: LeagueSnapshot): {
  snapshot: LeagueSnapshot;
  summary: SeasonHistoryEntry;
} {
  const gen = beginOffseasonSteps(input);
  for (;;) {
    const next = gen.next();
    if (next.done) return next.value;
  }
}

// ---------------------------------------------------------------------------
// 2. Re-sign phase
// ---------------------------------------------------------------------------

/** The user's players whose contracts have ended and who still need a decision. */
export function getUserExpiringPlayers(snapshot: LeagueSnapshot): Player[] {
  const ids = new Set(snapshot.offseason?.expiringPlayerIds ?? []);
  return snapshot.players
    .filter((p) => ids.has(p.id) && p.teamId === snapshot.userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
}

/**
 * Offers a new contract to an expiring player. Pass `offerSalary` to
 * negotiate: the player signs only when the offer is at least his asking price
 * for that length (the same ask free agency uses, but with no patience discount
 * because he has not reached the open market yet). Without `offerSalary` he
 * signs at his asking price.
 */
export function resignPlayer(
  snapshot: LeagueSnapshot,
  playerId: string,
  years: number,
  offerSalary?: number,
  /** Ask for a no-trade clause: raises the salary ask by the NTC premium. */
  noTrade = false
): ActionResult<LeagueSnapshot> {
  const err = offseasonOpen(snapshot);
  if (err) return { ok: false, error: err };
  const off = snapshot.offseason as OffseasonState;

  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player || player.teamId !== snapshot.userTeamId || !off.expiringPlayerIds.includes(playerId)) {
    return { ok: false, error: 'That player is not awaiting a contract decision.' };
  }
  if (!Number.isFinite(years) || (offerSalary !== undefined && !Number.isFinite(offerSalary))) {
    return { ok: false, error: 'Enter a valid salary and contract length.' };
  }
  if (isBlockedFromTeam(player, snapshot.userTeamId, snapshot.league.seasonYear)) {
    return { ok: false, error: 'You cannot re-sign a player you bought out this season.' };
  }
  if (refusesContract(player)) {
    return { ok: false, error: 'He refuses to re-sign because his morale is too low.' };
  }
  const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  const wantsOut = motivationWantsOutReason(player, userTeam);
  if (wantsOut) {
    return { ok: false, error: `He will not re-sign: ${wantsOut}.` };
  }
  // A two-way player re-signing to a standard deal joins the standard roster,
  // which holds up to 20 players in the offseason.
  if (
    isTwoWayPlayer(player) &&
    snapshot.players.filter(
      (p) => p.teamId === snapshot.userTeamId && !isTwoWayPlayer(p)
    ).length >= OFFSEASON_MAX_ROSTER_SIZE
  ) {
    return {
      ok: false,
      error: `Standard roster full (${OFFSEASON_MAX_ROSTER_SIZE} max offseason). Waive a player first.`,
    };
  }

  const capScale = capScaleFor(snapshot.league.salaryCap);
  const length = clamp(Math.round(years), 1, 4);
  // Asking price for that length (higher the further it is from what he prefers).
  const baseAsk = getAcceptableSalary(player, capScale, length, 0);
  const requiredSalary = Math.min(
    maxSalaryFor(snapshot.league.salaryCap),
    noTrade ? ntcAdjustedSalary(baseAsk) : baseAsk
  );
  let salary = requiredSalary;
  if (offerSalary !== undefined) {
    const offered = Math.round(offerSalary / 100_000) * 100_000;
    if (!Number.isFinite(offered) || offered < minimumSalaryFor(player)) {
      return { ok: false, error: minimumSalaryError(player) };
    }
    if (offered > maxSalaryFor(snapshot.league.salaryCap)) {
      return {
        ok: false,
        error: `Offers cannot exceed the maximum salary ($${(maxSalaryFor(snapshot.league.salaryCap) / 1_000_000).toFixed(1)}M).`,
      };
    }
    // The ask already includes the no-trade premium when requested, so the
    // offer must clear requiredSalary (not just the base market ask).
    if (offered < requiredSalary) {
      return {
        ok: false,
        error: `Offer rejected. He wants at least $${(requiredSalary / 1_000_000).toFixed(1)}M/yr for ${length} year${length === 1 ? '' : 's'}.`,
      };
    }
    salary = offered;
  }
  // Second apron (130% of cap) is the hard cap for new money: a re-sign may
  // not push the team over it (minimum deals are exempt), the same rule CPU
  // re-signs and extensions follow.
  if (salary > minimumSalaryFor(player) && userTeam) {
    const currentPayroll = getTeamPayroll(snapshot.userTeamId, snapshot.players, snapshot.teams);
    const newContract = buildContract(player.age, salary, length);
    const projected =
      currentPayroll - getContractCapHit(player.contract) + getContractCapHit(newContract);
    if (projected > secondApronLine(snapshot.league.salaryCap)) {
      return {
        ok: false,
        error: 'Re-signing exceeds the second apron (130% of salary cap).',
      };
    }
  }
  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) =>
        p.id === playerId
          ? {
              ...p,
              contract: {
                ...buildContract(player.age, salary, length),
                ...(noTrade ? { noTrade: true } : {}),
                signedThisOffseason: true,
              },
            }
          : p
      ),
      offseason: withNews(
        { ...off, expiringPlayerIds: off.expiringPlayerIds.filter((id) => id !== playerId) },
        `You re-signed ${player.firstName} ${player.lastName} (${length}y, ${fmtM(salary)})`
      ),
    },
  };
}

/**
 * Re-signs every expiring player on the user's team who will accept at his
 * asking price for his preferred contract length, with no no-trade clause.
 * Unhappy players (morale too low) and bought-out players stay undecided so
 * the GM can handle them one at a time.
 */
export function resignAllExpiring(snapshot: LeagueSnapshot): ActionResult<LeagueSnapshot> {
  const err = offseasonOpen(snapshot);
  if (err) return { ok: false, error: err };
  const off = snapshot.offseason as OffseasonState;
  const capScale = capScaleFor(snapshot.league.salaryCap);
  const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  const cap = snapshot.league.salaryCap;
  let players = snapshot.players;
  let standardCount = players.filter(
    (p) => p.teamId === snapshot.userTeamId && !isTwoWayPlayer(p)
  ).length;
  let payroll = getTeamPayroll(snapshot.userTeamId, players, snapshot.teams);
  const signed = new Map<string, string>();
  for (const p of getUserExpiringPlayers(snapshot)) {
    if (
      isBlockedFromTeam(p, snapshot.userTeamId, snapshot.league.seasonYear) ||
      refusesContract(p) ||
      motivationWantsOutReason(p, userTeam)
    ) {
      continue;
    }
    if (isTwoWayPlayer(p) && standardCount >= OFFSEASON_MAX_ROSTER_SIZE) continue;
    const length = clamp(getContractLengthPreference(p).preferredYears, 1, 4);
    const salary = getAcceptableSalary(p, capScale, length, 0);
    const newContract = { ...buildContract(p.age, salary, length), signedThisOffseason: true };
    const nextPayroll =
      payroll - getContractCapHit(p.contract) + getContractCapHit(newContract);
    // Same second-apron hard cap as a single re-sign (minimum deals exempt).
    if (salary > minimumSalaryFor(p) && nextPayroll > secondApronLine(cap)) continue;
    payroll = nextPayroll;
    if (isTwoWayPlayer(p)) standardCount += 1;
    signed.set(p.id, `${p.firstName} ${p.lastName} (${length}y, ${fmtM(salary)})`);
    players = players.map((x) =>
      x.id === p.id ? { ...x, contract: newContract } : x
    );
  }
  if (signed.size === 0) {
    return { ok: false, error: 'None of your expiring players will re-sign right now.' };
  }
  return {
    ok: true,
    data: {
      ...snapshot,
      players,
      offseason: withNews(
        {
          ...off,
          expiringPlayerIds: off.expiringPlayerIds.filter((id) => !signed.has(id)),
        },
        `You re-signed ${signed.size} expiring player${signed.size === 1 ? '' : 's'}: ${[...signed.values()].join(', ')}`
      ),
    },
  };
}

function releaseToFreeAgency(p: Player): Player {
  return { ...p, lastTeamId: p.teamId ?? p.lastTeamId, teamId: null, rotationMinutes: 0, contract: { ...NO_CONTRACT } };
}

export function releaseExpiringPlayer(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  const err = offseasonOpen(snapshot);
  if (err) return { ok: false, error: err };
  const off = snapshot.offseason as OffseasonState;

  const player = snapshot.players.find((p) => p.id === playerId);
  if (!player || player.teamId !== snapshot.userTeamId || !off.expiringPlayerIds.includes(playerId)) {
    return { ok: false, error: 'That player is not awaiting a contract decision.' };
  }

  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) => (p.id === playerId ? releaseToFreeAgency(p) : p)),
      offseason: withNews(
        { ...off, expiringPlayerIds: off.expiringPlayerIds.filter((id) => id !== playerId) },
        `You let ${player.firstName} ${player.lastName} walk into free agency`
      ),
    },
  };
}

/** Removes the team option from a contract after the team picks it up. */
function clearTeamOption(contract: PlayerContract): PlayerContract {
  const next = { ...contract };
  delete next.teamOption;
  return next;
}

/** The user's players whose final-year team option awaits a decision. */
export function getUserTeamOptionPlayers(snapshot: LeagueSnapshot): Player[] {
  const ids = new Set(snapshot.offseason?.teamOptionIds ?? []);
  return snapshot.players
    .filter((p) => ids.has(p.id) && p.teamId === snapshot.userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
}

function teamOptionGuard(
  snapshot: LeagueSnapshot,
  playerId: string
): { player: Player; off: OffseasonState } | { error: string } {
  const err = offseasonOpen(snapshot);
  if (err) return { error: err };
  const off = snapshot.offseason as OffseasonState;
  const player = snapshot.players.find((p) => p.id === playerId);
  if (
    !player ||
    player.teamId !== snapshot.userTeamId ||
    !(off.teamOptionIds ?? []).includes(playerId)
  ) {
    return { error: 'That player has no pending team option.' };
  }
  return { player, off };
}

/** Team picks up the option: the player stays for the final year at the current salary. */
export function exerciseTeamOption(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  const g = teamOptionGuard(snapshot, playerId);
  if ('error' in g) return { ok: false, error: g.error };
  const { player, off } = g;
  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) =>
        p.id === playerId ? { ...p, contract: clearTeamOption(p.contract) } : p
      ),
      offseason: withNews(
        { ...off, teamOptionIds: (off.teamOptionIds ?? []).filter((id) => id !== playerId) },
        `You pick up ${player.firstName} ${player.lastName}'s team option`
      ),
    },
  };
}

/** Team declines the option: the player hits free agency immediately. */
export function declineTeamOption(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  const g = teamOptionGuard(snapshot, playerId);
  if ('error' in g) return { ok: false, error: g.error };
  const { player, off } = g;
  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) =>
        p.id === playerId ? releaseToFreeAgency(p) : p
      ),
      offseason: withNews(
        { ...off, teamOptionIds: (off.teamOptionIds ?? []).filter((id) => id !== playerId) },
        `You decline ${player.firstName} ${player.lastName}'s team option; he hits free agency`
      ),
    },
  };
}

/** Overall rating at which a CPU team treats its expiring player as a star. */
export const CPU_STAR_RESIGN_OVR = TRADE_STAR_OVR;

function aiResignProbability(p: Player, team?: Team, liveDirection?: string): number {
  const ovr = p.ratings.overall;
  const direction = liveDirection ?? team?.franchisePlan?.direction;
  let prob: number;
  if (ovr >= CPU_STAR_RESIGN_OVR) {
    // Stars are the core of a team: keep them in nearly every case. Only age
    // (33+) or a full rebuild meaningfully lowers the chance.
    prob = p.age >= 35 ? 0.85 : p.age >= 33 ? 0.92 : 0.98;
    if (direction === 'rebuilding') prob -= p.age >= 30 ? 0.12 : 0.05;
    if (direction === 'contending') prob = Math.min(0.99, prob + 0.02);
  } else {
    prob = clamp(0.35 + (ovr - 65) * 0.02, 0.1, 0.95);
    if (p.age >= 33) prob *= 0.6;
    if (direction === 'rebuilding' && p.age >= 28) prob *= 0.65;
    if (direction === 'contending' && ovr >= 80) prob = Math.min(0.98, prob + 0.1);
  }
  // Motivation moves the odds: money-first players test free agency, loyal
  // players stay, and security-minded players like a guaranteed deal.
  return clamp(prob * motivationResignFactor(p), 0.02, 0.99);
}

/**
 * Closes the re-sign phase: CPU teams re-sign some of their expiring players
 * (the rest hit free agency), the user's undecided players walk, then the
 * lottery draw sets the draft class and order and moves to `nextPhase`.
 */
function* drawDraftLotterySteps(
  snapshot: LeagueSnapshot,
  nextPhase: 'lottery' | 'draft'
): Generator<OffseasonStep, ActionResult<LeagueSnapshot>, void> {
  const err = wrongPhase(snapshot, 'resign');
  if (err) return { ok: false, error: err };
  const off = snapshot.offseason as OffseasonState;

  const expiring = new Set(off.expiringPlayerIds);
  const pendingOptions = new Set(off.playerOptionIds ?? []);
  const pendingTeamOptions = new Set(off.teamOptionIds ?? []);
  const news: string[] = [];
  const remainingExpiringIds: string[] = [];
  const remainingTeamOptionIds: string[] = [];

  yield { label: 'Draft: CPU re-sign decisions...', snapshot };
  const players: Player[] = [];
  const chunkSize = 100;
  for (let start = 0; start < snapshot.players.length; start += chunkSize) {
    if (start > 0) {
      yield {
        label: `Draft: league decisions (${start}/${snapshot.players.length})...`,
        snapshot,
      };
    }
    const chunk = snapshot.players.slice(start, start + chunkSize);
    players.push(
      ...chunk.map((p) => {
    if (pendingTeamOptions.has(p.id) && p.teamId !== null) {
      // Human team options stay open through the rest of the offseason; the
      // GM can still pick them up or decline them in any phase.
      const optionTeam = snapshot.teams.find((t) => t.id === p.teamId);
      if (isHumanTeam(optionTeam, snapshot.userTeamId)) {
        remainingTeamOptionIds.push(p.id);
        return p;
      }
      // CPU resolution: pick the option up when the salary is at most 115% of
      // his market ask, else decline.
      const ask = getContractAsk(p, capScaleFor(snapshot.league.salaryCap));
      const name = `${p.firstName} ${p.lastName}`;
      const abbr = abbrOf(snapshot.teams, p.teamId);
      if (p.contract.annualSalary <= ask * 1.15) {
        news.push(`${abbr} picks up ${name}'s team option`);
        return { ...p, contract: clearTeamOption(p.contract) };
      }
      news.push(`${abbr} declines ${name}'s team option; he hits free agency`);
      return releaseToFreeAgency(p);
    }
    if (pendingOptions.has(p.id) && p.teamId !== null) {
      // Legacy saves only: player options now resolve in beginOffseason. Any
      // pending option from an older save resolves the same way (the player
      // opts out only if the market pays meaningfully more).
      const ask = getContractAsk(p, capScaleFor(snapshot.league.salaryCap));
      const name = `${p.firstName} ${p.lastName}`;
      if (ask > p.contract.annualSalary * 1.15) {
        news.push(`${name} declines his player option and hits free agency`);
        return releaseToFreeAgency(p);
      }
      news.push(`${name} exercises his player option`);
      return { ...p, contract: { ...p.contract, playerOption: false } };
    }
    if (!expiring.has(p.id) || p.teamId === null) return p;
    const team = snapshot.teams.find((t) => t.id === p.teamId);
    const isHuman = isHumanTeam(team, snapshot.userTeamId);
    const name = `${p.firstName} ${p.lastName}`;

    if (isHuman) {
      // Keep human expiring players pending; the GM can still re-sign or let
      // them go in any offseason phase.
      remainingExpiringIds.push(p.id);
      return p;
    }

    const liveDirection = team
      ? getTeamDirection(
          team.id,
          snapshot.teams.map((t) =>
            t.id === team.id ? { ...t, franchisePlan: undefined } : t
          ),
          snapshot.players,
          { salaryCap: snapshot.league.salaryCap, futurePicks: snapshot.futurePicks ?? [] }
        )?.mode
      : undefined;
    if (
      !refusesContract(p) &&
      !motivationWantsOutReason(p, team) &&
      Math.random() < aiResignProbability(p, team, liveDirection)
    ) {
      const isStar = p.ratings.overall >= CPU_STAR_RESIGN_OVR;
      const prefYears = getContractLengthPreference(p).preferredYears;
      // Teams avoid long expensive deals for older players; young core players
      // and stars keep the length they want.
      const ageLimitedYears =
        p.age >= 33 ? 1 : p.age >= 30 ? Math.min(prefYears, 2) : prefYears;
      const years =
        !isStar && ageLimitedYears > 1 && Math.random() < 0.3
          ? ageLimitedYears - 1
          : ageLimitedYears;
      const rawAsk =
        Math.round(
          (getContractAsk(p, capScaleFor(snapshot.league.salaryCap), years) *
            (1 + Math.random() * 0.05)) /
            100_000
        ) * 100_000;
      const ask = Math.min(maxSalaryFor(snapshot.league.salaryCap), rawAsk);
      // Second apron (130% of cap) is the hard cap for CPU roster building: a
      // team over it (or a deal that would push it over) lets a role player
      // walk unless the new deal is a minimum contract. Stars re-sign on Bird
      // rights even over the apron (see CPU_STAR_RESIGN_OVR).
      if (!isStar && team && ask > minimumSalaryFor(p)) {
        for (let year = 0; year < Math.min(years, 4); year++) {
          const payroll = projectedPayroll(team, snapshot.players, year);
          const apron = secondApronLine(snapshot.league.salaryCap * Math.pow(1.03, year));
          if (payroll + ask > apron) return releaseToFreeAgency(p);
        }
      }
      if (p.ratings.overall >= 75) {
        news.push(`${abbrOf(snapshot.teams, p.teamId)} re-signs ${name} (${p.ratings.overall} OVR): ${years}y, ${fmtM(ask)}`);
      }
      const newContract = {
        ...buildContract(p.age, ask, years),
        signedThisOffseason: true,
      };
      // Stars on long, well-paid deals sometimes insist on a no-trade clause.
      if (cpuWantsNoTradeClause(p, newContract, snapshot.league.salaryCap, snapshot.league.seasonYear)) {
        newContract.noTrade = true;
        if (p.ratings.overall >= 82) {
          news.push(`${name} insists on a no-trade clause in his new deal with ${abbrOf(snapshot.teams, p.teamId)}`);
        }
      }
      return { ...p, contract: newContract };
    }

    if (p.ratings.overall >= 75) {
      news.push(`${name} (${p.ratings.overall} OVR) hits free agency after leaving ${abbrOf(snapshot.teams, p.teamId)}`);
    }
    return releaseToFreeAgency(p);
      })
    );
  }

  yield { label: 'Draft: lottery and draft order...', snapshot };
  const draftYear = snapshot.league.seasonYear + 1;
  // The class previewed in League > Draft during the season is the class that
  // gets drafted here; old saves without a matching preview generate a fresh one.
  const preview =
    snapshot.draftPreview && snapshot.draftPreview.draftYear === draftYear
      ? snapshot.draftPreview
      : null;
  const prospects = preview
    ? preview.prospects.map((p) => ({ ...p }))
    : generateDraftClass(draftYear, draftClassSizeFor(snapshot.teams.length));
  const {
    order,
    lottery,
    futurePicks: resolvedPicks,
    notes: protectionNotes,
    lotteryHistory: resolvedLotteryHistory,
  } = computeDraftOrder(
    snapshot.teams,
    snapshot.playoffs,
    snapshot.futurePicks,
    draftYear,
    snapshot.lotteryHistory
  );

  const lotteryNews = lottery.map(
    (l) =>
      `Lottery: ${abbrOf(snapshot.teams, l.teamId)} lands pick #${l.pick}${l.seedBefore !== l.pick ? ` (from #${l.seedBefore})` : ''}`
  );

  return {
    ok: true,
    data: {
      ...snapshot,
      players,
      ...(resolvedPicks ? { futurePicks: resolvedPicks } : {}),
      ...(resolvedLotteryHistory ? { lotteryHistory: resolvedLotteryHistory } : {}),
      offseason: withNews(
        { ...off, phase: nextPhase, expiringPlayerIds: remainingExpiringIds, playerOptionIds: [], teamOptionIds: remainingTeamOptionIds, prospects, draftOrder: order, lottery },
        ...news,
        ...(protectionNotes ?? []).reverse(),
        ...lotteryNews.reverse()
      ),
    },
  };
}

/**
 * Closes the re-sign phase and opens the draft lottery period: the lottery draw
 * and the full draft order (with traded picks applied) are shown before the
 * draft starts.
 */
export function* advanceToLotterySteps(
  snapshot: LeagueSnapshot
): Generator<OffseasonStep, ActionResult<LeagueSnapshot>, void> {
  return yield* drawDraftLotterySteps(snapshot, 'lottery');
}

/** Closes the re-sign phase and opens the draft lottery period. */
export function advanceToLottery(snapshot: LeagueSnapshot): ActionResult<LeagueSnapshot> {
  const gen = advanceToLotterySteps(snapshot);
  for (;;) {
    const next = gen.next();
    if (next.done) return next.value;
  }
}

/**
 * Opens the draft. From the lottery period this only moves to the draft phase
 * (the lottery draw, draft class and order are already set). From the re-sign
 * phase (auto-pilot and old callers) it runs the lottery and opens the draft in
 * one step.
 */
export function* advanceToDraftSteps(
  snapshot: LeagueSnapshot
): Generator<OffseasonStep, ActionResult<LeagueSnapshot>, void> {
  const off = snapshot.offseason;
  if (off && off.phase === 'lottery') {
    return {
      ok: true,
      data: { ...snapshot, offseason: { ...off, phase: 'draft' } },
    };
  }
  return yield* drawDraftLotterySteps(snapshot, 'draft');
}

/**
 * Closes the re-sign phase: CPU teams re-sign some of their expiring players (the
 * rest hit free agency), the user's undecided players walk, then the draft opens.
 */
export function advanceToDraft(snapshot: LeagueSnapshot): ActionResult<LeagueSnapshot> {
  const gen = advanceToDraftSteps(snapshot);
  for (;;) {
    const next = gen.next();
    if (next.done) return next.value;
  }
}

/**
 * CPU draft-day trades: before the first pick, CPU teams can trade players and
 * picks, including picks in the draft that is about to start. The draft order
 * follows the moved picks. Runs once when the draft opens, before any pick is
 * made, so a used pick can never change hands.
 */
export function runDraftDayCpuTrades(snapshot: LeagueSnapshot): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'draft' || (off.draftOrder?.length ?? 0) === 0) return snapshot;
  if (off.draftDayCpuTradesRun) return snapshot;
  if (off.draftOrder.some((slot) => slot.playerId !== null)) return snapshot;
  const draftYear = snapshot.league.seasonYear + 1;
  const deals = runCpuTrades(
    snapshot.teams,
    snapshot.players,
    snapshot.futurePicks ?? [],
    snapshot.userTeamId,
    snapshot.league.seasonYear,
    2,
    snapshot.league.salaryCap,
    snapshot.league.currentGameDay,
    draftPickMarket(snapshot),
    undefined,
    draftYear,
    true,
    // The draft is in progress: its picks are not future picks for the Stepien rule.
    draftYear + 1
  );
  const base: LeagueSnapshot = {
    ...snapshot,
    offseason: { ...off, draftDayCpuTradesRun: true },
  };
  if (deals.trades.length === 0) return base;
  const synced = syncDraftOrderWithPicks({
    ...base,
    teams: deals.teams,
    players: deals.players,
    futurePicks: deals.futurePicks,
  });
  const updatedOff = synced.offseason ?? base.offseason!;
  return {
    ...synced,
    offseason: {
      ...updatedOff,
      news: [...deals.trades, ...updatedOff.news].slice(0, 100),
    },
  };
}

/**
 * CPU offseason market activity: CPU teams make trades with each other, and a
 * CPU team may send a trade offer to a human GM. Runs on offseason phase steps
 * and free-agency days. The live draft has its own draft-day CPU trades.
 */
export function runOffseasonCpuActivity(
  snapshot: LeagueSnapshot,
  options: { maxTrades?: number; tradeChance?: number; offerChance?: number } = {}
): LeagueSnapshot {
  const off = snapshot.offseason;
  if (!off || off.phase === 'draft') return snapshot;
  const { maxTrades = 1, tradeChance = 0.5, offerChance = 0.4 } = options;
  const seasonYear = snapshot.league.seasonYear;
  const salaryCap = snapshot.league.salaryCap;
  // After the lottery draw the upcoming draft's picks cannot gain protections
  // or swap rights, including from CPU trades and CPU offers.
  const lockedYear = lockedPickRightsSeasonYear(snapshot);
  let teams = snapshot.teams;
  let players = snapshot.players;
  const initialPicks = snapshot.futurePicks ?? [];
  let futurePicks = initialPicks;
  const news: string[] = [];

  if (maxTrades > 0 && Math.random() < tradeChance) {
    const working: LeagueSnapshot = { ...snapshot, teams, players, futurePicks };
    const tradeable = getTradeableDraftPicks(working);
    const deals = runCpuTrades(
      teams,
      players,
      tradeable,
      snapshot.userTeamId,
      seasonYear,
      maxTrades,
      salaryCap,
      snapshot.league.currentGameDay,
      draftPickMarket(working),
      undefined,
      lockedYear,
      true
    );
    if (deals.trades.length > 0) {
      teams = deals.teams;
      players = deals.players;
      const moved = new Map(deals.futurePicks.map((fp) => [fp.id, fp]));
      futurePicks = initialPicks.map((fp) => moved.get(fp.id) ?? fp);
      news.push(...deals.trades);
    }
  }

  // During free agency CPU teams are busy signing players, so offers to the
  // user are less frequent.
  const shared = snapshot.userTeamId === '';
  const targets = shared
    ? teams.filter((t) => isHumanTeam(t, '')).map((t) => t.id)
    : [snapshot.userTeamId];
  let nextOffer = snapshot.pendingTradeOffer ?? null;
  let nextOffers = [...(snapshot.pendingTradeOffers ?? [])];
  let offered = false;
  for (const targetId of targets) {
    if (Math.random() >= offerChance) continue;
    const existing = shared
      ? nextOffers.find((o) => o.toTeamId === targetId)
      : nextOffer;
    if (existing) continue;
    const targetTeam = teams.find((t) => t.id === targetId);
    if (!targetTeam) continue;
    const working: LeagueSnapshot = { ...snapshot, teams, players, futurePicks };
    const memory = targetTeam.cpuOfferMemory;
    const avoidPlayerIds =
      memory && memory.seasonYear === seasonYear ? memory.playerIds : [];
    const offer = generateCpuTradeOffer(
      teams,
      players,
      getTradeableDraftPicks(working),
      targetId,
      seasonYear,
      snapshot.league.currentGameDay,
      salaryCap,
      draftPickMarket(working),
      { avoidPlayerIds, isOffseason: true, lockedPickRightsSeasonYear: lockedYear }
    );
    if (!offer) continue;
    if (shared) nextOffers = [...nextOffers.filter((o) => o.toTeamId !== targetId), offer];
    else nextOffer = offer;
    const updatedTarget = {
      ...targetTeam,
      cpuOfferMemory: {
        seasonYear,
        gameDay: snapshot.league.currentGameDay,
        playerIds: offer.userPlayerIds,
      },
    };
    teams = teams.map((t) => (t.id === targetId ? updatedTarget : t));
    offered = true;
    const cpuTeam = teams.find((t) => t.id === offer.fromTeamId);
    news.unshift(
      `TRADE OFFER: ${cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A team'} wants to trade with ${updatedTarget.abbreviation}`
    );
  }

  const picksChanged = futurePicks !== initialPicks;
  const changed =
    teams !== snapshot.teams || players !== snapshot.players || picksChanged;
  if (!changed && !offered) return snapshot;
  let nextSnapshot: LeagueSnapshot = {
    ...snapshot,
    teams,
    players,
    futurePicks,
    pendingTradeOffer: nextOffer,
    pendingTradeOffers: nextOffers,
    offseason: news.length > 0 ? withNews(off, ...news) : off,
  };
  if (changed) nextSnapshot = syncDraftOrderWithPicks(nextSnapshot);
  return nextSnapshot;
}

// ---------------------------------------------------------------------------
// 3. Draft -> free agency
// ---------------------------------------------------------------------------

/** Auto-completes any remaining draft picks, then opens free agency. */
export function advanceToFreeAgency(snapshot: LeagueSnapshot): ActionResult<LeagueSnapshot> {
  const err = wrongPhase(snapshot, 'draft');
  if (err) return { ok: false, error: err };

  const drafted = simulateDraft(snapshot, false);
  const off = drafted.offseason as OffseasonState;

  // Undrafted prospects become free agents
  const undrafted: Player[] = off.prospects.map((p) => ({
    ...p,
    teamId: null,
    rotationMinutes: 0,
    contract: { ...NO_CONTRACT },
  }));

  return {
    ok: true,
    data: {
      ...drafted,
      players: [...drafted.players, ...undrafted],
      offseason: withNews(
        { ...off, phase: 'freeAgency', prospects: [], freeAgencyDay: 0, userOffers: off.userOffers ?? [] },
        `Free agency opens: ${drafted.players.filter((p) => p.teamId === null).length + undrafted.length} players available`
      ),
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Start the next season
// ---------------------------------------------------------------------------

/**
 * Waives the lowest-rated players on any CPU team that is over the roster
 * limit. Waived guarantees stay on the team's cap as dead money, the same as
 * a manual waiver.
 */
function trimCpuRosters(
  players: Player[],
  teams: Team[],
  userTeamId: string
): { players: Player[]; teams: Team[] } {
  let nextPlayers = players;
  let nextTeams = teams;
  for (const team of teams) {
    if (isHumanTeam(team, userTeamId)) continue;
    // Trim standard players only: two-way deals live in their own slots.
    const roster = nextPlayers
      .filter((p) => p.teamId === team.id && !isTwoWayPlayer(p))
      .sort((a, b) => b.ratings.overall - a.ratings.overall);
    if (roster.length <= MAX_ROSTER_SIZE) continue;
    for (const p of roster.slice(MAX_ROSTER_SIZE)) {
      const waived = waivePlayer(p.id, team.id, nextPlayers, nextTeams, true);
      if (!waived.ok || !waived.data) {
        nextPlayers = nextPlayers.map((x) =>
          x.id === p.id ? releaseToFreeAgency(x) : x
        );
        continue;
      }
      nextTeams = waived.data.teams;
      nextPlayers = waived.data.players.map((x) =>
        x.id === p.id
          ? {
              ...x,
              lastTeamId: x.lastTeamId ?? team.id,
              onWaivers: false,
              contract: { ...NO_CONTRACT },
            }
          : x
      );
    }
  }
  return { players: nextPlayers, teams: nextTeams };
}

/**
 * Tops up any CPU roster below the minimum standard-player count with the best
 * available free agents on one-year minimum deals. Used after offseason CPU
 * trades, which are allowed to leave teams under the minimum.
 */
function fillCpuRostersToMinimum(
  players: Player[],
  teams: Team[],
  userTeamId: string,
  salaryCap: number,
  seasonYear: number
): Player[] {
  let next = players;
  for (const team of teams) {
    if (isHumanTeam(team, userTeamId)) continue;
    let standardCount = next.filter(
      (p) => p.teamId === team.id && !isTwoWayPlayer(p)
    ).length;
    while (standardCount < MIN_ROSTER_SIZE) {
      const fa = next
        .filter(
          (p) =>
            p.teamId === null &&
            !p.onWaivers &&
            !(p.injury && p.injury.daysRemaining > 0) &&
            !isTwoWayPlayer(p) &&
            !refusesContract(p) &&
            !isBlockedFromTeam(p, team.id, seasonYear)
        )
        .sort((a, b) => b.ratings.overall - a.ratings.overall)[0];
      if (!fa) break;
      const res = signFreeAgent(
        fa.id,
        team.id,
        next,
        teams,
        salaryCap,
        1,
        false,
        minimumSalaryFor(fa),
        seasonYear
      );
      if (!res.ok || !res.data) break;
      next = res.data.players;
      standardCount += 1;
    }
  }
  return next;
}

export function validateUserRosterForSeason(snapshot: LeagueSnapshot): string | null {
  const roster = snapshot.players.filter((p) => p.teamId === snapshot.userTeamId);
  // Both roster limits count standard players only; two-way deals are separate.
  const standardCount = roster.filter((p) => !isTwoWayPlayer(p)).length;
  if (standardCount > MAX_ROSTER_SIZE) {
    return `Your roster has ${standardCount} players (max ${MAX_ROSTER_SIZE}, not counting two-way deals). Waive ${standardCount - MAX_ROSTER_SIZE} before starting the season.`;
  }
  if (standardCount < MIN_ROSTER_SIZE) {
    return `Your roster has ${standardCount} players (min ${MIN_ROSTER_SIZE}). Sign ${MIN_ROSTER_SIZE - standardCount} more before starting the season.`;
  }
  return null;
}

/**
 * Finishes free agency, trims/fills CPU rosters, resets records, rolls forward
 * future draft picks, and builds the new schedule.
 */
export function* startNextSeasonSteps(
  input: LeagueSnapshot
): Generator<OffseasonStep, ActionResult<LeagueSnapshot>, void> {
  const err = wrongPhase(input, 'freeAgency');
  if (err) return { ok: false, error: err };
  // Re-sign decisions can stay open through the offseason now. Close any the
  // GM left open before the roster check: undecided expiring players walk,
  // and undecided team options use the same 115% rule as CPU teams.
  let prepared = input;
  const prepOff = prepared.offseason as OffseasonState;
  const openExpiring = new Set(prepOff.expiringPlayerIds);
  const openOptions = new Set(prepOff.teamOptionIds ?? []);
  if (openExpiring.size > 0 || openOptions.size > 0) {
    const capScale = capScaleFor(prepared.league.salaryCap);
    const news: string[] = [];
    // Resolve open decisions for every team: a user player traded to a CPU
    // team must not enter the new season with an expired contract or an
    // undecided team option.
    const players = prepared.players.map((p) => {
      if (!p.teamId) return p;
      if (openOptions.has(p.id)) {
        const ask = getContractAsk(p, capScale);
        const name = `${p.firstName} ${p.lastName}`;
        const abbr = abbrOf(prepared.teams, p.teamId);
        openOptions.delete(p.id);
        if (p.contract.annualSalary <= ask * 1.15) {
          news.push(`${abbr} picks up ${name}'s team option`);
          return { ...p, contract: clearTeamOption(p.contract) };
        }
        news.push(`${abbr} declines ${name}'s team option; he hits free agency`);
        openExpiring.delete(p.id);
        return releaseToFreeAgency(p);
      }
      if (openExpiring.has(p.id)) {
        openExpiring.delete(p.id);
        news.push(`${abbrOf(prepared.teams, p.teamId)} lets ${p.firstName} ${p.lastName} walk into free agency`);
        return releaseToFreeAgency(p);
      }
      return p;
    });
    prepared = {
      ...prepared,
      players,
      offseason: {
        ...prepOff,
        expiringPlayerIds: [...openExpiring],
        teamOptionIds: [...openOptions],
        news: news.length > 0 ? [...news.reverse(), ...prepOff.news].slice(0, 100) : prepOff.news,
      },
    };
  }
  const rosterError = validateUserRosterForSeason(prepared);
  if (rosterError) return { ok: false, error: rosterError };

  const off0 = prepared.offseason as OffseasonState;
  let snapshot = prepared;
  for (let day = off0.freeAgencyDay; day < off0.freeAgencyDays; day++) {
    yield {
      label: `Finishing free agency — day ${day + 1} of ${off0.freeAgencyDays}...`,
      snapshot,
    };
    snapshot = simulateFreeAgencyDay(snapshot);
    if (!snapshot.offseason || snapshot.offseason.phase !== 'freeAgency') break;
  }
  const { league, teams, userTeamId } = snapshot;
  // Free-agency days simulated above add their news to the latest offseason
  // object, not to off0 captured before the loop.
  const finishedOff = (snapshot.offseason ?? off0) as OffseasonState;

  yield { label: 'Setting CPU rosters...', snapshot };
  const trimmed = trimCpuRosters(snapshot.players, teams, userTeamId);
  const players = trimmed.players;

  // Role promises last one season: clear them BEFORE CPU management assigns
  // fresh ones for the new rosters (the old code deleted them afterwards, so
  // no team started a season with promises).
  const resetTeams: Team[] = trimmed.teams.map((t) => {
    const reset: Team = {
      ...t,
      wins: 0,
      losses: 0,
      usedMidLevelException: false,
      tradeExceptionAmount: 0,
    };
    delete reset.rolePromises;
    return repairStartingLineup(reset, players);
  });

  // The new league year starts with the raised cap, so roster moves and CPU
  // trades use it (not the old cap and not the fixed base cap).
  const nextSalaryCap = Math.round(league.salaryCap * 1.03);
  const aiManaged = runCpuRosterManagement(
    resetTeams,
    players,
    nextSalaryCap,
    userTeamId,
    snapshot.futurePicks ?? [],
    league.seasonYear + 1
  );
  // Offseason releases enter free agency immediately; guarantees remain on the books.
  const releasedIds = new Set(aiManaged.waivedPlayerIds);
  const releasedPlayers = aiManaged.players.map((p) => releasedIds.has(p.id)
    ? { ...p, onWaivers: false, contract: { annualSalary: 0, yearsRemaining: 0, playerOption: false } }
    : p);
  yield { label: 'Building the new season schedule...', snapshot };
  const nextSeasonYear = league.seasonYear + 1;
  const schedule = generateSeasonSchedule(aiManaged.teams, 82, nextSeasonYear);
  const rolledFuturePicks = ensureFutureDraftPicks(
    snapshot.futurePicks,
    aiManaged.teams,
    nextSeasonYear,
    FUTURE_DRAFT_YEARS
  );

  // CPU teams also wheel and deal once the new league year begins
  yield { label: 'Running CPU trades...', snapshot };
  const cpuDeals = runCpuTrades(
    aiManaged.teams,
    releasedPlayers,
    rolledFuturePicks,
    userTeamId,
    nextSeasonYear,
    3,
    nextSalaryCap,
    0,
    undefined,
    undefined,
    undefined,
    true
  );
  // Offseason deals may leave a CPU team short of the minimum roster size;
  // top those rosters up before the season starts.
  const filledAfterTrades = fillCpuRostersToMinimum(
    cpuDeals.players,
    cpuDeals.teams,
    userTeamId,
    nextSalaryCap,
    nextSeasonYear
  );

  // Remove unsigned players below the hard floor, including newly generated
  // undrafted rookies. The annual voluntary roll already happened at season end.
  // Buyout blocks only last one season, so the new league year clears them.
  const rotationSafePlayers = cpuDeals.teams.reduce(
    (list, t) => clampTeamRotationMinutes(list, t.id),
    filledAfterTrades
  );
  const keptPlayers = clearBuyoutBlocks(
    rotationSafePlayers.filter(
      (p) => p.teamId !== null || !shouldRetire(p.age, p.ratings.overall)
    )
  );
  const retiredFreeAgents = cpuDeals.players.length - keptPlayers.length;

  const nextSnapshot: LeagueSnapshot = {
    ...snapshot,
    league: {
      ...league,
      seasonYear: nextSeasonYear,
      currentGameDay: 1,
      salaryCap: nextSalaryCap,
      nextSimTimestamp: new Date(
        Date.now() + league.simIntervalHours * 60 * 60 * 1000
      ).toISOString(),
    },
    teams: cpuDeals.teams,
    // Standard-contract escalators (~3%/yr) keep payroll roughly in step with the
    // rising cap; minimum deals ($1M and the $2.1M veteran minimum) stay flat.
    // A contract signed below the current minimum (for example a young player's
    // deal after his service time reaches the veteran minimum) is raised to the
    // current minimum so every rostered standard contract meets the league
    // minimum. Deals signed after the last season ended (offseason re-signs,
    // free agency, draft picks, CPU signings) start at their agreed salary: the
    // flag skips the escalator once, then it is cleared. Per-year schedules
    // keep their exact amounts and do not escalate.
    players: keptPlayers.map((p) => {
      const minimum = p.teamId !== null && !isTwoWayPlayer(p) ? minimumSalaryFor(p) : 0;
      return {
        ...p,
        fatigue: 0,
        onWaivers: false,
        // The new season starts now, so last season's stats come off the display.
        seasonStats: emptyStats(),
        gamesMissed: 0,
        seasonStartRatings: { ...p.ratings },
        contract: startSeasonContract(p.contract, minimum),
      };
    }),
    schedule,
    futurePicks: cpuDeals.futurePicks,
    playoffs: null,
    offseason: null,
    // Offers and proposals from the old league year expire at rollover: a
    // proposal accepted after the year ends would use stale player/pick terms.
    pendingTradeOffer: null,
    pendingTradeOffers: [],
    pendingCpuTrades: [],
    pendingUserTrades: [],
    pendingThreeTeamTrades: [],
    waivers: [],
    prospectScouting: {},
    // Preview the next rookie class for the new season (the draft after this one).
    draftPreview: {
      draftYear: nextSeasonYear + 1,
      prospects: generateDraftClass(
        nextSeasonYear + 1,
        draftClassSizeFor(aiManaged.teams.length)
      ),
    },
    // Offseason transactions become the newest ticker items
    news: [
      ...(retiredFreeAgents > 0
        ? [
            {
              text: `${retiredFreeAgents} free agent${retiredFreeAgents === 1 ? '' : 's'} retired before the ${nextSeasonYear} season`,
              seasonYear: nextSeasonYear,
            },
          ]
        : []),
      ...cpuDeals.trades.map((text) => ({ text, seasonYear: nextSeasonYear })),
      // Offseason moves lead into the new season, so show them in its feed.
      ...finishedOff.news.map((text) => ({ text, seasonYear: nextSeasonYear })),
      ...(snapshot.news ?? []),
    ].slice(0, 100),
    lastSyncedAt: new Date().toISOString(),
  };

  return {
    ok: true,
    data: { ...nextSnapshot, seasonGoals: generateSeasonGoals(nextSnapshot) },
  };
}

/**
 * Finishes free agency, trims/fills CPU rosters, resets records, rolls forward
 * future draft picks, and builds the new schedule.
 */
export function startNextSeason(input: LeagueSnapshot): ActionResult<LeagueSnapshot> {
  const gen = startNextSeasonSteps(input);
  for (;;) {
    const next = gen.next();
    if (next.done) return next.value;
  }
}

// ---------------------------------------------------------------------------
// Auto-pilot (used by "Skip offseason" and the legacy one-call advance)
// ---------------------------------------------------------------------------

/** Trims the user's roster to the limit and fills it to 13 with the best affordable free agents. */
export function autoFixUserRoster(snapshot: LeagueSnapshot): LeagueSnapshot {
  const uid = snapshot.userTeamId;
  let players = snapshot.players;
  // Keep the updated teams: a mid-level signing sets usedMidLevelException and
  // a TPE signing reduces tradeExceptionAmount, so the next attempt must see it.
  let teams = snapshot.teams;

  const roster = players
    .filter((p) => p.teamId === uid && !isTwoWayPlayer(p))
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  if (roster.length > MAX_ROSTER_SIZE) {
    for (const p of roster.slice(MAX_ROSTER_SIZE)) {
      const waived = waivePlayer(p.id, uid, players, teams, true);
      if (!waived.ok || !waived.data) {
        players = players.map((x) => (x.id === p.id ? releaseToFreeAgency(x) : x));
        continue;
      }
      teams = waived.data.teams;
      players = waived.data.players.map((x) =>
        x.id === p.id
          ? {
              ...x,
              lastTeamId: x.lastTeamId ?? uid,
              onWaivers: false,
              contract: { ...NO_CONTRACT },
            }
          : x
      );
    }
  }

  const sign = (faId: string, useMle: boolean) => {
    const fa = players.find((p) => p.id === faId);
    const years = fa ? getContractLengthPreference(fa).preferredYears : 2;
    const salary = fa
      ? getAcceptableSalary(fa, capScaleFor(snapshot.league.salaryCap), years, 0)
      : undefined;
    return signFreeAgent(
      faId,
      uid,
      players,
      teams,
      snapshot.league.salaryCap,
      years,
      useMle,
      salary,
      snapshot.league.seasonYear
    );
  };

  for (let guard = 0; guard < 30; guard++) {
    if (players.filter((p) => p.teamId === uid && !isTwoWayPlayer(p)).length >= 13) break;
    const candidates = players
      .filter((p) => p.teamId === null && !(p.injury && p.injury.daysRemaining > 0))
      .sort((a, b) => b.ratings.overall - a.ratings.overall);
    let signed = false;
    for (const fa of candidates) {
      const normal = sign(fa.id, false);
      // Over-cap rosters with no cap room/TPE can still use the mid-level exception.
      const res = normal.ok ? normal : sign(fa.id, true);
      if (res.ok && res.data) {
        players = res.data.players;
        teams = res.data.teams;
        signed = true;
        break;
      }
    }
    if (!signed) break;
  }
  return { ...snapshot, players, teams };
}

export interface OffseasonStep {
  /** Shown on the busy overlay before the work for this step runs. */
  label: string;
  snapshot: LeagueSnapshot;
}

/**
 * Step-wise version of autoCompleteOffseason: each yield hands the caller a
 * label for the work it is about to do, so the UI can paint progress and
 * yield to the thread between heavy steps. The return value is the final snapshot.
 */
export function* autoCompleteOffseasonSteps(
  input: LeagueSnapshot
): Generator<OffseasonStep, LeagueSnapshot, void> {
  let snap = input;
  if (!snap.offseason) {
    snap = (yield* beginOffseasonSteps(snap)).snapshot;
  }

  // Re-sign decisions and team options can stay open in any offseason phase;
  // resolve them here before auto-pilot advances.
  if (getUserTeamOptionPlayers(snap).length > 0 || getUserExpiringPlayers(snap).length > 0) {
    yield { label: 'Offseason: re-sign decisions...', snapshot: snap };
    const capScale = capScaleFor(snap.league.salaryCap);
    for (const p of getUserTeamOptionPlayers(snap)) {
      const ask = getContractAsk(p, capScale);
      const res =
        p.contract.annualSalary <= ask * 1.15
          ? exerciseTeamOption(snap, p.id)
          : declineTeamOption(snap, p.id);
      if (res.ok && res.data) snap = res.data;
    }
    // Keep useful players, let the rest go
    for (const p of getUserExpiringPlayers(snap)) {
      const keep = p.ratings.overall >= 68;
      const res = keep
        ? resignPlayer(snap, p.id, getContractLengthPreference(p).preferredYears)
        : releaseExpiringPlayer(snap, p.id);
      if (res.ok && res.data) snap = res.data;
    }
  }
  if (snap.offseason?.phase === 'resign') {
    yield { label: 'Offseason: draft lottery...', snapshot: snap };
    const res = yield* advanceToDraftSteps(snap);
    if (res.ok && res.data) snap = res.data;
  }

  if (snap.offseason?.phase === 'lottery') {
    yield { label: 'Offseason: opening the draft...', snapshot: snap };
    const res = advanceToDraft(snap);
    if (res.ok && res.data) snap = res.data;
  }

  if (snap.offseason?.phase === 'draft') {
    yield { label: 'Offseason: running the draft...', snapshot: snap };
    snap = runDraftDayCpuTrades(snap);
    const res = advanceToFreeAgency(snap);
    if (res.ok && res.data) snap = res.data;
  }

  if (snap.offseason?.phase === 'freeAgency') {
    const totalDays = snap.offseason.freeAgencyDays;
    for (let day = snap.offseason.freeAgencyDay; day < totalDays; day++) {
      yield { label: `Free agency: day ${day + 1} of ${totalDays}...`, snapshot: snap };
      snap = simulateFreeAgencyDay(snap);
      if (!snap.offseason || snap.offseason.phase !== 'freeAgency') break;
    }
    yield { label: 'Setting your roster...', snapshot: snap };
    snap = autoFixUserRoster(snap);
    const res = yield* startNextSeasonSteps(snap);
    if (res.ok && res.data) snap = res.data;
  }
  return snap;
}

/** Plays through whatever is left of the offseason with sensible automatic choices. */
export function autoCompleteOffseason(input: LeagueSnapshot): LeagueSnapshot {
  const gen = autoCompleteOffseasonSteps(input);
  for (;;) {
    const next = gen.next();
    if (next.done) return next.value;
  }
}

/** One-call version of the whole offseason with automatic decisions (kept for scripts/tests). */
export function advanceToNextSeason(snapshot: LeagueSnapshot): {
  snapshot: LeagueSnapshot;
  summary: SeasonHistoryEntry;
} {
  const begun = beginOffseason(snapshot);
  return { snapshot: autoCompleteOffseason(begun.snapshot), summary: begun.summary };
}
