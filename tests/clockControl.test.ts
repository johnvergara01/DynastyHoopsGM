/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyClockCommand, requestClockCommand, setClockPaused } from '../src/engine/clockControl';
import { makeSnapshotShell, makeTeam } from './helpers';

const NOW = Date.parse('2026-12-25T12:00:00.000Z');

function clocked(overrides: Record<string, unknown> = {}) {
  const s = makeSnapshotShell(
    [{ ...makeTeam('A'), ownerUserId: 'gm-a' }, makeTeam('B')],
    [],
    {
      league: {
        ...makeSnapshotShell([], []).league,
        serverManagedClock: true,
        nextSimTimestamp: '2026-12-25T20:00:00.000Z',
        ...overrides,
      },
    }
  );
  return s;
}

test('pausing and resuming shifts the next simulation time', () => {
  const s = makeSnapshotShell([makeTeam('A')], []);
  const paused = setClockPaused(s, true, 1000);
  assert.equal(setClockPaused(paused, true, 2000), paused);
  const resumed = setClockPaused(paused, false, 4000);
  assert.equal(resumed.league.clockPausedAt, undefined);
  assert.equal(Date.parse(resumed.league.nextSimTimestamp), 3000);
  assert.equal(s.league.clockPausedAt, undefined);
});

test('requestClockCommand requires the shared clock and a claimed GM', () => {
  const local = makeSnapshotShell([makeTeam('A')], []);
  const denied = requestClockCommand(local, 'pause', 'gm-a', NOW);
  assert.equal(denied.ok, false);

  const s = clocked();
  assert.equal(requestClockCommand(s, 'pause', 'gm-nobody', NOW).ok, false);
  assert.equal(requestClockCommand(s, 'pause', '', NOW).ok, false);
});

test('first command issuer becomes commissioner; later GMs are rejected', () => {
  const base = clocked();
  const first = requestClockCommand(base, 'pause', 'gm-a', NOW);
  assert.equal(first.ok, true);
  assert.equal(first.snapshot?.league.commissionerUserId, 'gm-a');
  assert.equal(first.snapshot?.league.clockCommand?.action, 'pause');
  assert.equal(first.snapshot?.league.clockCommand?.requestedBy, 'gm-a');

  const second = requestClockCommand(first.snapshot!, 'advance', 'gm-b', NOW);
  assert.equal(second.ok, false);

  // A second claimed GM is still rejected once a commissioner exists.
  const twoGms = clocked();
  twoGms.teams = twoGms.teams.map((t) => (t.id === 'B' ? { ...t, ownerUserId: 'gm-b' } : t));
  const commissioned = requestClockCommand(twoGms, 'pause', 'gm-a', NOW).snapshot!;
  assert.equal(requestClockCommand(commissioned, 'advance', 'gm-b', NOW).ok, false);
});

test('applyClockCommand pauses, resumes and advances, then clears the command', () => {
  const base = clocked();
  const paused = requestClockCommand(base, 'pause', 'gm-a', NOW).snapshot!;
  const appliedPause = applyClockCommand(paused, NOW + 1000);
  assert.equal(appliedPause.consumed, true);
  assert.equal(appliedPause.advance, false);
  assert.equal(appliedPause.snapshot.league.clockPausedAt, new Date(NOW + 1000).toISOString());
  assert.equal(appliedPause.snapshot.league.clockCommand, undefined);
  assert.equal(applyClockCommand(appliedPause.snapshot, NOW + 2000).consumed, false);

  const resumed = requestClockCommand(appliedPause.snapshot, 'resume', 'gm-a', NOW + 3000).snapshot!;
  const appliedResume = applyClockCommand(resumed, NOW + 4000);
  assert.equal(appliedResume.snapshot.league.clockPausedAt, undefined);
  // Deadlines shifted by the pause length (3s).
  assert.equal(Date.parse(appliedResume.snapshot.league.nextSimTimestamp), Date.parse('2026-12-25T20:00:03.000Z'));

  const advance = requestClockCommand(appliedResume.snapshot, 'advance', 'gm-a', NOW + 5000).snapshot!;
  const appliedAdvance = applyClockCommand(advance, NOW + 6000);
  assert.equal(appliedAdvance.consumed, true);
  assert.equal(appliedAdvance.advance, true);
  assert.equal(appliedAdvance.snapshot.league.clockCommand, undefined);
});

test('applyClockCommand drops stale commands older than 30 minutes', () => {
  const base = clocked({ commissionerUserId: 'gm-a' });
  const stale = {
    ...base,
    league: {
      ...base.league,
      clockCommand: {
        action: 'advance' as const,
        requestedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
        requestedBy: 'gm-a',
      },
    },
  };
  const applied = applyClockCommand(stale, NOW);
  assert.equal(applied.consumed, true);
  assert.equal(applied.advance, false);
  assert.equal(applied.snapshot.league.clockCommand, undefined);
});

test('applyClockCommand drops unauthorized commands without effect', () => {
  const base = clocked({ commissionerUserId: 'gm-a' });
  const forged = {
    ...base,
    league: {
      ...base.league,
      clockCommand: { action: 'pause' as const, requestedAt: new Date(NOW).toISOString(), requestedBy: 'gm-b' },
    },
  };
  const applied = applyClockCommand(forged, NOW);
  assert.equal(applied.consumed, true);
  assert.equal(applied.advance, false);
  assert.equal(applied.snapshot.league.clockPausedAt, undefined);
  assert.equal(applied.snapshot.league.clockCommand, undefined);
});
