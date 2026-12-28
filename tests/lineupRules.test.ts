/// <reference types="node" />
/** Rotation-minutes rules: per-player clamp, 240-minute team budget, bulk changes. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makePlayer } from './helpers';
import {
  applyMinutesChange,
  applyMinutesChanges,
  clampRotationMinutes,
  teamRotationTotal,
} from '../src/app/lineupRules';

function teamPlayers(minutes: number[], teamId = 'T1', prefix = 'p') {
  return minutes.map((m, i) => {
    const p = makePlayer({ id: `${prefix}${i + 1}`, teamId, ovr: 70 });
    return { ...p, rotationMinutes: m };
  });
}

test('clampRotationMinutes rounds and keeps 0-42', () => {
  assert.equal(clampRotationMinutes(47), 42);
  assert.equal(clampRotationMinutes(-3), 0);
  assert.equal(clampRotationMinutes(31.6), 32);
  assert.equal(clampRotationMinutes(Number.NaN), 0);
});

test('applyMinutesChange clamps, skips no-ops and caps the 240-minute team total', () => {
  const base = [
    ...teamPlayers([42, 42, 42, 42, 42, 30]),
    ...teamPlayers([30], 'T2', 'q'),
  ];
  assert.equal(teamRotationTotal(base, 'T1'), 240);

  assert.equal(applyMinutesChange(base, 'T1', 'p1', 42), null);
  assert.equal(applyMinutesChange(base, 'T1', 'p1', 80), null);
  assert.equal(applyMinutesChange(base, 'T1', 'p6', 35), null);
  assert.equal(applyMinutesChange(base, 'T1', 'ghost', 10), null);
  assert.equal(applyMinutesChange(base, 'T1', 'q1', 40), null);

  const lower = applyMinutesChange(base, 'T1', 'p1', 40);
  assert.ok(lower);
  assert.equal(lower.find((p) => p.id === 'p1')?.rotationMinutes, 40);
  assert.equal(teamRotationTotal(lower, 'T1'), 238);
  assert.equal(base.find((p) => p.id === 'p1')?.rotationMinutes, 42, 'input stays immutable');
  assert.equal(lower.find((p) => p.id === 'q1')?.rotationMinutes, 30, 'other teams stay untouched');

  // One minute fits (238 -> 239); a two-minute rise is blocked at the 240 cap.
  const plusOne = applyMinutesChange(lower, 'T1', 'p6', 31);
  assert.ok(plusOne);
  assert.equal(teamRotationTotal(plusOne, 'T1'), 239);
  assert.equal(applyMinutesChange(plusOne, 'T1', 'p6', 32)?.find((p) => p.id === 'p6')?.rotationMinutes, 32);
  assert.equal(teamRotationTotal(applyMinutesChange(plusOne, 'T1', 'p6', 32)!, 'T1'), 240);
  assert.equal(applyMinutesChange(plusOne, 'T1', 'p6', 33), null);

  // A decrease is allowed even when the team is already at the cap.
  const cut = applyMinutesChange(base, 'T1', 'p1', 38);
  assert.equal(cut?.find((p) => p.id === 'p1')?.rotationMinutes, 38);
});

test('applyMinutesChanges frees decreases first and fills only the remaining room', () => {
  const base = teamPlayers([42, 42, 42, 42, 42, 26]); // 236
  const swapped = applyMinutesChanges(base, 'T1', { p1: 40, p6: 40 });
  assert.ok(swapped);
  assert.equal(swapped.find((p) => p.id === 'p1')?.rotationMinutes, 40);
  // 236 - 2 freed + 6 room = p6 rises from 26 to 32, then the team is full.
  assert.equal(swapped.find((p) => p.id === 'p6')?.rotationMinutes, 32);
  assert.equal(teamRotationTotal(swapped, 'T1'), 240);
  assert.equal(base.find((p) => p.id === 'p1')?.rotationMinutes, 42, 'input stays immutable');

  const full = teamPlayers([42, 42, 42, 42, 42, 30]);
  assert.equal(applyMinutesChanges(full, 'T1', { p6: 40 }), null);
  assert.equal(applyMinutesChanges(full, 'T1', { p1: 42, p6: 35 }), null);

  // Legacy over-budget saves can still be reduced down to the 240 limit.
  const legacy = teamPlayers([42, 42, 42, 42, 42, 40]); // 250
  const cut = applyMinutesChanges(legacy, 'T1', { p6: 30 });
  assert.equal(cut?.find((p) => p.id === 'p6')?.rotationMinutes, 30);
  assert.equal(teamRotationTotal(cut!, 'T1'), 240);

  assert.equal(applyMinutesChanges(base, 'T1', {}), null);
  assert.equal(applyMinutesChanges(base, 'T1', { ghost: 30 }), null);
});
