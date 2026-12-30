/// <reference types="node" />
/**
 * Integration tests for the shared league-clock tick (used by both the edge
 * function and the Node runner) against an in-memory Supabase client:
 * idle-season auto-pause, revive on a GM action after the pause, idle
 * deletion sweep with push-state cleanup, and stale anonymous-user cleanup.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { IDLE_LEAGUE_DELETE_DAYS } from '../src/engine/teamControl';
import type { LeagueSnapshot } from '../src/engine/types';
import { buildCloudStateJson, type CloudLeagueRow } from '../src/storage/cloudState';
import {
  deleteExpiredIdleLeagues,
  deleteStaleAnonymousUsers,
  leagueHasActionAfterPause,
  PUSH_STATE_KV_KEY,
} from '../src/storage/idleLeagueSweep';
import {
  dueLeaguesFilter,
  processDueLeagues,
  processLeagueRow,
  type LeagueClockContext,
} from '../src/storage/leagueClockTick';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2027-07-01T00:00:00.000Z');
type Row = Record<string, unknown>;

function leagueSnapshot(opts: {
  id: string;
  seasonYear?: number;
  lastActionAt: string;
  lastActionSeasonYear?: number;
  pausedAt?: string;
  cpuAutopilot?: boolean;
}): LeagueSnapshot {
  const seasonYear = opts.seasonYear ?? 2028;
  const teams = ['A', 'B'].map((id, index) => ({
    ...makeTeam(id),
    ownerUserId: `gm-${id}`,
    lastActionAt: opts.lastActionAt,
    lastActionSeasonYear: opts.lastActionSeasonYear ?? seasonYear - 1,
    lastActionGameDay: 1,
    ...(opts.cpuAutopilot && index === 0 ? { cpuAutopilot: true } : {}),
  }));
  const players = teams.flatMap((t) => [
    makePlayer({ id: `${t.id}1`, teamId: t.id, ovr: 75, salaryM: 10 }),
  ]);
  const base = makeSnapshotShell(teams, players);
  return {
    ...base,
    league: {
      ...base.league,
      id: opts.id,
      name: 'Clock League',
      seasonYear,
      currentGameDay: 1,
      nextSimTimestamp: new Date(T0 + 30 * DAY).toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
      serverManagedClock: true,
      multiplayer: true,
      ...(opts.pausedAt ? { clockPausedAt: opts.pausedAt } : {}),
    },
  };
}

function rowFromSnapshot(
  snap: LeagueSnapshot,
  extra: { idle_paused_at?: string | null; clock_paused?: boolean; rev?: number } = {}
): Row {
  return {
    id: snap.league.id,
    name: snap.league.name,
    season_year: snap.league.seasonYear,
    current_game_day: snap.league.currentGameDay,
    next_sim_timestamp: snap.league.nextSimTimestamp,
    sim_interval_hours: snap.league.simIntervalHours,
    salary_cap: snap.league.salaryCap,
    rev: extra.rev ?? 1,
    clock_paused: extra.clock_paused ?? Boolean(snap.league.clockPausedAt),
    clock_command_pending: Boolean(snap.league.clockCommand),
    updated_at: new Date(T0 - 20 * DAY).toISOString(),
    idle_paused_at: extra.idle_paused_at ?? null,
    state_json: buildCloudStateJson(snap),
  };
}

// ---- Minimal in-memory Supabase query builder -----------------------------

function likeToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .split('%')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`);
}

class FakeQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  private op: 'select' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row | null = null;
  private filters: Array<(row: Row) => boolean> = [];
  private orderBy: { column: string; ascending: boolean } | null = null;
  private rangeSpec: [number, number] | null = null;
  private limitSpec: number | null = null;
  private selectColumns = '*';
  private singleMode: 'single' | 'maybe' | null = null;

  constructor(private readonly fake: FakeSupabase, private readonly table: string) {}

  select(columns = '*'): this {
    this.selectColumns = columns;
    return this;
  }
  update(payload: Row): this {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  delete(): this {
    this.op = 'delete';
    return this;
  }
  upsert(payload: Row): this {
    this.op = 'upsert';
    this.payload = payload;
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push((r) => r[column] === value);
    return this;
  }
  in(column: string, values: unknown[]): this {
    this.filters.push((r) => values.includes(r[column]));
    return this;
  }
  lte(column: string, value: unknown): this {
    this.filters.push((r) => String(r[column] ?? '') <= String(value));
    return this;
  }
  gte(column: string, value: unknown): this {
    this.filters.push((r) => String(r[column] ?? '') >= String(value));
    return this;
  }
  like(column: string, pattern: string): this {
    const re = likeToRegExp(pattern);
    this.filters.push((r) => re.test(String(r[column] ?? '')));
    return this;
  }
  not(column: string, operator: string, value: unknown): this {
    if (operator === 'is' && value === null) {
      this.filters.push((r) => r[column] !== null && r[column] !== undefined);
    }
    return this;
  }
  or(_filter: string): this {
    return this;
  }
  order(column: string, opts?: { ascending?: boolean }): this {
    this.orderBy = { column, ascending: opts?.ascending !== false };
    return this;
  }
  range(from: number, to: number): this {
    this.rangeSpec = [from, to];
    return this;
  }
  limit(count: number): this {
    this.limitSpec = count;
    return this;
  }
  maybeSingle(): this {
    this.singleMode = 'maybe';
    return this;
  }
  single(): this {
    this.singleMode = 'single';
    return this;
  }

  private rows(): Row[] {
    switch (this.table) {
      case 'leagues':
        return [...this.fake.leagues.values()];
      case 'league_members':
        return this.fake.members;
      case 'league_creation_keys':
        return this.fake.creationKeys;
      case 'league_join_attempts':
        return this.fake.joinAttempts;
      case 'clock_kv':
        return [...this.fake.kv.values()];
      case 'league_shared_box_scores':
        return this.fake.sharedBoxes;
      default:
        return [];
    }
  }

  private exec(): { data: unknown; error: unknown } {
    let rows = this.rows().filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'select') {
      if (this.orderBy) {
        const { column, ascending } = this.orderBy;
        rows = [...rows].sort((a, b) => {
          const cmp = String(a[column] ?? '').localeCompare(String(b[column] ?? ''));
          return ascending ? cmp : -cmp;
        });
      }
      if (this.rangeSpec) rows = rows.slice(this.rangeSpec[0], this.rangeSpec[1] + 1);
      if (this.limitSpec !== null) rows = rows.slice(0, this.limitSpec);
      if (this.singleMode) return { data: rows[0] ? { ...rows[0] } : null, error: null };
      return { data: rows.map((r) => ({ ...r })), error: null };
    }
    if (this.op === 'update') {
      let updated: Row | null = null;
      for (const row of rows) {
        Object.assign(row, this.payload);
        updated = row;
      }
      if (this.singleMode) {
        if (!updated) return { data: null, error: null };
        return {
          data: this.selectColumns === 'rev' ? { rev: updated.rev } : { ...updated },
          error: null,
        };
      }
      return { data: null, error: null };
    }
    if (this.op === 'delete') {
      const removed: Row[] = [];
      if (this.table === 'leagues') {
        for (const row of rows) {
          if (this.fake.leagues.delete(String(row.id))) removed.push({ ...row });
        }
      } else if (this.table === 'league_creation_keys') {
        this.fake.creationKeys = this.fake.creationKeys.filter((r) => {
          if (!rows.includes(r)) return true;
          removed.push({ ...r });
          return false;
        });
      } else if (this.table === 'league_join_attempts') {
        this.fake.joinAttempts = this.fake.joinAttempts.filter((r) => {
          if (!rows.includes(r)) return true;
          removed.push({ ...r });
          return false;
        });
      } else if (this.table === 'clock_kv') {
        for (const row of rows) {
          if (this.fake.kv.delete(String(row.key))) removed.push({ ...row });
        }
      }
      // `.delete().select('id')` returns the removed rows; plain delete returns null.
      return { data: this.selectColumns === '*' ? null : removed, error: null };
    }
    // upsert
    if (this.table === 'clock_kv' && this.payload) {
      this.fake.kv.set(String(this.payload.key), { ...this.payload });
    }
    return { data: null, error: null };
  }

  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve()
      .then(() => this.exec())
      .then(onfulfilled, onrejected);
  }
}

interface AuthUser {
  id: string;
  is_anonymous?: boolean;
  created_at: string;
}

class FakeSupabase {
  leagues = new Map<string, Row>();
  members: Row[];
  creationKeys: Row[];
  joinAttempts: Row[];
  kv = new Map<string, Row>();
  sharedBoxes: Row[] = [];
  authUsers: AuthUser[];
  deletedUsers: string[] = [];
  auth: {
    admin: {
      listUsers: (params?: { page?: number; perPage?: number }) => Promise<{
        data: { users: AuthUser[] };
        error: null;
      }>;
      deleteUser: (id: string) => Promise<{ error: null }>;
    };
  };

  constructor(opts: {
    leagues: Row[];
    members?: Row[];
    creationKeys?: Row[];
    joinAttempts?: Row[];
    kv?: Record<string, unknown>;
    authUsers?: AuthUser[];
  }) {
    for (const row of opts.leagues) this.leagues.set(String(row.id), row);
    this.members = opts.members ?? [];
    this.creationKeys = opts.creationKeys ?? [];
    this.joinAttempts = opts.joinAttempts ?? [];
    for (const [key, value] of Object.entries(opts.kv ?? {})) {
      this.kv.set(key, { key, value, updated_at: new Date(0).toISOString() });
    }
    this.authUsers = opts.authUsers ?? [];
    this.auth = {
      admin: {
        listUsers: async (params) => {
          const page = params?.page ?? 1;
          const perPage = params?.perPage ?? 1000;
          const start = (page - 1) * perPage;
          return { data: { users: this.authUsers.slice(start, start + perPage) }, error: null };
        },
        deleteUser: async (id) => {
          this.deletedUsers.push(id);
          this.authUsers = this.authUsers.filter((u) => u.id !== id);
          return { error: null };
        },
      },
    };
  }

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }
}

function makeCtx(fake: FakeSupabase, now: number, logs: string[]): LeagueClockContext {
  return {
    client: fake as unknown as SupabaseClient,
    pushStore: { load: async () => ({ sent: {} }), save: async () => {} },
    now,
    deadlineMs: now + 20_000,
    log: (line) => logs.push(line),
    error: (line) => logs.push(`error: ${line}`),
  };
}

// ---- Tests -----------------------------------------------------------------

test('clock tick pauses a league after a full season with no GM action', async () => {
  const snap = leagueSnapshot({
    id: 'league-idle',
    seasonYear: 2028,
    lastActionAt: new Date(T0 - 400 * DAY).toISOString(),
    lastActionSeasonYear: 2026,
  });
  const fake = new FakeSupabase({ leagues: [rowFromSnapshot(snap, { clock_paused: false })] });
  const logs: string[] = [];

  await processDueLeagues(makeCtx(fake, T0, logs));

  const updated = fake.leagues.get('league-idle');
  assert.ok(updated);
  assert.equal(updated.clock_paused, true);
  assert.equal(updated.idle_paused_at, new Date(T0).toISOString());
  const state = updated.state_json as { clockPausedAt?: string | null };
  assert.equal(typeof state.clockPausedAt, 'string');
  assert.ok(logs.some((line) => line.includes('paused (no GM action')));
});

test('due league filter scans due sims, drafts, pending commands, idle pauses and recent writes', () => {
  const nowIso = new Date(T0).toISOString();
  const recentIso = new Date(T0 - 10 * 60 * 1000).toISOString();
  const filter = dueLeaguesFilter(nowIso, recentIso);
  assert.match(filter, /and\(clock_paused\.eq\.false,next_sim_timestamp\.lte\."/);
  assert.match(filter, /and\(clock_paused\.eq\.false,draft_active\.eq\.true\)/);
  assert.match(filter, /clock_command_pending\.eq\.true/);
  // Idle-paused rows must be scanned even after the recent-write window ends.
  assert.match(filter, /idle_paused_at\.not\.is\.null/);
  assert.ok(filter.includes(`updated_at.gte."${recentIso}"`));
});

test('clock tick revives an idle-paused league when a claimed GM acts in the current season', async () => {
  const pausedAt = new Date(T0 - 2 * DAY).toISOString();
  // Device clock is 1 day behind the server: revival uses the season year,
  // not the device timestamp, so the league still resumes.
  const actionAt = new Date(T0 - 3 * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-revive',
    seasonYear: 2028,
    pausedAt,
    lastActionAt: actionAt,
    lastActionSeasonYear: 2028,
    cpuAutopilot: true,
  });
  const row = rowFromSnapshot(snap, { idle_paused_at: pausedAt, clock_paused: true });
  const fake = new FakeSupabase({ leagues: [row] });
  const logs: string[] = [];

  await processDueLeagues(makeCtx(fake, T0, logs));

  const updated = fake.leagues.get('league-revive');
  assert.ok(updated);
  assert.equal(updated.clock_paused, false);
  assert.equal(updated.idle_paused_at, null);
  assert.equal(updated.rev, 2);
  const state = updated.state_json as {
    clockPausedAt?: string | null;
    teams: Array<{ id: string; cpuAutopilot?: boolean }>;
  };
  assert.equal(state.clockPausedAt ?? null, null);
  // Reviving keeps each GM's CPU auto-pilot state as-is.
  assert.equal(state.teams.find((t) => t.id === 'A')?.cpuAutopilot, true);
  // Deadlines shift by the paused time (2 days).
  assert.equal(
    updated.next_sim_timestamp,
    new Date(T0 + 32 * DAY).toISOString()
  );
  assert.ok(logs.some((line) => line.includes('resumed (GM action after idle pause)')));
});

test('clock tick does not revive a manually paused league on a GM action', async () => {
  const pausedAt = new Date(T0 - 2 * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-manual',
    seasonYear: 2028,
    pausedAt,
    lastActionAt: new Date(T0 - DAY).toISOString(),
    lastActionSeasonYear: 2028,
  });
  const row = rowFromSnapshot(snap, { idle_paused_at: null, clock_paused: true });
  const fake = new FakeSupabase({ leagues: [row] });
  const logs: string[] = [];

  await processDueLeagues(makeCtx(fake, T0, logs));

  const updated = fake.leagues.get('league-manual');
  assert.ok(updated);
  assert.equal(updated.clock_paused, true);
  assert.equal(updated.idle_paused_at, null);
  assert.equal(updated.rev, 1, 'manual pause row is left unchanged');
});

test('idle sweep deletes expired idle leagues and cleans keys and push state', async () => {
  const oldPause = new Date(T0 - (IDLE_LEAGUE_DELETE_DAYS + 1) * DAY).toISOString();
  const expired = leagueSnapshot({
    id: 'league-expired',
    seasonYear: 2028,
    pausedAt: oldPause,
    lastActionAt: new Date(T0 - 400 * DAY).toISOString(),
    lastActionSeasonYear: 2026,
  });
  const manual = leagueSnapshot({
    id: 'league-keep',
    seasonYear: 2028,
    pausedAt: new Date(T0 - 5 * DAY).toISOString(),
    lastActionAt: new Date(T0 - 400 * DAY).toISOString(),
    lastActionSeasonYear: 2026,
  });
  const fake = new FakeSupabase({
    leagues: [
      rowFromSnapshot(expired, { idle_paused_at: oldPause, clock_paused: true }),
      rowFromSnapshot(manual, { idle_paused_at: null, clock_paused: true }),
    ],
    creationKeys: [{ league_id: 'league-expired' }, { league_id: 'league-keep' }],
    joinAttempts: [{ key: 'join:league-expired:1' }, { key: 'join:league-keep:1' }],
    kv: {
      [PUSH_STATE_KV_KEY]: {
        sent: {
          'league-expired:2028:1:A': { sentAt: oldPause },
          'offer:league-keep:2028:o1': { sentAt: oldPause },
        },
      },
      'league-expired-meta': { note: 'per-league kv row' },
    },
  });
  const logs: string[] = [];

  await processDueLeagues(makeCtx(fake, T0, logs));

  assert.equal(fake.leagues.has('league-expired'), false);
  assert.equal(fake.leagues.has('league-keep'), true);
  assert.deepEqual(
    fake.creationKeys.map((r) => r.league_id),
    ['league-keep']
  );
  assert.deepEqual(
    fake.joinAttempts.map((r) => r.key),
    ['join:league-keep:1']
  );
  assert.equal(fake.kv.has('league-expired-meta'), false);
  const pushState = fake.kv.get(PUSH_STATE_KV_KEY)?.value as {
    sent: Record<string, unknown>;
  };
  assert.deepEqual(Object.keys(pushState.sent), ['offer:league-keep:2028:o1']);
  assert.ok(logs.some((line) => line.includes('league-expired: idle league deleted')));
});

test('clock tick clears a stale idle deadline on a running league', async () => {
  const staleIdle = new Date(T0 - 5 * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-stale-idle',
    seasonYear: 2028,
    lastActionAt: new Date(T0 - DAY).toISOString(),
    lastActionSeasonYear: 2028,
  });
  const row = rowFromSnapshot(snap, { idle_paused_at: staleIdle, clock_paused: false });
  const initialRev = row.rev as number;
  const fake = new FakeSupabase({ leagues: [row] });
  const logs: string[] = [];

  await processLeagueRow(makeCtx(fake, T0, logs), row as unknown as CloudLeagueRow);

  const updated = fake.leagues.get('league-stale-idle');
  assert.ok(updated);
  assert.equal(updated.idle_paused_at, null);
  assert.equal(updated.clock_paused, false);
  assert.equal(updated.rev, initialRev + 1);
  const state = updated.state_json as { clockPausedAt?: string | null };
  assert.equal(state.clockPausedAt ?? null, null);
});

test('idle sweep leaves a running row with an old idle deadline', async () => {
  const oldPause = new Date(T0 - (IDLE_LEAGUE_DELETE_DAYS + 1) * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-running',
    seasonYear: 2028,
    lastActionAt: oldPause,
    lastActionSeasonYear: 2026,
  });
  const row = rowFromSnapshot(snap, { idle_paused_at: oldPause, clock_paused: false });
  const fake = new FakeSupabase({ leagues: [row] });

  const logs = await deleteExpiredIdleLeagues(fake as unknown as SupabaseClient, T0);

  assert.equal(fake.leagues.has('league-running'), true);
  assert.ok(logs.every((line) => !line.includes('deleted')));
});

test('idle sweep skips an expired league when a claimed GM acted after the pause', async () => {
  const oldPause = new Date(T0 - (IDLE_LEAGUE_DELETE_DAYS + 1) * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-active',
    seasonYear: 2028,
    pausedAt: oldPause,
    // Device timestamp is before the pause, but the team acted this season.
    lastActionAt: new Date(T0 - (IDLE_LEAGUE_DELETE_DAYS + 2) * DAY).toISOString(),
    lastActionSeasonYear: 2028,
  });
  const row = rowFromSnapshot(snap, { idle_paused_at: oldPause, clock_paused: true });
  assert.equal(
    leagueHasActionAfterPause(row as unknown as Parameters<typeof leagueHasActionAfterPause>[0]),
    true
  );
  const fake = new FakeSupabase({ leagues: [row] });

  const logs = await deleteExpiredIdleLeagues(fake as unknown as SupabaseClient, T0);

  assert.equal(fake.leagues.has('league-active'), true);
  assert.ok(logs.every((line) => !line.includes('deleted')));
});

test('manual pause clears a stale idle deadline left by an unpause push', async () => {
  const stalePause = new Date(T0 - (IDLE_LEAGUE_DELETE_DAYS + 2) * DAY).toISOString();
  const snap = leagueSnapshot({
    id: 'league-stale',
    seasonYear: 2028,
    lastActionAt: new Date(T0 - DAY).toISOString(),
    lastActionSeasonYear: 2028,
  });
  snap.league.clockCommand = {
    action: 'pause',
    requestedAt: new Date(T0 - 1000).toISOString(),
    requestedBy: 'gm-A',
  };
  snap.league.commissionerUserId = 'gm-A';
  // A stale force push cleared clockPausedAt but could not clear the column.
  const row = rowFromSnapshot(snap, { idle_paused_at: stalePause, clock_paused: false });
  const fake = new FakeSupabase({ leagues: [row] });

  await processLeagueRow(makeCtx(fake, T0, []), row as unknown as CloudLeagueRow);

  const updated = fake.leagues.get('league-stale');
  assert.ok(updated);
  assert.equal(updated.clock_paused, true);
  assert.equal(updated.idle_paused_at, null, 'manual pause never inherits the old delete timer');
});

test('operator resume keeps the league alive and preserves CPU auto-pilot', async () => {
  const snap = leagueSnapshot({
    id: 'league-operator',
    seasonYear: 2028,
    pausedAt: new Date(T0 - 2 * DAY).toISOString(),
    lastActionAt: new Date(T0 - 400 * DAY).toISOString(),
    lastActionSeasonYear: 2026,
    cpuAutopilot: true,
  });
  const row = rowFromSnapshot(snap, {
    idle_paused_at: new Date(T0 - DAY).toISOString(),
    clock_paused: true,
  });
  const fake = new FakeSupabase({ leagues: [row] });
  const logs: string[] = [];
  const ctx = makeCtx(fake, T0, logs);
  ctx.operator = { resume: true };

  await processLeagueRow(ctx, row as unknown as CloudLeagueRow);

  const updated = fake.leagues.get('league-operator');
  assert.ok(updated);
  assert.equal(updated.clock_paused, false);
  assert.equal(updated.idle_paused_at, null);
  const state = updated.state_json as {
    teams: Array<{ id: string; lastActionSeasonYear?: number; cpuAutopilot?: boolean }>;
  };
  for (const team of state.teams) assert.equal(team.lastActionSeasonYear, 2028);
  assert.equal(state.teams.find((t) => t.id === 'A')?.cpuAutopilot, true);

  // The next tick must not pause it again.
  const logs2: string[] = [];
  await processDueLeagues(makeCtx(fake, T0 + 1000, logs2));
  assert.equal(fake.leagues.get('league-operator')?.clock_paused, false);
});

test('stale anonymous user cleanup deletes only old unaffiliated anonymous users', async () => {
  const old = new Date(T0 - 60 * DAY).toISOString();
  const fake = new FakeSupabase({
    leagues: [],
    members: [{ user_id: 'u-member' }],
    authUsers: [
      { id: 'u-old', is_anonymous: true, created_at: old },
      { id: 'u-member', is_anonymous: true, created_at: old },
      { id: 'u-new', is_anonymous: true, created_at: new Date(T0 - DAY).toISOString() },
      { id: 'u-email', is_anonymous: false, created_at: old },
    ],
  });

  const logs = await deleteStaleAnonymousUsers(fake as unknown as SupabaseClient, T0);

  assert.deepEqual(fake.deletedUsers, ['u-old']);
  assert.ok(logs.some((line) => line.includes('1: stale anonymous users deleted')));
  assert.ok(fake.kv.has('anon-cleanup'));

  // Runs at most once per day.
  fake.authUsers.push({ id: 'u-another', is_anonymous: true, created_at: old });
  const logs2 = await deleteStaleAnonymousUsers(
    fake as unknown as SupabaseClient,
    T0 + 60_000
  );
  assert.deepEqual(logs2, []);
  assert.deepEqual(fake.deletedUsers, ['u-old']);

  // After a day it runs again.
  await deleteStaleAnonymousUsers(fake as unknown as SupabaseClient, T0 + DAY + 60_000);
  assert.deepEqual(fake.deletedUsers, ['u-old', 'u-another']);
});
