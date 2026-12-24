import { generateCpuTradeOffer, runCpuRosterManagement, runCpuTrades } from './cpuAI';
import {
  getSeasonPhase,
  maybeStartPlayoffs,
  simulatePlayoffDay,
} from './playoffs';
import {
  FATIGUE_RECOVERY_PER_REST_DAY,
  isPastTradeDeadline,
  simulateCurrentGameDay,
  tradeDeadlineDay,
} from './schedule';
import { processWaiversDay } from './waivers';
import { GameInjuryEvent, GameSimulationResult } from './simulateGame';
import {
  capScaleFor,
  getContractAsk,
  getContractCapHit,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  minimumSalaryFor,
  secondApronLine,
} from './gmActions';
import { LeagueNewsItem, LeagueSnapshot, Player, Team } from './types';
import { applyMoraleDay } from './morale';
import { isTwoWayPlayer } from './twoWayRules';
import { applyTrainingProgress } from './training';

const MAX_NEWS_ITEMS = 100;

function nameMapOf(players: Player[]): Map<string, string> {
  return new Map(players.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
}

/** Derives ticker items from a day's game results: injuries + scoring milestones. */
function newsFromResults(
  results: Record<string, GameSimulationResult>,
  names: Map<string, string>,
  seasonYear: number,
  gameDay?: number
): LeagueNewsItem[] {
  const items: LeagueNewsItem[] = [];
  for (const res of Object.values(results)) {
    for (const bs of Object.values(res.boxScores)) {
      if (bs.points >= 30) {
        items.push({
          text: `${bs.name} drops ${bs.points} points`,
          seasonYear,
          gameDay,
        });
      }
      if (bs.points >= 10 && bs.rebounds >= 10 && bs.assists >= 10) {
        items.push({
          text: `${bs.name} records a triple-double (${bs.points} pts, ${bs.rebounds} reb, ${bs.assists} ast)`,
          seasonYear,
          gameDay,
        });
      }
    }
    for (const inj of res.injuries ?? []) {
      const who = names.get(inj.playerId) ?? inj.playerId;
      items.push({
        text: inj.seasonEnding
          ? `${who} suffered a season-ending injury (${inj.description})`
          : `${who} suffered a ${inj.description} (out ${inj.daysRemaining}d)`,
        seasonYear,
        gameDay,
      });
    }
  }
  return items;
}

function prependNews(
  snapshot: LeagueSnapshot,
  items: LeagueNewsItem[]
): LeagueNewsItem[] | undefined {
  if (items.length === 0) return snapshot.news;
  return [...items, ...(snapshot.news ?? [])].slice(0, MAX_NEWS_ITEMS);
}

function recoverInjuriesOneDay(players: Player[]): Player[] {
  return players.map((p) => {
    if (!p.injury) return p;
    const nextDays = p.injury.daysRemaining - 1;
    return {
      ...p,
      injury: nextDays > 0 ? { ...p.injury, daysRemaining: nextDays } : null,
    };
  });
}

/**
 * Playoff injury replacements: a CPU team still alive in the playoffs that has an
 * injured player and an open roster spot signs the best free agent it can pay for
 * (true cap room, a minimum deal, the traded-player exception, or the mid-level
 * exception — the same rules CPU teams use in free agency). No trades or waivers
 * run during the playoffs; this only fills injury holes. One signing per team per day.
 */
function signPlayoffInjuryReplacements(
  teams: Team[],
  players: Player[],
  salaryCap: number,
  userTeamId: string,
  aliveTeamIds: Set<string>
): { teams: Team[]; players: Player[]; news: string[] } {
  let nextTeams = teams;
  let nextPlayers = players;
  const news: string[] = [];
  const capScale = capScaleFor(salaryCap);
  const mle = midLevelExceptionAmount(salaryCap);

  const freeAgents = nextPlayers
    .filter((p) => p.teamId === null && !p.onWaivers)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  if (freeAgents.length === 0) return { teams, players, news };

  // One pass over the player pool builds the roster and payroll lookups the
  // team loop needs; each signing updates the maps for the team it changes.
  const rosterCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  const injuredTeamIds = new Set<string>();
  for (const p of nextPlayers) {
    if (!p.teamId) continue;
    // Roster counts cover standard players only (two-way deals do not count).
    if (!isTwoWayPlayer(p)) {
      rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    }
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
    // A two-way player cannot play in the playoffs, so his injury does not open
    // a hole in the playoff rotation (do not count him as an available body).
    if (p.injury && p.injury.daysRemaining > 0 && !p.contract.twoWay) {
      injuredTeamIds.add(p.teamId);
    }
  }
  for (const t of nextTeams) {
    const dead = (t.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    if (dead > 0) payrollByTeam.set(t.id, (payrollByTeam.get(t.id) ?? 0) + dead);
  }
  // Free agents are signed at most once per day. The `freeAgents` list above is a
  // snapshot, so a signed player's stale entry still has teamId === null.
  const signedPlayerIds = new Set<string>();

  for (const baseTeam of teams) {
    if (baseTeam.id === userTeamId || baseTeam.ownerUserId) continue;
    if (!aliveTeamIds.has(baseTeam.id)) continue;
    if ((rosterCountByTeam.get(baseTeam.id) ?? 0) >= MAX_ROSTER_SIZE) continue;
    if (!injuredTeamIds.has(baseTeam.id)) continue;

    const payroll = payrollByTeam.get(baseTeam.id) ?? 0;
    const team = nextTeams.find((t) => t.id === baseTeam.id) ?? baseTeam;
    const fitsCap = (sal: number, fa: Player) =>
      sal <= minimumSalaryFor(fa) || payroll + sal <= salaryCap;
    const overSecondApron = payroll > secondApronLine(salaryCap);
    const exceptionFor = (sal: number): 'tpe' | 'mle' | null => {
      if (overSecondApron) return null;
      if ((team.tradeExceptionAmount ?? 0) >= sal) return 'tpe';
      if (!team.usedMidLevelException && sal <= mle) return 'mle';
      return null;
    };

    let target: Player | undefined;
    let usedException: 'tpe' | 'mle' | null = null;
    for (const fa of freeAgents) {
      if (fa.teamId !== null || signedPlayerIds.has(fa.id)) continue;
      const sal = getContractAsk(fa, capScale, 1);
      if (fitsCap(sal, fa)) {
        target = fa;
        break;
      }
      const ex = exceptionFor(sal);
      if (ex) {
        target = fa;
        usedException = ex;
        break;
      }
    }
    if (!target) continue;

    const sal = getContractAsk(target, capScale, 1);
    const signedId = target.id;
    if (usedException === 'tpe') {
      nextTeams = nextTeams.map((t) =>
        t.id === team.id
          ? { ...t, tradeExceptionAmount: Math.max(0, (t.tradeExceptionAmount ?? 0) - sal) }
          : t
      );
    } else if (usedException === 'mle') {
      nextTeams = nextTeams.map((t) =>
        t.id === team.id ? { ...t, usedMidLevelException: true } : t
      );
    }
    nextPlayers = nextPlayers.map((p) =>
      p.id === signedId
        ? {
            ...p,
            teamId: team.id,
            rotationMinutes: 8,
            contract: { annualSalary: sal, yearsRemaining: 1, playerOption: false },
          }
        : p
    );
    signedPlayerIds.add(signedId);
    rosterCountByTeam.set(team.id, (rosterCountByTeam.get(team.id) ?? 0) + 1);
    payrollByTeam.set(team.id, payroll + sal);
    const tag = usedException === 'mle' ? ' (MLE)' : usedException === 'tpe' ? ' (TPE)' : '';
    const fa = nextPlayers.find((p) => p.id === signedId) as Player;
    news.push(
      `${team.abbreviation} signs ${fa.firstName} ${fa.lastName} (${fa.position}, ${fa.ratings.overall} OVR)${tag} as a playoff injury replacement`
    );
  }
  return { teams: nextTeams, players: nextPlayers, news };
}

/** Applies injury events from simulated games to the player pool (with history). */
function applyInjuryEvents(
  players: Player[],
  events: GameInjuryEvent[] | undefined,
  seasonYear: number
): Player[] {
  if (!events || events.length === 0) return players;
  const byPlayer = new Map(events.map((e) => [e.playerId, e]));
  return players.map((p) => {
    const inj = byPlayer.get(p.id);
    if (!inj) return p;
    return {
      ...p,
      injury: {
        description: inj.description,
        daysRemaining: inj.daysRemaining,
        seasonEnding: inj.seasonEnding,
      },
      injuryHistory: [
        ...(p.injuryHistory ?? []),
        { description: inj.description, daysOut: inj.daysRemaining, seasonYear },
      ].slice(-15),
    };
  });
}

export interface LeagueDayResult {
  snapshot: LeagueSnapshot;
  results: Record<string, GameSimulationResult>;
  /** False when there was nothing left to simulate (champion already crowned) */
  simulated: boolean;
}

/**
 * Advances the league by exactly one game day, whatever phase it is in:
 * - regular season: plays that day's slate (CPU roster AI runs every 10th day)
 *   and opens the playoffs the moment the last regular-season game is played
 * - playoffs: plays one game in every live series
 * - finished / offseason: no-op until the GM starts the next season
 */
export function simulateLeagueDay(
  snapshot: LeagueSnapshot,
  advanceTimestamp = true
): LeagueDayResult {
  const current = maybeStartPlayoffs(snapshot);
  const phase = getSeasonPhase(current);

  if (phase === 'finished' || phase === 'offseason' || (phase === 'playoffs' && !current.playoffs)) {
    return { snapshot: current, results: {}, simulated: false };
  }

  if (phase === 'playoffs' && current.playoffs) {
    const out = simulatePlayoffDay(
      current.league,
      current.teams,
      current.players,
      current.playoffs,
      advanceTimestamp
    );

    // Count games missed by players who were already injured for today's playoff games
    // (each team plays at most one playoff game per day)
    const playoffDay = current.league.currentGameDay;
    const playedTeamIds = new Set(
      out.playoffs.series
        .flatMap((s) => s.games)
        .filter((g) => g.gameDay === playoffDay)
        .flatMap((g) => [g.homeTeamId, g.awayTeamId])
    );
    const newInjuryIds = new Set((out.injuries ?? []).map((e) => e.playerId));
    const withInjuries = applyInjuryEvents(
      current.players,
      out.injuries,
      current.league.seasonYear
    );
    const counted = withInjuries.map((p) => {
      if (!p.teamId || !playedTeamIds.has(p.teamId) || newInjuryIds.has(p.id)) return p;
      if (!p.injury || p.injury.daysRemaining <= 0) return p;
      return { ...p, gamesMissed: (p.gamesMissed ?? 0) + 1 };
    });

    // Carry playoff fatigue forward; everyone else recovers for the day
    const fatigueByPlayer = new Map<string, number>();
    for (const res of Object.values(out.results)) {
      for (const bs of Object.values(res.boxScores)) {
        fatigueByPlayer.set(bs.playerId, bs.fatigueEnd);
      }
    }
    const withFatigue = counted.map((p) => {
      const f = fatigueByPlayer.get(p.id);
      if (f !== undefined) return { ...p, fatigue: f };
      if (p.teamId && playedTeamIds.has(p.teamId)) return p;
      return {
        ...p,
        fatigue: Math.max(0, (p.fatigue ?? 0) - FATIGUE_RECOVERY_PER_REST_DAY),
      };
    });

    const playoffNews = newsFromResults(
      out.results,
      nameMapOf(current.players),
      current.league.seasonYear,
      playoffDay
    );

    // CPU playoff teams fill injury holes from the free-agent pool (no trades/waivers).
    let nextTeams = current.teams;
    let nextPlayers = withFatigue;
    if (!out.playoffs.championId) {
      // Teams still playing: everyone in a live series this round, plus the
      // winners of decided series (they advance). A Play-In loser who wins
      // Game C stays alive because Game C is in the current round.
      const alive = new Set<string>();
      const currentRound = out.playoffs.round;
      for (const s of out.playoffs.series) {
        if (s.round !== currentRound) continue;
        if (!s.winnerId) {
          alive.add(s.highSeedId);
          alive.add(s.lowSeedId);
        } else {
          alive.add(s.winnerId);
        }
      }
      const filled = signPlayoffInjuryReplacements(
        current.teams,
        withFatigue,
        current.league.salaryCap,
        current.userTeamId,
        alive
      );
      nextTeams = filled.teams;
      nextPlayers = filled.players;
      for (const text of filled.news) {
        playoffNews.push({
          text,
          seasonYear: current.league.seasonYear,
          gameDay: playoffDay,
        });
      }
    }

    return {
      snapshot: applyMoraleDay({
        ...current,
        league: out.league,
        teams: nextTeams,
        players: recoverInjuriesOneDay(nextPlayers),
        playoffs: out.playoffs,
        news: prependNews(current, playoffNews),
        lastSyncedAt: new Date().toISOString(),
      }),
      results: out.results,
      simulated: true,
    };
  }

  // Waiver wire runs before the day's games (no transactions during playoffs)
  const waiverResult = processWaiversDay(current);
  const pre = waiverResult.snapshot;
  const waiverNews: LeagueNewsItem[] = waiverResult.news.map((text) => ({
    text,
    seasonYear: pre.league.seasonYear,
    gameDay: pre.league.currentGameDay,
  }));

  const sim = simulateCurrentGameDay(
    pre.league,
    pre.teams,
    pre.players,
    pre.schedule,
    advanceTimestamp
  );

  let nextTeams = sim.teams;
  let nextPlayers = sim.players;
  let nextFuturePicks = pre.futurePicks ?? [];
  let nextOffer = pre.pendingTradeOffer ?? null;
  const cpuNews: LeagueNewsItem[] = [];

  // Trade deadline: CPU activity spikes on the day, then the window closes
  // for everyone until the next season.
  const deadlineDay = tradeDeadlineDay(pre.schedule);
  const dayJustPlayed = current.league.currentGameDay;
  const isDeadlineDay = dayJustPlayed === deadlineDay;
  const deadlinePassed = isPastTradeDeadline(pre.league, pre.schedule);
  if (isDeadlineDay) {
    cpuNews.push({
      text: `🔔 TRADE DEADLINE (Day ${deadlineDay}): CPU teams are making their final moves — roster spots freeze after today`,
      seasonYear: current.league.seasonYear,
      gameDay: dayJustPlayed,
    });
  } else if (dayJustPlayed === deadlineDay + 1) {
    cpuNews.push({
      text: 'The trade deadline has passed — rosters are set for the stretch run',
      seasonYear: current.league.seasonYear,
      gameDay: dayJustPlayed,
    });
  }

  // Roster management stays on its 10-day cadence; trades/offers only run
  // while the window is open, with a deadline-day spike.
  const cpuCycleDay = sim.league.currentGameDay % 10 === 0;
  const deadlineTradeDay = isDeadlineDay && !deadlinePassed;
  if (cpuCycleDay || deadlineTradeDay) {
    const ai = runCpuRosterManagement(
      nextTeams,
      nextPlayers,
      sim.league.salaryCap,
      current.userTeamId
    );
    nextTeams = ai.teams;
    nextPlayers = ai.players;

    // CPU teams make deals with each other (more on deadline day, none after it)
    if (!deadlinePassed) {
      const deals = runCpuTrades(
        nextTeams,
        nextPlayers,
        nextFuturePicks,
        current.userTeamId,
        current.league.seasonYear,
        deadlineTradeDay ? 5 : 2,
        sim.league.salaryCap
      );
      nextTeams = deals.teams;
      nextPlayers = deals.players;
      nextFuturePicks = deals.futurePicks;
      for (const text of deals.trades) {
        cpuNews.push({
          text,
          seasonYear: current.league.seasonYear,
          gameDay: current.league.currentGameDay,
        });
      }
    }

    // Occasionally a CPU team proactively offers the user a trade
    const offerStale =
      !nextOffer ||
      current.league.currentGameDay - nextOffer.createdGameDay > 20;
    if (!deadlinePassed && offerStale && Math.random() < (deadlineTradeDay ? 0.7 : 0.4)) {
      const offer = generateCpuTradeOffer(
        nextTeams,
        nextPlayers,
        nextFuturePicks,
        current.userTeamId,
        current.league.seasonYear,
        current.league.currentGameDay,
        sim.league.salaryCap
      );
      if (offer) {
        nextOffer = offer;
        const cpuTeam = nextTeams.find((t) => t.id === offer.fromTeamId);
        cpuNews.push({
          text: `TRADE OFFER: ${cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A team'} wants to trade with you — check the Trade tab`,
          seasonYear: current.league.seasonYear,
          gameDay: current.league.currentGameDay,
        });
      }
    }
  }

  const rsNews = newsFromResults(
    sim.results,
    nameMapOf(nextPlayers),
    current.league.seasonYear,
    current.league.currentGameDay
  );

  let next = maybeStartPlayoffs({
    ...pre,
    league: sim.league,
    teams: nextTeams,
    players: recoverInjuriesOneDay(nextPlayers),
    schedule: sim.schedule,
    futurePicks: nextFuturePicks,
    pendingTradeOffer: nextOffer,
    news: prependNews(pre, [...waiverNews, ...cpuNews, ...rsNews]),
    lastSyncedAt: new Date().toISOString(),
  });

  // Daily morale drift, plus one small training block every 10th game day
  // (the same cadence as CPU roster management). Pure, no-ops when unchanged.
  next = applyMoraleDay(next);
  if (dayJustPlayed % 10 === 0) next = applyTrainingProgress(next);

  return { snapshot: next, results: sim.results, simulated: true };
}

/** Plays out whatever is left (regular season and/or playoffs) until a champion exists. */
export function autoCompletePlayoffs(snapshot: LeagueSnapshot): LeagueSnapshot {
  let current = snapshot;
  for (let i = 0; i < 400 && getSeasonPhase(current) !== 'finished'; i++) {
    const step = simulateLeagueDay(current, false);
    current = step.snapshot;
    if (!step.simulated) break;
  }
  return current;
}
