/// <reference types="node" />
/**
 * Regression tests for the 2026-12-30 full-app audit fixes:
 *  - per-team history records and the 50-win achievement using max wins
 *  - shared-league cloud prefs staying on the device
 *  - day-1 CPU rotations normalized to the 240-minute budget
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { computeAchievements } from '../src/engine/achievements';
import {
  computeHistoryRecords,
  historyPlayoffResultForTeam,
  historyRecordForTeam,
} from '../src/engine/records';
import { buildCloudStateJson, snapshotFromCloudRow, type CloudLeagueRow } from '../src/storage/cloudState';
import { createLeagueShellSnapshot, dealLeagueSnapshot } from '../src/storage/leagueFactory';
import type { SeasonHistoryEntry } from '../src/engine/types';
import { makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const historyEntry = (overrides: Partial<SeasonHistoryEntry> = {}): SeasonHistoryEntry => ({
  seasonYear: 2026,
  championTeamId: 'OT',
  championName: 'OT Champions',
  runnerUpName: 'Loser Club',
  finalsScore: '4-2',
  mvpPlayerId: 'mvp',
  mvpName: 'Mvp Player',
  mvpStatsLine: '30.0 PPG',
  userRecord: '10-72',
  userPlayoffResult: 'Missed the playoffs',
  ...overrides,
});

test('records: per-team history maps resolve another team and fall back to user fields', () => {
  const entry = historyEntry({
    userRecord: '10-72',
    userPlayoffResult: 'Missed the playoffs',
    teamRecords: { T2: '60-22' },
    teamPlayoffResults: { T2: 'Won Finals' },
  });
  assert.equal(historyRecordForTeam(entry, 'T2'), '60-22');
  assert.equal(historyRecordForTeam(entry, 'T3'), '10-72');
  assert.equal(historyPlayoffResultForTeam(entry, 'T2'), 'Won Finals');
  assert.equal(historyPlayoffResultForTeam(entry, 'T3'), 'Missed the playoffs');

  const records = computeHistoryRecords([entry], 'T2');
  assert.equal(records.bestUserSeasons[0]?.record, '60-22');
  assert.equal(computeHistoryRecords([entry], 'T3').bestUserSeasons[0]?.record, '10-72');
});

test('achievements: 50-win season counts the most wins, not the best win percentage', () => {
  // 48-4 (.923) has the better percentage; 50-32 has the most wins.
  const snapshot = makeSnapshotShell([makeTeam('UT'), makeTeam('OT')], [], {
    history: [
      historyEntry({ seasonYear: 2025, userRecord: '48-4' }),
      historyEntry({ seasonYear: 2026, userRecord: '50-32' }),
    ],
  });
  const fifty = computeAchievements(snapshot).find((a) => a.id === 'fifty-win');
  assert.ok(fifty);
  assert.equal(fifty.unlocked, true);
  assert.equal(fifty.progress?.current, 50);
});

test('cloud state: shared-league prefs stay local, private cloud prefs round-trip', () => {
  const teams = [makeTeam('U1'), makeTeam('U2')];
  const base = makeSnapshotShell(teams, [], {
    league: {
      ...makeSnapshotShell(teams, []).league,
      id: 'league-1',
      multiplayer: true,
    },
    newsSeenKey: '2026|1|Hello league',
    watchlistIds: ['p1'],
  });
  const sharedJson = buildCloudStateJson(base);
  assert.equal(sharedJson.newsSeenKey, null);
  assert.deepEqual(sharedJson.watchlistIds, []);

  const row: CloudLeagueRow = {
    id: 'league-1',
    name: 'Test League',
    season_year: 2026,
    current_game_day: 42,
    next_sim_timestamp: '2026-12-22T00:00:00.000Z',
    sim_interval_hours: 24,
    salary_cap: 140_000_000,
    rev: 7,
    state_json: sharedJson,
  };
  const pulled = snapshotFromCloudRow(row, 'U1', '2026-12-21T12:00:00.000Z', undefined, {
    newsSeenKey: 'local|2|Mine',
    watchlistIds: ['mine'],
  });
  assert.equal(pulled.newsSeenKey, 'local|2|Mine');
  assert.deepEqual(pulled.watchlistIds, ['mine']);
  const pulledNoLocal = snapshotFromCloudRow(row, 'U1', '2026-12-21T12:00:00.000Z');
  assert.deepEqual(pulledNoLocal.watchlistIds, []);

  const privateSnap = {
    ...base,
    league: { ...base.league, multiplayer: false },
  };
  const privateJson = buildCloudStateJson(privateSnap);
  assert.equal(privateJson.newsSeenKey, '2026|1|Hello league');
  assert.deepEqual(privateJson.watchlistIds, ['p1']);
  const privatePulled = snapshotFromCloudRow(
    { ...row, state_json: privateJson },
    'U1',
    '2026-12-21T12:00:00.000Z',
    undefined,
    { newsSeenKey: 'local|2|Other device', watchlistIds: [] }
  );
  // Private cloud leagues keep syncing prefs from the cloud payload.
  assert.equal(privatePulled.newsSeenKey, '2026|1|Hello league');
  assert.deepEqual(privatePulled.watchlistIds, ['p1']);
});

test('dealLeagueSnapshot gives every team a 240-minute rotation from day one', () => {
  const dealt = withSeededRandom(7, () =>
    dealLeagueSnapshot(createLeagueShellSnapshot('Test League', 8, 5, false))
  );
  for (const team of dealt.teams) {
    const roster = dealt.players.filter((p) => p.teamId === team.id);
    assert.ok(roster.length > 0, `${team.id} has a roster`);
    const total = roster.reduce((sum, p) => sum + p.rotationMinutes, 0);
    assert.equal(total, 240, `${team.id} rotation total`);
    assert.equal(team.startingLineupIds.length, 5, `${team.id} starters`);
  }
});
