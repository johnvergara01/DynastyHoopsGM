/// <reference types="node" />
/**
 * Engine tests for the trade block:
 *  - tradeBlock helpers: toggle, set, sanitize, ownership checks, purity
 *  - scoutTeam: explicit tradeBlockIds show on the scouting trade block
 *  - generateCpuTradeOffer: CPU offers target user trade-block players more often
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { generateCpuTradeOffer, runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { validateTrade } from '../src/engine/gmActions';
import { scoutTeam } from '../src/engine/scouting';
import {
  isOnTradeBlock,
  sanitizeTradeBlock,
  setTradeBlockPlayers,
  toggleTradeBlockPlayer,
  tradeBlockPlayerIds,
} from '../src/engine/tradeBlock';
import type { Player, Team } from '../src/engine/types';
import { makePlayer, makeTeam, picksFor, withSeededRandom } from './helpers';

const CAP = 140_000_000;

function roster(): { teams: Team[]; players: Player[] } {
  const a = makeTeam('AAA', { city: 'Alpha', name: 'Apples' });
  const b = makeTeam('BBB', { city: 'Beta', name: 'Bears' });
  const players: Player[] = [
    makePlayer({ id: 'a1', teamId: 'AAA', ovr: 80, salaryM: 10 }),
    makePlayer({ id: 'a2', teamId: 'AAA', ovr: 74, salaryM: 6 }),
    makePlayer({ id: 'b1', teamId: 'BBB', ovr: 78, salaryM: 9 }),
    makePlayer({ id: 'fa1', teamId: null, ovr: 70, salaryM: 2 }),
  ];
  return { teams: [a, b], players };
}

test('tradeBlock helpers: toggle adds and removes an owned player', () => {
  const { teams, players } = roster();
  const before = JSON.stringify({ teams, players });

  const added = toggleTradeBlockPlayer(teams, players, 'AAA', 'a1');
  assert.notEqual(added, teams, 'returns a new teams array');
  assert.equal(isOnTradeBlock(added.find((t) => t.id === 'AAA'), 'a1'), true);
  assert.equal(isOnTradeBlock(added.find((t) => t.id === 'BBB'), 'a1'), false);
  assert.deepEqual(added.find((t) => t.id === 'AAA')?.tradeBlockIds, ['a1']);

  const removed = toggleTradeBlockPlayer(added, players, 'AAA', 'a1');
  assert.equal(isOnTradeBlock(removed.find((t) => t.id === 'AAA'), 'a1'), false);
  assert.equal(removed.find((t) => t.id === 'AAA')?.tradeBlockIds, undefined);

  assert.equal(JSON.stringify({ teams, players }), before, 'inputs are not mutated');
});

test('tradeBlock helpers: toggle ignores players not owned by the team or unknown teams', () => {
  const { teams, players } = roster();
  assert.equal(toggleTradeBlockPlayer(teams, players, 'AAA', 'b1'), teams);
  assert.equal(toggleTradeBlockPlayer(teams, players, 'AAA', 'fa1'), teams);
  assert.equal(toggleTradeBlockPlayer(teams, players, 'BBB', 'a1'), teams);
  assert.equal(toggleTradeBlockPlayer(teams, players, 'AAA', 'ghost'), teams);
  assert.equal(toggleTradeBlockPlayer(teams, players, 'ZZZ', 'a1'), teams);
});

test('tradeBlock helpers: setTradeBlockPlayers filters, dedupes and clears', () => {
  const { teams, players } = roster();
  const set = setTradeBlockPlayers(teams, players, 'AAA', ['a2', 'a1', 'a2', 'b1', 'fa1', 'ghost']);
  assert.deepEqual(set.find((t) => t.id === 'AAA')?.tradeBlockIds, ['a2', 'a1']);
  assert.deepEqual(tradeBlockPlayerIds(set, players, 'AAA'), ['a2', 'a1']);
  assert.deepEqual(tradeBlockPlayerIds(set, players, 'BBB'), []);

  const cleared = setTradeBlockPlayers(set, players, 'AAA', []);
  assert.equal(cleared.find((t) => t.id === 'AAA')?.tradeBlockIds, undefined);
});

test('tradeBlock helpers: sanitize drops ids of players who left the team', () => {
  const { teams, players } = roster();
  const tagged = setTradeBlockPlayers(teams, players, 'AAA', ['a1', 'a2']);
  // a2 is traded to BBB.
  const moved = players.map((p) => (p.id === 'a2' ? { ...p, teamId: 'BBB' } : p));

  const clean = sanitizeTradeBlock(tagged, moved);
  assert.deepEqual(clean.find((t) => t.id === 'AAA')?.tradeBlockIds, ['a1']);

  const noChange = sanitizeTradeBlock(tagged, players);
  assert.equal(noChange, tagged, 'returns the same array when nothing changes');
});

test('scoutTeam: explicit tradeBlockIds show on the trade block with a positive score', () => {
  const team: Team = {
    ...makeTeam('WIN', { wins: 35, losses: 15 }),
    startingLineupIds: ['w1', 'w2', 'w3', 'w4', 'w5'],
    tradeBlockIds: ['w1', 'w8'],
  };
  const players: Player[] = [
    makePlayer({ id: 'w1', teamId: 'WIN', pos: 'PG', ovr: 88 }),
    makePlayer({ id: 'w2', teamId: 'WIN', pos: 'SG', ovr: 86 }),
    makePlayer({ id: 'w3', teamId: 'WIN', pos: 'SF', ovr: 85 }),
    makePlayer({ id: 'w4', teamId: 'WIN', pos: 'PF', ovr: 84 }),
    makePlayer({ id: 'w5', teamId: 'WIN', pos: 'C', ovr: 83 }),
    makePlayer({ id: 'w8', teamId: 'WIN', pos: 'C', ovr: 68, age: 24 }),
  ];
  const report = scoutTeam('WIN', [team], players);
  assert.ok(report);
  const ids = report.tradeBlock.map((e) => e.player.id);
  assert.ok(ids.includes('w8'), 'explicitly tagged bench player is listed');
  const w8 = report.tradeBlock.find((e) => e.player.id === 'w8')!;
  assert.ok(w8.score > 0);
  assert.match(w8.reason, /on trade block/);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate block entries');
});

// ---------------------------------------------------------------------------
// generateCpuTradeOffer: trade block preference
// ---------------------------------------------------------------------------

interface OfferWorld {
  teams: Team[];
  players: Player[];
  picks: ReturnType<typeof picksFor>;
  userTeamId: string;
}

let cachedOfferWorld: OfferWorld | null = null;

function offerWorld(): OfferWorld {
  if (cachedOfferWorld) return cachedOfferWorld;
  cachedOfferWorld = withSeededRandom(3, () => {
    const gen = generateBellCurveLeague(10, 9, 40);
    const userTeamId = gen.teams[0].id;
    const owned: Team[] = gen.teams.map((t, i) =>
      i === 0 ? { ...t, ownerUserId: 'gm-user' } : i === 1 ? { ...t, ownerUserId: 'gm-other' } : t
    );
    const ai = runCpuRosterManagement(owned, gen.players, CAP, userTeamId);
    const picks = picksFor(
      owned.map((t) => t.id),
      [2027, 2028, 2029, 2030]
    );
    return { teams: ai.teams, players: ai.players, picks, userTeamId };
  });
  return cachedOfferWorld;
}

test('generateCpuTradeOffer: a user trade-block player is targeted more often and offers stay valid', () => {
  const world = offerWorld();
  const userRoster = world.players
    .filter((p) => p.teamId === world.userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  // A mid-rotation player on a movable contract: valuable enough for a legal,
  // accepted CPU offer under the four team statuses.
  const target = userRoster[Math.min(4, userRoster.length - 1)];
  assert.ok(target, 'user roster has a tradeable player');

  const runSeries = (tagged: boolean) => {
    let offers = 0;
    let targeting = 0;
    let valid = 0;
    const teams: Team[] = world.teams.map((t) =>
      t.id === world.userTeamId && tagged ? { ...t, tradeBlockIds: [target.id] } : t
    );
    for (let seed = 1; seed <= 40; seed++) {
      const offer = withSeededRandom(seed, () =>
        generateCpuTradeOffer(teams, world.players, world.picks, world.userTeamId, 2026, 80, CAP)
      );
      if (!offer) continue;
      offers += 1;
      if (offer.userPlayerIds.includes(target.id)) targeting += 1;
      assert.equal(
        validateTrade(
          world.userTeamId,
          offer.fromTeamId,
          offer.userPlayerIds,
          offer.cpuPlayerIds,
          world.players,
          teams,
          world.picks,
          offer.userPickIds,
          offer.cpuPickIds,
          CAP,
          offer.pickProtections,
          offer.pickSwaps
        ),
        null,
        'offer with a trade-block target must pass validateTrade'
      );
      valid += 1;
    }
    assert.equal(valid, offers);
    return { offers, targeting };
  };

  const plain = runSeries(false);
  const blocked = runSeries(true);
  assert.ok(blocked.offers > 0, 'CPU still makes offers');
  assert.ok(
    blocked.targeting > plain.targeting,
    `trade block should raise targeting (plain ${plain.targeting}, blocked ${blocked.targeting})`
  );
  assert.ok(blocked.targeting >= 2, 'blocked player is targeted across seeded runs');
});

test('sanitizeTradeBlock: drops role promises for players who left the team', () => {
  const { teams, players } = roster();
  const withPromises = teams.map((t) =>
    t.id === 'AAA'
      ? {
          ...t,
          rolePromises: [
            { playerId: 'a1', role: 'starter' as const },
            { playerId: 'a2', role: 'sixthMan' as const },
          ],
        }
      : t
  );
  const moved = players.map((p) => (p.id === 'a2' ? { ...p, teamId: 'BBB' } : p));
  const clean = sanitizeTradeBlock(withPromises, moved);
  assert.deepEqual(clean.find((t) => t.id === 'AAA')?.rolePromises, [
    { playerId: 'a1', role: 'starter' },
  ]);

  const movedBoth = players.map((p) =>
    p.teamId === 'AAA' ? { ...p, teamId: 'BBB' } : p
  );
  const emptied = sanitizeTradeBlock(withPromises, movedBoth);
  assert.equal(emptied.find((t) => t.id === 'AAA')?.rolePromises, undefined);
});
