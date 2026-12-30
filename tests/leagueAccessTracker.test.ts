/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { LeagueAccessTracker } from '../src/app/leagueAccessTracker';

test('access tracker caches only permanent failures and alerts once per code', () => {
  const tracker = new LeagueAccessTracker();
  assert.equal(tracker.recordFailure('L1', 'access_denied', 'Denied'), true);
  assert.equal(tracker.recordFailure('L1', 'access_denied', 'Denied'), false);
  // A denied check is not permanent: polls may check again.
  assert.equal(tracker.deadInfo('L1'), null);

  // A different code for the same league does not alert again, but a
  // permanent code still replaces the dead cache.
  assert.equal(tracker.recordFailure('L1', 'access_removed', 'Removed'), false);
  assert.deepEqual(tracker.deadInfo('L1'), { code: 'access_removed', message: 'Removed' });
  tracker.armRecheck('L1');
  assert.equal(tracker.recordFailure('L1', 'access_removed', 'Removed'), true);
});

test('access tracker clear lets a re-joined league sync again', () => {
  const tracker = new LeagueAccessTracker();
  assert.equal(tracker.recordFailure('L1', 'access_removed', 'Removed'), true);
  tracker.clear('L1');
  assert.equal(tracker.deadInfo('L1'), null);
  // After a clear the same failure alerts fresh (e.g. removed again later).
  assert.equal(tracker.recordFailure('L1', 'access_removed', 'Removed'), true);
});

test('access tracker armRecheck keeps the dead cache but allows one new alert', () => {
  const tracker = new LeagueAccessTracker();
  assert.equal(tracker.recordFailure('L1', 'league_not_found', 'Deleted'), true);
  tracker.armRecheck('L1');
  assert.deepEqual(tracker.deadInfo('L1'), { code: 'league_not_found', message: 'Deleted' });
  assert.equal(tracker.recordFailure('L1', 'league_not_found', 'Deleted'), true);
  assert.equal(tracker.recordFailure('L1', 'league_not_found', 'Deleted'), false);
  // Other leagues keep their alert state.
  assert.equal(tracker.recordFailure('L2', 'league_not_found', 'Deleted'), true);
  tracker.armRecheck('L1');
  assert.equal(tracker.recordFailure('L2', 'league_not_found', 'Deleted'), false);
});

test('access tracker clearAll removes every cached league', () => {
  const tracker = new LeagueAccessTracker();
  tracker.recordFailure('L1', 'not_found', 'Missing');
  tracker.recordFailure('L2', 'league_not_found', 'Deleted');
  tracker.clearAll();
  assert.equal(tracker.deadInfo('L1'), null);
  assert.equal(tracker.deadInfo('L2'), null);
  assert.equal(tracker.recordFailure('L1', 'not_found', 'Missing'), true);
});
