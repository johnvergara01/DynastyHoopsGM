import { GameInjuryEvent, GameSimulationResult, simulateGame } from './simulateGame';
import { isRegularSeasonComplete, MIN_PLAYABLE_ROSTER } from './schedule';
import {
  LeagueSnapshot,
  LeagueState,
  Player,
  PlayoffGame,
  PlayoffSeries,
  PlayoffState,
  PlayoffStatLine,
  Team,
} from './types';

export const SERIES_WINS_NEEDED = 4;
const PLAYOFF_TEAMS_PER_CONFERENCE = 8;

/** Home-court pattern for the higher seed across games 1-7 (2-2-1-1-1) */
const HOME_PATTERN = [true, true, false, false, true, false, true];

/** Round-1 matchups by seed, in bracket order so winners feed round 2 correctly */
const R1_MATCHUPS: [number, number][] = [
  [1, 8],
  [4, 5],
  [3, 6],
  [2, 7],
];

const ROUND_NAMES: Record<number, string> = {
  1: 'First Round',
  2: 'Conference Semifinals',
  3: 'Conference Finals',
  4: 'Finals',
};

export const roundName = (round: number): string => ROUND_NAMES[round] ?? `Round ${round}`;

export type SeasonPhase = 'regular' | 'playoffs' | 'finished' | 'offseason';
export type PlayoffSimMode = 'day' | 'round' | 'end';

/**
 * regular  - regular season still in progress
 * playoffs - bracket is live
 * finished - a champion is crowned; waiting for the GM to begin the offseason
 * offseason - re-signing / draft / free agency before the next season
 */
export function getSeasonPhase(
  snapshot: Pick<LeagueSnapshot, 'playoffs' | 'offseason'>
): SeasonPhase {
  if (snapshot.offseason) return 'offseason';
  if (!snapshot.playoffs) return 'regular';
  return snapshot.playoffs.championId ? 'finished' : 'playoffs';
}

const winPct = (t: Team): number =>
  t.wins + t.losses > 0 ? t.wins / (t.wins + t.losses) : 0;

export function sortStandings(teams: Team[]): Team[] {
  return [...teams].sort(
    (a, b) => winPct(b) - winPct(a) || b.wins - a.wins || a.id.localeCompare(b.id)
  );
}

function newSeries(
  id: string,
  round: PlayoffSeries['round'],
  conference: PlayoffSeries['conference'],
  slot: number,
  highSeedId: string,
  lowSeedId: string,
  seeds: Record<string, number>
): PlayoffSeries {
  return {
    id,
    round,
    conference,
    slot,
    highSeedId,
    lowSeedId,
    highSeedNum: seeds[highSeedId],
    lowSeedNum: seeds[lowSeedId],
    highWins: 0,
    lowWins: 0,
    games: [],
    playerStats: {},
    winnerId: null,
  };
}

/** Builds the 16-team bracket (top 8 per conference, best-of-7 throughout). */
export function createPlayoffState(teams: Team[], seasonYear: number): PlayoffState {
  const east = sortStandings(teams.filter((t) => t.conference === 'East'));
  const west = sortStandings(teams.filter((t) => t.conference === 'West'));

  // Tiny custom leagues can't fill a bracket: best record takes the title
  if (east.length < PLAYOFF_TEAMS_PER_CONFERENCE || west.length < PLAYOFF_TEAMS_PER_CONFERENCE) {
    const best = sortStandings(teams)[0];
    return { seasonYear, round: 4, seeds: {}, series: [], championId: best?.id ?? null };
  }

  const seeds: Record<string, number> = {};
  const series: PlayoffSeries[] = [];

  for (const [conf, ranked] of [
    ['East', east],
    ['West', west],
  ] as const) {
    ranked.slice(0, PLAYOFF_TEAMS_PER_CONFERENCE).forEach((t, i) => {
      seeds[t.id] = i + 1;
    });
    R1_MATCHUPS.forEach(([hi, lo], slot) => {
      series.push(
        newSeries(`${conf[0]}-R1-${slot + 1}`, 1, conf, slot, ranked[hi - 1].id, ranked[lo - 1].id, seeds)
      );
    });
  }

  return { seasonYear, round: 1, seeds, series, championId: null };
}

/** Opens the playoffs as soon as the last regular-season game has been played. */
export function maybeStartPlayoffs(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.playoffs || snapshot.offseason) return snapshot;
  if (!isRegularSeasonComplete(snapshot.schedule)) return snapshot;
  return {
    ...snapshot,
    playoffs: createPlayoffState(snapshot.teams, snapshot.league.seasonYear),
  };
}

function buildNextRound(playoffs: PlayoffState, teams: Team[]): PlayoffSeries[] {
  const prevRound = playoffs.round;
  const nextRound = (prevRound + 1) as PlayoffSeries['round'];
  const prev = playoffs.series.filter((s) => s.round === prevRound);
  const out: PlayoffSeries[] = [];

  if (nextRound === 4) {
    const eastId = prev.find((s) => s.conference === 'East')?.winnerId;
    const westId = prev.find((s) => s.conference === 'West')?.winnerId;
    const east = teams.find((t) => t.id === eastId);
    const west = teams.find((t) => t.id === westId);
    if (east && west) {
      // Finals home court goes to the better regular-season record (East on ties)
      const [high, low] = winPct(east) >= winPct(west) ? [east, west] : [west, east];
      out.push(newSeries('F-R4-1', 4, 'Finals', 0, high.id, low.id, playoffs.seeds));
    }
    return out;
  }

  for (const conf of ['East', 'West'] as const) {
    const confPrev = prev
      .filter((s) => s.conference === conf)
      .sort((a, b) => a.slot - b.slot);
    for (let i = 0; i + 1 < confPrev.length; i += 2) {
      const a = confPrev[i].winnerId;
      const b = confPrev[i + 1].winnerId;
      if (!a || !b) continue;
      const [high, low] =
        (playoffs.seeds[a] ?? 99) <= (playoffs.seeds[b] ?? 99) ? [a, b] : [b, a];
      const slot = i / 2;
      out.push(newSeries(`${conf[0]}-R${nextRound}-${slot + 1}`, nextRound, conf, slot, high, low, playoffs.seeds));
    }
  }
  return out;
}

function addBoxToSeriesStats(
  stats: Record<string, PlayoffStatLine>,
  sim: GameSimulationResult
): void {
  for (const box of Object.values(sim.boxScores)) {
    if (box.minutes <= 0) continue;
    const prev = stats[box.playerId];
    const line: PlayoffStatLine = prev
      ? { ...prev }
      : {
          teamId: box.teamId,
          name: box.name,
          gp: 0,
          min: 0,
          pts: 0,
          reb: 0,
          ast: 0,
          stl: 0,
          blk: 0,
        };
    line.gp += 1;
    line.min += box.minutes;
    line.pts += box.points;
    line.reb += box.rebounds;
    line.ast += box.assists;
    line.stl += box.steals;
    line.blk += box.blocks;
    stats[box.playerId] = line;
  }
}

export function homeTeamForGame(series: PlayoffSeries, gameNumber: number): string {
  const highHome = HOME_PATTERN[(gameNumber - 1) % HOME_PATTERN.length];
  return highHome ? series.highSeedId : series.lowSeedId;
}

function pickFinalsMvp(
  series: PlayoffSeries,
  championId: string
): PlayoffState['finalsMvp'] | undefined {
  let bestId: string | null = null;
  let bestScore = -1;
  for (const [pid, l] of Object.entries(series.playerStats)) {
    if (l.teamId !== championId || l.gp === 0) continue;
    const score = (l.pts + l.reb * 0.7 + l.ast * 0.8 + (l.stl + l.blk) * 0.5) / l.gp;
    if (score > bestScore) {
      bestScore = score;
      bestId = pid;
    }
  }
  if (!bestId) return undefined;
  const l = series.playerStats[bestId];
  return {
    playerId: bestId,
    name: l.name,
    teamId: l.teamId,
    statsLine: `${(l.pts / l.gp).toFixed(1)} PPG / ${(l.reb / l.gp).toFixed(1)} RPG / ${(l.ast / l.gp).toFixed(1)} APG`,
  };
}

export interface PlayoffDayOutput {
  league: LeagueState;
  playoffs: PlayoffState;
  results: Record<string, GameSimulationResult>;
  /** Injuries suffered during today's playoff games (applied to players by the caller) */
  injuries: GameInjuryEvent[];
}

/**
 * Plays one game in every unfinished series of the current round. When the last
 * series of a round ends, the next round's matchups are created (they start the
 * following game day). Regular-season records and player season stats are untouched.
 */
export function simulatePlayoffDay(
  league: LeagueState,
  teams: Team[],
  players: Player[],
  playoffs: PlayoffState,
  advanceTimestamp = true
): PlayoffDayOutput {
  if (playoffs.championId) {
    return { league, playoffs, results: {}, injuries: [] };
  }

  const teamMap = new Map<string, Team>(teams.map((t) => [t.id, t]));
  const rosterByTeam = new Map<string, Player[]>();
  for (const p of players) {
    if (!p.teamId) continue;
    const list = rosterByTeam.get(p.teamId) ?? [];
    list.push(p);
    rosterByTeam.set(p.teamId, list);
  }

  const gameDay = league.currentGameDay;
  const results: Record<string, GameSimulationResult> = {};
  const allInjuries: GameInjuryEvent[] = [];

  const updatedSeries = playoffs.series.map((series): PlayoffSeries => {
    if (series.round !== playoffs.round || series.winnerId) return series;

    const gameNumber = series.games.length + 1;
    const homeId = homeTeamForGame(series, gameNumber);
    const awayId = homeId === series.highSeedId ? series.lowSeedId : series.highSeedId;
    const homeTeam = teamMap.get(homeId);
    const awayTeam = teamMap.get(awayId);

    // Corrupt data guard: the higher seed advances
    if (!homeTeam || !awayTeam) {
      return { ...series, highWins: SERIES_WINS_NEEDED, winnerId: series.highSeedId };
    }

    const homeRoster = rosterByTeam.get(homeId) ?? [];
    const awayRoster = rosterByTeam.get(awayId) ?? [];
    const gameId = `po-${playoffs.seasonYear}-${series.id}-g${gameNumber}`;

    let homeScore: number;
    let awayScore: number;
    let overtimes = 0;
    let forfeit = false;
    const stats = { ...series.playerStats };

    const homeShort = homeRoster.length < MIN_PLAYABLE_ROSTER;
    const awayShort = awayRoster.length < MIN_PLAYABLE_ROSTER;
    if (homeShort || awayShort) {
      // A team that can't field a lineup forfeits (if both can't, the higher seed wins)
      forfeit = true;
      const homeWins = homeShort && awayShort ? homeId === series.highSeedId : awayShort;
      homeScore = homeWins ? 20 : 0;
      awayScore = homeWins ? 0 : 20;
    } else {
      const sim = simulateGame(homeTeam, awayTeam, homeRoster, awayRoster);
      results[gameId] = sim;
      if (sim.injuries) allInjuries.push(...sim.injuries);
      homeScore = sim.homeScore;
      awayScore = sim.awayScore;
      overtimes = sim.overtimes ?? 0;
      addBoxToSeriesStats(stats, sim);
    }

    const gameWinnerId = homeScore > awayScore ? homeId : awayId;
    const game: PlayoffGame = {
      gameId,
      gameNumber,
      gameDay,
      homeTeamId: homeId,
      awayTeamId: awayId,
      homeScore,
      awayScore,
      overtimes: overtimes > 0 ? overtimes : undefined,
      forfeit: forfeit || undefined,
      winnerId: gameWinnerId,
    };

    const highWins = series.highWins + (gameWinnerId === series.highSeedId ? 1 : 0);
    const lowWins = series.lowWins + (gameWinnerId === series.lowSeedId ? 1 : 0);
    const winnerId =
      highWins >= SERIES_WINS_NEEDED
        ? series.highSeedId
        : lowWins >= SERIES_WINS_NEEDED
          ? series.lowSeedId
          : null;

    return {
      ...series,
      highWins,
      lowWins,
      games: [...series.games, game],
      playerStats: stats,
      winnerId,
    };
  });

  let next: PlayoffState = { ...playoffs, series: updatedSeries };

  const currentRoundSeries = updatedSeries.filter((s) => s.round === playoffs.round);
  const roundComplete =
    currentRoundSeries.length > 0 && currentRoundSeries.every((s) => s.winnerId);

  if (roundComplete) {
    if (playoffs.round === 4) {
      const finals = currentRoundSeries[0];
      next = {
        ...next,
        championId: finals.winnerId,
        finalsMvp: finals.winnerId ? pickFinalsMvp(finals, finals.winnerId) : undefined,
      };
    } else {
      const created = buildNextRound(next, teams);
      next = {
        ...next,
        round: (playoffs.round + 1) as PlayoffState['round'],
        series: [...updatedSeries, ...created],
      };
    }
  }

  return {
    league: {
      ...league,
      currentGameDay: league.currentGameDay + 1,
      nextSimTimestamp: advanceTimestamp
        ? new Date(Date.now() + league.simIntervalHours * 60 * 60 * 1000).toISOString()
        : league.nextSimTimestamp,
    },
    playoffs: next,
    results,
    injuries: allInjuries,
  };
}

// ---------------------------------------------------------------------------
// Presentation helpers (used by the Dashboard and Playoffs screens)
// ---------------------------------------------------------------------------

const abbrOf = (teams: Team[], id: string | null | undefined): string =>
  teams.find((t) => t.id === id)?.abbreviation ?? '???';

export function seriesStatusText(series: PlayoffSeries, teams: Team[]): string {
  const hi = abbrOf(teams, series.highSeedId);
  const lo = abbrOf(teams, series.lowSeedId);
  const hw = series.highWins;
  const lw = series.lowWins;
  if (series.winnerId) {
    const highWon = series.winnerId === series.highSeedId;
    return `${highWon ? hi : lo} wins ${highWon ? hw : lw}-${highWon ? lw : hw}`;
  }
  if (hw === lw) return hw === 0 ? 'Series starts' : `Series tied ${hw}-${lw}`;
  return hw > lw ? `${hi} leads ${hw}-${lw}` : `${lo} leads ${lw}-${hw}`;
}

export interface PlayoffSlateGame {
  seriesId: string;
  round: number;
  conference: PlayoffSeries['conference'];
  gameNumber: number;
  homeTeamId: string;
  awayTeamId: string;
  seriesText: string;
}

/** The games that will be played on the next playoff day. */
export function getPlayoffSlate(playoffs: PlayoffState, teams: Team[]): PlayoffSlateGame[] {
  if (playoffs.championId) return [];
  return playoffs.series
    .filter((s) => s.round === playoffs.round && !s.winnerId)
    .map((s) => {
      const gameNumber = s.games.length + 1;
      const homeTeamId = homeTeamForGame(s, gameNumber);
      return {
        seriesId: s.id,
        round: s.round,
        conference: s.conference,
        gameNumber,
        homeTeamId,
        awayTeamId: homeTeamId === s.highSeedId ? s.lowSeedId : s.highSeedId,
        seriesText: seriesStatusText(s, teams),
      };
    });
}

export function getPlayoffGamesOnDay(
  playoffs: PlayoffState,
  gameDay: number
): { series: PlayoffSeries; game: PlayoffGame }[] {
  const out: { series: PlayoffSeries; game: PlayoffGame }[] = [];
  for (const series of playoffs.series) {
    for (const game of series.games) {
      if (game.gameDay === gameDay) out.push({ series, game });
    }
  }
  return out;
}

export type PlayoffStatusState = 'not-started' | 'missed' | 'alive' | 'eliminated' | 'champion';

export interface PlayoffTeamStatus {
  state: PlayoffStatusState;
  label: string;
}

export function getTeamPlayoffStatus(
  playoffs: PlayoffState | null | undefined,
  teamId: string,
  teams: Team[]
): PlayoffTeamStatus {
  if (!playoffs) return { state: 'not-started', label: '' };
  if (playoffs.championId === teamId) {
    return { state: 'champion', label: 'League Champions' };
  }

  const mine = playoffs.series
    .filter((s) => s.highSeedId === teamId || s.lowSeedId === teamId)
    .sort((a, b) => a.round - b.round);
  if (mine.length === 0) return { state: 'missed', label: 'Missed the playoffs' };

  const last = mine[mine.length - 1];
  if (last.winnerId === teamId) {
    return { state: 'alive', label: `Won the ${roundName(last.round)} - waiting on the next round` };
  }
  if (last.winnerId) {
    return {
      state: 'eliminated',
      label: last.round === 4 ? 'Lost in the Finals' : `Eliminated in the ${roundName(last.round)}`,
    };
  }

  const isHigh = last.highSeedId === teamId;
  const mw = isHigh ? last.highWins : last.lowWins;
  const ow = isHigh ? last.lowWins : last.highWins;
  const opp = abbrOf(teams, isHigh ? last.lowSeedId : last.highSeedId);
  const lead =
    mw === ow ? (mw === 0 ? 'series starts' : `tied ${mw}-${ow}`) : mw > ow ? `up ${mw}-${ow}` : `down ${mw}-${ow}`;
  return { state: 'alive', label: `${roundName(last.round)} vs ${opp} - ${lead}` };
}

/** Short end-of-season description for the history log. */
export function describeSeasonResult(
  playoffs: PlayoffState | null | undefined,
  teamId: string
): string {
  if (!playoffs) return 'Missed the playoffs';
  if (playoffs.championId === teamId) return 'Champions';
  const mine = playoffs.series
    .filter((s) => s.highSeedId === teamId || s.lowSeedId === teamId)
    .sort((a, b) => a.round - b.round);
  if (mine.length === 0) return 'Missed the playoffs';
  const last = mine[mine.length - 1];
  return `Lost in the ${roundName(last.round)}`;
}

export type PlayoffLeaderStat = 'PPG' | 'RPG' | 'APG';

export interface PlayoffLeader {
  playerId: string;
  name: string;
  teamId: string;
  gp: number;
  value: number;
}

export function getPlayoffLeaders(
  playoffs: PlayoffState,
  stat: PlayoffLeaderStat,
  limit = 15
): PlayoffLeader[] {
  const totals = new Map<string, PlayoffStatLine>();
  for (const s of playoffs.series) {
    for (const [pid, l] of Object.entries(s.playerStats)) {
      const t = totals.get(pid);
      if (!t) {
        totals.set(pid, { ...l });
      } else {
        t.gp += l.gp;
        t.min += l.min;
        t.pts += l.pts;
        t.reb += l.reb;
        t.ast += l.ast;
        t.stl += l.stl;
        t.blk += l.blk;
      }
    }
  }
  const pick = (l: PlayoffStatLine): number =>
    stat === 'PPG' ? l.pts : stat === 'RPG' ? l.reb : l.ast;
  return Array.from(totals.entries())
    .filter(([, l]) => l.gp > 0)
    .map(([playerId, l]) => ({
      playerId,
      name: l.name,
      teamId: l.teamId,
      gp: l.gp,
      value: pick(l) / l.gp,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}
