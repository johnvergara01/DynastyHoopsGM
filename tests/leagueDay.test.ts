/// <reference types="node" />
/**
 * Engine tests for the single day-advance entry point (`simulateLeagueDay`):
 *  - regular season: plays only that day's slate, advances the calendar, is pure
 *  - finished / offseason: no-op
 *  - the last regular-season game opens the playoffs
 *  - waivers run before the day's games; expired entries clear; user slot pauses claims
 *  - trade deadline: deadline news, day-after news, no CPU trades/offers after it
 *  - playoffs: injuries, gamesMissed, recovery, no waivers, CPU injury replacements
 *  - autoCompletePlayoffs reaches a champion
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { autoCompletePlayoffs, simulateLeagueDay } from '../src/engine/leagueDay';
import { createPlayoffState, getSeasonPhase } from '../src/engine/playoffs';
import { generateSeasonSchedule } from '../src/engine/schedule';
import type {
  LeagueSnapshot,
  PendingTradeOffer,
  Player,
  PlayoffSeries,
  Position,
  ScheduledGame,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const CAP = 140_000_000;
const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function leagueWithDay(snap: LeagueSnapshot, day: number): LeagueSnapshot {
  return { ...snap, league: { ...snap.league, currentGameDay: day, salaryCap: CAP } };
}

/** Four 8-man teams with a starting five. */
function fourTeamLeague(): { teams: Team[]; players: Player[] } {
  const teams = ['AA', 'BB', 'CC', 'DD'].map((id, i) =>
    makeTeam(id, { conference: i < 2 ? 'East' : 'West' })
  );
  const players: Player[] = [];
  for (const t of teams) {
    const roster: Player[] = [];
    for (let i = 0; i < 8; i++) {
      const p = makePlayer({
        id: `${t.id}-p${i + 1}`,
        teamId: t.id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 75,
        age: 26,
        salaryM: 5,
        years: 2,
        jersey: i + 1,
      });
      players.push(p);
      roster.push(p);
    }
    t.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
  }
  return { teams, players };
}

function waiverEntry(playerId: string, expiresGameDay: number) {
  return {
    playerId,
    formerTeamId: 'AA',
    waivedGameDay: 0,
    expiresGameDay,
  };
}

// ---------------------------------------------------------------------------
// Regular season day
// ---------------------------------------------------------------------------

test('simulateLeagueDay: a regular day plays only that day’s slate and advances the calendar', () => {
  const { teams, players } = fourTeamLeague();
  const schedule = generateSeasonSchedule(teams, 3, 2026);
  const base = makeSnapshotShell(teams, players, { schedule });
  assert.ok(schedule.length > 2);
  const before = JSON.stringify(base);

  const out = withSeededRandom(11, () => simulateLeagueDay(base, false));
  assert.equal(out.simulated, true);
  assert.equal(out.snapshot.league.currentGameDay, 2);
  assert.equal(
    out.snapshot.league.nextSimTimestamp,
    base.league.nextSimTimestamp,
    'advanceTimestamp=false keeps the timestamp'
  );
  assert.equal(out.snapshot.playoffs, undefined);

  const dueToday = schedule.filter((g) => g.gameDay === 1);
  assert.equal(dueToday.length, 1, 'four teams play one game per day');
  assert.deepEqual(Object.keys(out.results), dueToday.map((g) => g.id));

  // Only day-1 games are played; later-day games stay unplayed.
  const played = out.snapshot.schedule.filter((g) => g.played);
  assert.deepEqual(played.map((g) => g.id), dueToday.map((g) => g.id));
  for (const g of out.snapshot.schedule.filter((g) => g.gameDay > 1)) {
    assert.equal(g.played, false);
    assert.equal(g.homeScore, undefined);
  }

  // The day-1 game has a score and W/L totals move by one win and one loss.
  const game = played[0];
  assert.ok((game.homeScore ?? 0) + (game.awayScore ?? 0) > 0);
  assert.equal(out.snapshot.teams.reduce((sum, t) => sum + t.wins, 0), 1);
  assert.equal(out.snapshot.teams.reduce((sum, t) => sum + t.losses, 0), 1);

  // Player season stats were accumulated for players who played.
  const result = out.results[game.id];
  const playedBoxes = Object.values(result.boxScores).filter((b) => b.minutes > 0);
  const totalGamesPlayed = out.snapshot.players.reduce((s, p) => s + p.seasonStats.gamesPlayed, 0);
  assert.equal(totalGamesPlayed, playedBoxes.length);
  assert.ok(out.snapshot.players.some((p) => p.seasonStats.points > 0));

  // The input snapshot was not mutated.
  assert.equal(JSON.stringify(base), before);
  // advanceTimestamp=true (default) moves the timestamp forward.
  const stamped = withSeededRandom(11, () => simulateLeagueDay(base));
  assert.notEqual(stamped.snapshot.league.nextSimTimestamp, base.league.nextSimTimestamp);
});

test('simulateLeagueDay: no-op when the season is finished or in the offseason', () => {
  const { teams, players } = fourTeamLeague();
  const base = makeSnapshotShell(teams, players);

  // A league too small for the 16-team bracket crowns its best record immediately.
  const finished: LeagueSnapshot = { ...base, playoffs: createPlayoffState(teams, 2026) };
  assert.ok(finished.playoffs?.championId);
  assert.equal(getSeasonPhase(finished), 'finished');
  const out = simulateLeagueDay(finished);
  assert.equal(out.simulated, false);
  assert.deepEqual(out.results, {});
  assert.equal(out.snapshot.league.currentGameDay, finished.league.currentGameDay);
  assert.equal(out.snapshot.playoffs, finished.playoffs);

  const offseason: LeagueSnapshot = {
    ...base,
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  };
  assert.equal(getSeasonPhase(offseason), 'offseason');
  const offOut = simulateLeagueDay(offseason);
  assert.equal(offOut.simulated, false);
  assert.deepEqual(offOut.results, {});
  assert.equal(offOut.snapshot.league.currentGameDay, offseason.league.currentGameDay);
  assert.equal(offOut.snapshot, offseason);
});

/** 8 East + 8 West teams with a roster and starting five. */
function sixteenTeamLeague(rosterSize = 8): { teams: Team[]; players: Player[] } {
  const teams: Team[] = [];
  const players: Player[] = [];
  for (const conf of ['East', 'West'] as const) {
    for (let i = 1; i <= 8; i++) {
      const id = `${conf[0]}${i}`;
      const wins = conf === 'East' ? 64 - i * 6 : 60 - i * 6;
      const team = makeTeam(id, { conference: conf, wins, losses: 82 - wins, city: id, name: 'Club' });
      teams.push(team);
      const roster: Player[] = [];
      for (let j = 0; j < rosterSize; j++) {
        const p = makePlayer({
          id: `${id}-p${j + 1}`,
          teamId: id,
          pos: POSITIONS[j % POSITIONS.length],
          ovr: 76,
          age: 26,
          salaryM: 5,
          years: 2,
          jersey: j + 1,
        });
        players.push(p);
        roster.push(p);
      }
      team.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
    }
  }
  return { teams, players };
}

test('simulateLeagueDay: the last regular-season game opens the playoffs', () => {
  const { teams, players } = sixteenTeamLeague();
  const schedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'E1', awayTeamId: 'W1', played: false },
  ];
  const snap = makeSnapshotShell(teams, players, { schedule });
  assert.equal(getSeasonPhase(snap), 'regular');

  const out = withSeededRandom(5, () => simulateLeagueDay(snap, false));
  assert.ok(out.snapshot.playoffs, 'bracket was created after the final game');
  assert.equal(out.snapshot.playoffs.round, 1);
  assert.equal(out.snapshot.playoffs.series.length, 8);
  assert.equal(out.snapshot.playoffs.series.filter((s) => s.round === 0).length, 0);
  assert.equal(getSeasonPhase(out.snapshot), 'playoffs');
  assert.equal(out.snapshot.league.currentGameDay, 2);
});

// ---------------------------------------------------------------------------
// Waivers + trade deadline
// ---------------------------------------------------------------------------

test('simulateLeagueDay: waivers run before the day’s games; user priority pauses CPU claims', () => {
  const { teams, players } = fourTeamLeague();
  // Day 8 is kept unplayed so the trade deadline (round(8 * 0.75) = 6) is well
  // after day 1 and no CPU activity runs on the day under test.
  const schedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'AA', awayTeamId: 'BB', played: false },
    { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'CC', awayTeamId: 'DD', played: false },
  ];
  const wvPlayer: Player = {
    ...makePlayer({ id: 'wv', teamId: null, ovr: 70, age: 26, salaryM: 0, years: 0 }),
    onWaivers: true,
    rotationMinutes: 0,
  };

  // User team is last in priority order: AA (worst-record tie, first in list) claims.
  const withWaiver: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], { schedule }),
    userTeamId: 'DD',
    waivers: [waiverEntry('wv', 3)],
  };
  const out = withSeededRandom(4, () => simulateLeagueDay(withWaiver, false));
  const claimed = out.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(claimed);
  assert.equal(claimed.teamId, 'AA');
  assert.equal(claimed.onWaivers, false);
  assert.deepEqual(out.snapshot.waivers, []);
  assert.ok(
    out.snapshot.news?.some((n) => /AA Club claims wv Tester off waivers/.test(n.text)),
    'waiver claim news'
  );
  // Ordering: AA plays on day 1, and the claimed player is already on AA's roster
  // when the game is simulated (waivers run before the day's games).
  assert.equal(out.snapshot.schedule.filter((g) => g.played).length, 1);
  const gameId = 'g-2026-1-1';
  const box = Object.values(out.results[gameId].boxScores).find((b) => b.playerId === 'wv');
  assert.ok(box, 'claimed player appears in the day-1 box score');
  assert.ok(box.minutes > 0);

  // User holds top priority (first in the 0-0 tie order): CPU teams behind the
  // user cannot claim, so the player stays on the wire.
  const userFirst: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], {
      schedule: [
        { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'BB', awayTeamId: 'CC', played: false },
        { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'AA', awayTeamId: 'DD', played: false },
      ],
    }),
    userTeamId: 'AA',
    waivers: [waiverEntry('wv', 3)],
  };
  const held = withSeededRandom(4, () => simulateLeagueDay(userFirst, false));
  const waiting = held.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(waiting);
  assert.equal(waiting.teamId, null);
  assert.equal(waiting.onWaivers, true);
  assert.equal(held.snapshot.waivers?.length, 1);
  assert.ok(
    !(held.snapshot.news ?? []).some((n) => /claims .* off waivers/.test(n.text)),
    'no CPU claim through the user slot'
  );

  // Expired entries clear to free agency on the day they expire.
  const expired: LeagueSnapshot = {
    ...makeSnapshotShell(teams, [...players, wvPlayer], {
      schedule: [
        { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'BB', awayTeamId: 'CC', played: false },
        { id: 'g-2026-8-1', gameDay: 8, homeTeamId: 'AA', awayTeamId: 'DD', played: false },
      ],
    }),
    userTeamId: 'DD',
    waivers: [waiverEntry('wv', 1)],
  };
  const cleared = withSeededRandom(4, () => simulateLeagueDay(expired, false));
  const clearedPlayer = cleared.snapshot.players.find((p) => p.id === 'wv');
  assert.ok(clearedPlayer);
  assert.equal(clearedPlayer.teamId, null);
  assert.equal(clearedPlayer.onWaivers, false);
  assert.deepEqual(cleared.snapshot.waivers, []);
  assert.ok(
    cleared.snapshot.news?.some((n) => n.text.includes('clears waivers and becomes a free agent'))
  );
});

test('simulateLeagueDay: deadline-day and day-after news, and no CPU trades/offers after the deadline', () => {
  // --- Deterministic deadline news on a tiny league (last day 4 -> deadline day 3).
  const { teams, players } = fourTeamLeague();
  const deadlineSchedule: ScheduledGame[] = [
    { id: 'g-2026-1-1', gameDay: 1, homeTeamId: 'AA', awayTeamId: 'BB', played: true, homeScore: 100, awayScore: 90 },
    { id: 'g-2026-2-1', gameDay: 2, homeTeamId: 'CC', awayTeamId: 'DD', played: true, homeScore: 100, awayScore: 90 },
    { id: 'g-2026-3-1', gameDay: 3, homeTeamId: 'AA', awayTeamId: 'CC', played: false },
    { id: 'g-2026-4-1', gameDay: 4, homeTeamId: 'BB', awayTeamId: 'DD', played: false },
  ];
  const snapAt = (day: number) =>
    leagueWithDay(makeSnapshotShell(teams, players, { schedule: deadlineSchedule }), day);

  const before = withSeededRandom(2, () => simulateLeagueDay(snapAt(2), false));
  assert.ok(!(before.snapshot.news ?? []).some((n) => n.text.includes('TRADE DEADLINE')));
  assert.ok(!(before.snapshot.news ?? []).some((n) => n.text.includes('trade deadline has passed')));

  const onDeadline = withSeededRandom(2, () => simulateLeagueDay(snapAt(3), false));
  assert.ok(
    (onDeadline.snapshot.news ?? []).some((n) => n.text.includes('TRADE DEADLINE (Day 3)')),
    onDeadline.snapshot.news?.map((n) => n.text).join(' | ')
  );

  const afterDeadline = withSeededRandom(2, () => simulateLeagueDay(snapAt(4), false));
  const afterTexts = (afterDeadline.snapshot.news ?? []).map((n) => n.text);
  assert.ok(afterTexts.some((t) => t.includes('trade deadline has passed')), afterTexts.join(' | '));
  assert.ok(!afterTexts.some((t) => /^TRADE: |^TRADE OFFER/.test(t)));
  // The day-4 game was still played.
  assert.equal(afterDeadline.results['g-2026-4-1'] !== undefined, true);

  // --- Behavioral guard on a 30-team league: on deadline day the seeded CPU
  // activity produces trades and an offer; one day past the deadline (on a 10-day
  // CPU cycle day) the same seeds must not trade or replace the pending offer.
  const fixture = tradeFixture();
  const sentinel: PendingTradeOffer = {
    id: 'existing-offer',
    fromTeamId: fixture.teams[3].id,
    toTeamId: fixture.userTeamId,
    cpuPlayerIds: [],
    userPlayerIds: [],
    cpuPickIds: [],
    userPickIds: [],
    createdGameDay: -30,
  };
  const deadlineDayOut = withSeededRandom(10, () =>
    simulateLeagueDay(deadlineSnapshot(12, fixture), false)
  );
  const deadlineTexts = (deadlineDayOut.snapshot.news ?? []).map((n) => n.text);
  assert.ok(deadlineTexts.some((t) => t.includes('TRADE DEADLINE (Day 9)')), deadlineTexts.join(' | '));
  assert.ok(deadlineTexts.some((t) => t.startsWith('TRADE: ')), 'deadline day has CPU trades');

  // lastDay 10 -> deadline day 8; playing day 9 moves to day 10 (a CPU cycle day).
  const pastTrades = withSeededRandom(10, () =>
    simulateLeagueDay(deadlineSnapshot(10, fixture, sentinel), false)
  );
  const pastTexts = (pastTrades.snapshot.news ?? []).map((n) => n.text);
  assert.ok(pastTexts.some((t) => t.includes('trade deadline has passed')));
  assert.ok(!pastTexts.some((t) => /^TRADE: |^TRADE OFFER/.test(t)), pastTexts.join(' | '));
  assert.equal(pastTrades.snapshot.pendingTradeOffer?.id, 'existing-offer');
  assert.equal(pastTrades.snapshot.league.currentGameDay, 10);

  const offerDayOut = withSeededRandom(3, () =>
    simulateLeagueDay(deadlineSnapshot(12, fixture), false)
  );
  assert.ok(
    (offerDayOut.snapshot.news ?? []).some((n) => n.text.startsWith('TRADE OFFER')),
    'deadline day has a CPU offer'
  );
  const pastOffer = withSeededRandom(3, () =>
    simulateLeagueDay(deadlineSnapshot(10, fixture, sentinel), false)
  );
  assert.ok(
    !(pastOffer.snapshot.news ?? []).some((n) => n.text.startsWith('TRADE OFFER')),
    'no CPU offer after the deadline'
  );
  assert.equal(pastOffer.snapshot.pendingTradeOffer?.id, 'existing-offer');
});

let cachedTradeFixture: {
  teams: Team[];
  players: Player[];
  picks: ReturnType<typeof generateFutureDraftPicks>;
  userTeamId: string;
} | null = null;

/** Generated 30-team league with managed CPU rosters (built once, seeded). */
function tradeFixture() {
  if (!cachedTradeFixture) {
    cachedTradeFixture = withSeededRandom(424242, () => {
      const gen = generateBellCurveLeague(30, 9, 24);
      const ai = runCpuRosterManagement(
        gen.teams.map((t) => ({ ...t, ownerUserId: null })),
        gen.players,
        CAP,
        '__none__'
      );
      return {
        teams: ai.teams,
        players: ai.players,
        picks: generateFutureDraftPicks(ai.teams, 2026),
        userTeamId: ai.teams[0].id,
      };
    });
  }
  return cachedTradeFixture;
}

function deadlineSnapshot(
  lastDay: number,
  fixture: ReturnType<typeof tradeFixture>,
  pending: PendingTradeOffer | null = null
): LeagueSnapshot {
  return {
    league: {
      id: 'deadline-test',
      name: 'Deadline Test',
      seasonYear: 2026,
      currentGameDay: 9,
      nextSimTimestamp: new Date(0).toISOString(),
      simIntervalHours: 24,
      salaryCap: CAP,
    },
    teams: fixture.teams,
    players: fixture.players,
    schedule: [
      { id: 'g-2026-9-1', gameDay: 9, homeTeamId: fixture.teams[1].id, awayTeamId: fixture.teams[2].id, played: false },
      {
        id: `g-2026-${lastDay}-2`,
        gameDay: lastDay,
        homeTeamId: fixture.teams[3].id,
        awayTeamId: fixture.teams[4].id,
        played: false,
      },
    ],
    futurePicks: fixture.picks,
    userTeamId: fixture.userTeamId,
    lastSyncedAt: new Date(0).toISOString(),
    history: [],
    pendingTradeOffer: pending,
  };
}

// ---------------------------------------------------------------------------
// Playoffs branch
// ---------------------------------------------------------------------------

/** 8 East + 8 West bracket teams (15-man rosters), plus a 9th East team outside the bracket. */
function playoffFixture() {
  const teams: Team[] = [];
  const players: Player[] = [];

  const addTeam = (
    id: string,
    conference: 'East' | 'West',
    wins: number,
    size: number,
    opts: { salaryM?: number; injuries?: Record<string, number> } = {}
  ) => {
    const team = makeTeam(id, { conference, wins, losses: 82 - wins, city: id, name: 'Club' });
    teams.push(team);
    const roster: Player[] = [];
    for (let i = 0; i < size; i++) {
      const pid = `${id}-p${i + 1}`;
      const days = opts.injuries?.[pid];
      const p = makePlayer({
        id: pid,
        teamId: id,
        pos: POSITIONS[i % POSITIONS.length],
        ovr: 78 - (i % 5),
        age: 27,
        salaryM: opts.salaryM ?? 10,
        years: 2,
        jersey: i + 1,
        injury:
          days !== undefined
            ? { description: 'Sore ankle', daysRemaining: days, seasonEnding: false }
            : null,
      });
      players.push(p);
      roster.push(p);
    }
    team.startingLineupIds = roster
      .filter((p) => !p.injury)
      .slice(0, 5)
      .map((p) => p.id);
  };

  for (let i = 1; i <= 8; i++) {
    if (i === 1) {
      // User team: 14 players, one 3-day injury and one 1-day injury.
      addTeam('E1', 'East', 70 - i * 7, 14, { injuries: { 'E1-p1': 3, 'E1-p2': 1 } });
    } else if (i === 2) {
      // CPU team with room and two injured players: signs exactly one replacement.
      addTeam('E2', 'East', 70 - i * 7, 14, {
        salaryM: 2.1,
        injuries: { 'E2-p1': 5, 'E2-p2': 5 },
      });
    } else {
      addTeam(`E${i}`, 'East', 70 - i * 7, 15);
    }
  }
  // 9th East team: misses the 8-team bracket, so it is not alive in the playoffs.
  addTeam('E9', 'East', 2, 14, { injuries: { 'E9-p1': 5 } });
  for (let i = 1; i <= 8; i++) addTeam(`W${i}`, 'West', 64 - i * 6, 15);

  const faA = makePlayer({ id: 'fa-a', teamId: null, ovr: 72, age: 27, salaryM: 0, years: 0 });
  const faB = makePlayer({ id: 'fa-b', teamId: null, ovr: 70, age: 27, salaryM: 0, years: 0 });
  const wirePlayer: Player = {
    ...makePlayer({ id: 'po-wv', teamId: null, ovr: 71, age: 27, salaryM: 0, years: 0 }),
    onWaivers: true,
    rotationMinutes: 0,
  };
  return { teams, players: [...players, faA, faB, wirePlayer] };
}

test('simulateLeagueDay: a playoff day records games, injuries, gamesMissed and CPU injury replacements', () => {
  const { teams, players } = playoffFixture();
  const playoffs = createPlayoffState(teams, 2026);
  assert.equal(playoffs.round, 1);
  assert.equal(playoffs.series.length, 8);

  const shell = makeSnapshotShell(teams, players, {
    playoffs,
    waivers: [waiverEntry('po-wv', 102)],
  });
  const snap: LeagueSnapshot = {
    ...shell,
    userTeamId: 'E1',
    league: { ...shell.league, currentGameDay: 100 },
  };
  const playerBefore = (id: string) => snap.players.find((p) => p.id === id) as Player;

  const out = withSeededRandom(7, () => simulateLeagueDay(snap, false));
  assert.equal(out.simulated, true);
  assert.equal(out.snapshot.league.currentGameDay, 101);
  assert.equal(out.snapshot.league.nextSimTimestamp, snap.league.nextSimTimestamp);

  // Every live series played exactly game 1.
  const series = out.snapshot.playoffs?.series ?? [];
  const round1 = series.filter((s: PlayoffSeries) => s.round === 1);
  assert.equal(round1.length, 8);
  for (const s of round1) {
    assert.equal(s.games.length, 1, `${s.id} played game 1`);
    assert.ok(s.games[0].gameDay === 100);
  }
  assert.equal(Object.keys(out.results).length, 8);
  for (const id of Object.keys(out.results)) assert.match(id, /^po-2026-.*-g1$/);

  // Existing injuries: gamesMissed counts one game for players on teams that
  // played; the injury clock ticks one day (a 1-day injury clears).
  const e1p1 = out.snapshot.players.find((p) => p.id === 'E1-p1');
  assert.ok(e1p1);
  assert.equal(e1p1.gamesMissed, 1);
  assert.equal(e1p1.injury?.daysRemaining, 2);
  const e1p2 = out.snapshot.players.find((p) => p.id === 'E1-p2');
  assert.ok(e1p2);
  assert.equal(e1p2.gamesMissed, 1);
  assert.equal(e1p2.injury, null);

  // A team outside the bracket does not play: no gamesMissed, but the clock ticks.
  const e9p1 = out.snapshot.players.find((p) => p.id === 'E9-p1');
  assert.ok(e9p1);
  assert.equal(e9p1.gamesMissed ?? 0, 0);
  assert.equal(e9p1.injury?.daysRemaining, 4);

  // CPU injury replacement: E2 (alive, 14 players, injured) signs the best free
  // agent it can pay for; the second free agent stays unsigned.
  const faA = out.snapshot.players.find((p) => p.id === 'fa-a');
  const faB = out.snapshot.players.find((p) => p.id === 'fa-b');
  assert.ok(faA && faB);
  assert.equal(faA.teamId, 'E2');
  assert.equal(faA.rotationMinutes, 8);
  assert.equal(faA.contract.yearsRemaining, 1);
  assert.equal(faA.contract.annualSalary > 0, true);
  assert.equal(faB.teamId, null);
  assert.ok(
    (out.snapshot.news ?? []).some((n) => /^E2 signs fa-a Tester .* as a playoff injury replacement$/.test(n.text)),
    out.snapshot.news?.map((n) => n.text).join(' | ')
  );

  // The user team (E1, 14 players, injured) is never auto-filled.
  assert.equal(
    out.snapshot.players.filter((p) => p.teamId === 'E1').length,
    snap.players.filter((p) => p.teamId === 'E1').length
  );

  // Waivers do not run during the playoffs: the wire entry is untouched.
  const wire = out.snapshot.players.find((p) => p.id === 'po-wv');
  assert.ok(wire);
  assert.equal(wire.teamId, null);
  assert.equal(wire.onWaivers, true);
  assert.deepEqual(out.snapshot.waivers, [waiverEntry('po-wv', 102)]);

  // Input snapshot was not mutated.
  assert.equal(playerBefore('E1-p1').gamesMissed ?? 0, 0);
  assert.equal(playerBefore('fa-a').teamId, null);
});

test('autoCompletePlayoffs: plays out the bracket to a champion', () => {
  const { teams, players } = sixteenTeamLeague();
  const playoffs = createPlayoffState(teams, 2026);
  const shell = makeSnapshotShell(teams, players, { playoffs, schedule: [] });
  const snap = leagueWithDay(shell, 50);

  const final = withSeededRandom(21, () => autoCompletePlayoffs(snap));
  assert.equal(getSeasonPhase(final), 'finished');
  const championId = final.playoffs?.championId;
  assert.ok(championId, 'a champion was crowned');
  assert.ok(teams.some((t) => t.id === championId));
  assert.equal(final.playoffs?.round, 4);
  const finals = final.playoffs?.series.find((s) => s.round === 4);
  assert.ok(finals);
  assert.equal(finals.winnerId, championId);
  assert.ok(final.league.currentGameDay > 50);
  // No regular-season games were fabricated along the way.
  assert.deepEqual(final.schedule, []);
});
