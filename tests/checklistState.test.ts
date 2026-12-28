/// <reference types="node" />
/** Hub Getting started checklist helpers: normalization and completion. */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isStarterChecklistComplete,
  normalizeStarterDone,
  starterChecklistRequiredIds,
} from '../src/app/checklistState';

test('normalizeStarterDone keeps valid ids once and drops unknown or legacy values', () => {
  assert.deepEqual(
    normalizeStarterDone(['player', 'bogus', 'lineup', 'alerts', 'player', 7, '']),
    ['player', 'lineup']
  );
  assert.deepEqual(normalizeStarterDone('nope'), []);
  assert.deepEqual(normalizeStarterDone(undefined), []);
});

test('completion always needs the four core steps, including the League tab', () => {
  assert.deepEqual(starterChecklistRequiredIds(), ['lineup', 'goals', 'player', 'league']);

  const base = ['lineup', 'goals', 'player'];
  assert.equal(isStarterChecklistComplete(base), false);
  assert.equal(isStarterChecklistComplete([...base, 'alerts']), false);
  assert.equal(isStarterChecklistComplete([...base, 'league']), true);
});
