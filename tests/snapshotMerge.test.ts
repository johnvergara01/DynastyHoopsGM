/// <reference types="node" />
/**
 * Tests for the three-way cloud-conflict merge: disjoint changes (remote sim
 * progress + local team action) merge silently, overlapping leaf changes and
 * unsafe array edits fall back to the manual conflict prompt.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { rebaseSnapshot } from '../src/storage/snapshotMerge';
import type { LeagueSnapshot } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function makeLeague(): LeagueSnapshot {
  const teams = [makeTeam('E1'), makeTeam('E2')];
  const players = [
    makePlayer({ id: 'p1', teamId: 'E1', ovr: 80, salaryM: 20 }),
    makePlayer({ id: 'p2', teamId: 'E2', ovr: 76, salaryM: 12 }),
  ];
  return {
    ...makeSnapshotShell(teams, players, {
      news: [{ id: 'n1', text: 'tip-off', day: 1 } as never],
      watchlistIds: [],
    }),
    cloudRev: 5,
  };
}

const clone = (s: LeagueSnapshot): LeagueSnapshot =>
  JSON.parse(JSON.stringify(s)) as LeagueSnapshot;

test('rebase: disjoint remote sim progress and local team edit merge', () => {
  const base = makeLeague();
  const local = clone(base);
  // Local team action: lineup edit on our team + a watchlist tap.
  local.teams = local.teams.map((t) =>
    t.id === 'E1' ? { ...t, startingLineupIds: ['p1'] } : t
  );
  local.watchlistIds = ['p1'];
  local.userTeamId = 'E1';

  const remote = clone(base);
  remote.cloudRev = 8;
  // Remote clock progress: player stats, news item, next sim timestamp.
  remote.players = remote.players.map((p) =>
    p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 81 } } : p
  );
  remote.news = [...(remote.news ?? []), { id: 'n2', text: 'game recapped', day: 2 } as never];
  remote.league = { ...remote.league, nextSimTimestamp: '2026-01-02T00:00:00.000Z' };

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind !== 'merged') return;
  const m = result.snapshot;
  // Both sides' changes survived.
  assert.equal(m.watchlistIds?.[0], 'p1');
  assert.equal(m.players.find((p) => p.id === 'p1')?.ratings.overall, 81);
  assert.equal(m.news?.length, 2);
  assert.equal(m.league.nextSimTimestamp, '2026-01-02T00:00:00.000Z');
  assert.ok(m.teams.some((t) => t.id === 'E1' && t.startingLineupIds?.[0] === 'p1'));
  // Sync bookkeeping comes from remote/local appropriately.
  assert.equal(m.cloudRev, 8);
  assert.equal(m.userTeamId, 'E1');
});

test('rebase: identical leaf set on both sides is not a conflict', () => {
  const base = makeLeague();
  const local = clone(base);
  local.watchlistIds = ['p1'];
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.watchlistIds = ['p1']; // same change pushed from another device
  remote.players = remote.players.map((p) => (p.id === 'p2' ? { ...p, ratings: { ...p.ratings, overall: 77 } } : p));

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind === 'merged') {
    assert.deepEqual(result.snapshot.watchlistIds, ['p1']);
    assert.equal(result.snapshot.players.find((p) => p.id === 'p2')?.ratings.overall, 77);
  }
});

test('rebase: shortening an array by several items merges every delete', () => {
  const base = { ...makeLeague(), watchlistIds: ['a', 'b', 'c', 'd'] };
  const local = clone(base);
  local.watchlistIds = ['a', 'b'];
  local.userTeamId = 'E1';
  const remote = clone(base);
  remote.cloudRev = 10;
  remote.players = remote.players.map((p) => (p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 82 } } : p));

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind === 'merged') {
    assert.deepEqual(result.snapshot.watchlistIds, ['a', 'b']);
    assert.equal(result.snapshot.players.find((p) => p.id === 'p1')?.ratings.overall, 82);
  }
});

test('rebase: overlapping leaf change falls back to conflict', () => {
  const base = makeLeague();
  const local = clone(base);
  local.league = { ...local.league, simIntervalHours: 12 };
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.league = { ...remote.league, simIntervalHours: 4 };

  assert.equal(rebaseSnapshot(base, local, remote).kind, 'conflict');
});

test('rebase: same team field edited differently on both sides conflicts', () => {
  const base = makeLeague();
  const local = clone(base);
  local.teams = local.teams.map((t) => (t.id === 'E1' ? { ...t, name: 'Local Name' } : t));
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.teams = remote.teams.map((t) => (t.id === 'E1' ? { ...t, name: 'Remote Name' } : t));

  assert.equal(rebaseSnapshot(base, local, remote).kind, 'conflict');
});

test('rebase: local change inside a remotely replaced subtree conflicts', () => {
  const base = makeLeague();
  base.offseason = { phase: 'fa' } as never;
  const local = clone(base);
  // Local wipes the offseason object while remote advances a field inside it.
  local.offseason = null;
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.offseason = { phase: 'draft', picks: [] } as never;

  assert.equal(rebaseSnapshot(base, local, remote).kind, 'conflict');
});

test('rebase: remote array append merges with unrelated local edit', () => {
  const base = makeLeague();
  const local = clone(base);
  local.teams = local.teams.map((t) =>
    t.id === 'E2' ? { ...t, wins: (t.wins ?? 0) + 1 } : t
  );
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.schedule = [
    ...(remote.schedule ?? []),
    { id: 'g9', homeTeamId: 'E1', awayTeamId: 'E2' } as never,
  ];

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind === 'merged') {
    assert.equal(result.snapshot.schedule?.length, 1);
    assert.equal(result.snapshot.teams.find((t) => t.id === 'E2')?.wins, 1);
  }
});

test('rebase: element delete on one side conflicts with remote edits in same array', () => {
  const base = makeLeague();
  const local = clone(base);
  local.players = local.players.filter((p) => p.id !== 'p2'); // removes index 1
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.players = remote.players.map((p) => (p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 82 } } : p));

  assert.equal(rebaseSnapshot(base, local, remote).kind, 'conflict');
});

test('rebase: no local cloud-visible changes adopts the remote snapshot', () => {
  const base = makeLeague();
  const local = clone(base);
  local.userTeamId = 'E2'; // per-device field only
  local.cloudRev = 5;
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.players = remote.players.map((p) => (p.id === 'p1' ? { ...p, ratings: { ...p.ratings, overall: 83 } } : p));

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'adopt-remote');
});

test('rebase: concurrent news and trade-history prepends merge without conflict', () => {
  const base = makeLeague();
  base.news = [{ id: 'n1', text: 'tip-off', day: 1 } as never];
  base.tradeHistory = [{ id: 't1', kind: 'two-team' } as never];
  const local = clone(base);
  local.news = [{ id: 'n-local', text: 'Trade agreed', day: 2 } as never, ...(base.news ?? [])];
  local.tradeHistory = [{ id: 't-local', kind: 'two-team' } as never, ...(base.tradeHistory ?? [])];
  local.watchlistIds = ['p1'];

  const remote = clone(base);
  remote.cloudRev = 9;
  remote.news = [{ id: 'n-remote', text: 'Recap', day: 2 } as never, ...(base.news ?? [])];
  remote.tradeHistory = [{ id: 't-remote', kind: 'two-team' } as never, ...(base.tradeHistory ?? [])];
  remote.players = remote.players.map((p) =>
    p.id === 'p2' ? { ...p, ratings: { ...p.ratings, overall: 77 } } : p
  );

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind !== 'merged') return;
  const newsIds = (result.snapshot.news ?? []).map((n) => (n as { id?: string }).id);
  assert.deepEqual(newsIds, ['n-local', 'n-remote', 'n1']);
  const tradeIds = (result.snapshot.tradeHistory ?? []).map((t) => (t as { id?: string }).id);
  assert.deepEqual(tradeIds, ['t-local', 't-remote', 't1']);
  assert.equal(result.snapshot.watchlistIds?.[0], 'p1');
  assert.equal(result.snapshot.players.find((p) => p.id === 'p2')?.ratings.overall, 77);
});

test('rebase: concurrent prepends onto a capped news feed keep both new items', () => {
  const base = makeLeague();
  const baseNews = Array.from({ length: 100 }, (_, i) => ({
    id: `n${i}`,
    text: `story ${i}`,
    day: i,
  })) as unknown as NonNullable<LeagueSnapshot['news']>;
  base.news = baseNews;
  // Each side prepends one item and trims the oldest to stay at the 100-item cap.
  const local = clone(base);
  local.news = [{ id: 'n-local', text: 'Trade agreed', day: 101 } as never, ...baseNews.slice(0, 99)];
  local.watchlistIds = ['p1'];
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.news = [{ id: 'n-remote', text: 'Recap', day: 101 } as never, ...baseNews.slice(0, 99)];

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind !== 'merged') return;
  const news = result.snapshot.news ?? [];
  assert.equal(news.length, 100);
  assert.deepEqual(
    news.slice(0, 2).map((n) => (n as { id?: string }).id),
    ['n-local', 'n-remote']
  );
  assert.equal((news[2] as { id?: string }).id, 'n0');
  assert.ok(!news.some((n) => (n as { id?: string }).id === 'n99'));
});

test('rebase: concurrent live-draft trade and pick result conflict', () => {
  const draftOffseason = {
    phase: 'draft',
    seasonYear: 2026,
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects: [],
    draftOrder: [
      { pick: 1, teamId: 'E1', originalTeamId: 'E1', playerId: null, round: 1 },
      { pick: 2, teamId: 'E2', originalTeamId: 'E2', playerId: null, round: 1 },
    ],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 5,
    news: [],
  } as NonNullable<LeagueSnapshot['offseason']>;
  const base: LeagueSnapshot = { ...makeLeague(), offseason: draftOffseason };
  const local = clone(base);
  // Local trade moves pick 1 ownership.
  local.offseason!.draftOrder[0].teamId = 'E2';
  local.futurePicks = [
    { id: 'e1-2027-1', seasonYear: 2027, round: 1, originalTeamId: 'E1', ownerTeamId: 'E2' },
  ];
  const remote = clone(base);
  remote.cloudRev = 12;
  // Remote live draft uses pick 1 on the same tick.
  remote.offseason!.draftOrder[0].playerId = 'prospect-1';
  remote.players = [...remote.players, makePlayer({ id: 'prospect-1', teamId: 'E1', ovr: 70 })];

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'conflict');
});

test('rebase: shared box scores union with remote winning duplicate ids', () => {
  const base = makeLeague();
  const local = clone(base);
  local.sharedBoxScores = { g1: { box: 'local' } as never, g2: { box: 'local2' } as never };
  local.watchlistIds = ['p1'];
  const remote = clone(base);
  remote.cloudRev = 9;
  remote.sharedBoxScores = { g2: { box: 'remote2' } as never, g3: { box: 'remote3' } as never };
  remote.players = remote.players.map((p) => (p.id === 'p2' ? { ...p, ratings: { ...p.ratings, overall: 75 } } : p));

  const result = rebaseSnapshot(base, local, remote);
  assert.equal(result.kind, 'merged');
  if (result.kind === 'merged') {
    const boxes = result.snapshot.sharedBoxScores ?? {};
    assert.equal(Object.keys(boxes).length, 3);
    assert.equal((boxes.g2 as unknown as { box: string }).box, 'remote2');
    assert.equal((boxes.g1 as unknown as { box: string }).box, 'local');
  }
});
