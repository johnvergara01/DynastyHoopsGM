/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyClockCommand,
  canAdvanceLeagueTime,
  ensureLeagueCommissioner,
  isLeagueCommissioner,
  requestClockCommand,
  setClockPaused,
  setLeagueDraftTimerMinutes,
  setLeagueInactivitySeasons,
} from '../src/engine/clockControl';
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

test('applyClockCommand flags fastForward for the runner without advancing', () => {
  const base = clocked({ commissionerUserId: 'gm-a' });
  const commanded = {
    ...base,
    league: {
      ...base.league,
      clockCommand: {
        action: 'fastForward' as const,
        requestedAt: new Date(NOW).toISOString(),
        requestedBy: 'gm-a',
      },
    },
  };
  const applied = applyClockCommand(commanded, NOW + 1000);
  assert.equal(applied.consumed, true);
  assert.equal(applied.fastForward, true);
  assert.equal(applied.advance, false);
  assert.equal(applied.snapshot.league.clockCommand, undefined);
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

test('isLeagueCommissioner matches the commissioner or any claimed GM before one is set', () => {
  const base = clocked();
  // gm-a owns team A; no commissioner yet.
  assert.equal(isLeagueCommissioner(base, 'gm-a'), true);
  assert.equal(isLeagueCommissioner(base, 'gm-b'), false);
  assert.equal(isLeagueCommissioner(base, null), false);

  const commissioned = {
    ...base,
    league: { ...base.league, commissionerUserId: 'gm-a' },
  };
  assert.equal(isLeagueCommissioner(commissioned, 'gm-a'), true);
  // A second claimed GM is not commissioner once one is chosen.
  commissioned.teams = commissioned.teams.map((t) =>
    t.id === 'B' ? { ...t, ownerUserId: 'gm-b' } : t
  );
  assert.equal(isLeagueCommissioner(commissioned, 'gm-b'), false);
});

test('ensureLeagueCommissioner stamps the creator on deal, once', () => {
  const base = clocked();
  const stamped = ensureLeagueCommissioner(base, 'gm-a');
  assert.equal(stamped.league.commissionerUserId, 'gm-a');
  assert.equal(base.league.commissionerUserId, undefined);

  // Idempotent and ignores single-player leagues, unclaimed GMs and empty ids.
  assert.equal(ensureLeagueCommissioner(stamped, 'gm-b'), stamped);
  const singlePlayer = {
    ...base,
    league: { ...base.league, multiplayer: false },
  };
  assert.equal(ensureLeagueCommissioner(singlePlayer, 'gm-a'), singlePlayer);
  assert.equal(ensureLeagueCommissioner(base, 'gm-nobody'), base);
  assert.equal(ensureLeagueCommissioner(base, null), base);
});

test('league rule setters require the commissioner and validate values', () => {
  const base = clocked();
  const commissioned = {
    ...base,
    league: { ...base.league, commissionerUserId: 'gm-a' },
  };
  commissioned.teams = commissioned.teams.map((t) =>
    t.id === 'B' ? { ...t, ownerUserId: 'gm-b' } : t
  );

  const denied = setLeagueDraftTimerMinutes(commissioned, 10, 'gm-b');
  assert.equal(denied.ok, false);
  assert.match(denied.error ?? '', /commissioner/i);
  assert.equal(setLeagueInactivitySeasons(commissioned, 2, 'gm-b').ok, false);

  const timer = setLeagueDraftTimerMinutes(commissioned, 10, 'gm-a');
  assert.equal(timer.ok, true);
  assert.equal(timer.snapshot?.league.draftTimerMinutes, 10);
  const seasons = setLeagueInactivitySeasons(commissioned, 3, 'gm-a');
  assert.equal(seasons.ok, true);
  assert.equal(seasons.snapshot?.league.inactivitySeasons, 3);

  assert.equal(setLeagueDraftTimerMinutes(commissioned, 0, 'gm-a').ok, false);
  assert.equal(setLeagueDraftTimerMinutes(commissioned, 2.5, 'gm-a').ok, false);
  assert.equal(setLeagueInactivitySeasons(commissioned, 0, 'gm-a').ok, false);
});

test('canAdvanceLeagueTime: single-player always, shared leagues commissioner-only', () => {
  const single = makeSnapshotShell([makeTeam('A')], []);
  single.league.multiplayer = false;
  assert.equal(canAdvanceLeagueTime(single, null), true);
  assert.equal(canAdvanceLeagueTime(single, 'gm-nobody'), true);

  // A shared league with no claimed GMs is effectively single-player.
  const unclaimed = clocked();
  unclaimed.league.serverManagedClock = false;
  unclaimed.teams = unclaimed.teams.map((t) => ({ ...t, ownerUserId: null }));
  assert.equal(canAdvanceLeagueTime(unclaimed, 'gm-nobody'), true);

  // Shared league without a server clock: claimed GMs may advance until a
  // commissioner is set, then only the commissioner.
  const shared = clocked();
  shared.league.serverManagedClock = false;
  assert.equal(canAdvanceLeagueTime(shared, 'gm-a'), true);
  assert.equal(canAdvanceLeagueTime(shared, 'gm-nobody'), false);
  const commissioned = {
    ...shared,
    league: { ...shared.league, commissionerUserId: 'gm-a' },
  };
  commissioned.teams = commissioned.teams.map((t) =>
    t.id === 'B' ? { ...t, ownerUserId: 'gm-b' } : t
  );
  assert.equal(canAdvanceLeagueTime(commissioned, 'gm-a'), true);
  assert.equal(canAdvanceLeagueTime(commissioned, 'gm-b'), false);

  // A managed clock advances itself — nobody sims by hand.
  const managed = clocked({ commissionerUserId: 'gm-a' });
  assert.equal(canAdvanceLeagueTime(managed, 'gm-a'), false);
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
