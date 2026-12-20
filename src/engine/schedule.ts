import { GameSimulationResult, simulateGame } from './simulateGame';
import { LeagueState, Player, ScheduledGame, Team } from './types';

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
    const reverseHome = Math.floor(cycle / singleRoundPairs.length) % 2 === 1;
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
        const homeTeamId = reverseHome ? pair.awayId : pair.homeId;
        const awayTeamId = reverseHome ? pair.homeId : pair.awayId;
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

    // A team that can't field a lineup forfeits. The game is still marked played so
    // the season can always finish. If both teams are short, it's a no-decision.
    const homeShort = homeRoster.length < MIN_PLAYABLE_ROSTER;
    const awayShort = awayRoster.length < MIN_PLAYABLE_ROSTER;
    if (homeShort || awayShort) {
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

    const sim = simulateGame(homeTeam, awayTeam, homeRoster, awayRoster);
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
    }

    // Count games missed by players already injured before this game
    // (injuries applied below happen after this game's lineup was set)
    for (const p of [...homeRoster, ...awayRoster]) {
      if (p.injury && p.injury.daysRemaining > 0) {
        p.gamesMissed = (p.gamesMissed ?? 0) + 1;
      }
    }

    if (sim.injuries) {
      for (const inj of sim.injuries) {
        const player = playerMap.get(inj.playerId);
        if (player) {
          player.injury = {
            description: inj.description,
            daysRemaining: inj.daysRemaining,
            seasonEnding: inj.seasonEnding,
          };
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
    if (p.teamId && playedTeamIds.has(p.teamId)) continue;
    p.fatigue = Math.max(0, (p.fatigue ?? 0) - FATIGUE_RECOVERY_PER_REST_DAY);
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
