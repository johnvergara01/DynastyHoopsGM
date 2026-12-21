/// <reference types="node" />
/**
 * Automated assertions for the Hall of Fame path (scripts/testHof.ts only
 * prints values):
 *  - qualifying retirees are inducted and their jersey is retired by the old team
 *  - retired players below every threshold are not inducted
 *  - active legends are not inducted
 *  - induction threshold edges: 400 career games, 15k points, peak 86+ with 10k
 *
 * The snapshot is a tiny two-team league with a complete one-game schedule, so
 * beginOffseason crowns the best record champion without simulating a bracket.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { beginOffseason } from '../src/engine/offseason';
import type {
  HallOfFameEntry,
  LeagueSnapshot,
  Player,
  PlayerAwards,
  SeasonStats,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom, zeroStats } from './helpers';

const SEED = 20261221;
const USER_TEAM = 'EA';

function career(partial: Partial<SeasonStats>): SeasonStats {
  return { ...zeroStats(), ...partial };
}

interface Candidate {
  id: string;
  first: string;
  last: string;
  teamId: string;
  jersey: number;
  age?: number;
  ovr: number;
  peakOverall?: number;
  careerStats?: SeasonStats;
  awards?: PlayerAwards;
}

function candidate(c: Candidate): Player {
  const p = makePlayer({
    id: c.id,
    teamId: c.teamId,
    pos: 'SG',
    ovr: c.ovr,
    age: c.age ?? 38,
    jersey: c.jersey,
    salaryM: 20,
    years: 1,
  });
  return {
    ...p,
    firstName: c.first,
    lastName: c.last,
    careerStats: c.careerStats ?? career({}),
    ...(c.peakOverall !== undefined ? { peakOverall: c.peakOverall } : {}),
    ...(c.awards ? { awards: c.awards } : {}),
  };
}

function defaultTeams(): Team[] {
  return [
    makeTeam('EA', { city: 'East', name: 'Aces', conference: 'East', wins: 60, losses: 22 }),
    makeTeam('WE', { city: 'West', name: 'Wolves', conference: 'West', wins: 30, losses: 52 }),
  ];
}

function makeSnapshot(players: Player[], teams: Team[] = defaultTeams()): LeagueSnapshot {
  return makeSnapshotShell(teams, players, {
    schedule: [
      {
        id: 'g-1',
        gameDay: 1,
        homeTeamId: 'EA',
        awayTeamId: 'WE',
        played: true,
        homeScore: 100,
        awayScore: 90,
      },
    ],
    hallOfFame: [],
  });
}

test('beginOffseason: inducts qualifying retirees, retires their number, skips non-qualifiers and active legends', () => {
  // First player absorbs the season MVP award (all stat lines are empty).
  const filler = candidate({ id: 'filler', first: 'Bench', last: 'Warm', teamId: 'EA', jersey: 10, age: 24, ovr: 70 });
  const legend = candidate({
    id: 'legend',
    first: 'Ace',
    last: 'Legend',
    teamId: 'EA',
    jersey: 23,
    age: 38,
    ovr: 74,
    peakOverall: 90,
    careerStats: career({ gamesPlayed: 1200, points: 30000, rebounds: 8000, assists: 6000 }),
    awards: { mvps: 3, finalsMvps: 2, championships: 4 },
  });
  const rolePlayer = candidate({
    id: 'role',
    first: 'Journey',
    last: 'Man',
    teamId: 'EA',
    jersey: 7,
    age: 38,
    ovr: 66,
    peakOverall: 72,
    careerStats: career({ gamesPlayed: 350, points: 2000 }),
  });
  const shortMvp = candidate({
    id: 'shortmvp',
    first: 'Brief',
    last: 'Star',
    teamId: 'EA',
    jersey: 3,
    age: 38,
    ovr: 70,
    peakOverall: 88,
    careerStats: career({ gamesPlayed: 300, points: 9000 }),
    awards: { mvps: 1, finalsMvps: 0, championships: 0 },
  });
  const activeStar = candidate({
    id: 'active',
    first: 'Still',
    last: 'Running',
    teamId: 'WE',
    jersey: 11,
    age: 29,
    ovr: 88,
    peakOverall: 90,
    careerStats: career({ gamesPlayed: 900, points: 25000 }),
    awards: { mvps: 1, finalsMvps: 0, championships: 1 },
  });

  const teams = defaultTeams();
  teams[0] = { ...teams[0], retiredNumbers: [99] };
  const snap = makeSnapshot([filler, legend, rolePlayer, shortMvp, activeStar], teams);
  const begun = withSeededRandom(SEED, () => beginOffseason(snap).snapshot);

  const hof = begun.hallOfFame ?? [];
  assert.deepEqual(hof.map((h) => h.playerId), ['legend']);
  const entry = hof[0] as HallOfFameEntry;
  assert.equal(entry.name, 'Ace Legend');
  assert.equal(entry.position, 'SG');
  assert.equal(entry.retiredYear, 2026);
  assert.equal(entry.teamId, USER_TEAM);
  assert.equal(entry.jerseyNumber, 23);
  assert.equal(entry.careerGames, 1200);
  assert.equal(entry.careerPoints, 30000);
  assert.equal(entry.careerRebounds, 8000);
  assert.equal(entry.careerAssists, 6000);
  assert.equal(entry.mvps, 3);
  assert.equal(entry.finalsMvps, 2);
  // 4 prior titles + the 2026 title won by his team (EA, best record).
  assert.equal(entry.championships, 5);
  assert.equal(entry.peakOverall, 90);

  // Every retiree leaves the player pool; the active star stays.
  const ids = new Set(begun.players.map((p) => p.id));
  for (const id of ['legend', 'role', 'shortmvp']) assert.ok(!ids.has(id), `${id} retired`);
  assert.ok(ids.has('active'));
  assert.equal(
    begun.offseason?.report.retiredCount,
    snap.players.length - begun.players.length,
    'retirement report count matches removed players'
  );

  // Only the Hall of Famer's number is retired; the existing retired number stays.
  const ea = begun.teams.find((t) => t.id === 'EA');
  const we = begun.teams.find((t) => t.id === 'WE');
  assert.ok(ea && we);
  assert.deepEqual(ea.retiredNumbers, [23, 99]);
  assert.equal(ea.retiredNumbers?.includes(7), false, 'non-qualifier jersey 7 is untouched');
  assert.equal(ea.retiredNumbers?.includes(3), false, 'short-career MVP jersey 3 is untouched');
  assert.ok(!we.retiredNumbers?.includes(11), 'active legend jersey is not retired');

  // Induction makes the news ticker; non-qualifiers do not.
  assert.ok(begun.news?.some((n) => n.text === 'Ace Legend elected to the Hall of Fame'));
  assert.ok(!begun.news?.some((n) => n.text.includes('Journey Man elected')));
});

test('beginOffseason: induction thresholds — 15k points, peak 86+ with 10k, 400-game minimum', () => {
  const filler = candidate({ id: 'filler', first: 'Bench', last: 'Warm', teamId: 'EA', jersey: 10, age: 24, ovr: 70 });
  const pointsOnly = candidate({
    id: 'points',
    first: 'Scoring',
    last: 'Machine',
    teamId: 'WE',
    jersey: 44,
    age: 38,
    ovr: 68,
    peakOverall: 75,
    careerStats: career({ gamesPlayed: 800, points: 15000 }),
  });
  const peakScorer = candidate({
    id: 'peak',
    first: 'Peak',
    last: 'Scorer',
    teamId: 'WE',
    jersey: 45,
    age: 38,
    ovr: 69,
    peakOverall: 90,
    careerStats: career({ gamesPlayed: 500, points: 10000 }),
  });
  const justShort = candidate({
    id: 'short',
    first: 'Almost',
    last: 'There',
    teamId: 'EA',
    jersey: 46,
    age: 38,
    ovr: 68,
    peakOverall: 85,
    careerStats: career({ gamesPlayed: 700, points: 14000 }),
  });
  const shortMvp = candidate({
    id: 'shortmvp',
    first: 'Brief',
    last: 'Star',
    teamId: 'EA',
    jersey: 47,
    age: 38,
    ovr: 67,
    peakOverall: 90,
    careerStats: career({ gamesPlayed: 399, points: 9000 }),
    awards: { mvps: 1, finalsMvps: 0, championships: 0 },
  });

  const snap = makeSnapshot([filler, pointsOnly, peakScorer, justShort, shortMvp]);
  const begun = withSeededRandom(SEED + 4, () => beginOffseason(snap).snapshot);

  const hof = begun.hallOfFame ?? [];
  assert.deepEqual(
    hof.map((h) => h.playerId).sort(),
    ['peak', 'points'],
    'only 15k points and peak+10k qualify; 14k, peak 85 and a 399-game MVP career do not'
  );

  // All four candidates retired; only the two inductees had numbers retired.
  const ids = new Set(begun.players.map((p) => p.id));
  for (const id of ['points', 'peak', 'short', 'shortmvp']) assert.ok(!ids.has(id), `${id} retired`);
  const we = begun.teams.find((t) => t.id === 'WE');
  const ea = begun.teams.find((t) => t.id === 'EA');
  assert.ok(we && ea);
  assert.deepEqual(we.retiredNumbers, [44, 45]);
  assert.equal(ea.retiredNumbers, undefined);

  const peakEntry = hof.find((h) => h.playerId === 'peak');
  assert.ok(peakEntry);
  assert.equal(peakEntry.peakOverall, 90);
  assert.equal(peakEntry.careerPoints, 10000);
  assert.equal(peakEntry.mvps, 0);
  assert.equal(peakEntry.teamId, 'WE');

  const pointsEntry = hof.find((h) => h.playerId === 'points');
  assert.ok(pointsEntry);
  assert.equal(pointsEntry.careerPoints, 15000);
  assert.equal(pointsEntry.jerseyNumber, 44);
});
