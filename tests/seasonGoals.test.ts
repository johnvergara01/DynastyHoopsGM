/// <reference types="node" />
/**
 * Engine tests for season goals:
 *  - generateSeasonGoals: tier boundaries by top-8 OVR rank, variant rules,
 *    top-8 averaging, teams with no players, goal shape and determinism
 *  - evaluateSeasonGoals: every goal kind (met and missed), result text,
 *    missing targets, no goals, purity
 *  - ensureSeasonGoals: old saves, stale seasons, existing goals kept
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { describeSeasonResult } from '../src/engine/playoffs';
import {
  ensureSeasonGoals,
  evaluateSeasonGoals,
  generateSeasonGoals,
} from '../src/engine/seasonGoals';
import type {
  LeagueSnapshot,
  PlayoffSeries,
  PlayoffState,
  Player,
  Position,
  SeasonGoal,
  SeasonGoalKind,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];
const KINDS: SeasonGoalKind[] = ['wins', 'playoffs', 'playin', 'round', 'title', 'seed'];

function teamPlayers(teamId: string, ratings: number[]): Player[] {
  return ratings.map((ovr, i) =>
    makePlayer({
      id: `${teamId}-p${i + 1}`,
      teamId,
      pos: POSITIONS[i % POSITIONS.length],
      ovr,
      age: 27,
      salaryM: 5,
      years: 2,
    })
  );
}

/** Hand-built snapshot: team id -> list of player OVRs (each team's roster). */
function makeLeague(
  rosters: Record<string, number[]>,
  userTeamId: string,
  seasonYear = 2026
): LeagueSnapshot {
  const entries = Object.entries(rosters);
  const teams = entries.map(([id], i) =>
    makeTeam(id, { conference: i % 2 === 0 ? 'East' : 'West' })
  );
  const players = entries.flatMap(([id, ratings]) => teamPlayers(id, ratings));
  const snap = makeSnapshotShell(teams, players, { userTeamId });
  return { ...snap, league: { ...snap.league, seasonYear } };
}

/** 21 teams: T01 (90 OVR roster) is strongest, T21 (70 OVR) is weakest. */
function league21(seasonYear = 2026): LeagueSnapshot {
  const rosters: Record<string, number[]> = {};
  for (let rank = 0; rank < 21; rank++) {
    const id = `T${String(rank + 1).padStart(2, '0')}`;
    rosters[id] = Array.from({ length: 8 }, () => 90 - rank);
  }
  return makeLeague(rosters, 'T01', seasonYear);
}

const teamAtRank = (rank: number) => `T${String(rank + 1).padStart(2, '0')}`;

const goalsFor = (snap: LeagueSnapshot, teamId: string) =>
  generateSeasonGoals({ ...snap, userTeamId: teamId });

const winsGoal = (goals: SeasonGoal[]): SeasonGoal => {
  const found = goals.filter((g) => g.kind === 'wins');
  assert.equal(found.length, 1, 'exactly one wins goal');
  return found[0];
};

const hasKind = (goals: SeasonGoal[], kind: SeasonGoalKind) =>
  goals.some((g) => g.kind === kind);

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

function expectTopTier(goals: SeasonGoal[]) {
  assert.equal(goals.length, 3);
  assert.ok(hasKind(goals, 'title'), 'top tier asks for a title');
  const round = goals.find((g) => g.kind === 'round');
  const seed = goals.find((g) => g.kind === 'seed');
  assert.equal(goals.filter((g) => g.kind === 'playoffs').length, 0);
  if (round) {
    // Variant 0: wins 52 + Conference Finals + title.
    assert.equal(round.target, 3);
    assert.equal(seed, undefined);
    assert.equal(winsGoal(goals).target, 52);
  } else {
    // Variant 1: wins 50 + top-2 seed + title.
    assert.ok(seed);
    assert.equal(seed.target, 2);
    assert.equal(winsGoal(goals).target, 50);
  }
}

function expectSecondTier(goals: SeasonGoal[]) {
  assert.equal(goals.length, 3);
  const round = goals.find((g) => g.kind === 'round');
  assert.ok(round, 'second tier asks for a playoff series win');
  assert.equal(round.target, 2);
  assert.ok(!hasKind(goals, 'title'));
  assert.ok(!hasKind(goals, 'playin'));
  const playoffs = goals.find((g) => g.kind === 'playoffs');
  const seed = goals.find((g) => g.kind === 'seed');
  if (playoffs) {
    // Variant 0: wins 46 + playoffs + round 2.
    assert.equal(winsGoal(goals).target, 46);
    assert.equal(seed, undefined);
  } else {
    // Variant 1: wins 45 + top-4 seed + round 2.
    assert.ok(seed);
    assert.equal(seed.target, 4);
    assert.equal(winsGoal(goals).target, 45);
  }
}

function expectThirdTier(goals: SeasonGoal[]) {
  assert.equal(goals.length, 2);
  assert.ok(!hasKind(goals, 'title'));
  assert.ok(!hasKind(goals, 'round'));
  const playoffs = goals.find((g) => g.kind === 'playoffs');
  const seed = goals.find((g) => g.kind === 'seed');
  if (playoffs) {
    // Variant 0: wins 38 + playoffs.
    assert.equal(winsGoal(goals).target, 38);
    assert.equal(seed, undefined);
  } else {
    // Variant 1: wins 40 + top-6 seed.
    assert.ok(seed);
    assert.equal(seed.target, 6);
    assert.equal(winsGoal(goals).target, 40);
  }
}

function expectFourthTier(goals: SeasonGoal[]) {
  assert.equal(goals.length, 2);
  assert.ok(hasKind(goals, 'playin'));
  assert.ok(!hasKind(goals, 'playoffs'));
  assert.deepEqual(
    goals.map((g) => g.kind).sort(),
    ['playin', 'wins']
  );
  assert.ok([32, 34].includes(winsGoal(goals).target ?? NaN));
}

function expectFifthTier(goals: SeasonGoal[]) {
  assert.equal(goals.length, 2);
  assert.ok(hasKind(goals, 'playin'));
  assert.deepEqual(
    goals.map((g) => g.kind).sort(),
    ['playin', 'wins']
  );
  assert.ok([26, 28].includes(winsGoal(goals).target ?? NaN));
}

test('generateSeasonGoals: tier boundaries follow the top-8 OVR rank (0.15 / 0.35 / 0.65 / 0.85)', () => {
  const league = league21();
  // 21 teams -> percentile = rank / 20; the boundary ranks hit 0.15, 0.35, 0.65 and 0.85 exactly.
  const cases: [number, (goals: SeasonGoal[]) => void][] = [
    [0, expectTopTier],
    [3, expectTopTier], // 0.15 -> top tier (inclusive)
    [4, expectSecondTier], // 0.20
    [7, expectSecondTier], // 0.35 -> second tier (inclusive)
    [8, expectThirdTier], // 0.40
    [13, expectThirdTier], // 0.65 -> third tier (inclusive)
    [14, expectFourthTier], // 0.70
    [17, expectFourthTier], // 0.85 -> fourth tier (inclusive)
    [18, expectFifthTier], // 0.90
    [20, expectFifthTier], // 1.00 (weakest roster)
  ];
  for (const [rank, check] of cases) {
    const goals = goalsFor(league, teamAtRank(rank));
    check(goals);
  }
});

test('generateSeasonGoals: goal shape, ids, determinism and season year', () => {
  const league = league21();
  for (let rank = 0; rank < 21; rank++) {
    const teamId = teamAtRank(rank);
    const goals = goalsFor(league, teamId);
    assert.ok(goals.length >= 2);
    assert.equal(new Set(goals.map((g) => g.kind)).size, goals.length, 'no repeated goal kind');
    for (const g of goals) {
      assert.equal(g.id, `2026-${g.kind}`);
      assert.ok(KINDS.includes(g.kind), `known kind ${g.kind}`);
      assert.ok(g.text.trim().length > 0, 'goal has text');
      assert.equal(g.met, undefined, 'not graded yet');
      assert.equal(g.resultText, undefined, 'no result text yet');
    }
    assert.ok((winsGoal(goals).target ?? 0) >= 26, 'wins target is a real total');
    // Deterministic: the same team and season get the same list.
    assert.deepEqual(goalsFor(league, teamId), goals);
  }

  const nextSeason = goalsFor(league21(2027), 'T01');
  assert.ok(nextSeason.every((g) => g.id.startsWith('2027-')));
});

// ---------------------------------------------------------------------------
// Strength calculation and missing rosters
// ---------------------------------------------------------------------------

test('generateSeasonGoals: strength uses only the top 8 OVRs and averages short rosters', () => {
  // TOP8: top-8 average is 80, but a 12-player average would be 66.7 (below MID's 70).
  const top8Roster = [...Array(8).fill(80), ...Array(4).fill(40)];
  const league = makeLeague(
    {
      TOP8: top8Roster,
      MID: Array(10).fill(70),
      LOW: Array(8).fill(60),
    },
    'TOP8'
  );
  expectTopTier(goalsFor(league, 'TOP8'));
  // 3 teams: ranks 1 and 2 are percentile 0.5 (third tier) and 1.0 (fifth tier).
  expectThirdTier(goalsFor(league, 'MID'));
  expectFifthTier(goalsFor(league, 'LOW'));

  // A short roster (3 players) averages those 3: 95 beats a full 80 roster.
  const short = makeLeague(
    {
      SHORT: [95, 95, 95],
      FULL: Array(8).fill(80),
    },
    'SHORT'
  );
  expectTopTier(goalsFor(short, 'SHORT'));

  // A team with no players is left out of the ranking entirely.
  const withEmpty = makeLeague(
    {
      STRONG: Array(8).fill(88),
      WEAK: Array(8).fill(72),
    },
    'STRONG'
  );
  const emptyTeamSnap: LeagueSnapshot = {
    ...withEmpty,
    teams: [...withEmpty.teams, makeTeam('EMPTY')],
  };
  // 2 ranked teams: STRONG is 0.0 (top tier), WEAK is 1.0 (fifth tier).
  expectTopTier(goalsFor(emptyTeamSnap, 'STRONG'));
  expectFifthTier(goalsFor(emptyTeamSnap, 'WEAK'));
  // No players -> no rank -> no goals; an unknown team id -> no goals.
  assert.deepEqual(goalsFor(emptyTeamSnap, 'EMPTY'), []);
  assert.deepEqual(goalsFor(emptyTeamSnap, 'GHOST'), []);
});

// ---------------------------------------------------------------------------
// evaluateSeasonGoals
// ---------------------------------------------------------------------------

function makeSeries(
  id: string,
  round: 0 | 1 | 2 | 3 | 4,
  highSeedId: string,
  lowSeedId: string,
  winnerId: string | null = null
): PlayoffSeries {
  return {
    id,
    round,
    conference: 'East',
    slot: 0,
    highSeedId,
    lowSeedId,
    highWins: winnerId === highSeedId ? 4 : 0,
    lowWins: winnerId === lowSeedId ? 4 : 0,
    games: [],
    playerStats: {},
    winnerId,
  };
}

function makePlayoffs(
  series: PlayoffSeries[],
  opts: {
    seeds?: Record<string, number>;
    championId?: string | null;
    round?: 0 | 1 | 2 | 3 | 4;
  } = {}
): PlayoffState {
  return {
    seasonYear: 2026,
    round: opts.round ?? 4,
    seeds: opts.seeds ?? {},
    series,
    championId: opts.championId ?? null,
  };
}

function scenarioGoals(): SeasonGoal[] {
  return [
    { id: 'wins-45', kind: 'wins', target: 45, text: 'Win 45+ games' },
    { id: 'wins-46', kind: 'wins', target: 46, text: 'Win 46+ games' },
    { id: 'playoffs', kind: 'playoffs', text: 'Make the playoffs' },
    { id: 'playin', kind: 'playin', text: 'Reach the play-in or playoffs' },
    { id: 'round-2', kind: 'round', target: 2, text: 'Win a playoff series' },
    { id: 'round-3', kind: 'round', target: 3, text: 'Reach the Conference Finals' },
    { id: 'title', kind: 'title', text: 'Win the championship' },
    { id: 'seed-3', kind: 'seed', target: 3, text: 'Finish with a top-3 seed' },
    { id: 'seed-2', kind: 'seed', target: 2, text: 'Earn a top-2 seed' },
  ];
}

function evaluate(playoffs: PlayoffState | null | undefined, wins = 45) {
  const teams = [
    makeTeam('ME', { wins, losses: 82 - wins }),
    makeTeam('OPP', { wins: 82 - wins, losses: wins }),
  ];
  const snap = makeSnapshotShell(teams, [], {
    playoffs,
    seasonGoals: scenarioGoals(),
    userTeamId: 'ME',
  });
  const graded = evaluateSeasonGoals(snap);
  const byId: Record<string, SeasonGoal> = Object.fromEntries(graded.map((g) => [g.id, g]));
  return { snap, graded, byId };
}

test('evaluateSeasonGoals: Play-In only is not making the playoffs', () => {
  const playoffs = makePlayoffs([makeSeries('pi', 0, 'ME', 'OPP', 'OPP')], {
    seeds: {},
    championId: 'OPP',
  });
  const { byId } = evaluate(playoffs);

  assert.equal(byId['wins-45'].met, true);
  assert.equal(byId['wins-45'].resultText, '45 wins');
  assert.equal(byId['wins-46'].met, false);
  assert.equal(byId['wins-46'].resultText, '45 wins');
  assert.equal(byId.playoffs.met, false, 'a Play-In game is not a playoff berth');
  assert.equal(byId.playin.met, true);
  assert.equal(byId['round-2'].met, false);
  assert.equal(byId['round-3'].met, false);
  assert.equal(byId.title.met, false);
  assert.equal(byId['seed-3'].met, false);
  assert.equal(byId['seed-2'].met, false);
  // Without a recorded seed, seed goals fall back to the season result text.
  for (const id of ['playoffs', 'playin', 'round-2', 'round-3', 'title', 'seed-3', 'seed-2']) {
    assert.equal(byId[id].resultText, '45 wins, Lost in the Play-In', id);
  }
  assert.equal(describeSeasonResult(playoffs, 'ME'), 'Lost in the Play-In');
});

test('evaluateSeasonGoals: playoff round, seed and result text', () => {
  const playoffs = makePlayoffs(
    [
      makeSeries('r1', 1, 'ME', 'OPP', 'ME'),
      makeSeries('r2', 2, 'OPP', 'ME', 'OPP'),
    ],
    { seeds: { ME: 3 }, championId: 'OPP' }
  );
  const { byId } = evaluate(playoffs);

  assert.equal(byId.playoffs.met, true);
  assert.equal(byId.playin.met, true);
  assert.equal(byId['round-2'].met, true, 'reached round 2');
  assert.equal(byId['round-3'].met, false, 'did not reach round 3');
  assert.equal(byId.title.met, false);
  assert.equal(byId['seed-3'].met, true, 'seed 3 meets a top-3 goal');
  assert.equal(byId['seed-2'].met, false, 'seed 3 misses a top-2 goal');
  assert.equal(byId['seed-3'].resultText, '#3 seed, 45 wins');
  assert.equal(byId['seed-2'].resultText, '#3 seed, 45 wins');
  assert.equal(byId['round-2'].resultText, '45 wins, Lost in the Conference Semifinals');
  assert.equal(byId.playoffs.resultText, '45 wins, Lost in the Conference Semifinals');
  assert.equal(byId.title.resultText, '45 wins, Lost in the Conference Semifinals');
});

test('evaluateSeasonGoals: champion meets title, round and seed goals', () => {
  const rounds: (1 | 2 | 3 | 4)[] = [1, 2, 3, 4];
  const playoffs = makePlayoffs(
    rounds.map((r) => makeSeries(`r${r}`, r, 'ME', 'OPP', 'ME')),
    { seeds: { ME: 1 }, championId: 'ME' }
  );
  const { byId } = evaluate(playoffs);

  assert.equal(byId.playoffs.met, true);
  assert.equal(byId.playin.met, true);
  assert.equal(byId['round-2'].met, true);
  assert.equal(byId['round-3'].met, true);
  assert.equal(byId.title.met, true);
  assert.equal(byId['seed-3'].met, true);
  assert.equal(byId['seed-2'].met, true);
  for (const id of ['playoffs', 'playin', 'round-2', 'round-3', 'title']) {
    assert.equal(byId[id].resultText, '45 wins, Champions', id);
  }
  assert.equal(describeSeasonResult(playoffs, 'ME'), 'Champions');
});

test('evaluateSeasonGoals: no playoffs fails every goal except wins', () => {
  for (const playoffs of [undefined, null]) {
    const { byId } = evaluate(playoffs);
    assert.equal(byId['wins-45'].met, true);
    assert.equal(byId['wins-46'].met, false);
    assert.equal(byId.playoffs.met, false);
    assert.equal(byId.playin.met, false);
    assert.equal(byId['round-2'].met, false);
    assert.equal(byId['round-3'].met, false);
    assert.equal(byId.title.met, false);
    assert.equal(byId['seed-3'].met, false);
    assert.equal(byId['seed-2'].met, false);
    assert.equal(byId['round-2'].resultText, '45 wins, Missed the playoffs');
    assert.equal(byId['seed-2'].resultText, '45 wins, Missed the playoffs');
  }
});

test('evaluateSeasonGoals: a recorded seed counts before a series is played', () => {
  // Playoffs open with the Play-In (round 0): the 2 seed has no series yet.
  const playoffs = makePlayoffs([], { seeds: { ME: 2 }, championId: null, round: 0 });
  const { byId } = evaluate(playoffs);

  assert.equal(byId.playoffs.met, false);
  assert.equal(byId.playin.met, false);
  assert.equal(byId['seed-3'].met, true);
  assert.equal(byId['seed-2'].met, true);
  assert.equal(byId['seed-3'].resultText, '#2 seed, 45 wins');
  assert.equal(byId['seed-2'].resultText, '#2 seed, 45 wins');
  assert.equal(byId['round-2'].met, false);
  assert.equal(byId['round-2'].resultText, '45 wins, Missed the playoffs');
});

test('evaluateSeasonGoals: missing targets use the documented defaults', () => {
  const goals: SeasonGoal[] = [
    { id: 'wins-none', kind: 'wins', text: 'Any win total' },
    { id: 'round-none', kind: 'round', text: 'Win any round' },
    { id: 'seed-none', kind: 'seed', text: 'Any seed' },
  ];
  const run = (seeds: Record<string, number>) => {
    const teams = [makeTeam('ME', { wins: 45, losses: 37 }), makeTeam('OPP', { wins: 45, losses: 37 })];
    const playoffs = makePlayoffs([makeSeries('r1', 1, 'ME', 'OPP', 'OPP')], {
      seeds,
      championId: 'OPP',
    });
    const snap = makeSnapshotShell(teams, [], { playoffs, seasonGoals: goals, userTeamId: 'ME' });
    return Object.fromEntries(evaluateSeasonGoals(snap).map((g) => [g.id, g]));
  };

  const atFour = run({ ME: 4 });
  assert.equal(atFour['wins-none'].met, true, 'wins default target 0');
  assert.equal(atFour['wins-none'].resultText, '45 wins');
  assert.equal(atFour['round-none'].met, true, 'round default target 1');
  assert.equal(atFour['round-none'].resultText, '45 wins, Lost in the First Round');
  assert.equal(atFour['seed-none'].met, true, 'seed default target 4 is inclusive');
  assert.equal(atFour['seed-none'].resultText, '#4 seed, 45 wins');

  const atFive = run({ ME: 5 });
  assert.equal(atFive['seed-none'].met, false, 'seed 5 misses the default top-4 goal');
  assert.equal(atFive['seed-none'].resultText, '#5 seed, 45 wins');
});

test('evaluateSeasonGoals: no goals returns an empty list; input is not mutated', () => {
  const base = makeSnapshotShell([makeTeam('ME')], [], { userTeamId: 'ME' });
  assert.deepEqual(evaluateSeasonGoals(base), []);
  assert.deepEqual(evaluateSeasonGoals({ ...base, seasonGoals: [] }), []);

  const goals = scenarioGoals();
  const before = JSON.stringify(goals);
  const teams = [makeTeam('ME', { wins: 45, losses: 37 }), makeTeam('OPP', { wins: 37, losses: 45 })];
  const playoffs = makePlayoffs([makeSeries('pi', 0, 'ME', 'OPP', 'OPP')], { championId: 'OPP' });
  const snap = makeSnapshotShell(teams, [], { playoffs, seasonGoals: goals, userTeamId: 'ME' });
  const graded = evaluateSeasonGoals(snap);

  assert.equal(graded.length, goals.length);
  for (const g of graded) {
    assert.notEqual(g, goals.find((x) => x.id === g.id), 'returns new goal objects');
    assert.equal(typeof g.met, 'boolean');
  }
  assert.equal(JSON.stringify(goals), before, 'input goals were not mutated');
  assert.equal(goals[0].met, undefined);
});

// ---------------------------------------------------------------------------
// ensureSeasonGoals
// ---------------------------------------------------------------------------

test('ensureSeasonGoals: adds goals to old saves without overwriting current ones', () => {
  const league = league21();
  assert.equal(league.seasonGoals, undefined);

  const added = ensureSeasonGoals(league);
  assert.notEqual(added, league, 'returns a new snapshot');
  assert.equal(league.seasonGoals, undefined, 'input snapshot is not mutated');
  assert.deepEqual(added.seasonGoals, generateSeasonGoals(league));
  assert.ok((added.seasonGoals ?? []).length > 0);
  assert.ok((added.seasonGoals ?? []).every((g) => g.id.startsWith('2026-')));

  // Current-season goals are kept as-is (same snapshot object).
  assert.equal(ensureSeasonGoals(added), added);

  const custom: SeasonGoal[] = [
    { id: '2026-wins', kind: 'wins', target: 60, text: 'Custom goal' },
  ];
  const withCustom = { ...added, seasonGoals: custom };
  const kept = ensureSeasonGoals(withCustom);
  assert.equal(kept, withCustom);
  assert.equal(kept.seasonGoals, custom);

  // Goals left over from a previous season are replaced with fresh ones.
  const stale: LeagueSnapshot = {
    ...league,
    seasonGoals: [{ id: '2025-wins', kind: 'wins', target: 20, text: 'Old goal' }],
  };
  const refreshed = ensureSeasonGoals(stale);
  assert.ok((refreshed.seasonGoals ?? []).length > 0);
  assert.ok((refreshed.seasonGoals ?? []).every((g) => g.id.startsWith('2026-')));
  assert.ok(!(refreshed.seasonGoals ?? []).some((g) => g.text === 'Old goal'));

  // An empty goal list counts as missing.
  const empty = ensureSeasonGoals({ ...league, seasonGoals: [] });
  assert.deepEqual(empty.seasonGoals, generateSeasonGoals(league));
});
