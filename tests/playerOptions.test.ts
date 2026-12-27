/// <reference types="node" />
/**
 * Player-option decisions: money, winning, role, morale and age feed a
 * stay/leave score; the reason names the dominant factor.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { decidePlayerOption, PlayerOptionContext } from '../src/engine/playerOptions';
import { makePlayer } from './helpers';
import { SeasonStats } from '../src/engine/types';

const stats = (minutes: number, gp = 70): SeasonStats => ({
  gamesPlayed: gp,
  minutes,
  points: 0,
  rebounds: 0,
  assists: 0,
  steals: 0,
  blocks: 0,
  turnovers: 0,
  fouls: 0,
  fgMade: 0,
  fgAttempted: 0,
  threePtMade: 0,
  threePtAttempted: 0,
  ftMade: 0,
  ftAttempted: 0,
  plusMinus: 0,
} as SeasonStats);

const base: PlayerOptionContext = {
  marketAsk: 10_000_000,
  optionSalary: 10_000_000,
  teamWins: 40,
  teamLosses: 42,
  playoffResult: 'Missed the playoffs',
};

test('player option: big market premium opts out citing money', () => {
  const p = makePlayer({ id: 'p', teamId: 'T', ovr: 85, age: 27 });
  const d = decidePlayerOption(p, { ...base, marketAsk: 20_000_000 });
  assert.equal(d.optsOut, true);
  assert.match(d.reason, /bigger contract/);
});

test('player option: below-market ask stays citing the market', () => {
  const p = makePlayer({ id: 'p', teamId: 'T', ovr: 80, age: 30 });
  const d = decidePlayerOption(p, { ...base, marketAsk: 8_000_000 });
  assert.equal(d.optsOut, false);
  assert.match(d.reason, /market offers less/);
});

test('player option: contender pulls even a modest raise back', () => {
  const p = makePlayer({ id: 'p', teamId: 'T', ovr: 82, age: 31 });
  // ask 18% over option (leave ~0.1) but team just lost the Finals (stay 0.18+)
  const d = decidePlayerOption(p, {
    ...base,
    marketAsk: 11_800_000,
    playoffResult: 'Lost in the Finals',
    teamWins: 55,
    teamLosses: 27,
  });
  assert.equal(d.optsOut, false);
  assert.match(d.reason, /contender|won it all|winning/);
});

test('player option: unhappy buried player opts out for a role', () => {
  const p = {
    ...makePlayer({ id: 'p', teamId: 'T', ovr: 78, age: 28 }),
    morale: 25,
    rotationMinutes: 30,
    seasonStats: stats(8 * 70), // ~8 mpg vs 30 target
  };
  const d = decidePlayerOption(p, { ...base, marketAsk: 11_500_000 });
  assert.equal(d.optsOut, true);
  assert.match(d.reason, /bigger role|unhappy/);
});

test('player option: champion stays even with a raise available', () => {
  const p = makePlayer({ id: 'p', teamId: 'T', ovr: 84, age: 33 });
  const d = decidePlayerOption(p, {
    ...base,
    marketAsk: 13_000_000, // +30%
    playoffResult: 'Champions',
    teamWins: 60,
    teamLosses: 22,
  });
  assert.equal(d.optsOut, false);
});

test('player option: reason always non-empty and optsOut is boolean', () => {
  const p = makePlayer({ id: 'p', teamId: 'T', ovr: 75, age: 26 });
  const d = decidePlayerOption(p, base);
  assert.equal(typeof d.optsOut, 'boolean');
  assert.ok(d.reason.length > 0);
});
