import test from 'node:test';
import assert from 'node:assert/strict';
import { simStopReason } from '../src/engine/simStop';
import type { LeagueSnapshot, Player, ScheduledGame, Team } from '../src/engine/types';

function team(id: string, city: string, name: string): Team {
  return { id, city, name, abbreviation: id, logo: {} } as unknown as Team;
}

function snapshot(overrides: Partial<LeagueSnapshot> = {}): LeagueSnapshot {
  // 12 game days -> trade deadline day 9 (round(12 * 0.75)).
  const schedule = Array.from({ length: 12 }, (_, i) => ({
    id: `g-${i + 1}`,
    gameDay: i + 1,
    homeTeamId: 'U1',
    awayTeamId: 'C1',
    played: true,
    homeScore: 100,
    awayScore: 90,
  })) as ScheduledGame[];
  const base = {
    userTeamId: 'U1',
    league: { currentGameDay: 8, seasonYear: 2026, simIntervalHours: 8 },
    teams: [team('U1', 'Dallas', 'Wranglers'), team('C1', 'Chicago', 'Wind')],
    players: [],
    schedule,
    playoffs: null,
    offseason: null,
    pendingTradeOffer: null,
  } as unknown as LeagueSnapshot;
  return { ...base, ...overrides };
}

function withDay(snap: LeagueSnapshot, day: number): LeagueSnapshot {
  return { ...snap, league: { ...snap.league, currentGameDay: day } };
}

test('simStopReason: stops on a new incoming trade offer for the user team', () => {
  const before = withDay(snapshot(), 5);
  const offer = {
    id: 'offer-1',
    fromTeamId: 'C1',
    toTeamId: 'U1',
    // Remaining fields are not read by the helper.
  } as unknown as LeagueSnapshot['pendingTradeOffer'];
  const after = { ...before, pendingTradeOffer: offer };

  const reason = simStopReason(before, after);
  assert.equal(reason?.kind, 'tradeOffer');
  assert.match(reason?.message ?? '', /Chicago Wind sent you a trade offer/);

  // The same offer on the next day does not stop the sim again.
  const dayLater = { ...withDay(after, 6), pendingTradeOffer: offer };
  assert.equal(simStopReason(after, dayLater), null);

  // An offer to another team is ignored.
  const other = {
    ...after,
    pendingTradeOffer: { ...offer, toTeamId: 'C1' } as LeagueSnapshot['pendingTradeOffer'],
  };
  assert.equal(simStopReason(before, other), null);

  // A replaced offer (new id) stops again.
  const replaced = {
    ...dayLater,
    pendingTradeOffer: { ...offer, id: 'offer-2' } as LeagueSnapshot['pendingTradeOffer'],
  };
  assert.equal(simStopReason(dayLater, replaced)?.kind, 'tradeOffer');
});

test('simStopReason: stops when the trade deadline day arrives', () => {
  const before = withDay(snapshot(), 8);
  const after = withDay(snapshot(), 9);
  const reason = simStopReason(before, after);
  assert.equal(reason?.kind, 'tradeDeadline');
  assert.match(reason?.message ?? '', /today \(Day 9\)/);

  // The day after the deadline: no stop, and the sim can pass it.
  assert.equal(simStopReason(withDay(snapshot(), 9), withDay(snapshot(), 10)), null);
  assert.equal(simStopReason(withDay(snapshot(), 10), withDay(snapshot(), 11)), null);
});

test('simStopReason: stops when the regular season ends and playoffs begin', () => {
  const before = withDay(snapshot(), 12);
  const after = {
    ...before,
    playoffs: { round: 0, championId: null } as unknown as LeagueSnapshot['playoffs'],
  };
  const reason = simStopReason(before, after);
  assert.equal(reason?.kind, 'playoffs');
  assert.match(reason?.message ?? '', /playoffs are ready/i);
});

test('simStopReason: stops on a new season-ending injury to a user player', () => {
  const before = snapshot();
  const hurt = {
    id: 'p1',
    teamId: 'U1',
    firstName: 'Luca',
    lastName: 'Frost',
    injury: { description: 'Torn ACL', daysRemaining: 120, seasonEnding: true },
  } as unknown as Player;
  const after = { ...before, players: [hurt] };
  const reason = simStopReason(before, after);
  assert.equal(reason?.kind, 'injury');
  assert.match(reason?.message ?? '', /Luca Frost has a season-ending injury/);

  // A pre-existing season-ending injury does not stop the sim again.
  assert.equal(simStopReason(after, after), null);

  // Another team's season-ending injury does not stop the sim.
  const cpuHurt = { ...hurt, teamId: 'C1' };
  assert.equal(simStopReason(before, { ...before, players: [cpuHurt] }), null);
});

test('simStopReason: returns null on a normal day', () => {
  assert.equal(simStopReason(withDay(snapshot(), 7), withDay(snapshot(), 8)), null);
});
