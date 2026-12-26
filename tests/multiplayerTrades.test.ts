/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { submitThreeTeamProposal, respondThreeTeamProposal, withdrawThreeTeamProposal, resolveThreeTeamProposals } from '../src/engine/pendingThreeTeamTrades';
import { recordTeamAction, updateTeamInactivity, isHumanTeam } from '../src/engine/teamControl';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

function fixture() {
  const teams = ['A', 'B', 'C'].map((id) => ({ ...makeTeam(id), ownerUserId: 'gm-' + id }));
  const players = teams.flatMap((t) => Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: t.id + i, teamId: t.id, ovr: 75, salaryM: 10 })));
  const snapshot = makeSnapshotShell(teams, players);
  const input = { teamIds: ['A', 'B', 'C'] as [string, string, string], legs: [
    { fromTeamId: 'A', toTeamId: 'B', playerIds: ['A0'], pickIds: [] },
    { fromTeamId: 'B', toTeamId: 'C', playerIds: ['B0'], pickIds: [] },
    { fromTeamId: 'C', toTeamId: 'A', playerIds: ['C0'], pickIds: [] },
  ] };
  return { snapshot, input };
}

test('three-team proposals wait for every GM and execute on a tick', () => {
  const { snapshot, input } = fixture();
  const submitted = submitThreeTeamProposal(snapshot, input, 'offer', new Date(0).toISOString());
  assert.ok(submitted.snapshot);
  assert.equal(resolveThreeTeamProposals(submitted.snapshot).players.find((p) => p.id === 'A0')?.teamId, 'A');
  const b = respondThreeTeamProposal(submitted.snapshot, 'offer', 'B', true);
  assert.ok(b.snapshot);
  assert.equal(withdrawThreeTeamProposal(b.snapshot, 'offer', 'B').ok, false);
  const c = respondThreeTeamProposal(b.snapshot, 'offer', 'C', true);
  assert.ok(c.snapshot);
  const done = resolveThreeTeamProposals(c.snapshot);
  assert.equal(done.players.find((p) => p.id === 'A0')?.teamId, 'B');
  assert.equal(done.players.find((p) => p.id === 'B0')?.teamId, 'C');
  assert.equal(done.pendingThreeTeamTrades?.length, 0);
  assert.equal(done.tradeHistory?.[0].kind, 'three-team');
});

test('declining a proposal removes it without moving assets', () => {
  const { snapshot, input } = fixture();
  const submitted = submitThreeTeamProposal(snapshot, input, 'offer', new Date(0).toISOString());
  assert.ok(submitted.snapshot);
  const declined = respondThreeTeamProposal(submitted.snapshot, 'offer', 'B', false);
  assert.ok(declined.snapshot);
  assert.deepEqual(declined.snapshot.pendingThreeTeamTrades, []);
  assert.equal(declined.snapshot.players, snapshot.players);
});

test('inactive claims retain ownership and a GM action restores control', () => {
  const { snapshot } = fixture();
  const initialized = updateTeamInactivity(snapshot, 0);
  const nextSeason = { ...initialized, league: { ...initialized.league, seasonYear: 2027 } };
  const inactive = updateTeamInactivity(nextSeason, 1000);
  assert.equal(inactive.teams[0].ownerUserId, 'gm-A');
  assert.equal(isHumanTeam(inactive.teams[0], 'A'), false);
  const resumed = recordTeamAction(inactive, 2000);
  assert.equal(isHumanTeam(resumed.teams[0], 'A'), true);
  assert.equal(resumed.teams[0].lastActionSeasonYear, 2027);
});
