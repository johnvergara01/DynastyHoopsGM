/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { stepSharedLeague, withLeagueRandom } from '../src/engine/sharedLeagueStep';
import { createFreshLeagueSnapshot } from '../src/storage/leagueFactory';
import { withSeededRandom } from './helpers';

test('shared league ticks agree across devices', () => {
  const league = withSeededRandom(1234, () => createFreshLeagueSnapshot());
  const teams = league.teams.map((t, i) => i < 2 ? { ...t, ownerUserId: 'gm-' + i } : t);
  const due = Date.parse(league.league.nextSimTimestamp);
  const a = stepSharedLeague({ ...league, teams, userTeamId: teams[0].id }, due);
  const b = stepSharedLeague({ ...league, teams, userTeamId: teams[1].id }, due);
  assert.equal(a.simulated, true);
  assert.deepEqual({ ...a.snapshot, userTeamId: '' }, { ...b.snapshot, userTeamId: '' });
  assert.ok(Object.keys(a.snapshot.sharedBoxScores ?? {}).length > 0);
});

test('league random stream is repeatable and restored after errors', () => {
  const original = Math.random;
  assert.equal(withLeagueRandom('tick', () => Math.random()), withLeagueRandom('tick', () => Math.random()));
  assert.throws(() => withLeagueRandom('tick', () => { throw new Error('stop'); }));
  assert.equal(Math.random, original);
});
