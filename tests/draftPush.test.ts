/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReceiptResults,
  draftPushEvent,
  parsePushState,
  pendingReceiptIds,
  RECEIPT_MIN_AGE_MS,
  snapshotPushRoutes,
} from '../scripts/draftPush';
import { makeSnapshotShell, makeTeam } from './helpers';

test('draft push targets only a claimed, active team', () => {
  const s = makeSnapshotShell([{ ...makeTeam('A'), ownerUserId: 'gm-a' }], [], {
    offseason: {
      phase: 'draft', seasonYear: 2026,
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [], prospects: [],
      draftOrder: [{ pick: 1, teamId: 'A', playerId: null, round: 1 }],
      lottery: [], freeAgencyDay: 0, freeAgencyDays: 5, news: [],
    },
  });
  const event = draftPushEvent(s);
  assert.equal(event?.route, s.league.id + ':A');
  assert.equal(event?.pick, 1);
  assert.equal(draftPushEvent({ ...s, teams: [{ ...s.teams[0], cpuAutopilot: true }] }), null);
  assert.equal(draftPushEvent({ ...s, teams: [makeTeam('A')] }), null);
});

test('snapshotPushRoutes maps registered team tokens to league routes', () => {
  const s = makeSnapshotShell(
    [
      { ...makeTeam('A'), draftPushToken: 'ExpoPushToken[abc123]' },
      { ...makeTeam('B'), draftPushToken: 'not-a-token' },
      makeTeam('C'),
    ],
    []
  );
  assert.deepEqual(snapshotPushRoutes(s), { [`${s.league.id}:A`]: 'ExpoPushToken[abc123]' });
  assert.deepEqual(snapshotPushRoutes(makeSnapshotShell([makeTeam('A')], [])), {});
});

test('parsePushState accepts the legacy event-id list and the record format', () => {
  const legacy = parsePushState(['evt-1', 'evt-2', 42]);
  assert.deepEqual(Object.keys(legacy.sent).sort(), ['evt-1', 'evt-2']);

  const modern = parsePushState({
    sent: {
      'evt-1': { ticketId: 't-1', sentAt: '2026-12-25T00:00:00.000Z', receipt: 'ok' },
      'evt-2': { sentAt: 'not-a-date' },
      'evt-3': 'garbage',
    },
  });
  assert.equal(modern.sent['evt-1'].ticketId, 't-1');
  assert.equal(modern.sent['evt-1'].receipt, 'ok');
  assert.equal(modern.sent['evt-2'].sentAt, 'not-a-date');
  assert.equal(modern.sent['evt-3'], undefined);
  assert.deepEqual(parsePushState(null).sent, {});
  assert.deepEqual(parsePushState('nope').sent, {});
});

test('pendingReceiptIds only returns old-enough tickets without a receipt', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z');
  const old = new Date(now - RECEIPT_MIN_AGE_MS - 1000).toISOString();
  const fresh = new Date(now - 1000).toISOString();
  const state = parsePushState({
    sent: {
      a: { ticketId: 't-old', sentAt: old },
      b: { ticketId: 't-fresh', sentAt: fresh },
      c: { ticketId: 't-done', sentAt: old, receipt: 'ok' },
      d: { sentAt: old },
    },
  });
  assert.deepEqual(pendingReceiptIds(state, now), ['t-old']);
});

test('applyReceiptResults records ok and error outcomes by ticket id', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z');
  const old = new Date(now - RECEIPT_MIN_AGE_MS - 1000).toISOString();
  const state = parsePushState({
    sent: {
      a: { ticketId: 't-1', sentAt: old },
      b: { ticketId: 't-2', sentAt: old },
    },
  });
  const applied = applyReceiptResults(state, {
    't-1': { status: 'ok' },
    't-2': { status: 'error', details: { error: 'DeviceNotRegistered' } },
    't-unknown': { status: 'ok' },
  });
  assert.equal(applied.state.sent.a.receipt, 'ok');
  assert.equal(applied.state.sent.b.receipt, 'error: DeviceNotRegistered');
  assert.deepEqual(applied.failures, ['b: DeviceNotRegistered']);
  // Receipts are idempotent: a second application changes nothing.
  const again = applyReceiptResults(applied.state, { 't-1': { status: 'ok' } });
  assert.equal(again.state.sent.a.receipt, 'ok');
  assert.deepEqual(again.failures, []);
});
