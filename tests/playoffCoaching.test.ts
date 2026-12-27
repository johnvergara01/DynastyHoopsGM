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
  const blownOut = seriesWith(2, 1, [
    { homeScore: 101, awayScore: 99, winnerId: 'low' },
    { homeScore: 110, awayScore: 85, winnerId: 'high' },
    { homeScore: 105, awayScore: 88, winnerId: 'high' },
    { homeScore: 112, awayScore: 90, winnerId: 'high' },
  ]);
  // low is down 1-2 after 4 games with a 22-point loss in game 4 -> 0.5 + 0.25.
  assert.equal(playoffUrgency('low', blownOut), 0.75);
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
