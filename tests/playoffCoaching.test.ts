/// <reference types="node" />
/**
 * Playoff coaching: rotations tighten every playoff game, and a team trailing
 * in the series (or reeling from a blowout) shortens its rotation further.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { playoffAdjustedRoster, playoffUrgency } from '../src/engine/playoffCoaching';
import { makePlayer, makeTeam } from './helpers';
import type { PlayoffGame, PlayoffSeries } from '../src/engine/types';

function seriesWith(
  highWins: number,
  lowWins: number,
  games: Partial<PlayoffGame>[] = []
): PlayoffSeries {
  return {
    id: 'E-R1-1',
    round: 1,
    conference: 'East',
    slot: 0,
    highSeedId: 'high',
    lowSeedId: 'low',
    highWins,
    lowWins,
    games: games.map((g, i) => ({
      gameId: `g${i}`,
      gameNumber: i + 1,
      gameDay: i + 1,
      homeTeamId: 'high',
      awayTeamId: 'low',
      homeScore: 100,
      awayScore: 90,
      winnerId: 'high',
      ...g,
    })),
    playerStats: {},
    winnerId: null,
  };
}

/** 12-man rotation: 5 starters ~32, 5 rotation ~18, 2 deep bench ~6. */
function roster(teamId: string): ReturnType<typeof makePlayer>[] {
  const mins = [34, 33, 32, 31, 30, 20, 19, 18, 17, 15, 6, 4];
  return mins.map((m, i) => ({
    ...makePlayer({ id: `${teamId}-p${i}`, teamId, ovr: 80 - i, salaryM: 8 }),
    rotationMinutes: m,
  }));
}

const minutesOf = (players: ReturnType<typeof makePlayer>[], id: string) =>
  players.find((p) => p.id === id)!.rotationMinutes;

test('playoffUrgency: tied series is calm, double-digit deficit is desperate', () => {
  assert.equal(playoffUrgency('low', seriesWith(1, 1)), 0);
  assert.equal(playoffUrgency('low', seriesWith(2, 0)), 1);
  assert.equal(playoffUrgency('high', seriesWith(2, 0)), 0);
  // Down 1-3 late in the series.
  assert.equal(playoffUrgency('low', seriesWith(3, 1)), 1);
});

test('playoffUrgency: blowout loss adds urgency late in the series', () => {
  // Real 5-game series: low is down 2-3 with a 22-point loss in game 5 -> 0.5 + 0.25.
  const blownOut = seriesWith(3, 2, [
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 110, awayScore: 85, winnerId: 'high' },
    { homeScore: 105, awayScore: 88, winnerId: 'high' },
    { homeScore: 95, awayScore: 112, winnerId: 'low' },
    { homeScore: 112, awayScore: 90, winnerId: 'high' },
  ]);
  assert.equal(playoffUrgency('low', blownOut), 0.75);
});

test('playoffUrgency: a blowout loss alone raises urgency, and down 2-3 shortens the bench', () => {
  // Tied 1-1, then a 20-point loss in game 2: urgency 0.25 (reachable in real play).
  const blownOutTied = seriesWith(1, 1, [
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 110, awayScore: 90, winnerId: 'high' },
  ]);
  assert.equal(playoffUrgency('low', blownOutTied), 0.25);
  const tied = roster('low');
  const normal = playoffAdjustedRoster('low', tied, seriesWith(1, 1));
  const reeling = playoffAdjustedRoster('low', tied, blownOutTied);
  assert.equal(minutesOf(normal, 'low-p9'), 15);
  assert.ok(minutesOf(reeling, 'low-p9') < 15, 'rank 9 loses minutes after a blowout loss');
  assert.ok(minutesOf(reeling, 'low-p10') < minutesOf(normal, 'low-p10'));

  // Down 2-3 without a blowout: urgency 0.5, 9-man core.
  const down23 = seriesWith(3, 2, [
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 104, awayScore: 100, winnerId: 'high' },
    { homeScore: 104, awayScore: 100, winnerId: 'high' },
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 104, awayScore: 100, winnerId: 'high' },
  ]);
  assert.equal(playoffUrgency('low', down23), 0.5);
  const shortened = playoffAdjustedRoster('low', tied, down23);
  assert.equal(minutesOf(shortened, 'low-p8'), 17, 'rank 8 keeps his minutes');
  assert.ok(minutesOf(shortened, 'low-p9') < 15, 'rank 9 is cut from the core');
});

test('playoffAdjustedRoster: deep bench loses minutes, starters untouched', () => {
  const team = makeTeam('high');
  const players = roster('high');
  const adjusted = playoffAdjustedRoster('high', players, seriesWith(0, 0));

  // Top 10 keep their minutes; ranks 10-11 are scaled by 0.75.
  assert.equal(minutesOf(adjusted, 'high-p0'), 34);
  assert.equal(minutesOf(adjusted, 'high-p9'), 15);
  assert.equal(minutesOf(adjusted, 'high-p10'), Math.max(3, Math.round(6 * 0.75)));
  assert.equal(minutesOf(adjusted, 'high-p11'), Math.max(3, Math.round(4 * 0.75)));

  // The stored roster is not mutated.
  assert.equal(minutesOf(players, 'high-p10'), 6);
  assert.ok(team.id === 'high');
});

test('playoffAdjustedRoster: a blowout loss alone shortens the rotation (urgency 0.25 is not a dead tier)', () => {
  const players = roster('low');
  const blownOutTied = seriesWith(1, 1, [
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 110, awayScore: 90, winnerId: 'high' },
  ]);
  const adjusted = playoffAdjustedRoster('low', players, blownOutTied);
  assert.equal(minutesOf(adjusted, 'low-p8'), 17, '9-man core keeps rank 8');
  assert.equal(minutesOf(adjusted, 'low-p9'), Math.max(3, Math.round(15 * 0.7)));
});

test('playoffAdjustedRoster: trailing team shortens to an 8-man core', () => {
  const players = roster('low');
  const series = seriesWith(2, 0); // low down 0-2 -> urgency 1
  const adjusted = playoffAdjustedRoster('low', players, series);

  // Ranks 0-7 untouched, everyone else cut to 45%.
  assert.equal(minutesOf(adjusted, 'low-p7'), 18);
  assert.equal(minutesOf(adjusted, 'low-p8'), Math.max(3, Math.round(17 * 0.45)));
  assert.equal(minutesOf(adjusted, 'low-p11'), Math.max(3, Math.round(4 * 0.45)));
});

test('playoffAdjustedRoster: leading team keeps the standard 10-man rotation', () => {
  const players = roster('high');
  const series = seriesWith(2, 0); // high leads -> urgency 0
  const adjusted = playoffAdjustedRoster('high', players, series);
  assert.equal(minutesOf(adjusted, 'high-p9'), 15);
  assert.equal(minutesOf(adjusted, 'high-p10'), Math.max(3, Math.round(6 * 0.75)));
});

test('playoffAdjustedRoster: the 3-minute floor never raises a player\'s target', () => {
  const teamId = 'high';
  const players = [
    ...roster(teamId).slice(0, 10),
    { ...makePlayer({ id: `${teamId}-deep1`, teamId, ovr: 60, salaryM: 1 }), rotationMinutes: 2 },
    { ...makePlayer({ id: `${teamId}-deep2`, teamId, ovr: 59, salaryM: 1 }), rotationMinutes: 1 },
  ];
  const adjusted = playoffAdjustedRoster(teamId, players, seriesWith(2, 0)); // urgency 1
  assert.equal(minutesOf(adjusted, `${teamId}-deep1`), 2);
  assert.equal(minutesOf(adjusted, `${teamId}-deep2`), 1);
});
