/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceLiveDraft, startDraftClock, submitLiveDraftPick, toggleDraftWatchlist } from '../src/engine/liveDraft';
import { syncDraftOrderWithPicks } from '../src/engine/draft';
import type { LeagueSnapshot } from '../src/engine/types';
import { makePick, makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function draftFixture(): LeagueSnapshot {
  return makeSnapshotShell(
    [{ ...makeTeam('A'), ownerUserId: 'gm-a', draftWatchlistIds: ['low'] },
      makeTeam('B'), { ...makeTeam('C'), ownerUserId: 'gm-c' }],
    [],
    { offseason: {
      phase: 'draft', seasonYear: 2026, report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 }, expiringPlayerIds: [], prospects: [
        makePlayer({ id: 'high', teamId: null, ovr: 85 }),
        makePlayer({ id: 'low', teamId: null, ovr: 65 }),
        makePlayer({ id: 'other', teamId: null, ovr: 75 }),
      ],
      draftOrder: [
        { pick: 1, teamId: 'A', playerId: null, round: 1 },
        { pick: 2, teamId: 'B', playerId: null, round: 1 },
        { pick: 3, teamId: 'C', playerId: null, round: 1 },
      ],
      lottery: [], freeAgencyDay: 0, freeAgencyDays: 5, news: [],
    } }
  );
}

test('live draft preserves the deadline and uses the team watchlist on expiry', () => {
  const initial = draftFixture();
  const started = startDraftClock(initial, 1000);
  assert.equal(started.offseason?.draftClock?.deadline, new Date(301000).toISOString());
  assert.equal(startDraftClock(started, 2000), started);
  assert.equal(advanceLiveDraft(started, 300999).changed, false);
  const expired = advanceLiveDraft(started, 301000);
  assert.equal(expired.snapshot.offseason?.draftOrder[0].playerId, 'low');
  assert.equal(initial.offseason?.draftOrder[0].playerId, null);
  assert.equal(submitLiveDraftPick(started, 'high', 301000).ok, false);
});

test('live draft advances CPU picks and waits for the next claimed team', () => {
  const started = startDraftClock(draftFixture(), 1000);
  const submitted = submitLiveDraftPick(started, 'high', 2000);
  assert.equal(submitted.ok, true);
  assert.ok(submitted.data);
  const cpu = advanceLiveDraft(submitted.data, 2000);
  assert.equal(cpu.snapshot.offseason?.draftOrder[1].playerId !== null, true);
  assert.equal(cpu.snapshot.offseason?.draftClock?.pick, 3);
  assert.equal(advanceLiveDraft(cpu.snapshot, 2001).changed, false);
  assert.equal(submitLiveDraftPick(cpu.snapshot, 'other', 2001).ok, false);
});



test('draft watchlist changes only the current team and preserves order', () => {
  const initial = draftFixture();
  const added = toggleDraftWatchlist(initial, 'high');
  assert.deepEqual(added.teams[0].draftWatchlistIds, ['low', 'high']);
  assert.deepEqual(initial.teams[0].draftWatchlistIds, ['low']);
  const removed = toggleDraftWatchlist(added, 'low');
  assert.deepEqual(removed.teams[0].draftWatchlistIds, ['high']);
  assert.equal(toggleDraftWatchlist(removed, 'missing'), removed);
});

test('invalid clock input leaves the draft unchanged', () => {
  const initial = draftFixture();
  assert.deepEqual(advanceLiveDraft(initial, NaN), { snapshot: initial, changed: false });
});

test('a traded on-clock pick gets a fresh timer for the new team', () => {
  const teams = [
    { ...makeTeam('A'), ownerUserId: 'gm-a' },
    { ...makeTeam('B'), ownerUserId: 'gm-b' },
  ];
  const base = makeSnapshotShell(teams, [], {
    futurePicks: [makePick('a-2027-1', 2027, 1, 'A'), makePick('b-2027-1', 2027, 1, 'B')],
    offseason: {
      phase: 'draft',
      seasonYear: 2026,
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [makePlayer({ id: 'p1', teamId: null, ovr: 80 })],
      draftOrder: [
        { pick: 1, teamId: 'A', originalTeamId: 'A', playerId: null, round: 1 },
        { pick: 2, teamId: 'B', originalTeamId: 'B', playerId: null, round: 1 },
      ],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 5,
      news: [],
    },
  });
  const started = startDraftClock(base, 1000);
  assert.equal(started.offseason?.draftClock?.deadline, new Date(301000).toISOString());
  const moved: LeagueSnapshot = {
    ...started,
    futurePicks: (started.futurePicks ?? []).map((fp) =>
      fp.id === 'a-2027-1' ? { ...fp, ownerTeamId: 'B' } : fp
    ),
  };
  const synced = syncDraftOrderWithPicks(moved);
  assert.equal(synced.offseason?.draftOrder[0].teamId, 'B');
  assert.equal(synced.offseason?.draftClock, undefined, 'the old team deadline is cleared');
  const atOldDeadline = advanceLiveDraft(synced, 301000);
  assert.equal(atOldDeadline.snapshot.offseason?.draftOrder[0].playerId, null);
  assert.equal(
    atOldDeadline.snapshot.offseason?.draftClock?.deadline,
    new Date(601000).toISOString(),
    'the new team gets a full timer'
  );
});
