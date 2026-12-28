/// <reference types="node" />
/**
 * Rotation budget rules: new players cannot push a team over the 240-minute
 * limit, legacy/rollover totals are trimmed from the bench first, and
 * Auto-Set Lineup always produces a legal, position-filled rotation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { optimizeTeamLineupAndRotation } from '../src/engine/cpuAI';
import { signFreeAgent } from '../src/engine/gmActions';
import {
  addRotationMinutes,
  clampTeamRotationMinutes,
  teamRotationMinutes,
  TEAM_ROTATION_MINUTES,
} from '../src/engine/rotation';
import type { Player, Position } from '../src/engine/types';
import { makePlayer, makeTeam } from './helpers';

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

function roster(teamId: string, count: number, minutes: number[] = []): Player[] {
  return Array.from({ length: count }, (_, i) => ({
    ...makePlayer({
      id: `${teamId}-p${i + 1}`,
      teamId,
      pos: POSITIONS[i % 5],
      ovr: 82 - i,
      age: 26,
      salaryM: 2,
      years: 2,
      jersey: i + 1,
    }),
    rotationMinutes: minutes[i] ?? 0,
  }));
}

test('addRotationMinutes: caps a new player to the team’s remaining 240-minute room', () => {
  const full = roster('AAA', 9, [36, 36, 32, 31, 30, 28, 22, 15, 10]);
  assert.equal(teamRotationMinutes(full, 'AAA'), TEAM_ROTATION_MINUTES);
  assert.equal(addRotationMinutes(full, 'AAA', 8), 0, 'a full rotation gives 0 minutes');
  assert.equal(addRotationMinutes(full, 'AAA', 14), 0, 'even a lottery pick starts at 0');

  const nearFull = roster('BBB', 9, [36, 36, 32, 31, 30, 28, 22, 15, 7]);
  assert.equal(teamRotationMinutes(nearFull, 'BBB'), 237);
  assert.equal(addRotationMinutes(nearFull, 'BBB', 8), 3, 'only the remaining room is used');
  assert.equal(addRotationMinutes(nearFull, 'BBB', 2), 2, 'a smaller default fits as-is');
});

test('clampTeamRotationMinutes: trims the lowest-minute players first and keeps the core', () => {
  const core = roster('CCC', 10, [36, 36, 32, 31, 30, 22, 18, 15, 10, 10]);
  const added = [
    ...core,
    { ...makePlayer({ id: 'ccc-new1', teamId: 'CCC', pos: 'C', ovr: 66 }), rotationMinutes: 8 },
    { ...makePlayer({ id: 'ccc-new2', teamId: 'CCC', pos: 'SF', ovr: 65 }), rotationMinutes: 6 },
    { ...makePlayer({ id: 'ccc-new3', teamId: 'CCC', pos: 'PG', ovr: 64 }), rotationMinutes: 8 },
  ];
  assert.equal(teamRotationMinutes(added, 'CCC'), 262);

  const clamped = clampTeamRotationMinutes(added, 'CCC');
  assert.equal(teamRotationMinutes(clamped, 'CCC'), 240);
  for (const id of ['ccc-new1', 'ccc-new2', 'ccc-new3']) {
    assert.equal(clamped.find((p) => p.id === id)?.rotationMinutes, 0, `${id} trimmed first`);
  }
  for (const p of core) {
    assert.equal(
      clamped.find((x) => x.id === p.id)?.rotationMinutes,
      p.rotationMinutes,
      'core rotation is preserved'
    );
  }

  const legal = clampTeamRotationMinutes(clamped, 'CCC');
  assert.equal(legal, clamped, 'a legal rotation is returned unchanged');
});

test('signFreeAgent: a full user rotation keeps a new signing at 0 minutes', () => {
  const team = makeTeam('AAA');
  const players = roster('AAA', 9, [36, 36, 32, 31, 30, 28, 22, 15, 10]);
  const fa = {
    ...makePlayer({ id: 'fa-1', teamId: null, pos: 'PG', ovr: 60, age: 25, salaryM: 1, years: 1 }),
    rotationMinutes: 0,
  };
  const result = signFreeAgent(
    'fa-1',
    'AAA',
    [...players, fa],
    [team],
    140_000_000,
    1,
    false,
    2_100_000
  );
  assert.ok(result.ok && result.data, result.ok ? '' : result.error);
  const signed = result.data!.players.find((p) => p.id === 'fa-1');
  assert.equal(signed?.teamId, 'AAA');
  assert.equal(signed?.rotationMinutes, 0, 'the new signing does not exceed 240');
  assert.equal(teamRotationMinutes(result.data!.players, 'AAA'), 240);
});

test('optimizeTeamLineupAndRotation: over-limit rosters reset to 240 with a center starter', () => {
  const team = makeTeam('AAA');
  const players = roster('AAA', 15, Array(15).fill(20));
  assert.equal(teamRotationMinutes(players, 'AAA'), 300);

  const out = optimizeTeamLineupAndRotation(team, players);
  const onTeam = out.players.filter((p) => p.teamId === 'AAA');
  assert.equal(teamRotationMinutes(out.players, 'AAA'), 240);
  assert.equal(onTeam.filter((p) => p.rotationMinutes > 0).length, 10);
  const starters = out.team.startingLineupIds.map((id) => onTeam.find((p) => p.id === id)!);
  assert.equal(starters.length, 5);
  assert.ok(
    starters.some((p) => p.position === 'C' || p.secondaryPosition === 'C'),
    'the starting five includes a center'
  );
  for (const pos of POSITIONS) {
    assert.ok(
      starters.some((p) => p.position === pos || p.secondaryPosition === pos),
      `the starting five covers ${pos}`
    );
  }
});
