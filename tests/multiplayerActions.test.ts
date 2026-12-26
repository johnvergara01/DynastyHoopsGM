/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { getMultiplayerActions } from '../src/engine/multiplayerActions';
import { makeSnapshotShell, makeTeam } from './helpers';

test('inbox ignores single-player and autopilot teams', () => {
  const team = makeTeam('A');
  const s = makeSnapshotShell([team], []);
  assert.deepEqual(getMultiplayerActions(s), []);
  assert.deepEqual(getMultiplayerActions({ ...s, teams: [{ ...team, ownerUserId: 'gm', cpuAutopilot: true }] }), []);
});

test('inbox scopes and deduplicates incoming offers', () => {
  const team = { ...makeTeam('A'), ownerUserId: 'gm' };
  const offer = { id: 'one', fromTeamId: 'B', toTeamId: 'A', cpuPlayerIds: [], userPlayerIds: [],
    cpuPickIds: [], userPickIds: [], createdGameDay: 1 };
  const s = makeSnapshotShell([team], [], { pendingTradeOffer: offer,
    pendingTradeOffers: [offer, { ...offer, id: 'other', toTeamId: 'B' }] });
  assert.deepEqual(getMultiplayerActions(s).map((a) => a.id), ['cpu:one']);
});
