/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDLE_LEAGUE_DELETE_DAYS,
  leagueHadRecentUserAction,
  leagueHadUserActionInSeason,
  pauseIdleLeagueIfIdle,
  recordLeagueResumeAction,
  recordTeamAction,
  resumeIdleLeagueOnAction,
  updateTeamInactivity,
} from '../src/engine/teamControl';
import { applyClockCommand, requestClockCommand, setClockPaused } from '../src/engine/clockControl';
import { snapshotFromCloudRow } from '../src/storage/cloudState';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function fixture(seasonYear = 2026) {
  const base = makeSnapshotShell([], []);
  const teams = ['A', 'B'].map((id) => ({
    ...makeTeam(id),
    ownerUserId: 'gm-' + id,
    lastActionSeasonYear: seasonYear,
    lastActionGameDay: 1,
    lastActionAt: new Date(2026, 0, 1).toISOString(),
  }));
  const players = teams.flatMap((t) => [makePlayer({ id: t.id + '0', teamId: t.id, ovr: 75, salaryM: 10 })]);
  return makeSnapshotShell(teams, players, {
    league: {
      ...base.league,
      seasonYear,
      serverManagedClock: true,
      multiplayer: true,
    },
  });
}

test('idle check: an action in the season counts, an action from an older season does not', () => {
  const s = fixture(2026);
  assert.equal(leagueHadUserActionInSeason(s, 2026), true);
  assert.equal(leagueHadUserActionInSeason(s, 2027), false);
});

test('idle check: pauses only after a full season with no GM action', () => {
  const s = fixture(2026);
  // Season 2026 had actions; same season and next season stay active.
  assert.equal(pauseIdleLeagueIfIdle(s, 1000).idlePaused, false);
  assert.equal(pauseIdleLeagueIfIdle({ ...s, league: { ...s.league, seasonYear: 2027 } }, 1000).idlePaused, false);
  // Season 2027 ended with no action (last action 2026).
  const idle = pauseIdleLeagueIfIdle({ ...s, league: { ...s.league, seasonYear: 2028 } }, 2_000_000);
  assert.equal(idle.idlePaused, true);
  assert.equal(idle.snapshot.league.clockPausedAt, new Date(2_000_000).toISOString());
});

test('idle check: a failed rollover write or multi-season catch-up still pauses', () => {
  const s = fixture(2026);
  const later = { ...s, league: { ...s.league, seasonYear: 2030 } };
  assert.equal(pauseIdleLeagueIfIdle(later, 1000).idlePaused, true);
});

test('idle check: no pause when paused, after a recent action, or with unseeded legacy claims', () => {
  const s = fixture(2026);
  const paused = { ...s, league: { ...s.league, seasonYear: 2028, clockPausedAt: new Date(5).toISOString() } };
  assert.equal(pauseIdleLeagueIfIdle(paused, 1000).idlePaused, false);

  const active = { ...s, teams: s.teams.map((t) => ({ ...t, lastActionSeasonYear: 2027 })) };
  assert.equal(pauseIdleLeagueIfIdle({ ...active, league: { ...active.league, seasonYear: 2028 } }, 1000).idlePaused, false);

  const legacy = {
    ...s,
    teams: s.teams.map(({ lastActionAt: _a, lastActionSeasonYear: _y, lastActionGameDay: _d, ...rest }) => rest),
    league: { ...s.league, seasonYear: 2028 },
  };
  assert.equal(leagueHadRecentUserAction(legacy, 2027), true);
  assert.equal(pauseIdleLeagueIfIdle(legacy, 1000).idlePaused, false);
});

test('resuming an idle-paused league counts as a GM action', () => {
  const s = fixture(2026);
  const idle = pauseIdleLeagueIfIdle({ ...s, league: { ...s.league, seasonYear: 2028 } }, 2_000_000).snapshot;
  // A GM on CPU auto-pilot who resumes gets their team back.
  const withPilot = {
    ...idle,
    teams: idle.teams.map((t) => (t.id === 'A' ? { ...t, cpuAutopilot: true } : t)),
  };
  const commanded = requestClockCommand(withPilot, 'resume', 'gm-A', 3_000_000).snapshot!;
  const resumed = applyClockCommand(commanded, 3_000_100).snapshot;
  assert.equal(resumed.league.clockPausedAt, undefined);
  const teamA = resumed.teams.find((t) => t.id === 'A');
  assert.equal(teamA?.lastActionSeasonYear, 2028);
  assert.equal(teamA?.cpuAutopilot, false);
  assert.equal(pauseIdleLeagueIfIdle(resumed, 3_000_200).idlePaused, false);
});

test('idle check: a GM action after the idle pause revives; an earlier action or manual pause does not', () => {
  const base = fixture(2026);
  const idle = pauseIdleLeagueIfIdle(
    { ...base, league: { ...base.league, seasonYear: 2028 } },
    2_000_000
  ).snapshot;
  const pausedIso = idle.league.clockPausedAt!;
  // Manual pause (no idle timestamp) is never revived by an action.
  assert.equal(resumeIdleLeagueOnAction(idle, null, 3_000_000).revived, false);
  // An action before the pause does not revive.
  const before = {
    ...idle,
    teams: idle.teams.map((t) => ({ ...t, lastActionAt: new Date(1_000_000).toISOString() })),
  };
  assert.equal(resumeIdleLeagueOnAction(before, pausedIso, 3_000_000).revived, false);
  // Device clock skew: a slow device timestamp before the pause still revives
  // when the team acted in the current (server-managed) season.
  const skewed = {
    ...idle,
    teams: idle.teams.map((t, i) =>
      i === 0
        ? { ...t, lastActionAt: new Date(1_000_000).toISOString(), lastActionSeasonYear: 2028 }
        : t
    ),
  };
  assert.equal(resumeIdleLeagueOnAction(skewed, pausedIso, 3_000_000).revived, true);
  // An action by any claimed GM after the pause revives the league.
  const acted = {
    ...idle,
    teams: idle.teams.map((t, i) =>
      i === 0
        ? {
            ...t,
            lastActionAt: new Date(2_500_000).toISOString(),
            lastActionSeasonYear: 2028,
          }
        : t
    ),
  };
  const revived = resumeIdleLeagueOnAction(acted, pausedIso, 3_000_000);
  assert.equal(revived.revived, true);
  assert.equal(revived.snapshot.league.clockPausedAt, undefined);
  // Deadlines shift by the paused time (2_000_000 -> 3_000_000).
  assert.equal(
    revived.snapshot.league.nextSimTimestamp,
    new Date(Date.parse(acted.league.nextSimTimestamp) + 1_000_000).toISOString()
  );
});

test('operator resume marks every claimed GM active without changing CPU auto-pilot', () => {
  const base = fixture(2026);
  const idle = pauseIdleLeagueIfIdle(
    { ...base, league: { ...base.league, seasonYear: 2028 } },
    2_000_000
  ).snapshot;
  const withPilot = {
    ...idle,
    teams: idle.teams.map((t, i) => (i === 0 ? { ...t, cpuAutopilot: true } : t)),
  };
  const resumed = recordLeagueResumeAction(setClockPaused(withPilot, false, 3_000_000), 3_000_000);
  for (const team of resumed.teams) assert.equal(team.lastActionSeasonYear, 2028);
  assert.equal(resumed.teams[0].cpuAutopilot, true);
  assert.equal(pauseIdleLeagueIfIdle(resumed, 3_000_100).idlePaused, false);
});

test('cloud row maps idle_paused_at into league.idlePausedAt', () => {
  const pausedAt = new Date(2_000_000).toISOString();
  const snap = snapshotFromCloudRow(
    {
      id: 'league-idle',
      name: 'Idle',
      season_year: 2028,
      current_game_day: 1,
      next_sim_timestamp: new Date(0).toISOString(),
      sim_interval_hours: 24,
      salary_cap: 140_000_000,
      idle_paused_at: pausedAt,
      clock_paused: true,
      state_json: {},
    },
    '',
    new Date(0).toISOString()
  );
  assert.equal(snap.league.idlePausedAt, pausedAt);
});

test('cloud row ignores idle_paused_at when the clock is running', () => {
  const pausedAt = new Date(2_000_000).toISOString();
  const snap = snapshotFromCloudRow(
    {
      id: 'league-stale-idle',
      name: 'Stale',
      season_year: 2028,
      current_game_day: 1,
      next_sim_timestamp: new Date(0).toISOString(),
      sim_interval_hours: 24,
      salary_cap: 140_000_000,
      idle_paused_at: pausedAt,
      clock_paused: false,
      state_json: {},
    },
    '',
    new Date(0).toISOString()
  );
  assert.equal(snap.league.idlePausedAt, undefined);
});

test('idle check: a GM action returns control and records the current season', () => {
  const s = fixture(2026);
  const nextSeason = { ...s, league: { ...s.league, seasonYear: 2027 } };
  const acted = recordTeamAction(nextSeason, 3_000_000);
  assert.equal(acted.teams.find((t) => t.id === s.userTeamId)?.lastActionSeasonYear, 2027);
  assert.equal(leagueHadUserActionInSeason(acted, 2027), true);
  assert.equal(IDLE_LEAGUE_DELETE_DAYS, 10);
});

test('inactivity seeding still marks legacy claims as active this season', () => {
  const s = fixture(2026);
  const legacy = {
    ...s,
    teams: s.teams.map(({ lastActionSeasonYear: _y, lastActionGameDay: _d, lastActionAt: _a, ...rest }) => rest),
  };
  const initialized = updateTeamInactivity(legacy, 4000);
  assert.equal(leagueHadUserActionInSeason(initialized, 2026), true);
});
