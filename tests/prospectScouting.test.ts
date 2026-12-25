/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import { prospectCeilingRange, scoutedRatings, observeProspect, scoutingConfidence, canScoutProspect } from '../src/engine/prospectScouting';
import { makePlayer, makeSnapshotShell } from './helpers';

test('scouting estimates are stable and converge with observation', () => {
  const p = makePlayer({ id: 'prospect', teamId: null, ovr: 70, pot: 88 });
  assert.deepEqual(scoutedRatings(p), scoutedRatings(p));
  assert.deepEqual(scoutedRatings(p, 1), p.ratings);
  assert.notEqual(prospectCeilingRange(p, 0.4), prospectCeilingRange(p, 1));
});

test('scouting visits persist immutably and are limited by the game calendar', () => {
  const p = makePlayer({ id: 'prospect', teamId: null, ovr: 70, pot: 88 });
  const base = makeSnapshotShell([], [], { draftPreview: { draftYear: 2027, prospects: [p] } });
  const first = observeProspect(base, p.id);
  assert.equal(base.prospectScouting, undefined);
  assert.equal(scoutingConfidence(first, p.id), 0.55);
  assert.equal(canScoutProspect(first, p.id), false);
  assert.equal(observeProspect(first, p.id), first);
  const next = { ...first, league: { ...first.league, currentGameDay: 8 } };
  assert.equal(canScoutProspect(next, p.id), true);
  assert.equal(observeProspect(next, p.id).prospectScouting?.[p.id].visits, 2);
  assert.equal(observeProspect(next, 'unknown'), next);
});
