/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getTeamPositionNeeds,
  MOCK_DRAFT_NEED_THRESHOLD,
  projectMockDraft,
} from '../src/engine/mockDraft';
import { prospectValue } from '../src/engine/draft';
import type { OffseasonState, Player, Position, Team } from '../src/engine/types';
import { makePlayer, makeTeam } from './helpers';

/** Minimal offseason state; only the draft fields matter to the mock. */
function makeDraftOffseason(
  teams: Team[],
  prospects: Player[],
  slots: { pick: number; teamId: string; playerId?: string | null; round?: 1 | 2 }[]
): OffseasonState {
  return {
    seasonYear: 2026,
    phase: 'draft',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: [],
    prospects,
    draftOrder: slots.map((s) => ({
      pick: s.pick,
      round: s.round ?? 1,
      teamId: s.teamId,
      playerId: s.playerId ?? null,
    })),
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 14,
    news: [],
  };
}

function prospect(
  id: string,
  pos: Position,
  ovr: number,
  pot: number,
  age = 20
): Player {
  const p = makePlayer({ id, teamId: null, pos, ovr, age, pot });
  return { ...p, firstName: id, lastName: 'Prospect' };
}

test('getTeamPositionNeeds orders by count, then total OVR, then position order', () => {
  const roster: Player[] = [
    makePlayer({ id: 'pg1', teamId: 'T', pos: 'PG', ovr: 80, age: 25, salaryM: 5 }),
    makePlayer({ id: 'pg2', teamId: 'T', pos: 'PG', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'sg1', teamId: 'T', pos: 'SG', ovr: 90, age: 25, salaryM: 5 }),
    makePlayer({ id: 'pf1', teamId: 'T', pos: 'PF', ovr: 60, age: 25, salaryM: 5 }),
    makePlayer({ id: 'c1', teamId: 'T', pos: 'C', ovr: 99, age: 25, salaryM: 5 }),
    makePlayer({ id: 'c2', teamId: 'T', pos: 'C', ovr: 50, age: 25, salaryM: 5 }),
  ];
  // SF: 0; PF 1 player 60 OVR vs SG 1 player 90 OVR; C 2 players 149 vs PG 2 players 150
  assert.deepEqual(getTeamPositionNeeds(roster), ['SF', 'PF', 'SG', 'C', 'PG']);
});

test('getTeamPositionNeeds returns the fixed order for an empty roster', () => {
  assert.deepEqual(getTeamPositionNeeds([]), ['PG', 'SG', 'SF', 'PF', 'C']);
});

test('getTeamPositionNeeds counts secondary positions as depth', () => {
  // Without secondary positions SG looks empty (0 players, top need). The
  // SF/SG wing covers SG, so the real top needs are PF/C (1 player each, 70 OVR).
  const roster: Player[] = [
    makePlayer({ id: 'pg1', teamId: 'T', pos: 'PG', ovr: 80, age: 25, salaryM: 5 }),
    {
      ...makePlayer({ id: 'wing', teamId: 'T', pos: 'SF', ovr: 75, age: 25, salaryM: 5 }),
      secondaryPosition: 'SG',
    },
    makePlayer({ id: 'pf1', teamId: 'T', pos: 'PF', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'c1', teamId: 'T', pos: 'C', ovr: 70, age: 25, salaryM: 5 }),
  ];
  const needs = getTeamPositionNeeds(roster);
  assert.notEqual(needs[0], 'SG');
  assert.deepEqual(needs, ['PF', 'C', 'SG', 'SF', 'PG']);
});

test('projectMockDraft treats a prospect with a matching secondary position as a need fill', () => {
  const teamA = makeTeam('A', { city: 'Alpha', name: 'Aces' });
  // No center on the roster: C is the top need.
  const rosterA: Player[] = [
    makePlayer({ id: 'a-pg', teamId: 'A', pos: 'PG', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-sg', teamId: 'A', pos: 'SG', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-sf', teamId: 'A', pos: 'SF', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-pf', teamId: 'A', pos: 'PF', ovr: 70, age: 25, salaryM: 5 }),
  ];
  const stretchBig: Player = {
    ...prospect('big', 'PF', 80, 80),
    secondaryPosition: 'C',
  };
  const off = makeDraftOffseason([teamA], [stretchBig], [{ pick: 1, teamId: 'A' }]);
  const picks = projectMockDraft(off, [teamA], rosterA);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].prospectId, 'big');
  assert.equal(picks[0].fillsNeed, true);
});

test('projectMockDraft prefers a close top need, and falls back to best available when far behind', () => {
  const teamA = makeTeam('A', { city: 'Alpha', name: 'Aces' });
  // A has no PG and plenty of SG/SF/PF/C, so PG is the top need.
  const rosterA: Player[] = [
    makePlayer({ id: 'a-sg', teamId: 'A', pos: 'SG', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-sf', teamId: 'A', pos: 'SF', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-pf', teamId: 'A', pos: 'PF', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'a-c', teamId: 'A', pos: 'C', ovr: 70, age: 25, salaryM: 5 }),
  ];
  // Close: PG value is above 90% of the SG's value, so the mock takes the PG.
  const closePg = prospect('pg-close', 'PG', 71, 71);
  const sgBest = prospect('sg-best', 'SG', 80, 80, 22); // value 80, no youth bonus
  assert.ok(prospectValue(closePg) >= prospectValue(sgBest) * MOCK_DRAFT_NEED_THRESHOLD);
  const closeOff = makeDraftOffseason([teamA], [sgBest, closePg], [
    { pick: 1, teamId: 'A' },
  ]);
  const closePicks = projectMockDraft(closeOff, [teamA], rosterA);
  assert.equal(closePicks.length, 1);
  assert.equal(closePicks[0].prospectId, 'pg-close');
  assert.equal(closePicks[0].fillsNeed, true);

  // Far behind: PG value is below 90% of the best player, so BPA wins.
  const weakPg = prospect('pg-weak', 'PG', 55, 55);
  const eliteSg = prospect('sg-elite', 'SG', 88, 88, 22);
  assert.ok(prospectValue(weakPg) < prospectValue(eliteSg) * MOCK_DRAFT_NEED_THRESHOLD);
  const farOff = makeDraftOffseason([teamA], [eliteSg, weakPg], [
    { pick: 1, teamId: 'A' },
  ]);
  const farPicks = projectMockDraft(farOff, [teamA], rosterA);
  assert.equal(farPicks[0].prospectId, 'sg-elite');
  assert.equal(farPicks[0].fillsNeed, false);
});

test('projectMockDraft never repeats a prospect, respects pick order and maxPicks', () => {
  const teams = [
    makeTeam('A', { city: 'Alpha', name: 'Aces' }),
    makeTeam('B', { city: 'Beta', name: 'Bees' }),
  ];
  const players: Player[] = [
    makePlayer({ id: 'a-pg', teamId: 'A', pos: 'PG', ovr: 70, age: 25, salaryM: 5 }),
    makePlayer({ id: 'b-c', teamId: 'B', pos: 'C', ovr: 70, age: 25, salaryM: 5 }),
  ];
  const prospects = [
    prospect('p1', 'PG', 80, 80),
    prospect('p2', 'C', 79, 79),
    prospect('p3', 'SF', 78, 78),
    prospect('p4', 'SG', 77, 77),
  ];
  const off = makeDraftOffseason(teams, prospects, [
    { pick: 4, teamId: 'B', round: 2 },
    { pick: 1, teamId: 'A' },
    { pick: 2, teamId: 'B' },
    { pick: 3, teamId: 'A' },
  ]);
  const before = JSON.stringify({ off, teams, players });
  const all = projectMockDraft(off, teams, players);
  assert.deepEqual(all.map((p) => p.pick), [1, 2, 3, 4]);
  assert.equal(all[3].round, 2);
  assert.equal(new Set(all.map((p) => p.prospectId)).size, all.length);
  assert.equal(all.length, 4);
  assert.equal(JSON.stringify({ off, teams, players }), before, 'inputs are not mutated');

  const capped = projectMockDraft(off, teams, players, 2);
  assert.deepEqual(capped.map((p) => p.pick), [1, 2]);
  assert.deepEqual(projectMockDraft(off, teams, players, 0), []);
});

test('projectMockDraft handles completed drafts, unknown teams and empty prospect pools', () => {
  const teamA = makeTeam('A', { city: 'Alpha', name: 'Aces' });
  const done = makeDraftOffseason([teamA], [prospect('p1', 'PG', 80, 80)], [
    { pick: 1, teamId: 'A', playerId: 'p1' },
  ]);
  assert.deepEqual(projectMockDraft(done, [teamA], []), []);

  const emptyPool = makeDraftOffseason([teamA], [], [{ pick: 1, teamId: 'A' }]);
  assert.deepEqual(projectMockDraft(emptyPool, [teamA], []), []);

  const unknown = makeDraftOffseason([teamA], [prospect('p1', 'PG', 80, 80)], [
    { pick: 1, teamId: 'MISSING' },
    { pick: 2, teamId: 'A' },
  ]);
  const picks = projectMockDraft(unknown, [teamA], []);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].pick, 2);
  assert.equal(picks[0].teamId, 'A');
});

test('projectMockDraft updates team needs after a projected pick', () => {
  // Team A has only PGs; its biggest need is SG. Give it two picks.
  const teamA = makeTeam('A', { city: 'Alpha', name: 'Aces' });
  const rosterA = [makePlayer({ id: 'pg', teamId: 'A', pos: 'PG', ovr: 70, age: 25, salaryM: 5 })];
  const sg = prospect('sg1', 'SG', 80, 80);
  const sf = prospect('sf1', 'SF', 79, 79);
  const off = makeDraftOffseason([teamA], [sg, sf], [
    { pick: 1, teamId: 'A' },
    { pick: 2, teamId: 'A' },
  ]);
  const picks = projectMockDraft(off, [teamA], rosterA);
  assert.equal(picks[0].prospectId, 'sg1');
  // After adding an SG, the next-biggest need is SF (empty), ahead of C/PF/SG shifts.
  assert.equal(picks[1].prospectId, 'sf1');
  assert.equal(picks[1].fillsNeed, true);

  // Field completeness for UI.
  for (const p of picks) {
    assert.equal(typeof p.prospectName, 'string');
    assert.equal(typeof p.position, 'string');
    assert.equal(typeof p.overall, 'number');
    assert.equal(typeof p.potential, 'number');
  }
});
