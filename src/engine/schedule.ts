import { GameSimulationResult, simulateGame } from './simulateGame';
import { matchupStrategy, profileForRotation } from './teamStyle';
import { LeagueState, Player, ScheduledGame, Team } from './types';

/** CPU-controlled teams adapt their game plan to the opponent; human teams do not. */
function cpuGameTeam(team: Team, ownProfile: ReturnType<typeof profileForRotation>, opponent: Team, opponentProfile: ReturnType<typeof profileForRotation>): Team {
  const cpuControlled = !team.ownerUserId || Boolean(team.cpuAutopilot);
  if (!cpuControlled) return team;
  return {
    ...team,
    strategy: matchupStrategy(team.strategy, ownProfile, opponentProfile, opponent.strategy),
  };
}

const topEightStrength = (roster: Player[]): number => {
  const top = roster
    .map((p) => p.ratings.overall)
    .sort((a, b) => b - a)
    .slice(0, 8);
  return top.length ? top.reduce((sum, v) => sum + v, 0) / top.length : 0;
};

/**
 * CPU load management for one game: rest older or tired players in easy games
 * and on back-to-backs, and limit minutes for players just back from injury.
 * Human teams keep their own settings. Returns per-game copies; stored
 * rotation minutes and lineups are never changed.
 */
function cpuRestPlan(
  team: Team,
  roster: Player[],
  opponent: Team,
  opponentRoster: Player[],
  schedule: ScheduledGame[],
  targetDay: number
): { team: Team; roster: Player[] } {
  const cpuControlled = !team.ownerUserId || Boolean(team.cpuAutopilot);
  const hasReturning = roster.some(
    (p) => (p.injuryReturnGames ?? 0) > 0 && p.rotationMinutes > 0 && !p.injury
  );
  // Human teams set their own rest plan, but the post-injury minutes ramp
  // applies to every team (as it already does in the playoffs).
  if (!cpuControlled && !hasReturning) return { team, roster };
  const playedYesterday =
    targetDay > 1 &&
    schedule.some(
      (g) =>
        g.gameDay === targetDay - 1 &&
        (g.homeTeamId === team.id || g.awayTeamId === team.id)
    );
  const oppGames = opponent.wins + opponent.losses;
  const oppWinPct = oppGames > 0 ? opponent.wins / oppGames : 0.5;
  const strengthGap = topEightStrength(roster) - topEightStrength(opponentRoster);
  const easyGame = (oppGames >= 10 && oppWinPct <= 0.4) || strengthGap >= 3;
  const healthy = roster.filter((p) => !p.injury || p.injury.daysRemaining <= 0);
  const resting = new Set<string>();
  if (cpuControlled && healthy.length >= 9) {
    for (const p of [...healthy].sort((a, b) => b.age - a.age || (b.fatigue ?? 0) - (a.fatigue ?? 0))) {
      if (resting.size >= 2 || healthy.length - resting.size <= 8) break;
      const fatigue = p.fatigue ?? 0;
      const needsRest =
        (p.age >= 33 && (playedYesterday || easyGame) && fatigue >= 8) ||
        (p.age >= 30 && playedYesterday && fatigue >= 25) ||
        (fatigue >= 60 && (playedYesterday || easyGame));
      if (needsRest) resting.add(p.id);
    }
  }
  if (resting.size === 0 && !healthy.some((p) => (p.injuryReturnGames ?? 0) > 0)) {
    return { team, roster };
  }
  const adjustedRoster = roster.map((p) => {
    if (resting.has(p.id)) return { ...p, rotationMinutes: 0 };
    if ((p.injuryReturnGames ?? 0) > 0 && p.rotationMinutes > 0) {
      return { ...p, rotationMinutes: Math.min(20, Math.round(p.rotationMinutes * 0.65)) };
    }
    return p;
  });
  const activeIds = new Set(adjustedRoster.filter((p) => !resting.has(p.id)).map((p) => p.id));
  const startingIds = (team.startingLineupIds ?? []).filter((id) => activeIds.has(id));
  if (startingIds.length < 5) {
    for (const p of [...adjustedRoster]
      .filter((p) => activeIds.has(p.id) && !startingIds.includes(p.id))
      .sort((a, b) => b.rotationMinutes - a.rotationMinutes || b.ratings.overall - a.ratings.overall)) {
      startingIds.push(p.id);
      if (startingIds.length >= 5) break;
    }
  }
  return { team: { ...team, startingLineupIds: startingIds }, roster: adjustedRoster };
}

/** A team needs at least this many players to field a lineup. */
export const MIN_PLAYABLE_ROSTER = 5;

/**
 * Score awarded to the team that can field a lineup when its opponent forfeits.
 * Scaled by roster strength (top-8 average OVR) instead of a fixed 20-0 so
 * point differential — a standings tiebreaker — reflects the matchup.
 */
export function forfeitWinScore(winnerRoster: Player[], loserRoster: Player[]): number {
  const strength = (roster: Player[]): number => {
    const top = roster
      .map((p) => p.ratings.overall)
      .sort((a, b) => b - a)
      .slice(0, 8);
    if (top.length === 0) return 70;
    return top.reduce((sum, v) => sum + v, 0) / top.length;
  };
  const diff = strength(winnerRoster) - strength(loserRoster);
  return Math.round(Math.max(10, Math.min(45, 20 + diff * 1.5)));
}

/** Fatigue recovered per game day without playing (~3 days to fully rest) */
export const FATIGUE_RECOVERY_PER_REST_DAY = 22;
/** Recovery between game days after playing. */
export const FATIGUE_RECOVERY_AFTER_GAME = 12;

export function isRegularSeasonComplete(schedule: ScheduledGame[]): boolean {
  return schedule.length > 0 && schedule.every((g) => g.played);
}

/** Trade deadline lands ~75% through the regular season (NBA-realistic). */
export const TRADE_DEADLINE_FRACTION = 0.75;

/** The game day the trade deadline falls on for this schedule. */
export function tradeDeadlineDay(schedule: ScheduledGame[]): number {
  const lastDay = schedule.reduce((m, g) => Math.max(m, g.gameDay), 0);
  return Math.max(1, Math.round(lastDay * TRADE_DEADLINE_FRACTION));
}

/** True once the deadline day has passed (trades closed until next season). */
export function isPastTradeDeadline(
  league: LeagueState,
  schedule: ScheduledGame[]
): boolean {
  return league.currentGameDay > tradeDeadlineDay(schedule);
}

interface PairSeries {
  a: string;
  b: string;
  games: number[];
  /** For a pair that meets an odd number of times: the team hosting the extra game. */
  extraHolder: string | null;
}

/**
 * Assigns home/away to an already-built schedule so that:
 *  - every team's home count is floor(gamesPerTeam / 2) or ceil(gamesPerTeam / 2)
 *  - every pair of teams splits its meetings as evenly as possible
 *    (2 meetings -> 1-1, 3 meetings -> 2-1, never all at one venue unless they meet once)
 * Deterministic: no randomness, no dependence on team strength.
 */
function orientHomeAway(schedule: ScheduledGame[], teamIds: string[], gamesPerTeam: number): void {
  if (schedule.length === 0) return;

  // Group games by unordered pair, keeping each pair's meetings in date order.
  const seriesByKey = new Map<string, PairSeries>();
  schedule.forEach((g, idx) => {
    const a = g.homeTeamId;
    const b = g.awayTeamId;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}|${hi}`;
    let series = seriesByKey.get(key);
    if (!series) {
      series = { a: lo, b: hi, games: [], extraHolder: null };
      seriesByKey.set(key, series);
    }
    series.games.push(idx);
  });

  // Even-meeting pairs are fixed at half home each. Odd-meeting pairs have one
  // extra home game that can go to either team; treat each as an orientable edge.
  const fixedHome = new Map<string, number>();
  teamIds.forEach((id) => fixedHome.set(id, 0));
  const oddSeries: PairSeries[] = [];
  for (const series of seriesByKey.values()) {
    const half = Math.floor(series.games.length / 2);
    fixedHome.set(series.a, (fixedHome.get(series.a) ?? 0) + half);
    fixedHome.set(series.b, (fixedHome.get(series.b) ?? 0) + half);
    if (series.games.length % 2 === 1) {
      series.extraHolder = series.a;
      oddSeries.push(series);
    }
  }

  const extra = new Map<string, number>();
  teamIds.forEach((id) => extra.set(id, 0));
  for (const s of oddSeries) {
    const holder = s.extraHolder as string;
    extra.set(holder, (extra.get(holder) ?? 0) + 1);
  }

  const maxHome = Math.ceil(gamesPerTeam / 2);
  const minHome = Math.floor(gamesPerTeam / 2);
  const low = new Map<string, number>();
  const high = new Map<string, number>();
  for (const id of teamIds) {
    low.set(id, Math.max(0, minHome - (fixedHome.get(id) ?? 0)));
    high.set(id, maxHome - (fixedHome.get(id) ?? 0));
  }

  const edgesByTeam = new Map<string, PairSeries[]>();
  for (const s of oddSeries) {
    for (const id of [s.a, s.b]) {
      const list = edgesByTeam.get(id) ?? [];
      list.push(s);
      edgesByTeam.set(id, list);
    }
  }

  // Flip an odd-meeting pair's extra home game from `from` to its opponent.
  const flip = (s: PairSeries, from: string) => {
    const to = s.a === from ? s.b : s.a;
    s.extraHolder = to;
    extra.set(from, (extra.get(from) ?? 0) - 1);
    extra.set(to, (extra.get(to) ?? 0) + 1);
  };

  // Move extra home games along a chain of odd-meeting pairs: each flip hands
  // one extra home game to the next team, keeping every intermediate team's
  // total unchanged. This is a breadth-first augmenting path.
  const augment = (sources: string[], targets: Set<string>): boolean => {
    if (sources.length === 0 || targets.size === 0) return false;
    const queue = [...sources];
    const seen = new Set(sources);
    const prev = new Map<string, { from: string; series: PairSeries }>();
    while (queue.length > 0) {
      const v = queue.shift() as string;
      for (const s of edgesByTeam.get(v) ?? []) {
        if (s.extraHolder !== v) continue;
        const w = s.a === v ? s.b : s.a;
        if (seen.has(w)) continue;
        seen.add(w);
        prev.set(w, { from: v, series: s });
        if (targets.has(w)) {
          let cur = w;
          while (prev.has(cur)) {
            const step = prev.get(cur)!;
            flip(step.series, step.from);
            cur = step.from;
          }
          return true;
        }
        queue.push(w);
      }
    }
    return false;
  };

  // Upper bounds: no team above ceil(gamesPerTeam / 2) home games.
  while (true) {
    const sources = teamIds.filter((id) => (extra.get(id) ?? 0) > (high.get(id) ?? 0));
    if (sources.length === 0) break;
    const targets = new Set(teamIds.filter((id) => (extra.get(id) ?? 0) < (high.get(id) ?? 0)));
    if (!augment(sources, targets)) break;
  }
  // Lower bounds: no team below floor(gamesPerTeam / 2) home games.
  while (true) {
    const targets = new Set(teamIds.filter((id) => (extra.get(id) ?? 0) < (low.get(id) ?? 0)));
    if (targets.size === 0) break;
    const sources = teamIds.filter((id) => (extra.get(id) ?? 0) > (low.get(id) ?? 0));
    if (sources.length === 0 || !augment(sources, targets)) break;
  }

  // Write the final orientations: alternate within each pair; for an odd-meeting
  // pair the extra holder hosts ceil(m/2) of the meetings.
  for (const series of seriesByKey.values()) {
    const m = series.games.length;
    const first = m % 2 === 1 ? (series.extraHolder ?? series.a) : series.a;
    const second = first === series.a ? series.b : series.a;
    series.games.forEach((idx, k) => {
      const homeTeamId = k % 2 === 0 ? first : second;
      const awayTeamId = homeTeamId === series.a ? series.b : series.a;
      schedule[idx] = { ...schedule[idx], homeTeamId, awayTeamId };
    });
  }
}

/**
 * Generates a balanced regular-season schedule using a circle-method round-robin
 * repeated until each team reaches `gamesPerTeam` (default 82) games.
 */
export function generateSeasonSchedule(
  teams: Team[],
  gamesPerTeam = 82,
  seasonYear = 0
): ScheduledGame[] {
  const n = teams.length;
  if (n < 2) return [];

  const teamIds = teams.map((t) => t.id);
  // If odd number of teams, add a BYE slot
  const ids = n % 2 === 0 ? [...teamIds] : [...teamIds, 'BYE'];
  const totalSlots = ids.length;
  const half = totalSlots / 2;

  // Build single round-robin rounds (totalSlots - 1 rounds)
  const singleRoundPairs: { homeId: string; awayId: string }[][] = [];
  const rotating = ids.slice(1);

  for (let round = 0; round < totalSlots - 1; round++) {
    const roundGames: { homeId: string; awayId: string }[] = [];
    const current = [ids[0], ...rotating];

    for (let i = 0; i < half; i++) {
      const t1 = current[i];
      const t2 = current[totalSlots - 1 - i];
      if (t1 === 'BYE' || t2 === 'BYE') continue;
      // Alternate home/away by round + index for balance
      const flip = (round + i) % 2 === 1;
      roundGames.push({
        homeId: flip ? t2 : t1,
        awayId: flip ? t1 : t2,
      });
    }

    singleRoundPairs.push(roundGames);
    const last = rotating.pop()!;
    rotating.unshift(last);
  }

  // Repeat rounds until every team hits gamesPerTeam, spreading each round across 2 game days
  // (7-8 games per day) so the calendar feels like a real pro basketball season.
  const gamesPlayedCount: Record<string, number> = {};
  teamIds.forEach((id) => {
    gamesPlayedCount[id] = 0;
  });

  const schedule: ScheduledGame[] = [];
  let gameDay = 1;
  let cycle = 0;
  let gameCounter = 1;

  const allTeamsReachedTarget = () =>
    teamIds.every((id) => gamesPlayedCount[id] >= gamesPerTeam);
  while (!allTeamsReachedTarget()) {
    const roundIdx = cycle % singleRoundPairs.length;
    const roundGames = singleRoundPairs[roundIdx];

    // Split round into two consecutive game days for realistic slate sizes
    const splitAt = Math.ceil(roundGames.length / 2);
    const slates = [roundGames.slice(0, splitAt), roundGames.slice(splitAt)];

    for (const slate of slates) {
      let addedToDay = false;
      for (const pair of slate) {
        if (
          gamesPlayedCount[pair.homeId] >= gamesPerTeam ||
          gamesPlayedCount[pair.awayId] >= gamesPerTeam
        ) {
          continue;
        }
        // Home/away is assigned by orientHomeAway after the full schedule is built.
        const homeTeamId = pair.homeId;
        const awayTeamId = pair.awayId;
        schedule.push({
          id: seasonYear > 0 ? `g-${seasonYear}-${gameDay}-${gameCounter++}` : `g-${gameDay}-${gameCounter++}`,
          gameDay,
          homeTeamId,
          awayTeamId,
          played: false,
        });
        gamesPlayedCount[homeTeamId]++;
        gamesPlayedCount[awayTeamId]++;
        addedToDay = true;
      }
      if (addedToDay) {
        gameDay++;
      }
    }

    cycle++;
    // Safety break if teams can't pair evenly anymore. Each cycle gives every team
    // (at most) one game, so the cap must comfortably exceed gamesPerTeam.
    if (cycle > gamesPerTeam * 2) break;
  }

  // Every team must reach the target: a silently short schedule would leave the
  // regular season incomplete forever (playoffs would never start).
  const short = teamIds.filter((id) => gamesPlayedCount[id] !== gamesPerTeam);
  if (short.length > 0) {
    throw new Error(
      `generateSeasonSchedule: incomplete schedule — ${short.length} team(s) did not reach ${gamesPerTeam} games (` +
        short
          .slice(0, 5)
          .map((id) => `${id}: ${gamesPlayedCount[id]}`)
          .join(', ') +
        (short.length > 5 ? ', …' : '') +
        '). Check team count and gamesPerTeam.'
    );
  }

  orientHomeAway(schedule, teamIds, gamesPerTeam);
  return schedule;
}

export interface DaySimOutput {
  league: LeagueState;
  teams: Team[];
  players: Player[];
  schedule: ScheduledGame[];
  results: Record<string, GameSimulationResult>;
}

/**
 * Simulates all unplayed games on `league.currentGameDay` (or a specified day),
 * updates team W/L records and player seasonStats, and advances `currentGameDay` by 1.
 */
export function simulateCurrentGameDay(
  league: LeagueState,
  teams: Team[],
  players: Player[],
  schedule: ScheduledGame[],
  advanceTimestamp = true
): DaySimOutput {
  const targetDay = league.currentGameDay;
  const teamMap = new Map<string, Team>(teams.map((t) => [t.id, { ...t }]));
  const playerMap = new Map<string, Player>(
    players.map((p) => [
      p.id,
      {
        ...p,
        seasonStats: { ...p.seasonStats },
      },
    ])
  );

  const rosterByTeam = new Map<string, Player[]>();
  for (const p of playerMap.values()) {
    if (!p.teamId) continue;
    const list = rosterByTeam.get(p.teamId) ?? [];
    list.push(p);
    rosterByTeam.set(p.teamId, list);
  }

  const results: Record<string, GameSimulationResult> = {};
  const playedTeamIds = new Set<string>();
  const updatedSchedule = schedule.map((game) => {
    if (game.gameDay !== targetDay || game.played) {
      return game;
    }

    const homeTeam = teamMap.get(game.homeTeamId);
    const awayTeam = teamMap.get(game.awayTeamId);
    if (!homeTeam || !awayTeam) return game;

    const homeRoster = rosterByTeam.get(homeTeam.id) ?? [];
    const awayRoster = rosterByTeam.get(awayTeam.id) ?? [];

    // Count one missed game for every player already injured for this game.
    const countGamesMissed = () => {
      for (const p of [...homeRoster, ...awayRoster]) {
        if (p.injury && p.injury.daysRemaining > 0) {
          p.gamesMissed = (p.gamesMissed ?? 0) + 1;
        }
      }
    };

    // A team that can't field a lineup forfeits. The game is still marked played so
    // the season can always finish. If both teams are short, it's a no-decision.
    const playable = (p: Player) => !p.injury || p.injury.daysRemaining <= 0;
    const homeShort = homeRoster.filter(playable).length < MIN_PLAYABLE_ROSTER;
    const awayShort = awayRoster.filter(playable).length < MIN_PLAYABLE_ROSTER;
    if (homeShort || awayShort) {
      countGamesMissed();
      if (homeShort && awayShort) {
        return { ...game, played: true, forfeit: true, homeScore: 0, awayScore: 0 };
      }
      const homeWins = awayShort;
      if (homeWins) {
        homeTeam.wins += 1;
        awayTeam.losses += 1;
      } else {
        awayTeam.wins += 1;
        homeTeam.losses += 1;
      }
      const winScore = forfeitWinScore(
        homeWins ? homeRoster : awayRoster,
        homeWins ? awayRoster : homeRoster
      );
      return {
        ...game,
        played: true,
        forfeit: true,
        homeScore: homeWins ? winScore : 0,
        awayScore: homeWins ? 0 : winScore,
      };
    }

    const homeAdjusted = cpuRestPlan(homeTeam, homeRoster, awayTeam, awayRoster, schedule, targetDay);
    const awayAdjusted = cpuRestPlan(awayTeam, awayRoster, homeTeam, homeRoster, schedule, targetDay);
    const homeProfile = profileForRotation(homeAdjusted.roster);
    const awayProfile = profileForRotation(awayAdjusted.roster);
    const homeGameTeam = cpuGameTeam(homeAdjusted.team, homeProfile, awayTeam, awayProfile);
    const awayGameTeam = cpuGameTeam(awayAdjusted.team, awayProfile, homeTeam, homeProfile);
    const sim = simulateGame(homeGameTeam, awayGameTeam, homeAdjusted.roster, awayAdjusted.roster);
    results[game.id] = sim;
    playedTeamIds.add(homeTeam.id);
    playedTeamIds.add(awayTeam.id);

    // Update team standings
    if (sim.homeScore > sim.awayScore) {
      homeTeam.wins += 1;
      awayTeam.losses += 1;
    } else {
      awayTeam.wins += 1;
      homeTeam.losses += 1;
    }

    // Accumulate player season stats
    for (const box of Object.values(sim.boxScores)) {
      const player = playerMap.get(box.playerId);
      if (!player) continue;
      if (box.minutes > 0) {
        player.seasonStats.gamesPlayed += 1;
      }
      player.seasonStats.minutes += box.minutes;
      player.seasonStats.points += box.points;
      player.seasonStats.rebounds += box.rebounds;
      player.seasonStats.assists += box.assists;
      player.seasonStats.steals += box.steals;
      player.seasonStats.blocks += box.blocks;
      player.seasonStats.turnovers += box.turnovers;
      player.seasonStats.fgMade += box.fgMade;
      player.seasonStats.fgAttempted += box.fgAttempted;
      player.seasonStats.threePtMade += box.threePtMade;
      player.seasonStats.threePtAttempted += box.threePtAttempted;
      player.seasonStats.ftMade += box.ftMade;
      player.seasonStats.ftAttempted += box.ftAttempted;
      // Carry in-game fatigue forward so rest days and back-to-backs matter
      player.fatigue = box.fatigueEnd ?? player.fatigue;
      if (box.minutes > 0 && (player.injuryReturnGames ?? 0) > 0) {
        player.injuryReturnGames = Math.max(0, (player.injuryReturnGames ?? 0) - 1);
      }
    }

    // Count games missed by players already injured before this game
    // (injuries applied below happen after this game's lineup was set)
    countGamesMissed();

    if (sim.injuries) {
      for (const inj of sim.injuries) {
        const player = playerMap.get(inj.playerId);
        if (player) {
          player.injury = {
            description: inj.description,
            daysRemaining: inj.daysRemaining,
            seasonEnding: inj.seasonEnding,
          };
          player.injuryReturnGames = 0;
          player.injuryHistory = [
            ...(player.injuryHistory ?? []),
            {
              description: inj.description,
              daysOut: inj.daysRemaining,
              seasonYear: league.seasonYear,
            },
          ].slice(-15);
        }
      }
    }

    return {
      ...game,
      played: true,
      homeScore: sim.homeScore,
      awayScore: sim.awayScore,
    };
  });

  // Players whose team didn't play today recover ~22 fatigue points
  for (const p of playerMap.values()) {
    const played = p.teamId && playedTeamIds.has(p.teamId);
    p.fatigue = Math.max(0, (p.fatigue ?? 0) -
      (played ? FATIGUE_RECOVERY_AFTER_GAME : FATIGUE_RECOVERY_PER_REST_DAY));
  }

  const nextSimTimestamp = advanceTimestamp
    ? new Date(Date.now() + league.simIntervalHours * 60 * 60 * 1000).toISOString()
    : league.nextSimTimestamp;

  return {
    league: {
      ...league,
      currentGameDay: league.currentGameDay + 1,
      nextSimTimestamp,
    },
    teams: Array.from(teamMap.values()),
    players: Array.from(playerMap.values()),
    schedule: updatedSchedule,
    results,
  };
}
