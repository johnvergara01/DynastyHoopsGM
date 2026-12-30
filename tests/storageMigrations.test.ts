/// <reference types="node" />
/**
 * Storage tests (pure modules, no AsyncStorage/Supabase):
 *  - migrateSnapshot: v0 -> current chain and v3 -> v4 -> v5 steps, current saves untouched
 *  - cloud state_json push/pull mapping (round trip, defaults, field list)
 *  - pulled old cloud saves run through the same migration
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCloudStateJson,
  snapshotFromCloudRow,
  type CloudLeagueRow,
} from '../src/storage/cloudState';
import {
  CURRENT_SCHEMA_VERSION,
  migrateSnapshot,
} from '../src/storage/migrations';
import type {
  LeagueSnapshot,
  Player,
  Position,
  ScheduledGame,
  Team,
} from '../src/engine/types';
import { draftClassSizeFor } from '../src/engine/draft';
import { newsItemKey } from '../src/utils/news';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

/** 16 teams (8 East, 8 West), 6 players each, distinct records in each conference. */
function league16(): { teams: Team[]; players: Player[] } {
  const teams: Team[] = [];
  const players: Player[] = [];
  for (let i = 0; i < 16; i++) {
    const conference = i < 8 ? 'East' : 'West';
    const id = `${conference === 'East' ? 'E' : 'W'}${(i % 8) + 1}`;
    const wins = 60 - (i % 8) * 5;
    const team = makeTeam(id, { conference, wins, losses: 82 - wins });
    teams.push(team);
    for (let j = 0; j < 6; j++) {
      players.push(
        makePlayer({
          id: `${id}-p${j + 1}`,
          teamId: id,
          pos: POSITIONS[j % POSITIONS.length],
          ovr: 75,
          age: 26,
          salaryM: 5,
          years: 2,
          jersey: j + 1,
        })
      );
    }
    team.startingLineupIds = players
      .filter((p) => p.teamId === id)
      .slice(0, 5)
      .map((p) => p.id);
  }
  return { teams, players };
}

/** An old (pre-schemaVersion) save: legacy owner id, missing fields, season complete. */
function legacyV0(): LeagueSnapshot {
  const { teams, players } = league16();
  const schedule: ScheduledGame[] = [
    {
      id: 'g-2026-1-1',
      gameDay: 1,
      homeTeamId: teams[0].id,
      awayTeamId: teams[1].id,
      played: true,
      homeScore: 100,
      awayScore: 90,
    },
  ];
  const base = makeSnapshotShell(teams, players, {
    schedule,
    futurePicks: [],
    news: [{ text: 'Season opener', seasonYear: 2026 }],
  });
  return {
    ...base,
    teams: base.teams.map((t, i) =>
      i === 0
        ? {
            ...t,
            ownerUserId: 'local-user-1',
            strategy: {
              pace: 50,
              threePointRate: 50,
              defensivePressure: 75,
            } as unknown as Team['strategy'],
          }
        : t
    ),
    players: base.players.map((p, i) => {
      const legacy = { ...p, peakOverall: undefined } as Player;
      if (i === 0) legacy.secondaryPosition = undefined;
      return legacy;
    }),
  };
}

function syncedSnapshot(): LeagueSnapshot {
  const { teams, players } = league16();
  const pick = {
    id: 'pick-2027-r1-E1',
    seasonYear: 2027,
    round: 1 as const,
    originalTeamId: 'E1',
    ownerTeamId: 'E1',
  };
  return makeSnapshotShell(teams, players, {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    // Private cloud league: prefs travel with the cloud payload.
    league: {
      ...makeSnapshotShell(teams, players).league,
      multiplayer: false,
    },
    news: [{ text: 'Hello league', seasonYear: 2026, gameDay: 1 }],
    newsSeenKey: '2026|1|Hello league',
    watchlistIds: ['E1-p1'],
    futurePicks: [pick],
    lotteryHistory: [{ draftYear: 2027, slots: [{ teamId: 'E1', pick: 1 }] }],
    history: [],
    hallOfFame: [],
    playoffs: null,
    offseason: null,
    pendingTradeOffer: null,
    waivers: [
      { playerId: 'E1-p6', formerTeamId: 'E1', waivedGameDay: 3, expiresGameDay: 6 },
    ],
    seasonGoals: [
      { id: '2026-wins', kind: 'wins', target: 41, text: 'Win 41 games' },
    ],
    draftPreview: { draftYear: 2027, prospects: players.slice(0, 1) },
  });
}

// ---------------------------------------------------------------------------
// migrateSnapshot
// ---------------------------------------------------------------------------

test('migrateSnapshot: a legacy v0 save gets every backfill and the current schemaVersion', () => {
  const before = legacyV0();
  const snapshot = JSON.stringify(before);

  const migrated = migrateSnapshot(before);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(CURRENT_SCHEMA_VERSION, 27);
  // v6 -> v7: in-season saves get a preview of the next draft class.
  assert.equal(migrated.draftPreview?.draftYear, 2027);
  assert.equal(migrated.draftPreview?.prospects.length, draftClassSizeFor(16));
  // v2 -> v3: every team gets a dead-money ledger.
  for (const t of migrated.teams) assert.deepEqual(t.deadMoney, []);
  // v3 -> v4 -> v5: old contracts keep flat cap hits and gain no team options.
  for (const p of migrated.players) {
    assert.equal(p.contract.over36, undefined);
    assert.equal(p.contract.teamOption, undefined);
    // v7 -> v8: new gameplay fields stay optional; old saves use defaults.
    assert.equal(p.contract.twoWay, undefined);
  }
  // v7 -> v8: no team gets a trade block or a training focus on load.
  // v8 -> v9: training intensity stays optional (defaults to Medium).
  for (const t of migrated.teams) {
    assert.equal(t.trainingFocus, undefined);
    assert.equal(t.trainingIntensity, undefined);
    assert.equal(t.tradeBlockIds, undefined);
  }

  // v0 step: legacy owner id cleared; strategy field renamed; secondary positions rolled.
  assert.equal(migrated.teams[0].ownerUserId, null);
  const strategy = migrated.teams[0].strategy as unknown as Record<string, unknown>;
  assert.equal(strategy.defensiveScheme, 75);
  assert.equal(strategy.defensivePressure, undefined);
  for (const p of migrated.players) {
    assert.notEqual(p.secondaryPosition, undefined, `${p.id} has a rolled secondary position`);
  }

  // v0 step: future picks backfilled for 7 drafts x 2 rounds per team.
  const picks = migrated.futurePicks ?? [];
  assert.equal(picks.length, 16 * 2 * 7);
  const years = new Set(picks.map((p) => p.seasonYear));
  assert.deepEqual([...years].sort(), [2027, 2028, 2029, 2030, 2031, 2032, 2033]);

  // v0 step: news watermark backfilled to the newest item.
  assert.equal(migrated.newsSeenKey, newsItemKey(before.news![0]));

  // v0 step: a finished regular season with no bracket gets one.
  assert.ok(migrated.playoffs, 'bracket created for the finished season');
  assert.equal(migrated.playoffs?.round, 1);
  assert.equal(migrated.playoffs?.series.length, 8);

  // v1 -> v2: peak overall backfilled from the current rating.
  for (const p of migrated.players) {
    assert.equal(p.peakOverall, p.ratings.overall, `${p.id} peak backfilled`);
  }

  // Pure: the input snapshot was not changed, and migrating again is a no-op.
  assert.equal(JSON.stringify(before), snapshot);
  assert.deepEqual(migrateSnapshot(migrated), migrated);
});

test('migrateSnapshot: a v1 save runs only the newer steps (v1 -> v2 -> v3 -> v4)', () => {
  const legacy = legacyV0();
  const v1: LeagueSnapshot = { ...legacy, schemaVersion: 1 };

  const migrated = migrateSnapshot(v1);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  // v0 backfills did not run again: legacy fields stay as they were.
  assert.equal(migrated.teams[0].ownerUserId, 'local-user-1');
  assert.equal(migrated.newsSeenKey, undefined);
  assert.deepEqual(migrated.futurePicks, []);
  assert.equal(migrated.playoffs, undefined);
  // v1 -> v2 ran: peak overall backfilled.
  for (const p of migrated.players) assert.equal(p.peakOverall, p.ratings.overall);
  // v2 -> v3 ran: teams gain an empty dead-money ledger.
  for (const t of migrated.teams) assert.deepEqual(t.deadMoney, []);
});

test('migrateSnapshot: a v2 save gains an empty dead-money ledger and the current schemaVersion', () => {
  const { teams, players } = league16();
  const v2: LeagueSnapshot = {
    ...makeSnapshotShell(teams, players),
    schemaVersion: 2,
  };
  const before = JSON.stringify(v2);

  const migrated = migrateSnapshot(v2);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  for (const t of migrated.teams) assert.deepEqual(t.deadMoney, []);
  assert.equal(JSON.stringify(v2), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: a v3 save bumps to the current schemaVersion and keeps existing contracts unchanged', () => {
  const { teams, players } = league16();
  const v3: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t) => ({ ...t, deadMoney: [] })),
      players
    ),
    schemaVersion: 3,
  };
  const before = JSON.stringify(v3);

  const migrated = migrateSnapshot(v3);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  for (const p of migrated.players) {
    assert.equal(p.contract.over36, undefined);
    assert.equal(p.contract.teamOption, undefined);
  }
  assert.equal(JSON.stringify(v3), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: a v4 save bumps to the current schemaVersion with no team options backfilled', () => {
  const { teams, players } = league16();
  const v4: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t) => ({ ...t, deadMoney: [] })),
      players
    ),
    schemaVersion: 4,
  };
  const before = JSON.stringify(v4);

  const migrated = migrateSnapshot(v4);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  for (const p of migrated.players) assert.equal(p.contract.teamOption, undefined);
  assert.equal(JSON.stringify(v4), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: a v5 save bumps to schemaVersion 6 with no lottery history backfilled', () => {
  const { teams, players } = league16();
  const v5: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t) => ({ ...t, deadMoney: [] })),
      players
    ),
    schemaVersion: 5,
  };
  const before = JSON.stringify(v5);

  const migrated = migrateSnapshot(v5);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.lotteryHistory, undefined);
  // v6 -> v7 also runs: the save has no offseason, so it gets a class preview.
  assert.equal(migrated.draftPreview?.draftYear, 2027);
  assert.equal(migrated.draftPreview?.prospects.length, draftClassSizeFor(16));
  assert.equal(JSON.stringify(v5), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: a v6 save gets a draft class preview only before the draft', () => {
  const { teams, players } = league16();
  const inSeason: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t) => ({ ...t, deadMoney: [] })),
      players
    ),
    schemaVersion: 6,
  };
  const before = JSON.stringify(inSeason);
  const migrated = migrateSnapshot(inSeason);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.draftPreview?.draftYear, 2027);
  assert.equal(migrated.draftPreview?.prospects.length, draftClassSizeFor(16));
  for (const p of migrated.draftPreview?.prospects ?? []) {
    assert.equal(p.teamId, null, 'preview prospects start unassigned');
    assert.ok(p.age >= 19 && p.age <= 22, `prospect age ${p.age}`);
  }
  assert.equal(JSON.stringify(inSeason), before, 'input snapshot is not mutated');

  // A save in the draft or free-agency phase gets its preview when the new
  // season starts instead (the class is already in offseason.prospects).
  const drafting: LeagueSnapshot = {
    ...inSeason,
    offseason: { phase: 'draft' } as LeagueSnapshot['offseason'],
  };
  assert.equal(migrateSnapshot(drafting).draftPreview, undefined);
});

test('migrateSnapshot: v8 -> v9 maps conditioning to athleticism and v9 -> v10 moves legacy Rest focus to rest intensity', () => {
  const { teams, players } = league16();
  const v8: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) => ({
        ...t,
        deadMoney: [],
        trainingFocus:
          i === 0
            ? ('conditioning' as Team['trainingFocus'])
            : i === 1
              ? 'offense'
              : i === 2
                ? 'balanced'
                : undefined,
      })),
      players
    ),
    schemaVersion: 8,
  };
  const before = JSON.stringify(v8);

  const migrated = migrateSnapshot(v8);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].trainingFocus, 'athleticism');
  assert.equal(migrated.teams[1].trainingFocus, 'offense');
  assert.equal(migrated.teams[2].trainingFocus, undefined);
  assert.equal(migrated.teams[2].trainingIntensity, 'rest');
  assert.equal(migrated.teams[3].trainingFocus, undefined);
  for (const i of [0, 1, 3]) assert.equal(migrated.teams[i].trainingIntensity, undefined);
  assert.equal(JSON.stringify(v8), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v9 -> v10 converts the legacy Rest focus to no focus + rest intensity', () => {
  const { teams, players } = league16();
  const v9: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) => ({
        ...t,
        deadMoney: [],
        trainingFocus:
          i === 0
            ? 'balanced'
            : i === 1
              ? 'offense'
              : i === 2
                ? 'defense'
                : undefined,
        trainingIntensity:
          i === 1 ? 'rest' : i === 2 ? 'high' : undefined,
      })),
      players
    ),
    schemaVersion: 9,
  };
  const before = JSON.stringify(v9);

  const migrated = migrateSnapshot(v9);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].trainingFocus, undefined);
  assert.equal(migrated.teams[0].trainingIntensity, 'rest');
  assert.equal(migrated.teams[1].trainingFocus, 'offense');
  assert.equal(migrated.teams[1].trainingIntensity, 'rest');
  assert.equal(migrated.teams[2].trainingFocus, 'defense');
  assert.equal(migrated.teams[2].trainingIntensity, 'high');
  assert.equal(migrated.teams[3].trainingFocus, undefined);
  assert.equal(migrated.teams[3].trainingIntensity, undefined);
  assert.equal(JSON.stringify(v9), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v10 -> v11 moves the 24-hour sim interval to 8 hours', () => {
  const { teams, players } = league16();
  const old: LeagueSnapshot = {
    ...makeSnapshotShell(teams, players),
    league: { ...makeSnapshotShell(teams, players).league, simIntervalHours: 24 },
    schemaVersion: 10,
  };
  const custom: LeagueSnapshot = {
    ...old,
    league: { ...old.league, simIntervalHours: 12 },
  };
  const migrated = migrateSnapshot(old);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.league.simIntervalHours, 8);
  assert.equal(old.league.simIntervalHours, 24, 'input snapshot is not mutated');
  assert.equal(migrateSnapshot(custom).league.simIntervalHours, 12);
});

test('migrateSnapshot: v11 -> v12 applies the new team colors to standard teams only', () => {
  const { teams, players } = league16();
  const v11: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) =>
        i === 0
          ? { ...t, id: 'team-01', logo: { ...t.logo, primaryColor: '#0F4C81', secondaryColor: '#F59E0B' } }
          : i === 1
            ? { ...t, id: 'team-02', logo: { ...t.logo, primaryColor: '#111827', secondaryColor: '#10B981' } }
            : t
      ),
      players
    ),
    schemaVersion: 11,
  };
  const before = JSON.stringify(v11);

  const migrated = migrateSnapshot(v11);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].logo.primaryColor, '#00538C');
  assert.equal(migrated.teams[0].logo.secondaryColor, '#B8A26B');
  // v14 -> v15 also applies the name-acronym monogram and name-themed shape.
  assert.equal(migrated.teams[0].logo.monogram, 'DW');
  assert.equal(migrated.teams[0].logo.shape, 'shield');
  assert.equal(migrated.teams[1].logo.primaryColor, '#CE1141');
  assert.equal(migrated.teams[1].logo.secondaryColor, '#000000');
  assert.equal(migrated.teams[1].logo.monogram, 'CW');
  assert.equal(migrated.teams[1].logo.shape, 'banner');
  assert.equal(migrated.teams[2].logo.primaryColor, v11.teams[2].logo.primaryColor);
  assert.equal(migrated.teams[2].logo.shape, v11.teams[2].logo.shape, 'custom ids keep their logo');
  assert.equal(JSON.stringify(v11), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v12 -> v13 renames standard generated teams to the new names', () => {
  const { teams, players } = league16();
  const v12: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) =>
        i === 0
          ? { ...t, id: 'team-01', city: 'Dallas', name: 'Dynamos' }
          : i === 1
            ? { ...t, id: 'team-02', city: 'Chicago', name: 'Cobras' }
            : t
      ),
      players
    ),
    schemaVersion: 12,
  };
  const before = JSON.stringify(v12);

  const migrated = migrateSnapshot(v12);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].name, 'Wranglers');
  assert.equal(migrated.teams[1].name, 'Wind');
  assert.equal(migrated.teams[2].name, v12.teams[2].name);
  // v16 -> v17 also sets the standard abbreviation for the id.
  assert.equal(migrated.teams[0].abbreviation, 'DAL');
  assert.equal(migrated.teams[2].abbreviation, v12.teams[2].abbreviation);
  assert.equal(JSON.stringify(v12), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v13 -> v14 -> v15 keeps old logos optional and updates standard teams\' monograms and shapes', () => {
  const { teams, players } = league16();
  const v13: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) =>
        i === 0
          ? {
              ...t,
              id: 'team-18',
              logo: { ...t.logo, monogram: 'OKC', shape: 'diamond' as const },
            }
          : i === 1
            ? { ...t, id: 'team-09', logo: { ...t.logo, monogram: 'LAM', shape: 'shield' as const } }
            : t
      ),
      players
    ),
    schemaVersion: 13,
  };
  const before = JSON.stringify(v13);

  const migrated = migrateSnapshot(v13);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  // v14 -> v15: name-acronym monograms and name-themed shapes for standard ids.
  assert.equal(migrated.teams[0].logo.monogram, 'OCB');
  assert.equal(migrated.teams[0].logo.shape, 'octagon');
  assert.equal(migrated.teams[1].logo.monogram, 'LAS');
  assert.equal(migrated.teams[1].logo.shape, 'star');
  assert.equal(migrated.teams[2].logo.monogram, 'E3');
  assert.equal(migrated.teams[2].logo.shape, 'circle');
  // v13 -> v14: no start-of-season snapshot is backfilled on old saves.
  for (const p of migrated.players) assert.equal(p.seasonStartRatings, undefined);
  assert.equal(JSON.stringify(v13), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v16 -> v17 fixes stale standard team abbreviations', () => {
  const { teams, players } = league16();
  const v16: LeagueSnapshot = {
    ...makeSnapshotShell(
      teams.map((t, i) =>
        i === 0
          ? { ...t, id: 'team-05', abbreviation: 'SFA' }
          : i === 1
            ? { ...t, id: 'team-09', abbreviation: 'LAM' }
            : i === 2
              ? { ...t, id: 'team-15', abbreviation: 'NOL' }
              : i === 3
                ? { ...t, id: 'team-01', abbreviation: 'DAL' }
                : t
      ),
      players
    ),
    schemaVersion: 16,
  };
  const before = JSON.stringify(v16);

  const migrated = migrateSnapshot(v16);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].abbreviation, 'SFS');
  assert.equal(migrated.teams[1].abbreviation, 'LAS');
  assert.equal(migrated.teams[2].abbreviation, 'NOC');
  assert.equal(migrated.teams[3].abbreviation, 'DAL');
  assert.equal(migrated.teams[4].abbreviation, v16.teams[4].abbreviation, 'custom ids keep their abbreviation');
  assert.equal(JSON.stringify(v16), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v18 -> v19 adds the draft timer default and empty pending trade queue', () => {
  const { teams, players } = league16();
  const v18: LeagueSnapshot = {
    ...makeSnapshotShell(teams, players),
    schemaVersion: 18,
  };
  const before = JSON.stringify(v18);

  const migrated = migrateSnapshot(v18);

  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.league.draftTimerMinutes, 5);
  assert.deepEqual(migrated.pendingCpuTrades, []);
  assert.equal(JSON.stringify(v18), before, 'input snapshot is not mutated');
});

test('migrateSnapshot: v19 -> v20 adds an empty user trade queue', () => {
  const { teams, players } = league16();
  const v19: LeagueSnapshot = {
    ...makeSnapshotShell(teams, players),
    schemaVersion: 19,
  };
  const migrated = migrateSnapshot(v19);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(migrated.pendingUserTrades, []);
});

test('migrateSnapshot: current and future versions are returned unchanged', () => {
  const snap = syncedSnapshot();
  assert.equal(migrateSnapshot(snap), snap);

  const future: LeagueSnapshot = { ...snap, schemaVersion: CURRENT_SCHEMA_VERSION + 1 };
  assert.equal(migrateSnapshot(future), future);
});

// ---------------------------------------------------------------------------
// Cloud state_json mapping
// ---------------------------------------------------------------------------

test('buildCloudStateJson: includes every snapshot field in the cloud payload', () => {
  const snap = syncedSnapshot();
  const stateJson = buildCloudStateJson(snap);

  // Adding a LeagueSnapshot field means adding it to this list and to
  // buildCloudStateJson / snapshotFromCloudRow (HANDOFF §2.4).
  assert.deepEqual(Object.keys(stateJson).sort(), [
    'clockCommand',
    'clockPausedAt',
    'commissionerUserId',
    'draftPreview',
    'draftTimerMinutes',
    'futurePicks',
    'hallOfFame',
    'history',
    'inactivitySeasons',
    'leagueAlerts',
    'lotteryHistory',
    'multiplayer',
    'news',
    'newsSeenKey',
    'offseason',
    'pendingCpuTrades',
    'pendingThreeTeamTrades',
    'pendingTradeOffer',
    'pendingTradeOffers',
    'pendingUserTrades',
    'players',
    'playoffs',
    'prospectScouting',
    'schedule',
    'schemaVersion',
    'seasonGoals',
    'serverManagedClock',
    'teams',
    'tradeHistory',
    'waivers',
    'watchlistIds',
  ]);

  assert.equal(stateJson.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(stateJson.teams, snap.teams);
  assert.equal(stateJson.players, snap.players);
  assert.equal(stateJson.schedule, snap.schedule);
  assert.deepEqual(stateJson.news, snap.news);
  assert.equal(stateJson.newsSeenKey, '2026|1|Hello league');
  assert.deepEqual(stateJson.watchlistIds, ['E1-p1']);
  assert.deepEqual(stateJson.futurePicks, snap.futurePicks);
  assert.deepEqual(stateJson.lotteryHistory, snap.lotteryHistory);
  assert.deepEqual(stateJson.waivers, snap.waivers);
  assert.deepEqual(stateJson.seasonGoals, snap.seasonGoals);
  assert.equal(stateJson.playoffs, null);
  assert.equal(stateJson.offseason, null);
  assert.equal(stateJson.pendingTradeOffer, null);
  assert.deepEqual(stateJson.draftPreview, snap.draftPreview);
});

test('buildCloudStateJson: a minimal snapshot fills defaults for optional fields', () => {
  const { teams, players } = league16();
  const snap = makeSnapshotShell(teams, players);

  const stateJson = buildCloudStateJson(snap);

  assert.equal(stateJson.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(stateJson.news, []);
  assert.equal(stateJson.newsSeenKey, null);
  assert.deepEqual(stateJson.watchlistIds, []);
  assert.deepEqual(stateJson.futurePicks, []);
  assert.deepEqual(stateJson.lotteryHistory, []);
  assert.deepEqual(stateJson.history, []);
  assert.deepEqual(stateJson.hallOfFame, []);
  assert.equal(stateJson.playoffs, null);
  assert.equal(stateJson.offseason, null);
  assert.equal(stateJson.pendingTradeOffer, null);
  assert.deepEqual(stateJson.waivers, []);
  assert.deepEqual(stateJson.seasonGoals, []);
  assert.equal(stateJson.draftPreview, null);
  assert.deepEqual(stateJson.tradeHistory, []);
});

test('cloud push then pull round-trips every field', () => {
  const snap = { ...syncedSnapshot(), prospectScouting: { prospect: { visits: 2, lastWindow: 202601 } } };
  const row: CloudLeagueRow = {
    id: 'league-1',
    name: 'Test League',
    season_year: 2026,
    current_game_day: 42,
    next_sim_timestamp: '2026-12-22T00:00:00.000Z',
    sim_interval_hours: 24,
    salary_cap: 140_000_000,
    rev: 7,
    state_json: buildCloudStateJson(snap),
  };
  const syncedAt = '2026-12-21T12:00:00.000Z';

  const pulled = snapshotFromCloudRow(row, 'W1', syncedAt);

  assert.deepEqual(pulled.league, {
    id: 'league-1',
    name: 'Test League',
    seasonYear: 2026,
    currentGameDay: 42,
    nextSimTimestamp: '2026-12-22T00:00:00.000Z',
    simIntervalHours: 24,
    salaryCap: 140_000_000,
    draftTimerMinutes: 5,
    inactivitySeasons: 1,
    serverManagedClock: false,
    clockPausedAt: undefined,
    commissionerUserId: undefined,
    clockCommand: undefined,
    multiplayer: false,
  });
  assert.equal(pulled.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(pulled.teams, snap.teams);
  assert.deepEqual(pulled.players, snap.players);
  assert.deepEqual(pulled.schedule, snap.schedule);
  assert.deepEqual(pulled.prospectScouting, snap.prospectScouting ?? {});
  assert.deepEqual(pulled.news, snap.news);
  assert.equal(pulled.newsSeenKey, snap.newsSeenKey);
  assert.deepEqual(pulled.watchlistIds, snap.watchlistIds);
  assert.deepEqual(pulled.futurePicks, snap.futurePicks);
  assert.deepEqual(pulled.lotteryHistory, snap.lotteryHistory);
  assert.deepEqual(pulled.history, snap.history);
  assert.deepEqual(pulled.hallOfFame, snap.hallOfFame);
  assert.equal(pulled.playoffs, null);
  assert.equal(pulled.offseason, null);
  assert.equal(pulled.pendingTradeOffer, null);
  assert.deepEqual(pulled.waivers, snap.waivers);
  assert.deepEqual(pulled.seasonGoals, snap.seasonGoals);
  assert.deepEqual(pulled.draftPreview, snap.draftPreview);
  assert.deepEqual(pulled.tradeHistory, []);
  assert.equal(pulled.userTeamId, 'W1');
  assert.equal(pulled.lastSyncedAt, syncedAt);
  assert.equal(pulled.cloudRev, 7);
});

test('snapshotFromCloudRow: missing optional fields get safe defaults', () => {
  const { teams, players } = league16();
  const row: CloudLeagueRow = {
    id: 'league-2',
    name: 'Old Cloud League',
    season_year: 2025,
    current_game_day: 10,
    next_sim_timestamp: '2026-01-01T00:00:00.000Z',
    sim_interval_hours: 24,
    salary_cap: 140_000_000,
    state_json: { teams, players, schedule: [] },
  };

  const pulled = snapshotFromCloudRow(row, 'E1', '2026-12-21T00:00:00.000Z');

  // No schemaVersion in the payload -> treated as v0 by migrateSnapshot.
  assert.equal(pulled.schemaVersion, undefined);
  assert.deepEqual(pulled.news, []);
  assert.equal(pulled.newsSeenKey, undefined);
  assert.deepEqual(pulled.watchlistIds, []);
  assert.deepEqual(pulled.history, []);
  assert.deepEqual(pulled.hallOfFame, []);
  assert.equal(pulled.playoffs, null);
  assert.equal(pulled.offseason, null);
  assert.equal(pulled.pendingTradeOffer, null);
  assert.deepEqual(pulled.waivers, []);
  assert.equal(pulled.futurePicks, undefined);
  assert.equal(pulled.lotteryHistory, undefined);
  assert.equal(pulled.seasonGoals, undefined);
  assert.equal(pulled.draftPreview, null);
  assert.equal(pulled.cloudRev, 0);

  // Pulled old cloud saves go through the same migration as local saves.
  const migrated = migrateSnapshot(pulled);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal((migrated.futurePicks ?? []).length, 16 * 2 * 7);
  assert.equal(migrated.draftPreview?.draftYear, 2026, 'preview for the next draft after the pulled season');
  assert.equal(migrated.draftPreview?.prospects.length, draftClassSizeFor(16));
  for (const t of migrated.teams) assert.deepEqual(t.deadMoney, []);
  for (const p of migrated.players) {
    assert.equal(typeof p.secondaryPosition, 'object');
    assert.equal(p.peakOverall, p.ratings.overall);
  }
});

test('shared box scores travel in the side table, not state_json', () => {
  const snap = syncedSnapshot();
  snap.sharedBoxScores = { g1: { gameId: 'g1' } as never };

  // Payloads stay out of state_json so the blob stays small.
  const stateJson = buildCloudStateJson(snap);
  assert.equal('sharedBoxScores' in stateJson, false);

  const row: CloudLeagueRow = {
    id: 'league-box',
    name: 'Box League',
    season_year: 2026,
    current_game_day: 1,
    next_sim_timestamp: '2026-12-26T00:00:00.000Z',
    sim_interval_hours: 8,
    salary_cap: 140_000_000,
    state_json: stateJson,
  };

  // Side-table payload wins when provided.
  const sidePayload = { g2: { gameId: 'g2' } as never };
  const pulled = snapshotFromCloudRow(row, 'W1', '2026-12-26T00:00:00.000Z', sidePayload);
  assert.deepEqual(pulled.sharedBoxScores, sidePayload);

  // Legacy inline payloads still load for rows written before the split.
  const legacyRow: CloudLeagueRow = {
    ...row,
    state_json: { ...stateJson, sharedBoxScores: snap.sharedBoxScores },
  };
  const legacy = snapshotFromCloudRow(legacyRow, 'W1', '2026-12-26T00:00:00.000Z');
  assert.deepEqual(legacy.sharedBoxScores, snap.sharedBoxScores);
});

test('league multiplayer flag round-trips through cloud state', () => {
  const base = syncedSnapshot();
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, multiplayer: false },
  };

  const stateJson = buildCloudStateJson(snap);
  assert.equal(stateJson.multiplayer, false);

  const row: CloudLeagueRow = {
    id: 'league-sp',
    name: 'SP League',
    season_year: 2026,
    current_game_day: 1,
    next_sim_timestamp: '2026-12-26T00:00:00.000Z',
    sim_interval_hours: 8,
    salary_cap: 140_000_000,
    rev: 3,
    state_json: stateJson,
  };
  const pulled = snapshotFromCloudRow(row, 'W1', '2026-12-26T00:00:00.000Z');
  assert.equal(pulled.league.multiplayer, false);
});

test('createLeagueShellSnapshot stamps the mode and dealing preserves it', async () => {
  const { createLeagueShellSnapshot, dealLeagueSnapshot } = await import(
    '../src/storage/leagueFactory'
  );
  const sp = createLeagueShellSnapshot('Local', 8, 5, false);
  assert.equal(sp.league.multiplayer, false);
  assert.equal(dealLeagueSnapshot(sp).league.multiplayer, false);

  const mp = createLeagueShellSnapshot('Shared', 8, 5, true);
  assert.equal(mp.league.multiplayer, true);
  assert.equal(dealLeagueSnapshot(mp).league.multiplayer, true);
});

test('migrateV26ToV27 maps legacy team statuses to the four new ones', () => {
  const base = syncedSnapshot();
  const teams = base.teams.map((t, i) =>
    i === 0
      ? {
          ...t,
          wins: 10,
          losses: 20,
          franchisePlan: { direction: 'bubble' as never },
        }
      : i === 1
        ? {
            ...t,
            franchisePlan: {
              direction: 'contender' as never,
              pending: 'bubble' as never,
              observations: 1,
            },
          }
        : t
  );
  const migrated = migrateSnapshot({ ...base, teams, schemaVersion: 26 });
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  assert.equal(migrated.teams[0].franchisePlan?.direction, 'selling');
  assert.equal(migrated.teams[1].franchisePlan?.direction, 'contending');
  assert.equal(migrated.teams[1].franchisePlan?.pending, 'buying');
  assert.equal(migrated.teams[1].franchisePlan?.observations, 1);
});
