/// <reference types="node" />
/**
 * Pending CPU trade resolution (multiplayer prep):
 *  - conflicting offers: CPU takes the best offer, declines the rest
 *  - non-conflicting offers: all go through
 *  - deadline passed / user-claimed target: declined
 *  - simulateLeagueDay resolves the queue at day start
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolvePendingCpuTrades } from '../src/engine/pendingTrades';
import { advanceOffseasonClock } from '../src/engine/offseasonClock';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import type { LeagueSnapshot, PendingCpuTrade, Player, Team } from '../src/engine/types';
import { makePick, makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const CAP = 140_000_000;
const POS = ['PG', 'SG', 'SF', 'PF', 'C'] as const;

function addRoster(
  teams: Team[],
  players: Player[],
  id: string,
  ownerUserId: string | null,
  stars: { id: string; ovr: number; salaryM: number }[] = []
) {
  const team = { ...makeTeam(id, { city: id, name: 'Club' }), ownerUserId };
  teams.push(team);
  const roster: Player[] = [];
  for (let i = 0; i < 10; i++) {
    const star = stars[i];
    const p = makePlayer({
      id: star?.id ?? `${id.toLowerCase()}-p${i + 1}`,
      teamId: id,
      pos: POS[i % POS.length],
      ovr: star?.ovr ?? 70,
      age: 27,
      salaryM: star?.salaryM ?? 2,
      years: 2,
      jersey: i + 1,
    });
    players.push(p);
    roster.push(p);
  }
  team.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
}

function makeWorld() {
  const teams: Team[] = [];
  const players: Player[] = [];
  addRoster(teams, players, 'U1', 'gm-1', [{ id: 'u1star', ovr: 92, salaryM: 20 }]);
  addRoster(teams, players, 'U2', 'gm-2', [
    { id: 'u2star', ovr: 95, salaryM: 22 },
    { id: 'u2role', ovr: 78, salaryM: 4 },
  ]);
  addRoster(teams, players, 'CPU', null, [
    { id: 'cpuA', ovr: 66, salaryM: 2 },
    { id: 'cpuB', ovr: 68, salaryM: 2 },
  ]);
  return { teams, players };
}

function offer(
  overrides: Partial<PendingCpuTrade> & Pick<PendingCpuTrade, 'id' | 'fromTeamId' | 'toTeamId' | 'fromPlayerIds' | 'toPlayerIds'>
): PendingCpuTrade {
  return {
    fromPickIds: [],
    toPickIds: [],
    submittedAt: '2026-01-01T00:00:00.000Z',
    createdGameDay: 1,
    seasonYear: 2026,
    ...overrides,
  };
}

test('conflicting offers: CPU takes the best offer and declines the rest', () => {
  const { teams, players } = makeWorld();
  // U1 offers a 92 OVR star; U2 offers a 95 OVR star plus a role player.
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP },
    pendingCpuTrades: [
      offer({
        id: 'o1',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
        submittedAt: '2026-01-01T00:00:00.000Z',
      }),
      offer({
        id: 'o2',
        fromTeamId: 'U2',
        toTeamId: 'CPU',
        fromPlayerIds: ['u2star', 'u2role'],
        toPlayerIds: ['cpuA'],
        submittedAt: '2026-01-02T00:00:00.000Z',
      }),
    ],
  };
  const before = JSON.stringify(snap);

  const res = resolvePendingCpuTrades(snap);

  assert.equal(JSON.stringify(snap), before, 'input snapshot is not mutated');
  assert.deepEqual(res.executedIds, ['o2'], 'the better offer wins even when submitted later');
  assert.ok(res.rejected.some((r) => r.id === 'o1'));
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'U2');
  assert.equal(res.snapshot.players.find((p) => p.id === 'u1star')?.teamId, 'U1');
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuB')?.teamId, 'CPU');
  assert.deepEqual(res.snapshot.pendingCpuTrades, []);
  assert.equal(res.news.length, 1);
  assert.match(res.news[0].text, /Trade:/);
});

test('non-conflicting offers to the same CPU all go through', () => {
  const { teams, players } = makeWorld();
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP },
    pendingCpuTrades: [
      offer({
        id: 'o1',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
      }),
      offer({
        id: 'o2',
        fromTeamId: 'U2',
        toTeamId: 'CPU',
        fromPlayerIds: ['u2star'],
        toPlayerIds: ['cpuB'],
      }),
    ],
  };

  const res = resolvePendingCpuTrades(snap);

  assert.deepEqual(res.executedIds.sort(), ['o1', 'o2']);
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'U1');
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuB')?.teamId, 'U2');
  assert.equal(res.news.length, 2);
  assert.equal(res.rejected.length, 0);
});

test('offers are declined after the trade deadline', () => {
  const { teams, players } = makeWorld();
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP, currentGameDay: 10 },
    schedule: [
      {
        id: 'g-1',
        gameDay: 10,
        homeTeamId: 'U1',
        awayTeamId: 'CPU',
        played: false,
      },
    ],
    pendingCpuTrades: [
      offer({
        id: 'o1',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
      }),
    ],
  };

  const res = resolvePendingCpuTrades(snap);

  assert.deepEqual(res.executedIds, []);
  assert.match(res.rejected[0]?.reason ?? '', /deadline/i);
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'CPU');
  assert.deepEqual(res.snapshot.pendingCpuTrades, []);
});

test('an offer to a team that is now user-controlled is declined', () => {
  const { teams, players } = makeWorld();
  const claimedTeams = teams.map((t) => (t.id === 'CPU' ? { ...t, ownerUserId: 'gm-3' } : t));
  const base = makeSnapshotShell(claimedTeams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP },
    pendingCpuTrades: [
      offer({
        id: 'o1',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
      }),
    ],
  };

  const res = resolvePendingCpuTrades(snap);

  assert.deepEqual(res.executedIds, []);
  assert.match(res.rejected[0]?.reason ?? '', /user/i);
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'CPU');
});

test('simulateLeagueDay resolves pending CPU trades at the start of the day', () => {
  const { teams, players } = makeWorld();
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP, currentGameDay: 1 },
    schedule: [
      { id: 'g-1', gameDay: 1, homeTeamId: 'U1', awayTeamId: 'CPU', played: false },
      { id: 'g-2', gameDay: 1, homeTeamId: 'U2', awayTeamId: 'CPU', played: false },
    ],
    pendingCpuTrades: [
      offer({
        id: 'o1',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
      }),
    ],
  };

  const out = simulateLeagueDay(snap, false);

  assert.equal(out.simulated, true);
  assert.deepEqual(out.snapshot.pendingCpuTrades, []);
  assert.equal(out.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'U1');
  const tradeNews = (out.snapshot.news ?? []).filter((n) => n.text.startsWith('Trade:'));
  assert.equal(tradeNews.length, 1, 'pending CPU trade news appears exactly once');
});

test('pending CPU offers with a used draft pick are rejected', () => {
  const { teams, players } = makeWorld();
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP, currentGameDay: 100 },
    futurePicks: [makePick('u1-2027-1', 2027, 1, 'U1')],
    offseason: {
      phase: 'draft',
      seasonYear: 2026,
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [
        { pick: 1, teamId: 'U1', originalTeamId: 'U1', playerId: 'used-prospect', round: 1 },
      ],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 5,
      news: [],
    },
    pendingCpuTrades: [
      offer({
        id: 'o-stale',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: [],
        toPlayerIds: ['cpuA'],
        fromPickIds: ['u1-2027-1'],
      }),
    ],
  };
  const res = resolvePendingCpuTrades(snap);
  assert.deepEqual(res.executedIds, []);
  assert.match(res.rejected[0]?.reason ?? '', /no longer available/i);
  assert.equal(res.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'CPU');
  assert.equal(
    res.snapshot.futurePicks?.find((fp) => fp.id === 'u1-2027-1')?.ownerTeamId,
    'U1'
  );
});

test('advanceOffseasonClock resolves pending CPU trades and keeps the trade news', () => {
  const { teams, players } = makeWorld();
  const base = makeSnapshotShell(teams, players, { pendingCpuTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP, currentGameDay: 100 },
    offseason: { phase: 'draft' } as unknown as NonNullable<LeagueSnapshot['offseason']>,
    pendingCpuTrades: [
      offer({
        id: 'o-clock',
        fromTeamId: 'U1',
        toTeamId: 'CPU',
        fromPlayerIds: ['u1star'],
        toPlayerIds: ['cpuA'],
      }),
    ],
  };

  const out = advanceOffseasonClock(snap, false);

  assert.equal(out.simulated, false);
  assert.deepEqual(out.snapshot.pendingCpuTrades, []);
  assert.equal(out.snapshot.players.find((p) => p.id === 'cpuA')?.teamId, 'U1');
  const tradeNews = (out.snapshot.news ?? []).filter((n) => n.text.startsWith('Trade:'));
  assert.equal(tradeNews.length, 1, 'offseason clock keeps pending CPU trade news');
});
