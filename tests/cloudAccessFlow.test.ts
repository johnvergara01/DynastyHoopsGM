/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessAlertTitle,
  membershipFailureDecision,
  prepareManualSync,
  skipCloudCheck,
  type ManualSyncGateDeps,
} from '../src/app/cloudAccessFlow';

test('accessAlertTitle maps access codes to their alert title', () => {
  assert.equal(accessAlertTitle('league_not_found'), 'League Deleted');
  assert.equal(accessAlertTitle('access_removed'), 'League Access');
  assert.equal(accessAlertTitle('access_denied'), 'League Access');
  assert.equal(accessAlertTitle('not_found'), 'League Access');
  assert.equal(accessAlertTitle('invalid_input'), 'League Unavailable');
  assert.equal(accessAlertTitle('offline'), 'League Unavailable');
  assert.equal(accessAlertTitle(undefined), 'League Unavailable');
});

test('membershipFailureDecision routes membership failures', () => {
  assert.equal(membershipFailureDecision('league_not_found', { rejoinSuppressed: false }), 'report');
  assert.equal(membershipFailureDecision('access_removed', { rejoinSuppressed: false }), 'report');
  assert.equal(membershipFailureDecision('access_denied', { rejoinSuppressed: false }), 'report');
  assert.equal(membershipFailureDecision('not_found', { rejoinSuppressed: false }), 'report');
  assert.equal(membershipFailureDecision('needs_password', { rejoinSuppressed: false }), 'rejoin');
  assert.equal(membershipFailureDecision('needs_password', { rejoinSuppressed: true }), 'ignore');
  assert.equal(membershipFailureDecision('offline', { rejoinSuppressed: false }), 'offline');
  assert.equal(membershipFailureDecision('session_failed', { rejoinSuppressed: false }), 'offline');
  assert.equal(membershipFailureDecision('rate_limited', { rejoinSuppressed: false }), 'ignore');
});

test('skipCloudCheck only skips cached failures when not forced', () => {
  assert.equal(skipCloudCheck(null, false), false);
  assert.equal(skipCloudCheck(null, true), false);
  assert.equal(skipCloudCheck({ code: 'league_not_found', message: 'Deleted' }, false), true);
  assert.equal(skipCloudCheck({ code: 'league_not_found', message: 'Deleted' }, true), false);
});

function fakeGate(overrides: Partial<ManualSyncGateDeps> & { pending?: boolean } = {}) {
  const state = {
    pending: overrides.pending ?? false,
    conflict: false,
    alerts: 0,
    armed: [] as string[],
    retried: 0,
  };
  const deps: ManualSyncGateDeps = {
    armRecheck: (id) => state.armed.push(id),
    hasPendingPush: () => state.pending,
    retryPendingPush: async () => {
      state.retried += 1;
      return !state.pending;
    },
    conflictPromptOpen: () => state.conflict,
    accessAlertCount: () => state.alerts,
    ...overrides,
  };
  return { state, deps };
}

test('prepareManualSync re-arms the league and is ready with no pending push', async () => {
  const { state, deps } = fakeGate();
  assert.equal(await prepareManualSync(deps, 'L1'), 'ready');
  assert.deepEqual(state.armed, ['L1']);
  assert.equal(state.retried, 0);
});

test('prepareManualSync retries a pending push and pulls once it succeeds', async () => {
  const { state, deps } = fakeGate({ pending: true });
  const originalRetry = deps.retryPendingPush;
  deps.retryPendingPush = async () => {
    state.pending = false;
    return originalRetry();
  };
  assert.equal(await prepareManualSync(deps, 'L1'), 'ready');
  assert.equal(state.retried, 1);
});

test('prepareManualSync stops when a terminal retry alerts or a conflict opens', async () => {
  const alerted = fakeGate({
    pending: true,
    retryPendingPush: async () => {
      alerted.state.pending = false;
      alerted.state.alerts += 1;
      return false;
    },
  });
  assert.equal(await prepareManualSync(alerted.deps, 'L1'), 'access-alerted');

  const conflict = fakeGate({
    pending: true,
    retryPendingPush: async () => {
      conflict.state.pending = false;
      conflict.state.conflict = true;
      conflict.state.alerts += 1;
      return false;
    },
  });
  // A conflict prompt wins over the alert (it already offers Keep Mine / Load Latest).
  assert.equal(await prepareManualSync(conflict.deps, 'L1'), 'conflict');
});

test('prepareManualSync reports a still-failing pending push', async () => {
  const { deps } = fakeGate({ pending: true });
  assert.equal(await prepareManualSync(deps, 'L1'), 'pending-push-failed');
});

test('prepareManualSync stops after a terminal retry even when no new alert fires', async () => {
  // A terminal retry clears the pending push without emitting a new alert
  // (for example an already-shown failure). The gate must not report
  // pending-push-failed and the caller proceeds to the membership check.
  const { state, deps } = fakeGate({
    pending: true,
    retryPendingPush: async () => {
      state.pending = false;
      return false;
    },
  });
  assert.equal(await prepareManualSync(deps, 'L1'), 'ready');
  assert.equal(state.pending, false);
});
