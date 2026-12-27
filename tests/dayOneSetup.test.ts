/// <reference types="node" />
/**
 * Day-1 franchise auto-setup: a newly claimed team gets the optimized
 * lineup/rotation plus roster-fit style and training plan, while other
 * teams keep their dealt state.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyDayOneTeamSetup,
  createLeagueShellSnapshot,
  dealLeagueSnapshot,
} from '../src/storage/leagueFactory';
import { withSeededRandom } from './helpers';

test('applyDayOneTeamSetup sets lineup, rotation, style and training', () => {
  const snap = withSeededRandom(7, () => {
    const shell = createLeagueShellSnapshot('Test League', 8, 5, false);
    const dealt = dealLeagueSnapshot(shell);
    const teamId = dealt.teams[0].id;
    return applyDayOneTeamSetup({ ...dealt, userTeamId: teamId }, teamId);
  });

  const team = snap.teams.find((t) => t.id === snap.userTeamId);
  assert.ok(team);
  const roster = snap.players.filter((p) => p.teamId === team!.id);
  assert.ok(roster.length > 0);

  // Optimized starting five, all from the roster.
  assert.equal(team!.startingLineupIds.length, 5);
  for (const id of team!.startingLineupIds) {
    assert.ok(roster.some((p) => p.id === id), `starter ${id} not on roster`);
  }

  // Rotation distributes the 240-minute game budget across the top 10.
  const totalMinutes = roster.reduce((sum, p) => sum + p.rotationMinutes, 0);
  assert.equal(totalMinutes, 240);
  const withMinutes = roster.filter((p) => p.rotationMinutes > 0);
  assert.ok(withMinutes.length <= 10 && withMinutes.length >= 5);

  // Roster-fit style and a suggested training plan are stamped.
  assert.ok(team!.strategy);
  assert.ok(team!.trainingFocus);
  assert.ok(team!.trainingIntensity);
});

test('applyDayOneTeamSetup leaves other teams untouched', () => {
  const { before, after } = withSeededRandom(11, () => {
    const shell = createLeagueShellSnapshot('Test League', 8, 5, false);
    const dealt = dealLeagueSnapshot(shell);
    const teamId = dealt.teams[0].id;
    const otherId = dealt.teams[1].id;
    const beforeTeam = dealt.teams.find((t) => t.id === otherId);
    const beforePlayers = dealt.players.filter((p) => p.teamId === otherId);
    const after = applyDayOneTeamSetup({ ...dealt, userTeamId: teamId }, teamId);
    return { before: { team: beforeTeam, players: beforePlayers }, after };
  });

  const otherAfter = after.teams.find((t) => t.id === before.team!.id);
  assert.deepEqual(otherAfter, before.team);
  const otherPlayersAfter = after.players.filter((p) => p.teamId === before.team!.id);
  assert.deepEqual(otherPlayersAfter, before.players);
});

test('applyDayOneTeamSetup is a no-op on an undealt shell', () => {
  const shell = createLeagueShellSnapshot('Test League', 8, 5, false);
  const out = applyDayOneTeamSetup(shell, shell.teams[0].id);
  assert.equal(out, shell);
});
