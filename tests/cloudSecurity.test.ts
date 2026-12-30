/// <reference types="node" />
/**
 * Node tests for the Supabase security hardening helpers: password rules,
 * invite-code checks, cloud error classification, terminal access handling in
 * PersistController and the temporary multiplayer league id.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyCloudError,
  cloudErrorMessage,
  isTempLeagueId,
  isValidInviteCodeFormat,
  isTerminalAccessCode,
  normalizeInviteInput,
  utf8ByteLength,
  validateLeaguePassword,
  MAX_LEAGUE_PASSWORD_BYTES,
  MAX_STATE_JSON_BYTES,
} from '../src/storage/cloudAccess';
import { extractLeagueId } from '../src/utils/leagueId';
import { createLeagueShellSnapshot } from '../src/storage/leagueFactory';
import {
  type AlertButtonSpec,
  type AlertOptions,
} from '../src/app/alerts';
import {
  PersistController,
  type CloudPushResult,
  type PersistControllerDeps,
} from '../src/app/persistController';
import type { LeagueSnapshot } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function makeLeague(cloudRev = 3): LeagueSnapshot {
  const teams = [makeTeam('E1'), makeTeam('E2')];
  const players = [
    makePlayer({ id: 'p1', teamId: 'E1', ovr: 80, salaryM: 20 }),
    makePlayer({ id: 'p2', teamId: 'E2', ovr: 76, salaryM: 12 }),
  ];
  return {
    ...makeSnapshotShell(teams, players, {
      futurePicks: [],
      history: [],
      hallOfFame: [],
      news: [],
      newsSeenKey: 'news-1',
      watchlistIds: [],
    }),
    cloudRev,
  };
}

test('validateLeaguePassword: optional, 8-72 UTF-8 bytes', () => {
  assert.equal(validateLeaguePassword(null), null);
  assert.equal(validateLeaguePassword(undefined), null);
  assert.equal(validateLeaguePassword(''), null);
  assert.match(validateLeaguePassword('1234567') ?? '', /at least 8/);
  assert.equal(validateLeaguePassword('12345678'), null);
  assert.equal(validateLeaguePassword('a'.repeat(MAX_LEAGUE_PASSWORD_BYTES)), null);
  assert.match(
    validateLeaguePassword('a'.repeat(MAX_LEAGUE_PASSWORD_BYTES + 1)) ?? '',
    /too long/
  );
  // Multi-byte input is capped by bytes, not characters (bcrypt's 72-byte limit).
  assert.equal(utf8ByteLength('😀😀'), 8);
  assert.equal(validateLeaguePassword('😀😀'), null);
  assert.match(validateLeaguePassword('é'.repeat(37)) ?? '', /too long/);
  assert.equal(validateLeaguePassword('é'.repeat(36)), null);
});

test('invite code helpers: legacy and new random codes are valid; temp ids are not', () => {
  assert.equal(isTempLeagueId('pending-abc123'), true);
  assert.equal(isTempLeagueId('league-abc123'), false);
  assert.equal(isValidInviteCodeFormat('league-abc123'), true);
  assert.equal(isValidInviteCodeFormat('league-' + 'A1b2C3d4E5f6G7h8I9j0K1l2'), true);
  assert.equal(isValidInviteCodeFormat('league-'), false);
  assert.equal(isValidInviteCodeFormat('league-' + 'a'.repeat(40)), false);
  assert.equal(isValidInviteCodeFormat('pending-abc123'), false);
  assert.equal(
    normalizeInviteInput('Join my league! League ID: league-XyZ123 — see you'),
    'league-XyZ123'
  );
  assert.equal(extractLeagueId('league-XyZ123'), 'league-XyZ123');
  assert.equal(extractLeagueId('pending-abc'), 'pending-abc');
});

test('new multiplayer shells use a temporary pending id; single-player keeps the local id', () => {
  const single = createLeagueShellSnapshot('Local', 8, 5, false);
  assert.match(single.league.id, /^league-[a-z0-9]+$/);
  const multi = createLeagueShellSnapshot('Shared', 8, 5, true);
  assert.equal(isTempLeagueId(multi.league.id), true);
});

test('classifyCloudError: access denials are terminal; network errors are retryable', () => {
  const rls = classifyCloudError({ code: '42501', message: 'new row violates row-level security policy' });
  assert.equal(rls.kind, 'access_denied');
  assert.equal(rls.terminal, true);
  const forbidden = classifyCloudError({ status: 403, message: 'Forbidden' });
  assert.equal(forbidden.kind, 'access_denied');
  assert.equal(forbidden.terminal, true);
  const unauthorized = classifyCloudError({ status: 401, message: 'JWT expired' });
  assert.equal(unauthorized.kind, 'access_denied');
  assert.equal(unauthorized.terminal, true);
  const missing = classifyCloudError({ code: 'PGRST116', message: 'JSON object requested, 0 rows' });
  assert.equal(missing.kind, 'not_found');
  assert.equal(missing.terminal, true);
  const offline = classifyCloudError(new TypeError('Network request failed'));
  assert.equal(offline.kind, 'offline');
  assert.equal(offline.terminal, false);
  const limited = classifyCloudError({ status: 429, message: 'Too many requests' });
  assert.equal(limited.kind, 'rate_limited');
  assert.equal(limited.terminal, false);
  const big = classifyCloudError({ message: 'state_too_large' });
  assert.equal(big.kind, 'invalid_input');
  assert.equal(big.terminal, true);
  const other = classifyCloudError({ message: 'connection reset by peer' });
  assert.equal(other.kind, 'server_error');
  assert.equal(other.terminal, false);
  assert.equal(MAX_STATE_JSON_BYTES, 2 * 1024 * 1024);
});

test('cloudErrorMessage maps error codes to clear copy', () => {
  assert.equal(cloudErrorMessage('invalid_code_or_password'), 'Code or password is incorrect.');
  assert.match(cloudErrorMessage('rate_limited'), /Too many attempts/);
  assert.match(cloudErrorMessage('access_removed'), /removed by the commissioner/);
  assert.match(cloudErrorMessage('update_required'), /Update the app/);
  assert.match(cloudErrorMessage('offline'), /connection/);
  assert.equal(isTerminalAccessCode('access_removed'), true);
  assert.equal(isTerminalAccessCode('rate_limited'), false);
});

function createPersistHarness(overrides: Partial<PersistControllerDeps> = {}) {
  const alerts: { title: string; message?: string; buttons?: AlertButtonSpec[]; options?: AlertOptions }[] = [];
  const pushes: LeagueSnapshot[] = [];
  let offline = false;
  let latest: LeagueSnapshot | null = null;
  let accessMessages: string[] = [];
  const deps: PersistControllerDeps = {
    isCloudEnabled: () => true,
    maxBoxScores: 3,
    saveLocalSnapshot: async () => ({ ok: true }),
    pushSnapshotToCloud: async (snap) => {
      pushes.push(snap);
      return { synced: true, rev: (snap.cloudRev ?? 0) + 1 };
    },
    forcePushSnapshotToCloud: async (snap) => {
      pushes.push(snap);
      return { synced: true, rev: (snap.cloudRev ?? 0) + 1 };
    },
    pullLeagueFromCloud: async () => ({ snapshot: makeLeague(9) }),
    saveLocalBoxScores: async () => [],
    listStoredBoxScoreIds: async () => [],
    alert: (title, message, buttons, options) => alerts.push({ title, message, buttons, options }),
    onSnapshot: (update) => {
      latest = typeof update === 'function' ? update(latest) : update;
    },
    onBoxScores: () => {},
    onBoxScoreIds: () => {},
    onOfflineChange: (value) => {
      offline = value;
    },
    onAccessError: (message) => {
      accessMessages.push(message);
    },
    warn: () => {},
    ...overrides,
  };
  const controller = new PersistController(deps);
  return {
    controller,
    alerts,
    pushes,
    getOffline: () => offline,
    getLatest: () => latest,
    accessMessages,
  };
}

test('persist: a terminal 403 push clears the queue, stays online and alerts once', async () => {
  let terminal = true;
  const h = createPersistHarness({
    pushSnapshotToCloud: async (snap): Promise<CloudPushResult> => {
      h.pushes.push(snap);
      return terminal
        ? {
            synced: false,
            terminal: true,
            errorCode: 'access_denied',
            error: cloudErrorMessage('access_denied'),
          }
        : { synced: true, rev: 4 };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.controller.hasPendingPush(), false, 'terminal failure does not queue a retry');
  assert.equal(h.getOffline(), false, 'terminal access error is not shown as Offline');
  assert.deepEqual(h.accessMessages, [cloudErrorMessage('access_denied')]);

  // A second terminal push does not repeat the alert.
  await h.controller.persist(makeLeague(4));
  assert.equal(h.accessMessages.length, 1);
  assert.equal(h.controller.hasPendingPush(), false);
  // retryPendingPush has nothing queued to send.
  const pushCount = h.pushes.length;
  assert.equal(await h.controller.retryPendingPush(), false);
  assert.equal(h.pushes.length, pushCount);
});

test('PersistController owns access failures: report once, re-arm, clear, cache only permanent codes', () => {
  const h = createPersistHarness();
  const id = makeLeague().league.id;
  assert.equal(h.controller.accessAlertCount, 0);
  assert.equal(h.controller.reportAccessFailure(id, 'league_not_found', 'Deleted'), true);
  assert.equal(h.controller.accessAlertCount, 1);
  assert.deepEqual(h.accessMessages, ['Deleted']);
  assert.deepEqual(h.controller.deadLeagueInfo(id), {
    code: 'league_not_found',
    message: 'Deleted',
  });

  // The same failure does not alert again.
  assert.equal(h.controller.reportAccessFailure(id, 'league_not_found', 'Deleted'), false);
  assert.equal(h.accessMessages.length, 1);

  // Manual Sync recheck allows one new alert.
  h.controller.armAccessRecheck(id);
  assert.equal(h.controller.reportAccessFailure(id, 'league_not_found', 'Deleted'), true);
  assert.equal(h.accessMessages.length, 2);
  assert.equal(h.controller.accessAlertCount, 2);

  // A clear removes the dead cache; a denial is never cached as permanent.
  h.controller.clearAccessFailure(id);
  assert.equal(h.controller.deadLeagueInfo(id), null);
  assert.equal(h.controller.reportAccessFailure(id, 'access_denied', 'Denied'), true);
  assert.equal(h.controller.deadLeagueInfo(id), null);
  // A second failure with a different code does not alert again, but a
  // permanent code still becomes the cached dead failure.
  assert.equal(h.controller.reportAccessFailure(id, 'access_removed', 'Removed'), false);
  assert.equal(h.accessMessages.length, 3);
  assert.equal(h.controller.deadLeagueInfo(id)?.code, 'access_removed');

  h.controller.reportAccessFailure('L2', 'not_found', 'Missing');
  assert.equal(h.controller.deadLeagueInfo('L2')?.code, 'not_found');
  h.controller.clearAllAccessFailures();
  assert.equal(h.controller.deadLeagueInfo('L2'), null);
});

test('refreshFromCloudAfterServerChange stops after a terminal pending-push retry', async () => {
  let pulls = 0;
  let pushCount = 0;
  const h = createPersistHarness({
    pushSnapshotToCloud: async () => {
      pushCount += 1;
      return pushCount === 1
        ? { synced: false, error: 'offline' }
        : {
            synced: false,
            terminal: true,
            errorCode: 'access_removed',
            error: cloudErrorMessage('access_removed'),
          };
    },
    pullLeagueFromCloud: async () => {
      pulls += 1;
      return { snapshot: makeLeague(9) };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.controller.hasPendingPush(), true);
  const result = await h.controller.refreshFromCloudAfterServerChange();
  assert.equal(result, null);
  assert.equal(pulls, 0, 'no pull after a terminal retry alert');
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.accessMessages.length, 1);
});

test('retryPendingPush: a terminal result on retry stops retrying and alerts', async () => {
  const h = createPersistHarness({
    pushSnapshotToCloud: async (snap): Promise<CloudPushResult> => {
      h.pushes.push(snap);
      return h.pushes.length === 1
        ? { synced: false, error: 'offline' }
        : {
            synced: false,
            terminal: true,
            errorCode: 'not_found',
            error: cloudErrorMessage('not_found'),
          };
    },
  });

  await h.controller.persist(makeLeague(3));
  assert.equal(h.controller.hasPendingPush(), true);
  assert.equal(h.getOffline(), true);
  assert.equal(await h.controller.retryPendingPush(), false);
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.getOffline(), false);
  assert.deepEqual(h.accessMessages, [cloudErrorMessage('not_found')]);
});

test('conflict: a terminal pull during rebase clears the queue and alerts', async () => {
  const h = createPersistHarness({
    pushSnapshotToCloud: async (snap): Promise<CloudPushResult> => {
      h.pushes.push(snap);
      return h.pushes.length === 1
        ? { synced: true, rev: 4 }
        : { synced: false, conflict: true };
    },
    pullLeagueFromCloud: async () => ({
      terminal: true,
      errorCode: 'access_removed',
      error: cloudErrorMessage('access_removed'),
    }),
  });

  await h.controller.persist(makeLeague(3));
  const next: LeagueSnapshot = {
    ...h.controller.latest!,
    teams: h.controller.latest!.teams.map((t) =>
      t.id === 'E1' ? { ...t, startingLineupIds: ['p1'] } : t
    ),
  };
  await h.controller.persist(next);
  assert.equal(h.controller.hasPendingPush(), false);
  assert.equal(h.controller.conflictPromptOpen, false);
  assert.deepEqual(h.accessMessages, [cloudErrorMessage('access_removed')]);
  assert.equal(h.alerts.length, 0, 'no Sync Conflict prompt for a terminal pull');
});

