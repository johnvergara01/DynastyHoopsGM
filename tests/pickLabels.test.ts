/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';

import { draftPickNumberFor } from '../src/engine/draft';
import { pickNumberSuffix, pickSlotLabel } from '../src/utils/pickLabels';
import type { DraftPickMarket, FutureDraftPick } from '../src/engine/types';

const makePick = (overrides: Partial<FutureDraftPick> = {}): FutureDraftPick => ({
  id: 'p-2027-1-T01',
  seasonYear: 2027,
  round: 1,
  originalTeamId: 'T01',
  ownerTeamId: 'T01',
  ...overrides,
});

test('draft pick labels show the overall pick number after the lottery', () => {
  const market: DraftPickMarket = {
    draftYear: 2027,
    classStrength: 1,
    order: [
      { pick: 1, teamId: 'T03', originalTeamId: 'T03', round: 1, playerId: null },
      { pick: 4, teamId: 'T01', originalTeamId: 'T01', round: 1, playerId: null },
      { pick: 31, teamId: 'T01', originalTeamId: 'T01', round: 2, playerId: null },
    ],
  };
  const first = makePick();
  assert.equal(draftPickNumberFor(first, market), 4);
  assert.equal(pickNumberSuffix(first, market), ' #4');
  assert.equal(pickSlotLabel(first, market), '2027 R1 #4');

  const second = makePick({ id: 'p-2027-2-T01', round: 2 });
  assert.equal(draftPickNumberFor(second, market), 31);
  assert.equal(pickSlotLabel(second, market), '2027 R2 #31');

  // Another draft year, a market without an order, and no market show no number.
  assert.equal(pickSlotLabel(first, { draftYear: 2028, classStrength: 1, order: market.order }), '2027 R1');
  assert.equal(pickSlotLabel(first, { draftYear: 2027, classStrength: 1 }), '2027 R1');
  assert.equal(pickSlotLabel(first, null), '2027 R1');

  // A pick whose slot is not in the order shows no number either.
  assert.equal(pickSlotLabel(makePick({ originalTeamId: 'T99' }), market), '2027 R1');
});
