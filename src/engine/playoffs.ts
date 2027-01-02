import { GameInjuryEvent, GameSimulationResult, simulateGame } from './simulateGame';
import { playoffAdjustedRoster } from './playoffCoaching';
import { matchupStrategy, profileForRotation } from './teamStyle';
import { isTwoWayPlayer } from './twoWay';
import {
  forfeitWinScore,
  isRegularSeasonComplete,
  MIN_PLAYABLE_ROSTER,
} from './schedule';
import {
  LeagueSnapshot,
  LeagueState,
  Player,
  PlayoffGame,
  PlayoffSeries,
  PlayoffState,
  PlayoffStatLine,
  ScheduledGame,
  SeasonHistoryEntry,
  Team,
} from './types';

export const SERIES_WINS_NEEDED = 4;

/**
 * Two-way players are removed from playoff rosters, so a listed starter who is
 * no longer on the eligible roster must be replaced before tip-off. Keeps the
 * remaining starters and fills open slots with the best available rotation
 * players (minutes first, then overall).
 */
function playoffEligibleStarters(team: Team, roster: Player[]): Team {
  const onRoster = new Set(roster.map((p) => p.id));
  const kept = team.startingLineupIds.filter((id) => onRoster.has(id)).slice(0, 5);
  if (kept.length === 5) {
    return team.startingLineupIds.length === 5 && kept.every((id, i) => id === team.startingLineupIds[i])
      ? team
      : { ...team, startingLineupIds: kept };
  }
  const minutes = new Map(roster.map((p) => [p.id, p.rotationMinutes]));
  const added = roster
    .filter((p) => !kept.includes(p.id))
    .sort(
      (a, b) =>
        (minutes.get(b.id) ?? 0) - (minutes.get(a.id) ?? 0) ||
        b.ratings.overall - a.ratings.overall
    )
    .slice(0, 5 - kept.length)
    .map((p) => p.id);
  return { ...team, startingLineupIds: [...kept, ...added] };
}
const PLAYOFF_TEAMS_PER_CONFERENCE = 8;
/** Play-in tournament (seeds 7-10) needs this many teams per conference. */
const PLAY_IN_TEAMS_PER_CONFERENCE = 10;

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
  0: 'Play-In',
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

interface TiebreakDetail {
  conferenceWins: number;
  conferenceLosses: number;
  pointsFor: number;
  pointsAgainst: number;
}

/**
 * Regular-season tiebreak detail derived from played schedule games: conference
 * record, point differential and head-to-head wins. No-decision games (0-0 when
 * both teams are short) are skipped; forfeits count with their awarded scores.
 */
function buildTiebreakData(teams: Team[], schedule?: ScheduledGame[]) {
  const detail = new Map<string, TiebreakDetail>();
  const headToHead = new Map<string, Map<string, number>>();
  if (!schedule || schedule.length === 0) return { detail, headToHead };
  const conferenceById = new Map(teams.map((t) => [t.id, t.conference]));
  for (const game of schedule) {
    if (!game.played || game.homeScore === undefined || game.awayScore === undefined) continue;
    if (game.homeScore === game.awayScore) continue; // no-decision — no winner/point diff
    const homeWon = game.homeScore > game.awayScore;
    const winnerId = homeWon ? game.homeTeamId : game.awayTeamId;
    const loserId = homeWon ? game.awayTeamId : game.homeTeamId;
    for (const [teamId, pf, pa] of [
      [game.homeTeamId, game.homeScore, game.awayScore],
      [game.awayTeamId, game.awayScore, game.homeScore],
    ] as const) {
      const row =
        detail.get(teamId) ?? {
          conferenceWins: 0,
          conferenceLosses: 0,
          pointsFor: 0,
          pointsAgainst: 0,
        };
      row.pointsFor += pf;
      row.pointsAgainst += pa;
      detail.set(teamId, row);
    }
    const homeConf = conferenceById.get(game.homeTeamId);
    if (homeConf !== undefined && homeConf === conferenceById.get(game.awayTeamId)) {
      detail.get(winnerId)!.conferenceWins += 1;
      detail.get(loserId)!.conferenceLosses += 1;
    }
    const perWinner = headToHead.get(winnerId) ?? new Map<string, number>();
    perWinner.set(loserId, (perWinner.get(loserId) ?? 0) + 1);
    headToHead.set(winnerId, perWinner);
  }
  return { detail, headToHead };
}

/**
 * Sorts teams best-record-first. Tiebreakers: win% → wins → head-to-head →
 * conference record → point differential → team id. Pass `schedule` to enable
 * the tiebreakers (without it only record and id are used).
 */
export function sortStandings(teams: Team[], schedule?: ScheduledGame[]): Team[] {
  const { detail, headToHead } = buildTiebreakData(teams, schedule);
  const h2hPct = (a: Team, b: Team): number => {
    const aWins = headToHead.get(a.id)?.get(b.id) ?? 0;
    const bWins = headToHead.get(b.id)?.get(a.id) ?? 0;
    const meetings = aWins + bWins;
    return meetings > 0 ? aWins / meetings : 0.5;
  };
  const confPct = (t: Team): number => {
    const row = detail.get(t.id);
    if (!row) return 0;
    const games = row.conferenceWins + row.conferenceLosses;
    return games > 0 ? row.conferenceWins / games : 0;
  };
  const pointDiff = (t: Team): number => {
    const row = detail.get(t.id);
    return row ? row.pointsFor - row.pointsAgainst : 0;
  };
  return [...teams].sort(
    (a, b) =>
      winPct(b) - winPct(a) ||
      b.wins - a.wins ||
      h2hPct(b, a) - h2hPct(a, b) ||
      confPct(b) - confPct(a) ||
      pointDiff(b) - pointDiff(a) ||
      a.id.localeCompare(b.id)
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

/**
 * Builds the postseason. With 10+ teams per conference the top 6 seeds go
 * straight to Round 1 and seeds 7-10 play the Play-In: 7 vs 8 (winner is the
 * 7 seed) and 9 vs 10 (loser is out); the 7/8 loser then hosts the 9/10 winner
 * for the 8 seed. Smaller leagues use the old top-8 bracket directly.
 */
export function createPlayoffState(
  teams: Team[],
  seasonYear: number,
  schedule?: ScheduledGame[]
): PlayoffState {
  const east = sortStandings(teams.filter((t) => t.conference === 'East'), schedule);
  const west = sortStandings(teams.filter((t) => t.conference === 'West'), schedule);

  // Tiny custom leagues can't fill a bracket: best record takes the title
  if (east.length < PLAYOFF_TEAMS_PER_CONFERENCE || west.length < PLAYOFF_TEAMS_PER_CONFERENCE) {
    const best = sortStandings(teams, schedule)[0];
    return { seasonYear, round: 4, seeds: {}, series: [], championId: best?.id ?? null };
  }

  const seeds: Record<string, number> = {};
  const series: PlayoffSeries[] = [];
  const usePlayIn =
    east.length >= PLAY_IN_TEAMS_PER_CONFERENCE && west.length >= PLAY_IN_TEAMS_PER_CONFERENCE;
  const seededCount = usePlayIn ? PLAY_IN_TEAMS_PER_CONFERENCE : PLAYOFF_TEAMS_PER_CONFERENCE;

  for (const [conf, ranked] of [
    ['East', east],
    ['West', west],
  ] as const) {
    ranked.slice(0, seededCount).forEach((t, i) => {
      seeds[t.id] = i + 1;
    });
    if (usePlayIn) {
      // Game A: 7 hosts 8. Game B: 9 hosts 10.
      series.push(
        newSeries(`${conf[0]}-PI-A`, 0, conf, 0, ranked[6].id, ranked[7].id, seeds),
        newSeries(`${conf[0]}-PI-B`, 0, conf, 1, ranked[8].id, ranked[9].id, seeds)
      );
    } else {
      R1_MATCHUPS.forEach(([hi, lo], slot) => {
        series.push(
          newSeries(`${conf[0]}-R1-${slot + 1}`, 1, conf, slot, ranked[hi - 1].id, ranked[lo - 1].id, seeds)
        );
      });
    }
  }

  return { seasonYear, round: usePlayIn ? 0 : 1, seeds, series, championId: null };
}

/** Opens the playoffs as soon as the last regular-season game has been played. */
export function maybeStartPlayoffs(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.playoffs || snapshot.offseason) return snapshot;
  if (!isRegularSeasonComplete(snapshot.schedule)) return snapshot;
  return {
    ...snapshot,
    playoffs: createPlayoffState(snapshot.teams, snapshot.league.seasonYear, snapshot.schedule),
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
    // Play-In games are single elimination; playoff series are best-of-7.
    const winsNeeded = series.round === 0 ? 1 : SERIES_WINS_NEEDED;

    const gameNumber = series.games.length + 1;
    const homeId = homeTeamForGame(series, gameNumber);
    const awayId = homeId === series.highSeedId ? series.lowSeedId : series.highSeedId;
    const homeTeam = teamMap.get(homeId);
    const awayTeam = teamMap.get(awayId);

    // Corrupt data guard: the higher seed advances
    if (!homeTeam || !awayTeam) {
      return { ...series, highWins: winsNeeded, winnerId: series.highSeedId };
    }

    // Two-way players are not eligible to play in the playoffs; a team left
    // with fewer than 5 eligible players forfeits as usual.
    const homeRoster = (rosterByTeam.get(homeId) ?? []).filter((p) => !isTwoWayPlayer(p));
    const awayRoster = (rosterByTeam.get(awayId) ?? []).filter((p) => !isTwoWayPlayer(p));
    const gameId = `po-${playoffs.seasonYear}-${series.id}-g${gameNumber}`;

    let homeScore: number;
    let awayScore: number;
    let overtimes = 0;
    let forfeit = false;
    const stats = { ...series.playerStats };

    const playable = (p: Player) => !p.injury || p.injury.daysRemaining <= 0;
    const homeShort = homeRoster.filter(playable).length < MIN_PLAYABLE_ROSTER;
    const awayShort = awayRoster.filter(playable).length < MIN_PLAYABLE_ROSTER;
    if (homeShort || awayShort) {
      // A team that can't field a lineup forfeits (if both can't, the higher seed wins).
      // The awarded score scales with roster strength instead of a fixed 20-0.
      forfeit = true;
      const bothShort = homeShort && awayShort;
      const homeWins = bothShort ? homeId === series.highSeedId : awayShort;
      const winScore = bothShort
        ? 20
        : forfeitWinScore(
            homeWins ? homeRoster : awayRoster,
            homeWins ? awayRoster : homeRoster
          );
      homeScore = homeWins ? winScore : 0;
      awayScore = homeWins ? 0 : winScore;
    } else {
      // Coaches tighten the rotation for playoff games; a team trailing in
      // the series (or reeling from a blowout) leans on its top players even
      // harder. Adjusted copies keep the stored rotation untouched. CPU teams
      // also adapt their scheme to the series opponent.
      const homeAdjusted = playoffAdjustedRoster(homeId, homeRoster, series);
      const awayAdjusted = playoffAdjustedRoster(awayId, awayRoster, series);
      const homeProfile = profileForRotation(homeAdjusted);
      const awayProfile = profileForRotation(awayAdjusted);
      const cpuSeriesTeam = (
        team: Team,
        ownProfile: ReturnType<typeof profileForRotation>,
        opponentProfile: ReturnType<typeof profileForRotation>,
        opponent: Team
      ): Team =>
        !team.ownerUserId || Boolean(team.cpuAutopilot)
          ? {
              ...team,
              strategy: matchupStrategy(
                team.strategy,
                ownProfile,
                opponentProfile,
                opponent.strategy
              ),
            }
          : team;
      const homeSimTeam = cpuSeriesTeam(
        playoffEligibleStarters(homeTeam, homeAdjusted),
        homeProfile,
        awayProfile,
        awayTeam
      );
      const awaySimTeam = cpuSeriesTeam(
        playoffEligibleStarters(awayTeam, awayAdjusted),
        awayProfile,
        homeProfile,
        homeTeam
      );
      const sim = simulateGame(
        homeSimTeam,
        awaySimTeam,
        homeAdjusted,
        awayAdjusted,
        undefined,
        undefined,
        undefined,
        undefined,
        true
      );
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
      highWins >= winsNeeded
        ? series.highSeedId
        : lowWins >= winsNeeded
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
    if (playoffs.round === 0) {
      const confs = ['East', 'West'] as const;
      const findPi = (roundZero: PlayoffSeries[], conf: PlayoffSeries['conference'], suffix: string) =>
        roundZero.find((s) => s.id === `${conf[0]}-PI-${suffix}`);
      const needsGameC = confs.some(
        (conf) =>
          !findPi(currentRoundSeries, conf, 'C') &&
          Boolean(findPi(currentRoundSeries, conf, 'A')?.winnerId) &&
          Boolean(findPi(currentRoundSeries, conf, 'B')?.winnerId)
      );
      if (needsGameC) {
        // Game C: the 7/8 loser hosts the 9/10 winner; the winner takes the 8 seed.
        const cSeries: PlayoffSeries[] = [];
        for (const conf of confs) {
          if (findPi(currentRoundSeries, conf, 'C')) continue;
          const a = findPi(currentRoundSeries, conf, 'A');
          const b = findPi(currentRoundSeries, conf, 'B');
          if (!a?.winnerId || !b?.winnerId) continue;
          const aLoser = a.winnerId === a.highSeedId ? a.lowSeedId : a.highSeedId;
          cSeries.push(newSeries(`${conf[0]}-PI-C`, 0, conf, 2, aLoser, b.winnerId, playoffs.seeds));
        }
        next = { ...next, series: [...updatedSeries, ...cSeries] };
      } else {
        // Play-In complete: set seeds 7 and 8, then build the Round 1 bracket.
        const resolvedSeeds = { ...playoffs.seeds };
        const seedByConf: Record<'East' | 'West', Record<number, string>> = { East: {}, West: {} };
        for (const conf of confs) {
          const a = findPi(currentRoundSeries, conf, 'A');
          const b = findPi(currentRoundSeries, conf, 'B');
          const c = findPi(currentRoundSeries, conf, 'C');
          if (!a?.winnerId || !b?.winnerId || !c?.winnerId) continue;
          const loserOf = (s: PlayoffSeries) =>
            s.winnerId === s.highSeedId ? s.lowSeedId : s.highSeedId;
          for (const id of [loserOf(a), loserOf(b), loserOf(c)]) delete resolvedSeeds[id];
          resolvedSeeds[a.winnerId] = 7;
          resolvedSeeds[c.winnerId] = 8;
        }
        for (const [teamId, seed] of Object.entries(resolvedSeeds)) {
          const t = teams.find((x) => x.id === teamId);
          if (t && (t.conference === 'East' || t.conference === 'West')) {
            seedByConf[t.conference][seed] = teamId;
          }
        }
        const r1: PlayoffSeries[] = [];
        for (const conf of confs) {
          R1_MATCHUPS.forEach(([hi, lo], slot) => {
            const h = seedByConf[conf][hi];
            const l = seedByConf[conf][lo];
            if (h && l) {
              r1.push(newSeries(`${conf[0]}-R1-${slot + 1}`, 1, conf, slot, h, l, resolvedSeeds));
            }
          });
        }
        next = { ...next, seeds: resolvedSeeds, round: 1, series: [...updatedSeries, ...r1] };
      }
    } else if (playoffs.round === 4) {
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
  if (mine.length === 0) {
    // Seeds 1-6 sit out the Play-In (round 0), so they have no series yet.
    const seed = playoffs.seeds[teamId];
    if (playoffs.round === 0 && seed !== undefined && seed <= 6) {
      return { state: 'alive', label: `#${seed} seed - waiting on the Play-In` };
    }
    return { state: 'missed', label: 'Missed the playoffs' };
  }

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

/**
 * Provisional history entry written the moment the Finals end, so League →
 * History shows the champion right away. Season awards (MVP, ROY, DPOY,
 * All-NBA, All-Star) are filled in when beginOffseason replaces this entry
 * with the full summary.
 */
export function buildFinalsHistoryEntry(
  playoffs: PlayoffState,
  teams: Team[],
  userTeamId: string
): SeasonHistoryEntry | null {
  if (!playoffs.championId) return null;
  const champion = teams.find((t) => t.id === playoffs.championId);
  if (!champion) return null;
  const finals = playoffs.series.find((s) => s.round === 4 && s.winnerId);
  const runnerUpId = finals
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
  const userTeam = teams.find((t) => t.id === userTeamId) ?? teams[0];
  return {
    seasonYear: playoffs.seasonYear,
    championTeamId: champion.id,
    championName: `${champion.city} ${champion.name}`,
    runnerUpName: runnerUp ? `${runnerUp.city} ${runnerUp.name}` : 'N/A',
    finalsScore,
    mvpPlayerId: '',
    mvpName: '',
    mvpStatsLine: '',
    userRecord: userTeam ? `${userTeam.wins}-${userTeam.losses}` : '-',
    teamRecords: Object.fromEntries(teams.map((t) => [t.id, `${t.wins}-${t.losses}`])),
    teamPlayoffResults: Object.fromEntries(
      teams.map((t) => [t.id, describeSeasonResult(playoffs, t.id)])
    ),
    finalsMvpName: playoffs.finalsMvp?.name,
    finalsMvpStatsLine: playoffs.finalsMvp?.statsLine,
    userPlayoffResult: userTeam ? describeSeasonResult(playoffs, userTeam.id) : undefined,
  };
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
