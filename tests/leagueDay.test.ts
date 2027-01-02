/// <reference types="node" />
/**
 * Engine tests for the single day-advance entry point (`simulateLeagueDay`):
 *  - regular season: plays only that day's slate, advances the calendar, is pure
 *  - finished / offseason: no-op
 *  - the last regular-season game opens the playoffs
 *  - waivers run before the day's games; expired entries clear; user slot pauses claims
 *  - trade deadline: deadline news, day-after news, no CPU trades/offers after it
 *  - playoffs: injuries, gamesMissed, recovery, no waivers, CPU injury replacements
 *  - autoCompletePlayoffs reaches a champion
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { autoCompletePlayoffs, newsFromResults, simulateLeagueDay } from '../src/engine/leagueDay';
import { beginOffseason } from '../src/engine/offseason';
import type { GameSimulationResult, PlayerBoxScore } from '../src/engine/simulateGame';
import { createPlayoffState, getSeasonPhase } from '../src/engine/playoffs';
import { generateSeasonSchedule } from '../src/engine/schedule';
import type {
  LeagueSnapshot,
  PendingTradeOffer,
  Player,
  PlayoffSeries,
  Position,
  ScheduledGame,
  Team,
} from '../src/engine/types';
import {
  awardRaceCheckpoints,
  midseasonAwardRaceNews,
} from '../src/engine/awardRace';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom, zeroStats } from './helpers';

const CAP = 140_000_000;
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function leagueWithDay(snap: LeagueSnapshot, day: number): LeagueSnapshot {
  return { ...snap, league: { ...snap.league, currentGameDay: day, salaryCap: CAP } };
}

/** Four 8-man teams with a starting five. */
function fourTeamLeague(): { teams: Team[]; players: Player[] } {
  const teams = ['AA', 'BB', 'CC', 'DD'].map((id, i) =>
    makeTeam(id, { conference: i < 2 ? 'East' : 'West' })
  );
  const players: Player[] = [];
  for (const t of teams) {
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const p = makePlayer({
        id: `${t.id}-p${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 75,
        age: 26,
        salaryM: 5,
        years: 2,
        jersey: i + 1,
      });
      players.push(p);
      roster.push(p);
    }
    t.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
  }
  return { teams, players };
}

function waiverEntry(playerId: string, expiresGameDay: number) {
  return {
    playerId,
    formerTeamId: 'AA',
    waivedGameDay: 0,
    expiresGameDay,
  };
}

test('simulateLeagueDay: a recovered regular-season CPU player gets rotation minutes back', () => {
  const { teams, players } = fourTeamLeague();
  const schedule = generateSeasonSchedule(teams, 3, 2026);
  const day1 = schedule.find((g) => g.gameDay === 1);
  assert.ok(day1);
  const userTeamId = teams[0].id;
  const cpuTeamId =
    day1.homeTeamId === userTeamId ? day1.awayTeamId : day1.homeTeamId;
  assert.notEqual(cpuTeamId, userTeamId, 'day-1 game has a CPU team');
  const hurtId = `${cpuTeamId}-p1`;
  const withInjury = players.map((p) =>
    p.id === hurtId
      ? {
          ...p,
          injury: { description: 'Sore ankle', daysRemaining: 1, seasonEnding: false },
          injuryReturnGames: 0,
          rotationMinutes: 0,
          ratings: { ...p.ratings, overall: 95 },
        }
      : p
  );
  const shell = makeSnapshotShell(teams, withInjury, { schedule });
  const snap: LeagueSnapshot = { ...shell, userTeamId };

  const out = withSeededRandom(11, () => simulateLeagueDay(snap, false));
  assert.equal(out.simulated, true);
  const after = out.snapshot.players.find((p) => p.id === hurtId) as Player;
  assert.equal(after.injury, null, 'the one-day injury heals');
  assert.equal(after.injuryReturnGames, 2);
  assert.ok(after.rotationMinutes > 0, 'recovered CPU player gets rotation minutes back');
});

// ---------------------------------------------------------------------------
// Regular season day
// ---------------------------------------------------------------------------

test('simulateLeagueDay: a regular day plays only that day’s slate and advances the calendar', () => {
  const { teams, players } = fourTeamLeague();
  const schedule = generateSeasonSchedule(teams, 3, 2026);
  const base = makeSnapshotShell(teams, players, { schedule });
  assert.ok(schedule.length > 2);
  const before = JSON.stringify(base);

  const out = withSeededRandom(11, () => simulateLeagueDay(base, false));
  assert.equal(out.simulated, true);
  assert.equal(out.snapshot.league.currentGameDay, 2);
  assert.equal(
    out.snapshot.league.nextSimTimestamp,
    base.league.nextSimTimestamp,
    'advanceTimestamp=false keeps the timestamp'
  );
  assert.equal(out.snapshot.playoffs, undefined);

  const dueToday = schedule.filter((g) => g.gameDay === 1);
  assert.equal(dueToday.length, 1, 'four teams play one game per day');
  assert.deepEqual(Object.keys(out.results), dueToday.map((g) => g.id));

  // Only day-1 games are played; later-day games stay unplayed.
  const played = out.snapshot.schedule.filter((g) => g.played);
  assert.deepEqual(played.map((g) => g.id), dueToday.map((g) => g.id));
  for (const g of out.snapshot.schedule.filter((g) => g.gameDay > 1)) {
    assert.equal(g.played, false);
    assert.equal(g.homeScore, undefined);
  }

  // The day-1 game has a score and W/L totals move by one win and one loss.
  const game = played[0];
  assert.ok((game.homeScore ?? 0) + (game.awayScore ?? 0) > 0);
  assert.equal(out.snapshot.teams.reduce((sum, t) => sum + t.wins, 0), 1);
  assert.equal(out.snapshot.teams.reduce((sum, t) => sum + t.losses, 0), 1);

  // Player season stats were accumulated for players who played.
  const result = out.results[game.id];
  const playedBoxes = Object.values(result.boxScores).filter((b) => b.minutes > 0);
  const totalGamesPlayed = out.snapshot.players.reduce((s, p) => s + p.seasonStats.gamesPlayed, 0);
  assert.equal(totalGamesPlayed, playedBoxes.length);
  assert.ok(out.snapshot.players.some((p) => p.seasonStats.points > 0));

  // The input snapshot was not mutated.
  assert.equal(JSON.stringify(base), before);
  // advanceTimestamp=true (default) moves the timestamp forward.
  const stamped = withSeededRandom(11, () => simulateLeagueDay(base));
  assert.notEqual(stamped.snapshot.league.nextSimTimestamp, base.league.nextSimTimestamp);
});

test('simulateLeagueDay: no-op when the season is finished or in the offseason', () => {
  const { teams, players } = fourTeamLeague();
  const base = makeSnapshotShell(teams, players);

  // A league too small for the 16-team bracket crowns its best record immediately.
  const finished: LeagueSnapshot = { ...base, playoffs: createPlayoffState(teams, 2026) };
  assert.ok(finished.playoffs?.championId);
  assert.equal(getSeasonPhase(finished), 'finished');
  const out = simulateLeagueDay(finished);
  assert.equal(out.simulated, false);
  assert.deepEqual(out.results, {});
  assert.equal(out.snapshot.league.currentGameDay, finished.league.currentGameDay);
  assert.equal(out.snapshot.playoffs, finished.playoffs);

  const offseason: LeagueSnapshot = {
    ...base,
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  };
  assert.equal(getSeasonPhase(offseason), 'offseason');
  const offOut = simulateLeagueDay(offseason);
  assert.equal(offOut.simulated, false);
  assert.deepEqual(offOut.results, {});
  assert.equal(offOut.snapshot.league.currentGameDay, offseason.league.currentGameDay);
  assert.equal(offOut.snapshot, offseason);
});

/** 8 East + 8 West teams with a roster and starting five. */
function sixteenTeamLeague(rosterSize = 8): { teams: Team[]; players: Player[] } {
  const teams: Team[] = [];
  const players: Player[] = [];
  for (const conf of ['East', 'West'] as const) {
    for (let i = 1; i <= 8; i++) {
      const id = `${conf[0]}${i}`;
      const wins = conf === 'East' ? 64 - i * 6 : 60 - i * 6;
      const team = makeTeam(id, { conference: conf, wins, losses: 82 - wins, city: id, name: 'Club' });
      teams.push(team);
      const roster: Player[] = [];
      for (let j = 0; j < rosterSize; j++) {
        const p = makePlayer({
          id: `${id}-p${j + 1}`,
          teamId: id,
          pos: POSITIONS[j % POSITIONS.length],
          ovr: 76,
          age: 26,
          salaryM: 5,
          years: 2,
          jersey: j + 1,
        });
        players.push(p);
        roster.push(p);
      }
      team.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
    }
  }
  return { teams, players };
}

test('simulateLeagueDay: the last regular-season game opens the playoffs', () => {
  const { teams, players } = sixteenTeamLeague();
  const schedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'E1', awayTeamId: 'W1', played: false },
  ];
  const snap = makeSnapshotShell(teams, players, { schedule });
  assert.equal(getSeasonPhase(snap), 'regular');

  const out = withSeededRandom(5, () => simulateLeagueDay(snap, false));
  assert.ok(out.snapshot.playoffs, 'bracket was created after the final game');
  assert.equal(out.snapshot.playoffs.round, 1);
  assert.equal(out.snapshot.playoffs.series.length, 8);
  assert.equal(out.snapshot.playoffs.series.filter((s) => s.round === 0).length, 0);
  assert.equal(getSeasonPhase(out.snapshot), 'playoffs');
  assert.equal(out.snapshot.league.currentGameDay, 2);
});

// ---------------------------------------------------------------------------
// Waivers + trade deadline
// ---------------------------------------------------------------------------

test('simulateLeagueDay: waivers run before the day’s games; user priority pauses CPU claims', () => {
  const { teams, players: basePlayers } = fourTeamLeague();
  // Leave rotation room (160 of 240 minutes) so the claim gets its 8 minutes.
  const players = basePlayers.map((p) => ({ ...p, rotationMinutes: 20 }));
  // Day 8 is kept unplayed so the trade deadline (round(8 * 0.75) = 6) is well
  // after day 1 and no CPU activity runs on the day under test.
  const schedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'AA', awayTeamId: 'BB', played: false },
    { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'CC', awayTeamId: 'DD', played: false },
  ];
  const wvPlayer: Player = {
    ...makePlayer({ id: 'wv', teamId: null, ovr: 70, age: 26, salaryM: 0, years: 0 }),
    onWaivers: true,
    rotationMinutes: 0,
  };

  // User team is last in priority order: AA (worst-record tie, first in list) claims.
  const withWaiver: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], { schedule }),
    userTeamId: 'DD',
    waivers: [waiverEntry('wv', 3)],
  };
  const out = withSeededRandom(4, () => simulateLeagueDay(withWaiver, false));
  const claimed = out.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'AA');
  assert.equal(claimed.onWaivers, false);
  assert.deepEqual(out.snapshot.waivers, []);
  assert.ok(
    out.snapshot.news?.some((n) => /AA Club claims wv Tester off waivers/.test(n.text)),
    'waiver claim news'
  );
  // Ordering: AA plays on day 1, and the claimed player is already on AA's roster
  // when the game is simulated (waivers run before the day's games).
  assert.equal(out.snapshot.schedule.filter((g) => g.played).length, 1);
  const gameId = 'g-2026-1-1';
  const box = Object.values(out.results[gameId].boxScores).find((b) => b.playerId === 'wv');
  assert.ok(box, 'claimed player appears in the day-1 box score');
  assert.ok(box.minutes > 0);

  // User holds top priority (first in the 0-0 tie order): CPU teams behind the
  // user cannot claim, so the player stays on the wire.
  const userFirst: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], {
      schedule: [
        { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'BB', awayTeamId: 'CC', played: false },
        { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'AA', awayTeamId: 'DD', played: false },
      ],
    }),
    userTeamId: 'AA',
    waivers: [waiverEntry('wv', 3)],
  };
  const held = withSeededRandom(4, () => simulateLeagueDay(userFirst, false));
  const waiting = held.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(waiting);
  assert.equal(waiting.teamId, null);
  assert.equal(waiting.onWaivers, true);
  assert.equal(held.snapshot.waivers?.length, 1);
  assert.ok(
    !(held.snapshot.news ?? []).some((n) => /claims .* off waivers/.test(n.text)),
    'no CPU claim through the user slot'
  );

  // Expired entries clear to free agency on the day they expire.
  const expired: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], {
      schedule: [
        { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'BB', awayTeamId: 'CC', played: false },
        { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'AA', awayTeamId: 'DD', played: false },
      ],
    }),
    userTeamId: 'DD',
    waivers: [waiverEntry('wv', 1)],
  };
  const cleared = withSeededRandom(4, () => simulateLeagueDay(expired, false));
  const clearedPlayer = cleared.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(clearedPlayer);
  assert.equal(clearedPlayer.teamId, null);
  assert.equal(clearedPlayer.onWaivers, false);
  assert.deepEqual(cleared.snapshot.waivers, []);
  assert.ok(
    cleared.snapshot.news?.some((n) => n.text.includes('clears waivers and becomes a free agent'))
  );
});

test('newsFromResults: headline thresholds skip routine 30-point games', () => {
  const teams = [
    makeTeam('AA', { city: 'Metro', name: 'Dynamos', conference: 'East' }),
    makeTeam('BB', { city: 'Harbor', name: 'Comets', conference: 'East' }),
    makeTeam('CC', { city: 'Summit', name: 'Forge', conference: 'West' }),
    makeTeam('DD', { city: 'Alpine', name: 'Hawks', conference: 'West' }),
  ];
  const base = {
    position: 'SF',
    minutes: 35,
    points: 0,
    rebounds: 0,
    offensiveRebounds: 0,
    defensiveRebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fgMade: 0,
    fgAttempted: 0,
    threePtMade: 0,
    threePtAttempted: 0,
    ftMade: 0,
    ftAttempted: 0,
    fatigueEnd: 20,
  };
  const box = (
    playerId: string,
    teamId: string,
    name: string,
    stats: Partial<PlayerBoxScore>
  ): PlayerBoxScore => ({ ...base, playerId, teamId, name, ...stats });
  const results: Record<string, GameSimulationResult> = {
    g1: {
      homeTeamId: 'AA',
      awayTeamId: 'BB',
      homeScore: 118,
      awayScore: 110,
      possessions: 100,
      boxScores: {
        a: box('a', 'AA', 'Thirty Scorer', { points: 30 }),
        b: box('b', 'AA', 'Forty Buckets', { points: 44 }),
        c: box('c', 'BB', 'Triple Threat', { points: 12, rebounds: 11, assists: 10 }),
      },
      playByPlay: [],
      injuries: [{ playerId: 'a', description: 'Ankle sprain', daysRemaining: 7 }],
    },
    g2: {
      homeTeamId: 'CC',
      awayTeamId: 'DD',
      homeScore: 101,
      awayScore: 99,
      possessions: 100,
      overtimes: 1,
      boxScores: {
        d: box('d', 'CC', 'Quiet Night', { points: 18 }),
        e: box('e', 'DD', 'Steady Hand', { points: 16 }),
      },
      playByPlay: [],
    },
  };
  const names = new Map([
    ['a', 'Thirty Scorer'],
    ['b', 'Forty Buckets'],
    ['c', 'Triple Threat'],
    ['d', 'Quiet Night'],
    ['e', 'Steady Hand'],
  ]);
  const news = newsFromResults(results, names, 2026, 5, teams);
  const texts = news.map((n) => n.text);

  // A 30-point night is routine and does not make the wire.
  assert.ok(!texts.some((t) => t.includes('Thirty Scorer') && t.includes('30')), texts.join(' | '));
  assert.ok(!texts.some((t) => t.includes('drops 30')), texts.join(' | '));
  // 40+ points, a triple-double, and injury news do make it.
  const scoring = texts.find((t) => t.includes('Forty Buckets'));
  assert.ok(scoring && scoring.includes('44'), texts.join(' | '));
  const tripleDouble = texts.find((t) => t.includes('Triple Threat'));
  assert.ok(tripleDouble && /triple-double/i.test(tripleDouble), texts.join(' | '));
  const injury = texts.find((t) => t.includes('Ankle sprain'));
  assert.ok(injury && injury.includes('Thirty Scorer') && injury.includes('7d'), texts.join(' | '));
  // An overtime game with no standout performer gets a game headline.
  assert.ok(texts.some((t) => /outlast .* in OT classic/.test(t)), texts.join(' | '));
  assert.equal(news.every((n) => n.seasonYear === 2026 && n.gameDay === 5), true);
});

test('midseasonAwardRaceNews: MVP, ROY, DPOY, and All-Star race leaders with stat lines', () => {
  assert.deepEqual(awardRaceCheckpoints(82), [
    { day: 21, percent: 25 },
    { day: 41, percent: 50 },
    { day: 62, percent: 75 },
  ]);
  assert.deepEqual(awardRaceCheckpoints(1), []);

  const teams = [
    makeTeam('E1', { conference: 'East', wins: 15 }),
    makeTeam('E2', { conference: 'East', wins: 5 }),
    makeTeam('W1', { conference: 'West', wins: 12 }),
    makeTeam('W2', { conference: 'West', wins: 4 }),
  ];
  const line = (
    gamesPlayed: number,
    points: number,
    rebounds: number,
    assists: number,
    steals = 0,
    blocks = 0,
    turnovers = 0
  ) => ({ ...zeroStats(), gamesPlayed, points, rebounds, assists, steals, blocks, turnovers });
  const veteranCareer = line(100, 1000, 300, 200);
  const mvp: Player = {
    ...makePlayer({ id: 'mvp', teamId: 'E1', ovr: 95 }),
    seasonStats: line(20, 600, 160, 200),
    careerStats: veteranCareer,
  };
  const veteran: Player = {
    ...makePlayer({ id: 'vet', teamId: 'W1', ovr: 90 }),
    seasonStats: line(20, 560, 140, 120),
    careerStats: veteranCareer,
  };
  const rookie: Player = {
    ...makePlayer({ id: 'rook', teamId: 'W1', ovr: 80, pot: 90, yearsPro: 0 }),
    seasonStats: line(20, 400, 120, 100),
  };
  const defender: Player = {
    ...makePlayer({ id: 'dpoy', teamId: 'W2', ovr: 84 }),
    seasonStats: line(20, 200, 200, 40, 40, 60, 20),
    careerStats: veteranCareer,
  };
  const news = midseasonAwardRaceNews(teams, [mvp, veteran, rookie, defender], 2026, 21, 25);
  const texts = news.map((n) => n.text);
  assert.ok(
    texts.includes('MVP race at the 25% mark: mvp Tester (E1) leads with 30.0 PPG / 8.0 RPG / 10.0 APG'),
    texts.join(' | ')
  );
  assert.ok(
    texts.includes(
      'Rookie of the Year race at the 25% mark: rook Tester (W1) leads with 20.0 PPG / 6.0 RPG / 5.0 APG'
    ),
    texts.join(' | ')
  );
  assert.ok(
    texts.includes(
      'Defensive Player of the Year race at the 25% mark: dpoy Tester (W2) leads with 2.0 SPG / 3.0 BPG / 10.0 RPG'
    ),
    texts.join(' | ')
  );
  assert.ok(
    texts.includes(
      'All-Star race at the 25% mark: mvp Tester (E1) leads the East with 30.0 PPG / 8.0 RPG / 10.0 APG; vet Tester (W1) leads the West with 28.0 PPG / 7.0 RPG / 6.0 APG'
    ),
    texts.join(' | ')
  );
  assert.equal(news.every((n) => n.seasonYear === 2026 && n.gameDay === 21), true);
  assert.equal(midseasonAwardRaceNews(teams, [], 2026, 21, 25).length, 0);

  // Season 1 saves have no career history; a veteran without yearsPro is not a rookie.
  const vetNoHistory: Player = {
    ...makePlayer({ id: 'vnh', teamId: 'W2', ovr: 85, age: 29 }),
    seasonStats: line(20, 700, 100, 40),
  };
  const noRookieNews = midseasonAwardRaceNews(teams, [vetNoHistory, mvp, veteran], 2026, 21, 25);
  assert.ok(!noRookieNews.some((n) => n.text.includes('Rookie of the Year')));
});

test('simulateLeagueDay: award race news appears only at the 25% checkpoint day', () => {
  const { teams, players } = fourTeamLeague();
  // One player must be a rookie (yearsPro 0) for the ROY race line to exist.
  players[0] = { ...players[0], yearsPro: 0 };
  // lastDay 8 -> checkpoints on days 2 (25%), 4 (50%), and 6 (75%).
  const schedule: ScheduledGame[] = [1, 2, 3, 4, 5, 6, 8].map((day) => ({
    id: `g-2026-${day}-1`,
    gameDay: day,
    homeTeamId: day % 2 === 0 ? 'AA' : 'CC',
    awayTeamId: day % 2 === 0 ? 'BB' : 'DD',
    played: false,
  }));
  const snapAt = (day: number) =>
    leagueWithDay(
      makeSnapshotShell(teams, players, {
        schedule: schedule.map((g) => ({ ...g, played: g.gameDay < day })),
      }),
      day
    );

  const dayOne = withSeededRandom(7, () => simulateLeagueDay(snapAt(1), false));
  assert.ok(!(dayOne.snapshot.news ?? []).some((n) => n.text.includes('race at the 25% mark')));

  const dayTwo = withSeededRandom(7, () => simulateLeagueDay(snapAt(2), false));
  const texts = (dayTwo.snapshot.news ?? []).map((n) => n.text);
  for (const prefix of [
    'MVP race at the 25% mark: ',
    'Rookie of the Year race at the 25% mark: ',
    'Defensive Player of the Year race at the 25% mark: ',
    'All-Star race at the 25% mark: ',
  ]) {
    assert.ok(texts.some((t) => t.startsWith(prefix)), texts.join(' | '));
  }
  assert.ok(
    (dayTwo.snapshot.news ?? []).every((n) => n.text.includes('race at the') ? n.gameDay === 2 : true),
    'race news is stamped with the checkpoint day'
  );

  const dayThree = withSeededRandom(7, () => simulateLeagueDay(snapAt(3), false));
  assert.ok(!(dayThree.snapshot.news ?? []).some((n) => /race at the \d+% mark/.test(n.text)));
});

test('simulateLeagueDay: deadline-day and day-after news, and no CPU trades/offers after the deadline', () => {
  // --- Deterministic deadline news on a tiny league (last day 4 -> deadline day 3).
  const { teams, players } = fourTeamLeague();
  const deadlineSchedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'AA', awayTeamId: 'BB', played: true, homeScore: 100, awayScore: 90 },
    { id: 'g-2026-2-1', gameDay: 2, homeTeamId: 'CC', awayTeamId: 'DD', played: true, homeScore: 100, awayScore: 90 },
    { id: 'g-2026-3-1', gameDay: 3, homeTeamId: 'AA', awayTeamId: 'CC', played: false },
    { id: 'g-2026-4-1', gameDay: 4, homeTeamId: 'BB', awayTeamId: 'DD', played: false },
  ];
  const snapAt = (day: number) =>
    leagueWithDay(makeSnapshotShell(teams, players, { schedule: deadlineSchedule }), day);

  const before = withSeededRandom(2, () => simulateLeagueDay(snapAt(2), false));
  assert.ok(!(before.snapshot.news ?? []).some((n) => n.text.includes('TRADE DEADLINE')));
  assert.ok(!(before.snapshot.news ?? []).some((n) => n.text.includes('trade deadline has passed')));

  const onDeadline = withSeededRandom(2, () => simulateLeagueDay(snapAt(3), false));
  assert.ok(
    (onDeadline.snapshot.news ?? []).some((n) => n.text.includes('TRADE DEADLINE (Day 3)')),
    onDeadline.snapshot.news?.map((n) => n.text).join(' | ')
  );

  const afterDeadline = withSeededRandom(2, () => simulateLeagueDay(snapAt(4), false));
  const afterTexts = (afterDeadline.snapshot.news ?? []).map((n) => n.text);
  assert.ok(afterTexts.some((t) => t.includes('trade deadline has passed')), afterTexts.join(' | '));
  assert.ok(!afterTexts.some((t) => /^TRADE: |^TRADE OFFER/.test(t)));
  // The day-4 game was still played.
  assert.equal(afterDeadline.results['g-2026-4-1'] !== undefined, true);

  // --- Behavioral guard on a 30-team league: on deadline day the seeded CPU
  // activity produces trades and an offer; one day past the deadline (on a 10-day
  // CPU cycle day) the same seeds must not trade or replace the pending offer.
  const fixture = tradeFixture();
  const sentinel: PendingTradeOffer = {
    id: 'existing-offer',
    fromTeamId: fixture.teams[3].id,
    toTeamId: fixture.userTeamId,
    cpuPlayerIds: [],
    userPlayerIds: [],
    cpuPickIds: [],
    userPickIds: [],
    createdGameDay: -30,
  };
  const deadlineDayOut = withSeededRandom(5, () =>
    simulateLeagueDay(deadlineSnapshot(12, fixture), false)
  );
  const deadlineTexts = (deadlineDayOut.snapshot.news ?? []).map((n) => n.text);
  assert.ok(deadlineTexts.some((t) => t.includes('TRADE DEADLINE (Day 9)')), deadlineTexts.join(' | '));
  // The deadline increases trade attempts; valid deals are not guaranteed.
  assert.equal(deadlineDayOut.snapshot.league.currentGameDay, 10);

  // lastDay 10 -> deadline day 8; playing day 9 moves to day 10 (a CPU cycle day).
  const pastTrades = withSeededRandom(5, () =>
    simulateLeagueDay(deadlineSnapshot(10, fixture, sentinel), false)
  );
  const pastTexts = (pastTrades.snapshot.news ?? []).map((n) => n.text);
  assert.ok(pastTexts.some((t) => t.includes('trade deadline has passed')));
  assert.ok(!pastTexts.some((t) => /^TRADE: |^TRADE OFFER/.test(t)), pastTexts.join(' | '));
  assert.equal(pastTrades.snapshot.pendingTradeOffer?.id, 'existing-offer');
  assert.equal(pastTrades.snapshot.league.currentGameDay, 10);

  const offerDayOut = withSeededRandom(2, () =>
    simulateLeagueDay(deadlineSnapshot(12, fixture), false)
  );
  assert.ok(
    (offerDayOut.snapshot.news ?? []).some((n) => n.text.includes('TRADE DEADLINE')),
    'deadline day is processed even when no probabilistic offer is generated'
  );
  const pastOffer = withSeededRandom(2, () =>
    simulateLeagueDay(deadlineSnapshot(10, fixture, sentinel), false)
  );
  assert.ok(
    !(pastOffer.snapshot.news ?? []).some((n) => n.text.startsWith('TRADE OFFER')),
    'no CPU offer after the deadline'
  );
  assert.equal(pastOffer.snapshot.pendingTradeOffer?.id, 'existing-offer');
});

let cachedTradeFixture: {
  teams: Team[];
  players: Player[];
  picks: ReturnType<typeof generateFutureDraftPicks>;
  userTeamId: string;
} | null = null;

/** Generated 30-team league with managed CPU rosters (built once, seeded). */
function tradeFixture() {
  if (!cachedTradeFixture) {
    cachedTradeFixture = withSeededRandom(424242, () => {
      const gen = generateBellCurveLeague(30, 9, 24);
      const ai = runCpuRosterManagement(
        gen.teams.map((t) => ({ ...t, ownerUserId: null })),
        gen.players,
        CAP,
        '__none__'
      );
      return {
        teams: ai.teams,
        players: ai.players,
        picks: generateFutureDraftPicks(ai.teams, 2026),
        userTeamId: ai.teams[0].id,
      };
    });
  }
  return cachedTradeFixture;
}

function deadlineSnapshot(
  lastDay: number,
  fixture: ReturnType<typeof tradeFixture>,
  pending: PendingTradeOffer | null = null
): LeagueSnapshot {
  return {
    league: {
      id: 'deadline-test',
      name: 'Deadline Test',
      seasonYear: 2026,
      currentGameDay: 9,
      nextSimTimestamp: new Date(0).toISOString(),
      simIntervalHours: 24,
      salaryCap: CAP,
    },
    teams: fixture.teams,
    players: fixture.players,
    schedule: [
      { id: 'g-2026-9-1', gameDay: 9, homeTeamId: fixture.teams[1].id, awayTeamId: fixture.teams[2].id, played: false },
      {
        id: `g-2026-${lastDay}-2`,
        gameDay: lastDay,
        homeTeamId: fixture.teams[3].id,
        awayTeamId: fixture.teams[4].id,
        played: false,
      },
    ],
    futurePicks: fixture.picks,
    userTeamId: fixture.userTeamId,
    lastSyncedAt: new Date(0).toISOString(),
    history: [],
    pendingTradeOffer: pending,
  };
}

// ---------------------------------------------------------------------------
// Playoffs branch
// ---------------------------------------------------------------------------

/** 8 East + 8 West bracket teams (15-man rosters), plus a 9th East team outside the bracket. */
function playoffFixture() {
  const teams: Team[] = [];
  const players: Player[] = [];

  const addTeam = (
    id: string,
    conference: 'East' | 'West',
    wins: number,
    size: number,
    opts: { salaryM?: number; injuries?: Record<string, number> } = {}
  ) => {
    const team = makeTeam(id, { conference, wins, losses: 82 - wins, city: id, name: 'Club' });
    teams.push(team);
    const roster: Player[] = [];
    for (let i = 0; i < size; i++) {
      const pid = `${id}-p${i + 1}`;
      const days = opts.injuries?.[pid];
      const p = makePlayer({
        id: pid,
        teamId: id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 78 - (i % 5),
        age: 27,
        salaryM: opts.salaryM ?? 10,
        years: 2,
        jersey: i + 1,
        injury:
          days !== undefined
            ? { description: 'Sore ankle', daysRemaining: days, seasonEnding: false }
            : null,
      });
      // Legal rotation (sum 210) leaves room for an 8-minute injury signing.
      p.rotationMinutes = i < 5 ? 30 : i < 10 ? 12 : 0;
      players.push(p);
      roster.push(p);
    }
    team.startingLineupIds = roster
      .filter((p) => !p.injury)
      .slice(0, 5)
      .map((p) => p.id);
  };

  for (let i = 1; i <= 8; i++) {
    if (i === 1) {
      // User team: 14 players, one 3-day injury and one 1-day injury.
      addTeam('E1', 'East', 70 - i * 7, 14, { injuries: { 'E1-p1': 3, 'E1-p2': 1 } });
    } else if (i === 2) {
      // CPU team with room and two injured players: signs exactly one replacement.
      addTeam('E2', 'East', 70 - i * 7, 14, {
        salaryM: 2.1,
        injuries: { 'E2-p1': 5, 'E2-p2': 5 },
      });
    } else {
      addTeam(`E${i}`, 'East', 70 - i * 7, 15);
    }
  }
  // 9th East team: misses the 8-team bracket, so it is not alive in the playoffs.
  addTeam('E9', 'East', 2, 14, { injuries: { 'E9-p1': 5 } });
  for (let i = 1; i <= 8; i++) addTeam(`W${i}`, 'West', 64 - i * 6, 15);

  const faA = makePlayer({ id: 'fa-a', teamId: null, ovr: 72, age: 27, salaryM: 0, years: 0 });
  const faB = makePlayer({ id: 'fa-b', teamId: null, ovr: 70, age: 27, salaryM: 0, years: 0 });
  const wirePlayer: Player = {
    ...makePlayer({ id: 'po-wv', teamId: null, ovr: 71, age: 27, salaryM: 0, years: 0 }),
    onWaivers: true,
    rotationMinutes: 0,
  };
  return { teams, players: [...players, faA, faB, wirePlayer] };
}

test('simulateLeagueDay: a playoff day records games, injuries, gamesMissed and CPU injury replacements', () => {
  const { teams, players } = playoffFixture();
  const playoffs = createPlayoffState(teams, 2026);
  assert.equal(playoffs.round, 1);
  assert.equal(playoffs.series.length, 8);

  const shell = makeSnapshotShell(teams, players, {
    playoffs,
    waivers: [waiverEntry('po-wv', 102)],
  });
  const snap: LeagueSnapshot = {
    ...shell,
    userTeamId: 'E1',
    league: { ...shell.league, currentGameDay: 100 },
  };
  const playerBefore = (id: string) => snap.players.find((p) => p.id === id) as Player;

  const out = withSeededRandom(7, () => simulateLeagueDay(snap, false));
  assert.equal(out.simulated, true);
  assert.equal(out.snapshot.league.currentGameDay, 101);
  assert.equal(out.snapshot.league.nextSimTimestamp, snap.league.nextSimTimestamp);

  // Every live series played exactly game 1.
  const series = out.snapshot.playoffs?.series ?? [];
  const round1 = series.filter((s: PlayoffSeries) => s.round === 1);
  assert.equal(round1.length, 8);
  for (const s of round1) {
    assert.equal(s.games.length, 1, `${s.id} played game 1`);
    assert.ok(s.games[0].gameDay === 100);
  }
  assert.equal(Object.keys(out.results).length, 8);
  for (const id of Object.keys(out.results)) assert.match(id, /^po-2026-.*-g1$/);

  // Existing injuries: gamesMissed counts one game for players on teams that
  // played; the injury clock ticks one day (a 1-day injury clears).
  const e1p1 = out.snapshot.players.find((p) => p.id === 'E1-p1');
  assert.ok(e1p1);
  assert.equal(e1p1.gamesMissed, 1);
  assert.equal(e1p1.injury?.daysRemaining, 2);
  const e1p2 = out.snapshot.players.find((p) => p.id === 'E1-p2');
  assert.ok(e1p2);
  assert.equal(e1p2.gamesMissed, 1);
  assert.equal(e1p2.injury, null);

  // A team outside the bracket does not play: no gamesMissed, but the clock ticks.
  const e9p1 = out.snapshot.players.find((p) => p.id === 'E9-p1');
  assert.ok(e9p1);
  assert.equal(e9p1.gamesMissed ?? 0, 0);
  assert.equal(e9p1.injury?.daysRemaining, 4);

  // CPU injury replacement: E2 (alive, 14 players, injured) signs the best free
  // agent it can pay for; the second free agent stays unsigned.
  const faA = out.snapshot.players.find((p) => p.id === 'fa-a');
  const faB = out.snapshot.players.find((p) => p.id === 'fa-b');
  assert.ok(faA && faB);
  assert.equal(faA.teamId, 'E2');
  assert.equal(faA.rotationMinutes, 8);
  assert.equal(faA.contract.yearsRemaining, 1);
  assert.equal(faA.contract.annualSalary > 0, true);
  assert.equal(faB.teamId, null);
  assert.ok(
    (out.snapshot.news ?? []).some((n) => /^E2 signs fa-a Tester .* as a playoff injury replacement$/.test(n.text)),
    out.snapshot.news?.map((n) => n.text).join(' | ')
  );

  // The user team (E1, 14 players, injured) is never auto-filled.
  assert.equal(
    out.snapshot.players.filter((p) => p.teamId === 'E1').length,
    snap.players.filter((p) => p.teamId === 'E1').length
  );

  // Waivers do not run during the playoffs: the wire entry is untouched.
  const wire = out.snapshot.players.find((p) => p.id === 'po-wv');
  assert.ok(wire);
  assert.equal(wire.teamId, null);
  assert.equal(wire.onWaivers, true);
  assert.deepEqual(out.snapshot.waivers, [waiverEntry('po-wv', 102)]);

  // Input snapshot was not mutated.
  assert.equal(playerBefore('E1-p1').gamesMissed ?? 0, 0);
  assert.equal(playerBefore('fa-a').teamId, null);
});

test('autoCompletePlayoffs: plays out the bracket to a champion', () => {
  const { teams, players } = sixteenTeamLeague();
  const playoffs = createPlayoffState(teams, 2026);
  const shell = makeSnapshotShell(teams, players, { playoffs, schedule: [] });
  const snap = leagueWithDay(shell, 50);

  const final = withSeededRandom(21, () => autoCompletePlayoffs(snap));
  assert.equal(getSeasonPhase(final), 'finished');
  const championId = final.playoffs?.championId;
  assert.ok(championId, 'a champion was crowned');
  // Playoff news appears as it happens: series clinchers and the title.
  const playoffNews = (final.news ?? []).map((n) => n.text);
  assert.ok(
    playoffNews.some((t) => / in the First Round$/.test(t)),
    'a first-round series result appears in the news'
  );
  assert.ok(
    playoffNews.some((t) => / in the Finals$/.test(t)),
    'a Finals series result appears in the news'
  );
  assert.ok(
    playoffNews.some((t) => / win the 2026 championship!$/.test(t)),
    'the championship appears in the news as soon as it is won'
  );
  assert.ok(teams.some((t) => t.id === championId));
  assert.equal(final.playoffs?.round, 4);
  const finals = final.playoffs?.series.find((s) => s.round === 4);
  assert.ok(finals);
  assert.equal(finals.winnerId, championId);
  assert.ok(final.league.currentGameDay > 50);
  // No regular-season games were fabricated along the way.
  assert.deepEqual(final.schedule, []);

  // The Finals write a provisional history entry so League → History shows the
  // champion before the offseason begins.
  const provisional = (final.history ?? []).find((h) => h.seasonYear === 2026);
  assert.ok(provisional, 'champion history entry exists as soon as the Finals end');
  assert.equal(provisional.championTeamId, championId);
  const runnerUpId = finals.winnerId === finals.highSeedId ? finals.lowSeedId : finals.highSeedId;
  const runnerUp = teams.find((t) => t.id === runnerUpId);
  assert.equal(provisional.runnerUpName, runnerUp ? `${runnerUp.city} ${runnerUp.name}` : 'N/A');
  const expectedScore =
    finals.winnerId === finals.highSeedId
      ? `${finals.highWins}-${finals.lowWins}`
      : `${finals.lowWins}-${finals.highWins}`;
  assert.equal(provisional.finalsScore, expectedScore);
  assert.equal(provisional.finalsMvpName, final.playoffs?.finalsMvp?.name);
  assert.ok(provisional.userPlayoffResult);

  // beginOffseason replaces the provisional entry with the full awards record.
  const opened = withSeededRandom(22, () => beginOffseason(final));
  const entries = (opened.snapshot.history ?? []).filter((h) => h.seasonYear === 2026);
  assert.equal(entries.length, 1, 'no duplicate history entries');
  assert.equal(entries[0].championTeamId, championId);
  assert.ok(entries[0].mvpName.length > 0, 'full season awards fill the history entry');
});

test('simulateLeagueDay: a new injury keeps its full announced duration after the injury day', () => {
  const teams = [makeTeam('AA'), makeTeam('BB')];
  const players: Player[] = [];
  for (const t of teams) {
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const p = makePlayer({
        id: `${t.id}-p${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 72,
        age: 26,
        salaryM: 5,
        years: 2,
        durability: 1,
      });
      p.rotationMinutes = i < 5 ? 32 : 20;
      roster.push(p);
      players.push(p);
    }
    t.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
  }
  const schedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'AA', awayTeamId: 'BB', played: false },
    { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'AA', awayTeamId: 'BB', played: false },
  ];
  const base = makeSnapshotShell(teams, players, { schedule });
  let found = false;
  for (let seed = 1; seed <= 100 && !found; seed++) {
    const out = withSeededRandom(seed, () => simulateLeagueDay(base, false));
    const injuries = Object.values(out.results).flatMap((r) => r.injuries ?? []);
    for (const inj of injuries) {
      found = true;
      const after = out.snapshot.players.find((p) => p.id === inj.playerId);
      assert.ok(after);
      assert.equal(
        after.injury?.daysRemaining,
        inj.daysRemaining,
        'the injury day does not tick the new injury down'
      );
      const history = after.injuryHistory ?? [];
      assert.equal(history[history.length - 1]?.daysOut, inj.daysRemaining);
    }
  }
  assert.ok(found, 'the seeded fixture produced at least one injury');
});
