/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateFreeAgencyDay, submitFreeAgentOffer, withdrawFreeAgentOffer } from '../src/engine/freeAgency';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

test('shared free agency keeps offers scoped to each GM', () => {
  const teams = ['A', 'B'].map((id) => ({ ...makeTeam(id), ownerUserId: 'gm-' + id }));
  const players = [
    ...teams.flatMap((t) => Array.from({ length: 10 }, (_, i) => makePlayer({ id: t.id + i, teamId: t.id, ovr: 70, salaryM: 5 }))),
    makePlayer({ id: 'free', teamId: null, ovr: 75, age: 26 }),
  ];
  const initial = makeSnapshotShell(teams, players, { offseason: {
    seasonYear: 2026, phase: 'freeAgency', report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [], prospects: [], draftOrder: [], lottery: [], freeAgencyDay: 0, freeAgencyDays: 5, news: [],
  } });
  const a = submitFreeAgentOffer(initial, 'free', 20_000_000, 2);
  assert.ok(a.data);
  const b = submitFreeAgentOffer({ ...a.data, userTeamId: 'B' }, 'free', 35_000_000, 2);
  assert.ok(b.data);
  assert.equal(b.data.offseason?.userOffers?.length, 2);
  const withdrawn = withdrawFreeAgentOffer(b.data, 'free');
  assert.deepEqual(withdrawn.offseason?.userOffers?.map((o) => o.teamId), ['A']);
  const resolved = withSeededRandom(123, () => simulateFreeAgencyDay(b.data!));
  assert.equal(resolved.players.find((p) => p.id === 'free')?.teamId, 'B');
});
