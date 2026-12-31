/// <reference types="node" />
/**
 * Bulk re-sign ("Re-sign all at asking price"): every willing expiring player
 * signs for his preferred length at his asking price, no NTC; unhappy players
 * stay undecided.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { resignAllExpiring } from '../src/engine/offseason';
import {
  capScaleFor,
  getAcceptableSalary,
  getContractLengthPreference,
} from '../src/engine/gmActions';
import type { LeagueSnapshot, OffseasonState, Player } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const CAP = 140_000_000;

function resignWorld(players: Player[]): LeagueSnapshot {
  const teams = [
    makeTeam('U1', { city: 'Metro', name: 'Dynamos' }),
    makeTeam('CPU', { city: 'Harbor', name: 'Comets' }),
  ];
  const shell = makeSnapshotShell(teams, players, { userTeamId: 'U1' });
  const off: OffseasonState = {
    seasonYear: 2026,
    phase: 'resign',
    report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
    expiringPlayerIds: players.filter((p) => p.teamId === 'U1').map((p) => p.id),
    prospects: [],
    draftOrder: [],
    lottery: [],
    freeAgencyDay: 0,
    freeAgencyDays: 14,
    userOffers: [],
    news: [],
  };
  return { ...shell, league: { ...shell.league, salaryCap: CAP }, offseason: off };
}

test('resignAllExpiring signs willing players at their preferred length and ask', () => {
  const p1 = makePlayer({ id: 'p1', teamId: 'U1', pos: 'SG', ovr: 80, age: 27, years: 1, salaryM: 14 });
  const p2 = makePlayer({ id: 'p2', teamId: 'U1', pos: 'C', ovr: 74, age: 29, years: 1, salaryM: 6 });
  const unhappy = { ...makePlayer({ id: 'p3', teamId: 'U1', pos: 'PG', ovr: 76, age: 26, years: 1, salaryM: 8 }), morale: 5 };
  const snap = resignWorld([p1, p2, unhappy]);
  const capScale = capScaleFor(CAP);

  const res = resignAllExpiring(snap);
  assert.ok(res.ok && res.data);
  const out = res.data;

  for (const p of [p1, p2]) {
    const pref = getContractLengthPreference(p);
    const ask = getAcceptableSalary(p, capScale, pref.preferredYears, 0);
    const signed = out.players.find((x) => x.id === p.id);
    assert.ok(signed);
    assert.equal(signed.contract.yearsRemaining, pref.preferredYears);
    assert.equal(signed.contract.annualSalary, ask);
    assert.equal(signed.contract.noTrade, undefined);
    assert.equal(signed.contract.signedThisOffseason, true);
  }

  // Unhappy player stays undecided so the GM can handle him separately.
  assert.deepEqual(out.offseason?.expiringPlayerIds, ['p3']);
  const news = out.offseason?.news ?? [];
  assert.match(news[0] ?? '', /You re-signed 2 expiring players/);
  assert.ok(!news[0].includes(unhappy.firstName));
});

test('resignAllExpiring reports an error when nobody will re-sign', () => {
  const unhappy = { ...makePlayer({ id: 'p3', teamId: 'U1', pos: 'PG', ovr: 76, age: 26, years: 1 }), morale: 5 };
  const res = resignAllExpiring(resignWorld([unhappy]));
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /will re-sign/);
});

test('resignAllExpiring skips deals that would cross the second apron', () => {
  // $160M in long-term money + a $20M expiring star: any raise pushes past
  // the $182M second apron (130% of the $140M cap).
  const core = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `c${i}`, teamId: 'U1', pos: 'SG', ovr: 78, age: 27, years: 3, salaryM: 16 })
  );
  const star = makePlayer({ id: 'star', teamId: 'U1', pos: 'SF', ovr: 86, age: 27, years: 1, salaryM: 20 });
  const base = resignWorld([...core, star]);
  const snap: LeagueSnapshot = {
    ...base,
    offseason: { ...base.offseason!, expiringPlayerIds: ['star'] },
  };
  const res = resignAllExpiring(snap);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /will re-sign/);
  assert.deepEqual(snap.offseason?.expiringPlayerIds, ['star']);
});

test('resignAllExpiring re-signs a two-way player even with the 15-man roster full', () => {
  const standard = Array.from({ length: 15 }, (_, i) =>
    makePlayer({ id: `s${i}`, teamId: 'U1', pos: 'SG', ovr: 70, age: 26, years: 3, salaryM: 2 })
  );
  const twoWayBase = makePlayer({ id: 'tw', teamId: 'U1', pos: 'PG', ovr: 74, age: 22, years: 1, salaryM: 1 });
  const twoWay = { ...twoWayBase, contract: { ...twoWayBase.contract, twoWay: true } };
  const base = resignWorld([...standard, twoWay]);
  const snap: LeagueSnapshot = {
    ...base,
    offseason: { ...base.offseason!, expiringPlayerIds: ['tw'] },
  };
  const res = resignAllExpiring(snap);
  assert.ok(res.ok && res.data, res.error);
  assert.deepEqual(res.data.offseason?.expiringPlayerIds, []);
  assert.equal(res.data.players.find((p) => p.id === 'tw')?.teamId, 'U1');
});

test('resignAllExpiring skips a two-way player when the 20-man offseason roster is full', () => {
  const standard = Array.from({ length: 20 }, (_, i) =>
    makePlayer({ id: `s${i}`, teamId: 'U1', pos: 'SG', ovr: 70, age: 26, years: 3, salaryM: 2 })
  );
  const twoWayBase = makePlayer({ id: 'tw', teamId: 'U1', pos: 'PG', ovr: 74, age: 22, years: 1, salaryM: 1 });
  const twoWay = { ...twoWayBase, contract: { ...twoWayBase.contract, twoWay: true } };
  const base = resignWorld([...standard, twoWay]);
  const snap: LeagueSnapshot = {
    ...base,
    offseason: { ...base.offseason!, expiringPlayerIds: ['tw'] },
  };
  const res = resignAllExpiring(snap);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /will re-sign/);
  assert.deepEqual(snap.offseason?.expiringPlayerIds, ['tw']);
});
