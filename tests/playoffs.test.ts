/// <reference types="node" />
/**
 * Engine tests for the postseason:
 *  - Play-In structure for 10+ teams per conference (7v8, 9v10, then 7/8 loser vs 9/10 winner)
 *  - Play-In resolution into the Round 1 bracket (seeds 1-8), status labels
 *  - smaller leagues skip the Play-In; tiny leagues crown the best record
 *  - full bracket to a champion, Finals MVP, season-result text
 *  - forfeits (one short team, both short)
 *  - standings tiebreakers (win% -> wins -> H2H -> conference -> point diff -> id)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPlayoffState,
  describeSeasonResult,
  getTeamPlayoffStatus,
  maybeStartPlayoffs,
  simulatePlayoffDay,
  sortStandings,
} from '../src/engine/playoffs';
import type {
  LeagueState,
  PlayoffState,
  Player,
  Position,
  ScheduledGame,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function makeLeague(gameDay = 1): LeagueState {
  return {
    id: 'test-league',
    name: 'Test League',
    seasonYear: 2026,
    currentGameDay: gameDay,
    nextSimTimestamp: new Date(0).toISOString(),
    simIntervalHours: 24,
    salaryCap: 140_000_000,
  };
}

/** Teams with strictly descending win totals inside each conference. */
function standingsTeams(eastCount: number, westCount: number): Team[] {
  const teams: Team[] = [];
  for (let i = 0; i < eastCount; i++) {
    const wins = Math.max(5, 65 - i * 6);
    teams.push(
      makeTeam(`E${i + 1}`, { conference: 'East', wins, losses: 82 - wins, city: `East${i + 1}` })
    );
  }
  for (let i = 0; i < westCount; i++) {
    const wins = Math.max(5, 65 - i * 6);
    teams.push(
      makeTeam(`W${i + 1}`, { conference: 'West', wins, losses: 82 - wins, city: `West${i + 1}` })
    );
  }
  return teams;
}

/** Gives every team a roster of `size` players and a starting five. */
function addRosters(teams: Team[], size = 8, ovr = 75): Player[] {
  const players: Player[] = [];
  for (const t of teams) {
    const roster: Player[] = [];
    for (let i = 0; i < size; i++) {
      const p = makePlayer({
        id: `${t.id}-p${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr,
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
  return players;
}

function seriesById(playoffs: PlayoffState, id: string) {
  const s = playoffs.series.find((x) => x.id === id);
  assert.ok(s, `missing series ${id}`);
  return s;
}

// ---------------------------------------------------------------------------
// Play-In structure
// ---------------------------------------------------------------------------

test('Play-In: 10+ teams per conference create 7v8 and 9v10 openers, seeds 1-10', () => {
  const teams = standingsTeams(11, 11);
  const playoffs = createPlayoffState(teams, 2026);

  assert.equal(playoffs.round, 0);
  assert.equal(playoffs.championId, null);

  // Seeds 1-10 per conference; the 11th team is unseeded.
  for (const conf of ['E', 'W']) {
    for (let seed = 1; seed <= 10; seed++) {
      assert.equal(playoffs.seeds[`${conf}${seed}`], seed, `${conf}${seed} seed`);
    }
    assert.equal(playoffs.seeds[`${conf}11`], undefined);
  }

  const round0 = playoffs.series.filter((s) => s.round === 0);
  assert.equal(round0.length, 4);
  assert.deepEqual(
    round0.map((s) => s.id).sort(),
    ['E-PI-A', 'E-PI-B', 'W-PI-A', 'W-PI-B']
  );

  for (const conf of ['E', 'W']) {
    const a = seriesById(playoffs, `${conf}-PI-A`);
    assert.equal(a.highSeedId, `${conf}7`);
    assert.equal(a.lowSeedId, `${conf}8`);
    assert.equal(a.highSeedNum, 7);
    assert.equal(a.lowSeedNum, 8);
    const b = seriesById(playoffs, `${conf}-PI-B`);
    assert.equal(b.highSeedId, `${conf}9`);
    assert.equal(b.lowSeedId, `${conf}10`);
    assert.equal(b.round, 0);
    assert.equal(a.winnerId, null);
  }
});

test('Play-In: openers feed Game C, then Round 1 is built from seeds 1-8', () => {
  const teams = standingsTeams(11, 11);
  const players = addRosters(teams, 8);
  const playoffs0 = createPlayoffState(teams, 2026);

  // --- Status labels while the Play-In is live (audit §89 regression).
  assert.deepEqual(getTeamPlayoffStatus(playoffs0, 'E1', teams), {
    state: 'alive',
    label: '#1 seed - waiting on the Play-In',
  });
  assert.deepEqual(getTeamPlayoffStatus(playoffs0, 'E6', teams), {
    state: 'alive',
    label: '#6 seed - waiting on the Play-In',
  });
  assert.equal(getTeamPlayoffStatus(playoffs0, 'E7', teams).label, 'Play-In vs E8 - series starts');
  assert.equal(getTeamPlayoffStatus(playoffs0, 'E8', teams).label, 'Play-In vs E7 - series starts');
  assert.deepEqual(getTeamPlayoffStatus(playoffs0, 'E11', teams), {
    state: 'missed',
    label: 'Missed the playoffs',
  });
  assert.equal(getTeamPlayoffStatus(playoffs0, 'W11', teams).state, 'missed');

  // --- Day 1: the four openers play (single elimination).
  const day1 = simulatePlayoffDay(makeLeague(1), teams, players, playoffs0);
  assert.equal(day1.league.currentGameDay, 2);
  assert.equal(day1.playoffs.round, 0);
  assert.equal(Object.keys(day1.results).length, 4);
  for (const id of ['E-PI-A', 'E-PI-B', 'W-PI-A', 'W-PI-B']) {
    const s = seriesById(day1.playoffs, id);
    assert.equal(s.games.length, 1, `${id} played once`);
    assert.ok(s.winnerId, `${id} has a winner`);
    assert.equal(s.winnerId === s.highSeedId ? s.highWins : s.lowWins, 1);
  }

  // Game C: the 7/8 loser hosts the 9/10 winner.
  for (const conf of ['E', 'W']) {
    const a = seriesById(day1.playoffs, `${conf}-PI-A`);
    const b = seriesById(day1.playoffs, `${conf}-PI-B`);
    const aLoser = a.winnerId === a.highSeedId ? a.lowSeedId : a.highSeedId;
    const c = seriesById(day1.playoffs, `${conf}-PI-C`);
    assert.equal(c.round, 0);
    assert.equal(c.highSeedId, aLoser);
    assert.equal(c.lowSeedId, b.winnerId);
    assert.equal(c.winnerId, null);
    assert.equal(c.games.length, 0);
  }
  assert.equal(day1.playoffs.series.length, 6);

  // --- Day 2: both Game Cs decide seeds 7 and 8; Round 1 is built.
  const day2 = simulatePlayoffDay(day1.league, teams, players, day1.playoffs);
  assert.equal(day2.playoffs.round, 1);
  assert.equal(Object.keys(day2.results).length, 2);
  for (const key of Object.keys(day2.results)) {
    assert.match(key, /-PI-C-g1$/);
  }

  const seeds = day2.playoffs.seeds;
  const seedOf = (conf: string, n: number) =>
    Object.entries(seeds).find(([id, seed]) => seed === n && id.startsWith(conf))?.[0];

  for (const conf of ['E', 'W']) {
    const a = seriesById(day2.playoffs, `${conf}-PI-A`);
    const b = seriesById(day2.playoffs, `${conf}-PI-B`);
    const c = seriesById(day2.playoffs, `${conf}-PI-C`);
    assert.ok(a.winnerId && b.winnerId && c.winnerId);
    const loserOf = (s: typeof a) =>
      s.winnerId === s.highSeedId ? s.lowSeedId : s.highSeedId;

    // Seeds 1-6 unchanged; 7 = A winner; 8 = C winner. The B loser and Game C
    // loser are out; the A loser is out unless it won Game C as the 8 seed.
    for (let n = 1; n <= 6; n++) assert.equal(seedOf(conf, n), `${conf}${n}`);
    assert.equal(seedOf(conf, 7), a.winnerId);
    assert.equal(seedOf(conf, 8), c.winnerId);
    if (loserOf(a) === c.winnerId) {
      assert.equal(seeds[loserOf(a)], 8);
    } else {
      assert.equal(seeds[loserOf(a)], undefined);
    }
    assert.equal(seeds[loserOf(b)], undefined);
    assert.equal(seeds[loserOf(c)], undefined);

    // Round 1 pairs by seed: 1v8, 4v5, 3v6, 2v7.
    const expectedPairs: [number, number][] = [
      [1, 8],
      [4, 5],
      [3, 6],
      [2, 7],
    ];
    expectedPairs.forEach(([hi, lo], slot) => {
      const s = seriesById(day2.playoffs, `${conf}-R1-${slot + 1}`);
      assert.equal(s.round, 1);
      assert.equal(s.highSeedId, seedOf(conf, hi), `${conf} R1-${slot + 1} high seed`);
      assert.equal(s.lowSeedId, seedOf(conf, lo), `${conf} R1-${slot + 1} low seed`);
      assert.equal(s.highSeedNum, hi);
      assert.equal(s.lowSeedNum, lo);
      assert.equal(s.winnerId, null);
    });
  }
  assert.equal(day2.playoffs.series.filter((s) => s.round === 1).length, 8);
  assert.equal(Object.keys(seeds).length, 16);
  // Team with seed 1 in each conference owns a Round 1 series.
  assert.equal(Object.values(seeds).filter((n) => n === 1).length, 2);

  // --- Status labels after the Play-In.
  const eastC = seriesById(day2.playoffs, 'E-PI-C');
  const seed8Abbr = teams.find((t) => t.id === seedOf('E', 8))?.abbreviation;
  assert.ok(seed8Abbr);
  assert.deepEqual(getTeamPlayoffStatus(day2.playoffs, 'E1', teams), {
    state: 'alive',
    label: `First Round vs ${seed8Abbr} - series starts`,
  });
  const cLoser =
    eastC.winnerId === eastC.highSeedId ? eastC.lowSeedId : eastC.highSeedId;
  assert.deepEqual(getTeamPlayoffStatus(day2.playoffs, cLoser, teams), {
    state: 'eliminated',
    label: 'Eliminated in the Play-In',
  });
  assert.equal(describeSeasonResult(day2.playoffs, cLoser), 'Lost in the Play-In');

  // --- Day 3: all eight Round 1 series play game 1.
  const day3 = simulatePlayoffDay(day2.league, teams, players, day2.playoffs);
  assert.equal(day3.playoffs.round, 1);
  assert.equal(Object.keys(day3.results).length, 8);
  for (const s of day3.playoffs.series.filter((x) => x.round === 1)) {
    assert.equal(s.games.length, 1);
    assert.equal(s.highWins + s.lowWins, 1);
  }
});

// ---------------------------------------------------------------------------
// League-size variants
// ---------------------------------------------------------------------------

test('smaller leagues skip the Play-In; tiny leagues crown the best record', () => {
  const teams = standingsTeams(8, 8);
  const playoffs = createPlayoffState(teams, 2026);
  assert.equal(playoffs.round, 1);
  assert.equal(playoffs.series.filter((s) => s.round === 0).length, 0);
  assert.equal(playoffs.series.length, 8);
  assert.equal(Object.keys(playoffs.seeds).length, 16);

  const e1 = seriesById(playoffs, 'E-R1-1');
  assert.equal(e1.highSeedId, 'E1');
  assert.equal(e1.lowSeedId, 'E8');
  const w4 = seriesById(playoffs, 'W-R1-4');
  assert.equal(w4.highSeedId, 'W2');
  assert.equal(w4.lowSeedId, 'W7');

  // A 4-team-per-conference league cannot fill a 16-team bracket: best record wins.
  const tinyTeams = standingsTeams(4, 4);
  const tiny = createPlayoffState(tinyTeams, 2026);
  assert.equal(tiny.round, 4);
  assert.equal(tiny.series.length, 0);
  assert.deepEqual(tiny.seeds, {});
  assert.equal(tiny.championId, 'E1');
});

test('maybeStartPlayoffs opens only when every regular-season game is played', () => {
  const teams = standingsTeams(8, 8);
  const players = addRosters(teams, 8);
  const played: ScheduledGame[] = [
    { id: 'g1', gameDay: 1, homeTeamId: 'E1', awayTeamId: 'E2', played: true, homeScore: 100, awayScore: 90 },
  ];
  const complete = makeSnapshotShell(teams, players, { schedule: played });
  const started = maybeStartPlayoffs(complete);
  assert.ok(started.playoffs);
  assert.equal(started.playoffs.round, 1);
  assert.equal(started.playoffs.series.length, 8);

  const pending: ScheduledGame[] = [
    ...played,
    { id: 'g2', gameDay: 2, homeTeamId: 'E3', awayTeamId: 'E4', played: false },
  ];
  const notReady = maybeStartPlayoffs(makeSnapshotShell(teams, players, { schedule: pending }));
  assert.equal(notReady.playoffs, undefined);

  // Never re-opens an existing bracket or an offseason.
  const bracket = started.playoffs as PlayoffState;
  const same = maybeStartPlayoffs({ ...started, playoffs: bracket });
  assert.equal(same.playoffs, bracket);
  const off = makeSnapshotShell(teams, players, {
    schedule: played,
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
  });
  assert.equal(maybeStartPlayoffs(off).playoffs, undefined);
});

// ---------------------------------------------------------------------------
// Full bracket
// ---------------------------------------------------------------------------

test('full playoffs: four rounds produce a champion, Finals MVP and result text', () => {
  const teams = standingsTeams(8, 8);
  const players = addRosters(teams, 8, 76);
  let playoffs = createPlayoffState(teams, 2026);
  let league = makeLeague(1);

  let guard = 0;
  while (!playoffs.championId && guard < 100) {
    const out = simulatePlayoffDay(league, teams, players, playoffs);
    league = out.league;
    playoffs = out.playoffs;
    guard += 1;
  }
  assert.ok(playoffs.championId, 'a champion was crowned within 100 playoff days');
  assert.equal(playoffs.round, 4);
  assert.equal(guard, league.currentGameDay - 1);

  // Bracket shape: 8 -> 4 -> 2 -> 1 series, and every later-round team won a series.
  const countByRound = (round: number) => playoffs.series.filter((s) => s.round === round).length;
  assert.deepEqual([countByRound(1), countByRound(2), countByRound(3), countByRound(4)], [8, 4, 2, 1]);
  for (const round of [2, 3, 4]) {
    const prevWinners = new Set(
      playoffs.series.filter((s) => s.round === round - 1).map((s) => s.winnerId)
    );
    for (const s of playoffs.series.filter((x) => x.round === round)) {
      assert.ok(prevWinners.has(s.highSeedId), `round ${round} high seed advanced`);
      assert.ok(prevWinners.has(s.lowSeedId), `round ${round} low seed advanced`);
    }
  }
  for (const round of [1, 2, 3, 4]) {
    for (const s of playoffs.series.filter((x) => x.round === round)) {
      assert.ok(s.winnerId, `round ${round} series ${s.id} has a winner`);
      const wins = s.winnerId === s.highSeedId ? s.highWins : s.lowWins;
      const losses = s.winnerId === s.highSeedId ? s.lowWins : s.highWins;
      assert.equal(wins, 4, `${s.id} won 4 games`);
      assert.ok(losses <= 3, `${s.id} lost at most 3 games`);
    }
  }

  const championId = playoffs.championId as string;
  const finals = seriesById(playoffs, 'F-R4-1');
  assert.equal(finals.winnerId, championId);
  const runnerUp = finals.winnerId === finals.highSeedId ? finals.lowSeedId : finals.highSeedId;

  assert.ok(playoffs.finalsMvp, 'Finals MVP picked');
  assert.equal(playoffs.finalsMvp.teamId, championId);
  assert.ok(playoffs.finalsMvp.name.length > 0);
  assert.match(playoffs.finalsMvp.statsLine, /^\d+\.\d PPG \/ \d+\.\d RPG \/ \d+\.\d APG$/);

  assert.deepEqual(getTeamPlayoffStatus(playoffs, championId, teams), {
    state: 'champion',
    label: 'League Champions',
  });
  assert.deepEqual(getTeamPlayoffStatus(playoffs, runnerUp, teams), {
    state: 'eliminated',
    label: 'Lost in the Finals',
  });
  const r1Loser = playoffs.series
    .filter((s) => s.round === 1)
    .map((s) => (s.winnerId === s.highSeedId ? s.lowSeedId : s.highSeedId))[0];
  assert.deepEqual(getTeamPlayoffStatus(playoffs, r1Loser, teams), {
    state: 'eliminated',
    label: 'Eliminated in the First Round',
  });
  assert.equal(describeSeasonResult(playoffs, championId), 'Champions');
  assert.equal(describeSeasonResult(playoffs, runnerUp), 'Lost in the Finals');
  assert.equal(describeSeasonResult(playoffs, r1Loser), 'Lost in the First Round');
});

// ---------------------------------------------------------------------------
// Forfeits
// ---------------------------------------------------------------------------

test('playoff forfeits: short roster loses with a strength-scaled score; double-short goes to the higher seed', () => {
  const teams = standingsTeams(8, 8);
  const players: Player[] = [];
  for (const t of teams) {
    const size = t.id === 'E8' ? 4 : t.id === 'W1' || t.id === 'W8' ? 4 : 8;
    const ovr = t.id === 'E1' ? 82 : t.id === 'E8' ? 70 : 76;
    const roster: Player[] = [];
    for (let i = 0; i < size; i++) {
      const p = makePlayer({
        id: `${t.id}-f${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr,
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
  const playoffs = createPlayoffState(teams, 2026);
  const out = simulatePlayoffDay(makeLeague(1), teams, players, playoffs);

  // E1 (full) vs E8 (4 players): E8 forfeits the game (the series is best-of-7,
  // so E1 leads 1-0, not yet won); E1 scores 20 + (82 - 70) * 1.5 = 38.
  const e1 = seriesById(out.playoffs, 'E-R1-1');
  assert.equal(e1.winnerId, null);
  assert.equal(e1.highWins, 1);
  assert.equal(e1.lowWins, 0);
  assert.equal(e1.games.length, 1);
  assert.equal(e1.games[0].forfeit, true);
  assert.equal(e1.games[0].winnerId, 'E1');
  assert.equal(e1.games[0].homeScore, 38);
  assert.equal(e1.games[0].awayScore, 0);
  assert.equal(out.results['po-2026-E-R1-1-g1'], undefined, 'no box score for a forfeit');

  // W1 vs W8: both short -> the higher seed (home team, W1) wins 20-0.
  const w1 = seriesById(out.playoffs, 'W-R1-1');
  assert.equal(w1.winnerId, null);
  assert.equal(w1.highWins, 1);
  assert.equal(w1.lowWins, 0);
  assert.equal(w1.games[0].forfeit, true);
  assert.equal(w1.games[0].winnerId, 'W1');
  assert.equal(w1.games[0].homeScore, 20);
  assert.equal(w1.games[0].awayScore, 0);
  assert.equal(out.results['po-2026-W-R1-1-g1'], undefined);

  // The other six series simulated normally.
  assert.equal(Object.keys(out.results).length, 6);
  for (const id of ['E-R1-2', 'E-R1-3', 'E-R1-4', 'W-R1-2', 'W-R1-3', 'W-R1-4']) {
    const s = seriesById(out.playoffs, id);
    assert.equal(s.games.length, 1);
    assert.equal(s.games[0].forfeit, undefined);
    assert.ok(s.games[0].homeScore + s.games[0].awayScore > 0);
  }
});

// ---------------------------------------------------------------------------
// Standings tiebreakers
// ---------------------------------------------------------------------------

let gameCounter = 0;
function game(
  homeTeamId: string,
  awayTeamId: string,
  homeScore: number,
  awayScore: number,
  played = true
): ScheduledGame {
  gameCounter += 1;
  return { id: `g-${gameCounter}`, gameDay: 1, homeTeamId, awayTeamId, played, homeScore, awayScore };
}

const rankOf = (order: Team[], id: string) => order.findIndex((t) => t.id === id);

test('sortStandings: head-to-head beats team id and 0-0 no-decisions are skipped', () => {
  const teams = [
    makeTeam('zz', { wins: 2, losses: 2, conference: 'East' }),
    makeTeam('aa', { wins: 2, losses: 2, conference: 'East' }),
    makeTeam('cc', { wins: 1, losses: 1, conference: 'East' }),
    makeTeam('dd', { wins: 1, losses: 1, conference: 'East' }),
  ];
  const schedule: ScheduledGame[] = [
    game('zz', 'aa', 100, 90),
    game('zz', 'aa', 100, 90),
    game('aa', 'cc', 100, 90),
    game('aa', 'dd', 100, 90),
    game('cc', 'zz', 100, 90),
    game('dd', 'zz', 100, 90),
  ];

  const order = sortStandings(teams, schedule);
  assert.ok(rankOf(order, 'zz') < rankOf(order, 'aa'), 'zz won the head-to-head 2-0');

  // Without the schedule only record + id are used -> 'aa' comes first.
  const fallback = sortStandings(teams);
  assert.ok(rankOf(fallback, 'aa') < rankOf(fallback, 'zz'));

  // A played 0-0 no-decision counts for nothing. Build a case where aa and zz
  // split their meetings 1-1 and tie on record, conference record and point
  // differential, so aa leads only on team id. If a 0-0 game counted as a win
  // for either side, zz would move ahead and this assertion would fail.
  const tiedTeams = [
    makeTeam('zz', { wins: 2, losses: 2, conference: 'East' }),
    makeTeam('aa', { wins: 2, losses: 2, conference: 'East' }),
    makeTeam('cc', { wins: 2, losses: 1, conference: 'East' }),
    makeTeam('dd', { wins: 1, losses: 2, conference: 'East' }),
  ];
  const tiedSchedule: ScheduledGame[] = [
    game('zz', 'aa', 100, 90),
    game('aa', 'zz', 100, 90),
    game('cc', 'aa', 100, 90),
    game('aa', 'dd', 100, 90),
    game('cc', 'zz', 100, 90),
    game('zz', 'dd', 100, 90),
  ];
  const tied = sortStandings(tiedTeams, tiedSchedule);
  assert.ok(rankOf(tied, 'aa') < rankOf(tied, 'zz'), 'fully tied teams sort by team id');
  for (const noDecision of [
    game('zz', 'aa', 0, 0),
    game('aa', 'zz', 0, 0),
  ]) {
    const order2 = sortStandings(tiedTeams, [...tiedSchedule, noDecision]);
    assert.ok(
      rankOf(order2, 'aa') < rankOf(order2, 'zz'),
      `0-0 game ${noDecision.homeTeamId}-${noDecision.awayTeamId} must not count as a win`
    );
  }
});

test('sortStandings: conference record breaks a tie before point differential', () => {
  const teams = [
    makeTeam('zz', { wins: 1, losses: 1, conference: 'East' }),
    makeTeam('aa', { wins: 1, losses: 1, conference: 'East' }),
    makeTeam('ee', { wins: 1, losses: 1, conference: 'East' }),
    makeTeam('ww', { wins: 1, losses: 0, conference: 'West' }),
    makeTeam('xx', { wins: 0, losses: 1, conference: 'West' }),
  ];
  // zz: beats ee (East), loses to ww (West) -> overall 1-1, conference 1-0, diff +10.
  // aa: loses to ee (East), beats xx (West) -> overall 1-1, conference 0-1, diff +30.
  const schedule: ScheduledGame[] = [
    game('zz', 'ee', 100, 80),
    game('ww', 'zz', 80, 70),
    game('ee', 'aa', 90, 80),
    game('aa', 'xx', 120, 80),
  ];
  const order = sortStandings(teams, schedule);
  const zz = order.find((t) => t.id === 'zz');
  const aa = order.find((t) => t.id === 'aa');
  assert.ok(zz && aa);
  assert.equal(zz.wins, aa.wins);
  assert.equal(zz.losses, aa.losses);
  assert.ok(rankOf(order, 'zz') < rankOf(order, 'aa'), 'better conference record wins the tie');
});

test('sortStandings: point differential breaks a tie before team id', () => {
  const teams = [
    makeTeam('p1', { wins: 1, losses: 0, conference: 'East' }),
    makeTeam('p2', { wins: 1, losses: 0, conference: 'East' }),
    makeTeam('w1', { wins: 0, losses: 1, conference: 'West' }),
    makeTeam('w2', { wins: 0, losses: 1, conference: 'West' }),
  ];
  // Both East teams beat a West team (so conference record is 0-0 for both):
  // p2 has the better point differential (+40 vs +10) despite the larger id.
  const schedule: ScheduledGame[] = [
    game('p1', 'w1', 110, 100),
    game('p2', 'w2', 140, 100),
  ];
  const order = sortStandings(teams, schedule);
  assert.ok(rankOf(order, 'p2') < rankOf(order, 'p1'));
});

