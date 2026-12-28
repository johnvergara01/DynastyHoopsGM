/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deliverLeaguePushes,
  leaguePushEvents,
  type PushState,
  type PushStateStore,
} from '../src/engine/draftPush';
import {
  applyReceiptResults,
  draftPushEvent,
  parsePushState,
  pendingReceiptIds,
  RECEIPT_MIN_AGE_MS,
  snapshotPushRoutes,
} from '../scripts/draftPush';
import { makeSnapshotShell, makeTeam } from './helpers';
import type { ScheduledGame } from '../src/engine/types';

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

// ---------------------------------------------------------------------------
// League alerts: trade offers, GM proposals, three-team approvals, deadline.
// ---------------------------------------------------------------------------

function memStore(initial: PushState = { sent: {} }): PushStateStore & { state: PushState } {
  const store = {
    state: initial,
    async load() { return store.state; },
    async save(state: PushState) { store.state = state; },
  };
  return store;
}

test('leaguePushEvents detects trade offers, proposals, three-team approvals and deadline', () => {
  const claimed = { ...makeTeam('A'), ownerUserId: 'gm-a' };
  const cpu = makeTeam('B');
  const s = makeSnapshotShell([claimed, cpu], [], {
    pendingTradeOffers: [{
      id: 'offer-1', fromTeamId: 'B', toTeamId: 'A',
      cpuPlayerIds: [], userPlayerIds: [], cpuPickIds: [], userPickIds: [], createdGameDay: 5,
    }],
    pendingUserTrades: [{
      id: 'ut-1', fromTeamId: 'B', toTeamId: 'A',
      fromPlayerIds: [], toPlayerIds: [], fromPickIds: [], toPickIds: [],
      createdGameDay: 5, seasonYear: 2026, submittedAt: new Date(0).toISOString(),
    }],
    pendingThreeTeamTrades: [{
      id: 'tt-1', proposerTeamId: 'A', teamIds: ['A', 'B', 'C'],
      legs: [], approvedTeamIds: ['A'],
      submittedAt: new Date(0).toISOString(), seasonYear: 2026,
    }],
  });
  // Team C is unclaimed CPU — its three-team leg should not produce an event.
  const events = leaguePushEvents(s);
  const kinds = events.map((e) => e.data.kind);
  assert.ok(kinds.includes('trade-offer'));
  assert.ok(kinds.includes('trade-proposal'));
  assert.ok(!kinds.includes('three-team')); // only unapproved team is CPU B

  const claimed3 = { ...makeTeam('C'), ownerUserId: 'gm-c' };
  const s2 = { ...s, teams: [...s.teams, claimed3] };
  const threeTeam = leaguePushEvents(s2).find((e) => e.data.kind === 'three-team');
  assert.equal(threeTeam?.route, `${s.league.id}:C`);
  assert.equal(threeTeam?.data.tradeId, 'tt-1');
});

test('leaguePushEvents routes accepted-trade alerts to the proposer', () => {
  const proposer = { ...makeTeam('A'), ownerUserId: 'gm-a' };
  const responder = { ...makeTeam('B'), ownerUserId: 'gm-b' };
  const s = makeSnapshotShell([proposer, responder], [], {
    leagueAlerts: [{
      id: 'ut-1-accepted', teamId: 'A', kind: 'trade-accepted',
      title: 'Trade accepted', body: 'Trade agreed: A send X to B for Y',
      createdAt: new Date(0).toISOString(),
    }],
  });
  const event = leaguePushEvents(s).find((e) => e.data.kind === 'trade-accepted');
  assert.equal(event?.route, `${s.league.id}:A`);
  assert.equal(event?.event, `alert:${s.league.id}:ut-1-accepted`);
  assert.equal(event?.title, 'Trade accepted');
  assert.equal(event?.data.teamId, 'A');
  // Unclaimed teams never receive alerts.
  const unclaimed = { ...s, teams: [makeTeam('A'), responder] };
  assert.equal(leaguePushEvents(unclaimed).filter((e) => e.data.kind === 'trade-accepted').length, 0);
});

test('leaguePushEvents deadline reminder fires once per bucket window', () => {
  const games: ScheduledGame[] = [];
  for (let day = 1; day <= 82; day++) {
    games.push({ id: `g${day}`, gameDay: day, homeTeamId: 'A', awayTeamId: 'B', played: false });
  }
  const base = makeSnapshotShell(
    [{ ...makeTeam('A'), ownerUserId: 'gm-a' }, makeTeam('B')],
    [],
    { schedule: games }
  );
  // Deadline = round(82 * 0.75) = 62. Day 59 -> 3 days left (bucket t3).
  const s = { ...base, league: { ...base.league, currentGameDay: 59 } };
  const events = leaguePushEvents(s);
  const deadline = events.filter((e) => e.data.kind === 'deadline');
  assert.equal(deadline.length, 1);
  assert.equal(deadline[0].route, `${s.league.id}:A`);
  assert.match(deadline[0].event, /:t3$/);
  assert.match(deadline[0].body, /3 days left/);
  // Day 70 is past the deadline — no reminder.
  const after = { ...base, league: { ...base.league, currentGameDay: 70 } };
  assert.equal(leaguePushEvents(after).filter((e) => e.data.kind === 'deadline').length, 0);
  // Too early (day 40 -> 22 days left) — no reminder.
  const early = { ...base, league: { ...base.league, currentGameDay: 40 } };
  assert.equal(leaguePushEvents(early).filter((e) => e.data.kind === 'deadline').length, 0);
});

test('deliverLeaguePushes batches sends, dedupes and skips invalid tokens', async () => {
  const s = makeSnapshotShell(
    [
      { ...makeTeam('A'), ownerUserId: 'gm-a', draftPushToken: 'ExpoPushToken[aaa]' },
      { ...makeTeam('B'), ownerUserId: 'gm-b', draftPushToken: 'bad-token' },
    ],
    [],
    {
      pendingUserTrades: [{
        id: 'ut-1', fromTeamId: 'A', toTeamId: 'B',
        fromPlayerIds: [], toPlayerIds: [], fromPickIds: [], toPickIds: [],
        createdGameDay: 5, seasonYear: 2026, submittedAt: new Date(0).toISOString(),
      }],
    }
  );
  // Team B's token is invalid -> no send for its proposal. Team A gets the offer
  // only if it has an event — proposals route to the receiver (B), so force a
  // CPU offer to A instead for a positive case.
  const s2 = {
    ...s,
    pendingTradeOffers: [{
      id: 'offer-1', fromTeamId: 'B', toTeamId: 'A',
      cpuPlayerIds: [], userPlayerIds: [], cpuPickIds: [], userPickIds: [], createdGameDay: 5,
    }],
  };
  const store = memStore();
  const calls: { url: string; body: unknown }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket-1' }] }), { status: 200 });
  }) as typeof fetch;
  try {
    await deliverLeaguePushes(s2, store);
    assert.equal(calls.length, 1);
    const sent = calls[0].body as { to: string; data: { kind: string } }[];
    // Only team A's offer is deliverable (B's token is invalid and the
    // proposal routes to B anyway).
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'ExpoPushToken[aaa]');
    assert.equal(sent[0].data.kind, 'trade-offer');
    // Second run is deduped — no further fetch.
    await deliverLeaguePushes(s2, store);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});
