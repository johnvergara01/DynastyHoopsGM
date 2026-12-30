/// <reference types="node" />
/**
 * Engine tests for schedule generation and deadline/forfeit helpers:
 *  - generateSeasonSchedule: exact game counts, no doubleheaders, unique ids,
 *    home/away balance (41-41 for 82 games), even pair splits, odd team counts,
 *    empty/throw behavior, determinism
 *  - tradeDeadlineDay / isPastTradeDeadline boundaries
 *  - isRegularSeasonComplete
 *  - forfeitWinScore clamp and top-8 strength scaling
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FATIGUE_RECOVERY_PER_REST_DAY,
  forfeitWinScore,
  generateSeasonSchedule,
  isPastTradeDeadline,
  isRegularSeasonComplete,
  simulateCurrentGameDay,
  tradeDeadlineDay,
} from '../src/engine/schedule';
import type { LeagueState, Player, ScheduledGame, Team } from '../src/engine/types';
import { makePlayer, makeTeam } from './helpers';

function teamsOf(n: number): Team[] {
  return Array.from({ length: n }, (_, i) => makeTeam(`T${i}`));
}

function rosterOf(ovr: number, size = 8): Player[] {
  return Array.from({ length: size }, (_, i) =>
    makePlayer({ id: `p-${ovr}-${i}`, teamId: null, ovr, age: 27 })
  );
}

// ---------------------------------------------------------------------------
// generateSeasonSchedule
// ---------------------------------------------------------------------------

/** Home/away counts for every team, plus each pair's meeting and home split. */
function balanceOf(teams: Team[], schedule: ScheduledGame[]) {
  const gamesByTeam = new Map<string, { games: number; home: number; away: number }>();
  for (const t of teams) gamesByTeam.set(t.id, { games: 0, home: 0, away: 0 });
  const pairs = new Map<string, { games: number; homeA: number; homeB: number; a: string; b: string }>();
  for (const g of schedule) {
    const home = gamesByTeam.get(g.homeTeamId);
    const away = gamesByTeam.get(g.awayTeamId);
    assert.ok(home && away, `unknown team in ${g.id}`);
    home.games += 1;
    home.home += 1;
    away.games += 1;
    away.away += 1;

    const a = g.homeTeamId < g.awayTeamId ? g.homeTeamId : g.awayTeamId;
    const b = a === g.homeTeamId ? g.awayTeamId : g.homeTeamId;
    const key = `${a}|${b}`;
    const pair = pairs.get(key) ?? { games: 0, homeA: 0, homeB: 0, a, b };
    pair.games += 1;
    if (g.homeTeamId === a) pair.homeA += 1;
    else pair.homeB += 1;
    pairs.set(key, pair);
  }
  return { gamesByTeam, pairs };
}

test('generateSeasonSchedule: 30 teams play 82 games, 41 home / 41 away each, even pair splits', () => {
  const teams = teamsOf(30);
  const schedule = generateSeasonSchedule(teams, 82, 2026);

  assert.equal(schedule.length, (30 * 82) / 2);
  const { gamesByTeam, pairs } = balanceOf(teams, schedule);

  const ids = new Set<string>();
  const byDay = new Map<number, string[]>();
  for (const g of schedule) {
    assert.match(g.id, /^g-2026-\d+-\d+$/);
    assert.ok(!ids.has(g.id), `duplicate game id ${g.id}`);
    ids.add(g.id);
    assert.equal(g.played, false);
    assert.notEqual(g.homeTeamId, g.awayTeamId);

    const day = byDay.get(g.gameDay) ?? [];
    day.push(g.homeTeamId, g.awayTeamId);
    byDay.set(g.gameDay, day);
  }

  for (const t of teams) {
    const row = gamesByTeam.get(t.id);
    assert.equal(row?.games, 82, `${t.id} plays 82 games`);
    assert.equal(row?.home, 41, `${t.id} hosts 41 games`);
    assert.equal(row?.away, 41, `${t.id} visits 41 games`);
  }

  // Every pair splits its meetings as evenly as possible: 2 -> 1-1, 3 -> 2-1.
  for (const pair of pairs.values()) {
    assert.ok(pair.games >= 1);
    assert.equal(pair.homeA + pair.homeB, pair.games);
    assert.ok(
      Math.abs(pair.homeA - pair.homeB) <= 1,
      `${pair.a} vs ${pair.b}: ${pair.homeA}-${pair.homeB} over ${pair.games} meetings`
    );
    if (pair.games % 2 === 0) assert.equal(pair.homeA, pair.games / 2);
  }
  // Every pair meets more than once in an 82-game season, so nobody hosts every meeting.
  for (const pair of pairs.values()) {
    assert.ok(pair.homeA > 0 && pair.homeB > 0, `${pair.a} vs ${pair.b} always at one venue`);
  }

  // No team plays twice on the same game day.
  for (const [day, idsOnDay] of byDay) {
    assert.equal(new Set(idsOnDay).size, idsOnDay.length, `doubleheader on day ${day}`);
    assert.ok(idsOnDay.length % 2 === 0, `day ${day} has paired teams`);
  }
  // Days are consecutive starting at 1.
  const days = [...byDay.keys()].sort((a, b) => a - b);
  assert.equal(days[0], 1);
  days.forEach((d, i) => assert.equal(d, i + 1));

  // Deterministic: the same input gives the same schedule.
  assert.deepEqual(generateSeasonSchedule(teams, 82, 2026), schedule);
});

test('generateSeasonSchedule: odd team counts use a bye and still balance home/away', () => {
  const teams = teamsOf(15);
  const schedule = generateSeasonSchedule(teams, 14, 2026);
  assert.equal(schedule.length, (15 * 14) / 2);

  const { gamesByTeam, pairs } = balanceOf(teams, schedule);
  const byDay = new Map<number, string[]>();
  for (const g of schedule) {
    const day = byDay.get(g.gameDay) ?? [];
    day.push(g.homeTeamId, g.awayTeamId);
    byDay.set(g.gameDay, day);
  }
  for (const t of teams) {
    const row = gamesByTeam.get(t.id);
    assert.equal(row?.games, 14, `${t.id} plays 14 games`);
    assert.equal(row?.home, 7, `${t.id} hosts 7 games`);
    assert.equal(row?.away, 7, `${t.id} visits 7 games`);
  }
  for (const pair of pairs.values()) {
    assert.ok(
      Math.abs(pair.homeA - pair.homeB) <= 1,
      `${pair.a} vs ${pair.b}: ${pair.homeA}-${pair.homeB} over ${pair.games} meetings`
    );
  }
  for (const [day, idsOnDay] of byDay) {
    assert.equal(new Set(idsOnDay).size, idsOnDay.length, `doubleheader on day ${day}`);
  }
});

test('generateSeasonSchedule: home/away stays within floor/ceil for many league sizes and odd game counts', () => {
  const configs: [number, number][] = [
    [16, 82],
    [18, 82],
    [8, 8],
    [10, 20],
    [6, 6],
    [4, 2],
    [4, 3],
    [4, 5],
    [30, 81],
  ];
  for (const [n, g] of configs) {
    const teams = teamsOf(n);
    const schedule = generateSeasonSchedule(teams, g, 2026);
    assert.equal(schedule.length, (n * g) / 2, `${n}/${g} game count`);
    const { gamesByTeam, pairs } = balanceOf(teams, schedule);
    const floorHome = Math.floor(g / 2);
    const ceilHome = Math.ceil(g / 2);
    for (const t of teams) {
      const row = gamesByTeam.get(t.id);
      assert.equal(row?.games, g, `${n}/${g}: ${t.id} games`);
      const home = row?.home ?? 0;
      assert.ok(
        home >= floorHome && home <= ceilHome,
        `${n}/${g}: ${t.id} hosts ${home} (want ${floorHome}-${ceilHome})`
      );
      assert.equal((row?.home ?? 0) + (row?.away ?? 0), g);
    }
    for (const pair of pairs.values()) {
      assert.ok(
        Math.abs(pair.homeA - pair.homeB) <= 1,
        `${n}/${g}: ${pair.a} vs ${pair.b} split ${pair.homeA}-${pair.homeB} over ${pair.games}`
      );
      if (pair.games > 1) {
        assert.ok(pair.homeA > 0 && pair.homeB > 0, `${n}/${g}: ${pair.a} vs ${pair.b} one venue only`);
      }
    }
  }
});

test('generateSeasonSchedule: ids include the season year only when one is given', () => {
  const teams = teamsOf(4);
  const noYear = generateSeasonSchedule(teams, 3);
  assert.ok(noYear.length > 0);
  for (const g of noYear) assert.match(g.id, /^g-\d+-\d+$/);

  const withYear = generateSeasonSchedule(teams, 3, 2027);
  assert.equal(withYear.length, noYear.length);
  for (const g of withYear) assert.match(g.id, /^g-2027-\d+-\d+$/);
});

test('generateSeasonSchedule: one team returns [], impossible configs throw', () => {
  assert.deepEqual(generateSeasonSchedule(teamsOf(1), 82, 2026), []);
  assert.deepEqual(generateSeasonSchedule([], 82, 2026), []);

  // 3 teams cannot all reach an odd target: with the BYE each team plays 2 games
  // per cycle, so a target of 3 strands one team at 2 and the generator throws.
  assert.throws(
    () => generateSeasonSchedule(teamsOf(3), 3, 2026),
    /generateSeasonSchedule: incomplete schedule/
  );
});

// ---------------------------------------------------------------------------
// Trade deadline + regular-season completion helpers
// ---------------------------------------------------------------------------

function scheduleWithLastDay(lastDay: number): ScheduledGame[] {
  return [
    { id: 'g-1', gameDay: 1, homeTeamId: 'A', awayTeamId: 'B', played: true },
    { id: 'g-last', gameDay: lastDay, homeTeamId: 'A', awayTeamId: 'B', played: false },
  ];
}

test('tradeDeadlineDay / isPastTradeDeadline: ~75% of the last game day, strict boundary', () => {
  assert.equal(tradeDeadlineDay([]), 1);
  assert.equal(tradeDeadlineDay(scheduleWithLastDay(4)), 3);
  assert.equal(tradeDeadlineDay(scheduleWithLastDay(12)), 9);
  assert.equal(tradeDeadlineDay(scheduleWithLastDay(164)), 123);

  const schedule = scheduleWithLastDay(12);
  const league = (day: number): LeagueState => ({
    id: 'l',
    name: 'L',
    seasonYear: 2026,
    currentGameDay: day,
    nextSimTimestamp: new Date(0).toISOString(),
    simIntervalHours: 24,
    salaryCap: 140_000_000,
  });
  assert.equal(isPastTradeDeadline(league(8), schedule), false);
  assert.equal(isPastTradeDeadline(league(9), schedule), false, 'deadline day itself is open');
  assert.equal(isPastTradeDeadline(league(10), schedule), true);
});

test('isRegularSeasonComplete: requires at least one game and every game played', () => {
  assert.equal(isRegularSeasonComplete([]), false);
  const played: ScheduledGame = { id: 'a', gameDay: 1, homeTeamId: 'A', awayTeamId: 'B', played: true };
  const open: ScheduledGame = { ...played, id: 'b', gameDay: 2, played: false };
  assert.equal(isRegularSeasonComplete([played]), true);
  assert.equal(isRegularSeasonComplete([played, played]), true);
  assert.equal(isRegularSeasonComplete([played, open]), false);
  assert.equal(isRegularSeasonComplete([open]), false);
});

test('forfeitWinScore: scales with top-8 roster strength and clamps to 10-45', () => {
  // Equal rosters -> 20-0 baseline.
  assert.equal(forfeitWinScore(rosterOf(75), rosterOf(75)), 20);
  // +15 OVR gap -> 20 + 22.5 = 42.5 -> rounds to 43.
  assert.equal(forfeitWinScore(rosterOf(90), rosterOf(75)), 43);
  // Huge edges clamp to 45 and 10.
  assert.equal(forfeitWinScore(rosterOf(99), rosterOf(50)), 45);
  assert.equal(forfeitWinScore(rosterOf(50), rosterOf(99)), 10);
  // Only the top 8 ratings count: 8 x 80 + 2 x 40 vs 8 x 70 + 2 x 40 -> +10 gap -> 35.
  const winnerBench: Player[] = [
    ...rosterOf(80, 8),
    ...Array.from({ length: 2 }, (_, i) =>
      makePlayer({ id: `bench-${i}`, teamId: null, ovr: 40, age: 27 })
    ),
  ];
  const loserBench: Player[] = [
    ...rosterOf(70, 8),
    ...Array.from({ length: 2 }, (_, i) =>
      makePlayer({ id: `lbench-${i}`, teamId: null, ovr: 40, age: 27 })
    ),
  ];
  assert.equal(forfeitWinScore(winnerBench, loserBench), 35);
  // An empty winner roster falls back to strength 70: 20 + (70 - 80) * 1.5 = 5 -> clamp 10.
  assert.equal(forfeitWinScore([], rosterOf(80)), 10);
});

test('fatigue recovery constant stays at ~22 points per rest day', () => {
  assert.equal(FATIGUE_RECOVERY_PER_REST_DAY, 22);
});

test('simulateCurrentGameDay: a forfeit still counts games missed for injured players', () => {
  const teams = [makeTeam('A'), makeTeam('B')];
  const injury = { description: 'Sore ankle', daysRemaining: 3, seasonEnding: false };
  const players: Player[] = [];
  for (let i = 0; i < 8; i++) {
    players.push(
      makePlayer({
        id: `a-${i}`,
        teamId: 'A',
        ovr: 75,
        injury: i < 4 ? { ...injury } : null,
      })
    );
    players.push(
      makePlayer({
        id: `b-${i}`,
        teamId: 'B',
        ovr: 75,
        injury: i === 0 ? { ...injury } : null,
      })
    );
  }
  // A has only 4 healthy players, so it forfeits to B.
  const league: LeagueState = {
    id: 'l',
    name: 'L',
    seasonYear: 2026,
    currentGameDay: 1,
    nextSimTimestamp: new Date(0).toISOString(),
    simIntervalHours: 24,
    salaryCap: 140_000_000,
  };
  const schedule: ScheduledGame[] = [
    { id: 'g-1', gameDay: 1, homeTeamId: 'A', awayTeamId: 'B', played: false },
  ];
  const out = simulateCurrentGameDay(league, teams, players, schedule, false);
  const game = out.schedule[0];
  assert.equal(game.played, true);
  assert.equal(game.forfeit, true);
  assert.ok((game.awayScore ?? 0) > 0);
  assert.equal(game.homeScore, 0);
  assert.equal(out.teams.find((t) => t.id === 'B')?.wins, 1);
  assert.equal(out.teams.find((t) => t.id === 'A')?.losses, 1);
  for (const p of out.players) {
    const expected = p.id.startsWith('a-') ? Number(p.id.slice(2)) < 4 : p.id === 'b-0';
    assert.equal(p.gamesMissed ?? 0, expected ? 1 : 0, `${p.id} gamesMissed`);
  }
});
