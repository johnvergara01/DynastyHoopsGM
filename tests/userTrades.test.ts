/// <reference types="node" />
/**
 * User-to-user trade proposals: submit, accept/reject, withdraw, deadline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  respondUserTrade,
  submitUserTrade,
  withdrawUserTrade,
} from '../src/engine/userTrades';
import type { LeagueSnapshot, Player, Team } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const CAP = 140_000_000;
const POS = ['PG', 'SG', 'SF', 'PF', 'C'] as const;

function addRoster(
  teams: Team[],
  players: Player[],
  id: string,
  ownerUserId: string | null,
  stars: { id: string; ovr: number; salaryM: number }[] = []
) {
  const team = { ...makeTeam(id, { city: id, name: 'Club' }), ownerUserId };
  teams.push(team);
  const roster: Player[] = [];
  for (let i = 0; i < 10; i++) {
    const star = stars[i];
    const p = makePlayer({
      id: star?.id ?? `${id.toLowerCase()}-p${i + 1}`,
      teamId: id,
      pos: POS[i % POS.length],
      ovr: star?.ovr ?? 70,
      age: 27,
      salaryM: star?.salaryM ?? 2,
      years: 2,
      jersey: i + 1,
    });
    players.push(p);
    roster.push(p);
  }
  team.startingLineupIds = roster.slice(0, 5).map((p) => p.id);
}

function makeWorld() {
  const teams: Team[] = [];
  const players: Player[] = [];
  addRoster(teams, players, 'U1', 'gm-1', [{ id: 'u1star', ovr: 88, salaryM: 18 }]);
  addRoster(teams, players, 'U2', 'gm-2', [{ id: 'u2star', ovr: 88, salaryM: 18 }]);
  addRoster(teams, players, 'CPU', null);
  const base = makeSnapshotShell(teams, players, { pendingUserTrades: [] });
  const snap: LeagueSnapshot = {
    ...base,
    league: { ...base.league, salaryCap: CAP },
  };
  return snap;
}

const offerInput = {
  id: 'gm-1',
  fromTeamId: 'U1',
  toTeamId: 'U2',
  fromPlayerIds: ['u1star'],
  toPlayerIds: ['u2star'],
  fromPickIds: [],
  toPickIds: [],
};

test('submit, accept: the receiving GM accepting executes the trade', () => {
  const snap = makeWorld();
  const before = JSON.stringify(snap);

  const submitted = submitUserTrade(snap, offerInput);
  assert.equal(submitted.ok, true);
  assert.equal(submitted.snapshot?.pendingUserTrades?.length, 1);
  assert.equal(JSON.stringify(snap), before, 'input snapshot is not mutated');

  // Only the receiving GM can answer.
  const wrongResponder = respondUserTrade(
    submitted.snapshot!,
    'gm-1',
    'U1',
    true
  );
  assert.equal(wrongResponder.ok, false);

  const accepted = respondUserTrade(submitted.snapshot!, 'gm-1', 'U2', true);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.executed, true);
  assert.equal(accepted.snapshot?.pendingUserTrades?.length, 0);
  assert.equal(accepted.snapshot?.players.find((p) => p.id === 'u1star')?.teamId, 'U2');
  assert.equal(accepted.snapshot?.players.find((p) => p.id === 'u2star')?.teamId, 'U1');
  assert.equal(accepted.snapshot?.tradeHistory?.[0]?.kind, 'two-team');
  assert.ok((accepted.snapshot?.news ?? []).some((n) => n.text.startsWith('Trade agreed:')));
  // Accepting queues a push alert for the proposing team.
  const alert = accepted.snapshot?.leagueAlerts?.[0];
  assert.equal(alert?.teamId, 'U1');
  assert.equal(alert?.kind, 'trade-accepted');
  assert.equal(alert?.title, 'Trade accepted');
  assert.match(alert?.body ?? '', /Trade agreed:/);
});

test('reject removes the offer without moving players', () => {
  const snap = makeWorld();
  const submitted = submitUserTrade(snap, offerInput);
  const rejected = respondUserTrade(submitted.snapshot!, 'gm-1', 'U2', false);

  assert.equal(rejected.ok, true);
  assert.equal(rejected.executed, false);
  assert.equal(rejected.snapshot?.pendingUserTrades?.length, 0);
  assert.equal(rejected.snapshot?.players.find((p) => p.id === 'u1star')?.teamId, 'U1');
  assert.equal(rejected.snapshot?.players.find((p) => p.id === 'u2star')?.teamId, 'U2');
  // Declining queues a push alert for the proposing team.
  const alert = rejected.snapshot?.leagueAlerts?.[0];
  assert.equal(alert?.teamId, 'U1');
  assert.equal(alert?.kind, 'trade-declined');
  assert.equal(alert?.title, 'Trade declined');
  assert.match(alert?.body ?? '', /declined your trade/i);
});

test('withdraw: only the proposing team can withdraw its offer', () => {
  const snap = makeWorld();
  const submitted = submitUserTrade(snap, offerInput);

  const wrong = withdrawUserTrade(submitted.snapshot!, 'gm-1', 'U2');
  assert.equal(wrong.ok, false);

  const ok = withdrawUserTrade(submitted.snapshot!, 'gm-1', 'U1');
  assert.equal(ok.ok, true);
  assert.equal(ok.snapshot?.pendingUserTrades?.length, 0);
});

test('submitting to a non-user team is rejected', () => {
  const snap = makeWorld();
  const res = submitUserTrade(snap, { ...offerInput, toTeamId: 'CPU' });
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /not controlled by another GM/i);
});

test('a trade proposal from a previous season is expired and cannot be accepted', () => {
  const snap = makeWorld();
  const submitted = submitUserTrade(snap, offerInput);
  const nextYear: LeagueSnapshot = {
    ...submitted.snapshot!,
    league: { ...submitted.snapshot!.league, seasonYear: submitted.snapshot!.league.seasonYear + 1 },
  };

  const accept = respondUserTrade(nextYear, 'gm-1', 'U2', true);
  assert.equal(accept.ok, false);
  assert.match(accept.error ?? '', /expired/i);
  assert.equal(accept.snapshot, undefined);
  assert.equal(nextYear.players.find((p) => p.id === 'u1star')?.teamId, 'U1');

  const decline = respondUserTrade(nextYear, 'gm-1', 'U2', false);
  assert.equal(decline.ok, false);
  assert.match(decline.error ?? '', /expired/i);
});

test('deadline blocks submit and accept', () => {
  const snap = makeWorld();
  const submitted = submitUserTrade(snap, offerInput);
  const late: LeagueSnapshot = {
    ...submitted.snapshot!,
    league: { ...submitted.snapshot!.league, currentGameDay: 10 },
    schedule: [
      { id: 'g-1', gameDay: 10, homeTeamId: 'U1', awayTeamId: 'U2', played: false },
    ],
  };

  const accept = respondUserTrade(late, 'gm-1', 'U2', true);
  assert.equal(accept.ok, false);
  assert.match(accept.error ?? '', /deadline/i);
  assert.equal(late.players.find((p) => p.id === 'u1star')?.teamId, 'U1');

  const submit = submitUserTrade(late, { ...offerInput, id: 'gm-2' });
  assert.equal(submit.ok, false);
  assert.match(submit.error ?? '', /deadline/i);
});
