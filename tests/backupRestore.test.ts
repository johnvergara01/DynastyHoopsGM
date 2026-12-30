/// <reference types="node" />
/**
 * Backup restore validation and sandboxing tests: malformed saves are rejected
 * before they can reach the app, shared league backups are refused, and a
 * restored save is stripped of cloud state and ownership data.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeRestoredSnapshot,
  validateBackupText,
} from '../src/storage/backupValidation';
import { cloudErrorMessage } from '../src/storage/cloudAccess';
import { createFreshLeagueSnapshot } from '../src/storage/leagueFactory';

function singlePlayerSave() {
  return createFreshLeagueSnapshot('Backup Test', 8, undefined, 5, false);
}

test('validateBackupText accepts a full single-player save', () => {
  const save = singlePlayerSave();
  const result = validateBackupText(JSON.stringify(save));
  assert.equal(result.error, undefined);
  assert.ok(result.snapshot);
  assert.equal(result.snapshot.players.length, save.players.length);
  assert.equal(result.snapshot.teams.length, 30);
});

test('validateBackupText rejects the minimal malformed backup that blanked the app', () => {
  const minimal = JSON.stringify({
    league: {
      id: 'x',
      name: 'x',
      seasonYear: 2026,
      currentGameDay: 1,
      simIntervalHours: 8,
      salaryCap: 140000000,
      nextSimTimestamp: '2026-12-29T00:00:00.000Z',
    },
    teams: [{ id: 't1' }],
    players: [],
    schedule: [],
    userTeamId: 't1',
  });
  const result = validateBackupText(minimal);
  assert.equal(result.snapshot, undefined);
  assert.ok(result.error);
});

test('validateBackupText rejects damaged teams, players, ratings and schedule', () => {
  const save = singlePlayerSave();
  const noLogo = structuredClone(save);
  (noLogo.teams[0].logo as unknown as Record<string, unknown>) = { primaryColor: '#000' };
  assert.match(validateBackupText(JSON.stringify(noLogo)).error ?? '', /logo/i);

  const noRatings = structuredClone(save);
  (noRatings.players[0].ratings as unknown as Record<string, unknown>) = { overall: 99 };
  assert.match(validateBackupText(JSON.stringify(noRatings)).error ?? '', /ratings/i);

  const badSchedule = structuredClone(save);
  badSchedule.schedule[0].homeTeamId = 'missing-team';
  assert.match(validateBackupText(JSON.stringify(badSchedule)).error ?? '', /schedule/i);

  const emptyRoster = structuredClone(save);
  emptyRoster.players = emptyRoster.players.map((p) =>
    p.teamId === emptyRoster.userTeamId ? { ...p, teamId: null } : p
  );
  assert.match(validateBackupText(JSON.stringify(emptyRoster)).error ?? '', /no players/i);
});

test('validateBackupText rejects nested optional fields that crash screens', () => {
  const save = singlePlayerSave();
  const badNews = { ...save, news: [null] };
  assert.match(validateBackupText(JSON.stringify(badNews)).error ?? '', /damaged news/i);
  const badPicks = { ...save, futurePicks: [null] };
  assert.match(validateBackupText(JSON.stringify(badPicks)).error ?? '', /future draft picks/i);
  const badHistory = { ...save, history: [{}] };
  assert.match(validateBackupText(JSON.stringify(badHistory)).error ?? '', /season history/i);
  const badPreview = {
    ...save,
    draftPreview: { draftYear: save.league.seasonYear + 1, prospects: [] },
  };
  badPreview.draftPreview = {} as typeof badPreview.draftPreview;
  assert.match(validateBackupText(JSON.stringify(badPreview)).error ?? '', /draft data/i);
  const badGoals = { ...save, seasonGoals: [{ id: 'g1', kind: 'wins', text: 42 }] };
  assert.match(validateBackupText(JSON.stringify(badGoals)).error ?? '', /season goals/i);
  const badWatchlist = { ...save, watchlistIds: [5] };
  assert.match(validateBackupText(JSON.stringify(badWatchlist)).error ?? '', /watchlist/i);
  const badStrategy = structuredClone(save);
  (badStrategy.teams[0] as unknown as Record<string, unknown>).strategy = 'bad';
  assert.match(validateBackupText(JSON.stringify(badStrategy)).error ?? '', /strategy/i);
  const badScore = structuredClone(save);
  (badScore.schedule[0] as unknown as Record<string, unknown>).homeScore = { bad: true };
  assert.match(validateBackupText(JSON.stringify(badScore)).error ?? '', /schedule/i);
  const badMonogram = structuredClone(save);
  badMonogram.teams[0].logo.monogram = '__proto__';
  assert.match(validateBackupText(JSON.stringify(badMonogram)).error ?? '', /logo/i);
  const badClock = structuredClone(save);
  badClock.league.clockCommand = {
    action: 'advance' as const,
    requestedAt: '2026-12-29T00:00:00.000Z',
    requestedBy: 'gm-a',
  };
  (badClock.league.clockCommand as unknown as Record<string, unknown>).action = 'bad';
  assert.match(validateBackupText(JSON.stringify(badClock)).error ?? '', /league settings/i);
});

test('validateBackupText accepts a valid offseason report and rejects a damaged one', () => {
  const save = singlePlayerSave();
  const offseason = {
    seasonYear: save.league.seasonYear,
    phase: 'resign',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 5,
    news: [],
  };
  const valid = { ...save, offseason } as unknown as typeof save;
  assert.equal(validateBackupText(JSON.stringify(valid)).error, undefined);
  const damaged = {
    ...save,
    offseason: {
      ...offseason,
      report: { risers: [null], fallers: 'x', userTeam: null, retired: 5, retiredCount: 'many' },
    },
  } as unknown as typeof save;
  assert.match(validateBackupText(JSON.stringify(damaged)).error ?? '', /offseason/i);
});

test('validateBackupText rejects explicit shared-league backups and junk text', () => {
  const shared = singlePlayerSave();
  shared.league.multiplayer = true;
  assert.match(validateBackupText(JSON.stringify(shared)).error ?? '', /Shared league/i);
  assert.match(validateBackupText('not json').error ?? '', /not valid backup text/i);
  assert.match(validateBackupText('[]').error ?? '', /does not contain/i);
  assert.match(validateBackupText('').error ?? '', /Paste backup text/i);
});

test('sanitizeRestoredSnapshot isolates the save to Single Player', () => {
  const save = singlePlayerSave();
  const oldId = save.league.id;
  save.cloudRev = 42;
  save.league.multiplayer = false;
  save.league.serverManagedClock = true;
  save.league.clockPausedAt = '2026-12-29T00:00:00.000Z';
  save.league.idlePausedAt = '2026-12-29T00:00:00.000Z';
  save.league.commissionerUserId = 'gm-a';
  save.league.clockCommand = {
    action: 'advance',
    requestedAt: '2026-12-29T00:00:00.000Z',
    requestedBy: 'gm-a',
  };
  save.teams[0].ownerUserId = 'gm-a';
  save.teams[0].draftPushToken = 'ExponentPushToken[abc]';
  save.teams[0].draftWatchlistIds = ['p1'];
  save.leagueAlerts = [
    {
      id: 'a1',
      teamId: save.teams[0].id,
      kind: 'trade-accepted',
      title: 'Trade',
      body: 'Accepted',
      createdAt: '2026-12-29T00:00:00.000Z',
    },
  ];
  save.sharedBoxScores = {};

  const clean = sanitizeRestoredSnapshot(save);
  assert.equal(clean.league.multiplayer, false);
  assert.notEqual(clean.league.id, oldId);
  assert.match(clean.league.id, /^league-[a-z0-9]+$/);
  assert.equal(clean.cloudRev, undefined);
  assert.equal(clean.sharedBoxScores, undefined);
  assert.equal(clean.league.serverManagedClock, undefined);
  assert.equal(clean.league.clockPausedAt, undefined);
  assert.equal(clean.league.idlePausedAt, undefined);
  assert.equal(clean.league.commissionerUserId, undefined);
  assert.equal(clean.league.clockCommand, undefined);
  assert.equal(clean.teams[0].ownerUserId, null);
  assert.equal(clean.teams[0].draftPushToken, undefined);
  assert.equal(clean.teams[0].draftWatchlistIds, undefined);
  assert.deepEqual(clean.leagueAlerts, []);
  assert.equal(clean.players.length, save.players.length);
  assert.equal(clean.userTeamId, save.userTeamId);
});

test('league_full has clear user-facing copy', () => {
  assert.match(cloudErrorMessage('league_full'), /league is full/i);
});
