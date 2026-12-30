/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { freeAgentTeamPreference } from '../src/engine/freeAgency';
import { makePlayer, makeTeam } from './helpers';

test('free agent preferences reward opportunity, continuity and security within bounds', () => {
  const player = { ...makePlayer({ id: 'fa', teamId: null, ovr: 80, age: 30 }), lastTeamId: 'A' };
  const a = { ...makeTeam('A'), franchisePlan: { direction: 'contending' as const } };
  const b = { ...makeTeam('B'), franchisePlan: { direction: 'rebuilding' as const } };
  const blocked = [makePlayer({ id: 'starter', teamId: 'B', ovr: 90, pos: player.position })];
  assert.ok(freeAgentTeamPreference(player, a, [], 4) > freeAgentTeamPreference(player, b, blocked, 1));
  assert.ok(Math.abs(freeAgentTeamPreference(player, a, [], 4)) <= 0.06);
});
