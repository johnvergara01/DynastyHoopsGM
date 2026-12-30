/// <reference types="node" />
/**
 * Player motivation tests (src/engine/motivation.ts): morale drivers,
 * contract asks, re-sign refusals, free-agent fit, player options and the
 * v25 -> v26 migration.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getMotivation,
  MOTIVATION_LABELS,
  motivationAskFactor,
  motivationForId,
  motivationResignFactor,
  motivationWantsOutReason,
  PLAYER_MOTIVATIONS,
} from '../src/engine/motivation';
import { MORALE_BASELINE, moraleTarget } from '../src/engine/morale';
import {
  getContractAsk,
  getContractLengthPreference,
} from '../src/engine/gmActions';
import { freeAgentTeamPreference } from '../src/engine/freeAgency';
import { decidePlayerOption } from '../src/engine/playerOptions';
import { resignAllExpiring, resignPlayer } from '../src/engine/offseason';
import {
  CURRENT_SCHEMA_VERSION,
  migrateSnapshot,
} from '../src/storage/migrations';
import type { LeagueSnapshot, PlayerMotivation } from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

const resignOffseason = {
  seasonYear: 2026,
  phase: 'resign' as const,
  report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
  expiringPlayerIds: [] as string[],
  prospects: [],
  draftOrder: [],
  lottery: [],
  freeAgencyDay: 0,
  freeAgencyDays: 14,
  news: [],
};

test('motivationForId: deterministic, covers every motivation, labels match', () => {
  const seen = new Set<PlayerMotivation>();
  for (let i = 0; i < 200; i++) {
    const id = `p-${String(i).padStart(3, '0')}`;
    const first = motivationForId(id);
    assert.equal(motivationForId(id), first);
    assert.ok(PLAYER_MOTIVATIONS.includes(first));
    seen.add(first);
  }
  assert.equal(seen.size, PLAYER_MOTIVATIONS.length);
  for (const m of PLAYER_MOTIVATIONS) assert.ok(MOTIVATION_LABELS[m].length > 0);
});

test('getMotivation: absent or malformed reads as null, stored value is returned', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 80 });
  assert.equal(getMotivation(base), null);
  assert.equal(getMotivation({ ...base, motivation: 'money' }), 'money');
  assert.equal(
    getMotivation({ ...base, motivation: 'clout' as PlayerMotivation }),
    null
  );
});

test('motivationAskFactor: money and stats ask more, loyalty asks less', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 80, age: 27 });
  assert.equal(motivationAskFactor(base), 1);
  assert.equal(motivationAskFactor({ ...base, motivation: 'money' }), 1.12);
  assert.equal(motivationAskFactor({ ...base, motivation: 'stats' }), 1.05);
  assert.equal(motivationAskFactor({ ...base, motivation: 'loyalty' }), 0.94);
  assert.equal(motivationAskFactor({ ...base, motivation: 'winning' }), 1);
  assert.equal(motivationAskFactor({ ...base, motivation: 'security' }), 1);

  const neutral = getContractAsk(base, 1, 3);
  assert.ok(getContractAsk({ ...base, motivation: 'money' }, 1, 3) > neutral);
  assert.ok(getContractAsk({ ...base, motivation: 'loyalty' }, 1, 3) < neutral);
});

test('security motivation: wants the longest deal and charges more for short ones', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 82, age: 27 });
  const security = { ...base, motivation: 'security' as const };
  const pref = getContractLengthPreference(security);
  assert.equal(pref.preferredYears, pref.maxYears);
  assert.ok(pref.preferredYears >= 2);
  assert.ok(pref.minYears >= 2);
  // A short deal costs a security-minded player more than his long deal.
  const shortYears = pref.preferredYears - 1;
  const securityShort = getContractAsk(security, 1, shortYears);
  const securityLong = getContractAsk(security, 1, pref.preferredYears);
  assert.ok(securityShort > securityLong, `${securityShort} vs ${securityLong}`);
  // And he charges more for that short deal than a neutral player does when
  // both are one year below their preferred length.
  const neutralPref = getContractLengthPreference(base);
  const neutralShort = getContractAsk(base, 1, neutralPref.preferredYears - 1);
  const neutralLong = getContractAsk(base, 1, neutralPref.preferredYears);
  assert.ok(
    securityShort / securityLong > neutralShort / neutralLong
  );
});

test('moraleTarget: motivation changes what drives morale', () => {
  const base = { ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 75 }), rotationMinutes: 30 };
  const winner = { ...makeTeam('T1'), wins: 55, losses: 27 };
  const loser = { ...makeTeam('T1'), wins: 20, losses: 62 };
  const even = { ...makeTeam('T1'), wins: 0, losses: 0 };

  // Winning-first feels the record more (and is happier on a winner).
  const winning: typeof base = { ...base, motivation: 'winning' };
  assert.ok(moraleTarget(winning, winner) > moraleTarget(base, winner));
  assert.ok(moraleTarget(winning, loser) < moraleTarget(base, loser));

  // Stats-first is hurt more by a bench role (and likes a big one more).
  const benched = { ...base, rotationMinutes: 0 };
  const stats: typeof base = { ...base, motivation: 'stats' };
  assert.ok(
    moraleTarget({ ...stats, rotationMinutes: 0 }, even) <
      moraleTarget(benched, even)
  );
  assert.ok(moraleTarget(stats, even) > moraleTarget(base, even));

  // Loyal players are happier at the baseline.
  assert.ok(moraleTarget({ ...base, motivation: 'loyalty' }, even) > MORALE_BASELINE);
  // Security-minded players dislike an expiring deal and like a long one.
  const expiring = { ...base, contract: { ...base.contract, yearsRemaining: 1 } };
  const longDeal = { ...base, contract: { ...base.contract, yearsRemaining: 4 } };
  assert.ok(
    moraleTarget({ ...expiring, motivation: 'security' }, even) <
      moraleTarget({ ...expiring, motivation: 'loyalty' }, even)
  );
  assert.ok(
    moraleTarget({ ...longDeal, motivation: 'security' }, even) >
      moraleTarget({ ...longDeal, motivation: 'winning' }, even)
  );
});

test('motivationWantsOutReason: winning players leave losers, stats players leave the bench', () => {
  const losing = { ...makeTeam('T1'), wins: 10, losses: 60 };
  const winning = { ...makeTeam('T1'), wins: 50, losses: 32 };
  const rebuild = {
    ...makeTeam('T1'),
    wins: 0,
    losses: 0,
    franchisePlan: { direction: 'rebuilding' as const },
  };
  const base = { ...makePlayer({ id: 'p1', teamId: 'T1', ovr: 85 }), rotationMinutes: 32 };

  assert.equal(motivationWantsOutReason(base, losing), null);
  assert.match(
    motivationWantsOutReason({ ...base, motivation: 'winning' }, losing) ?? '',
    /winner/
  );
  assert.equal(
    motivationWantsOutReason({ ...base, motivation: 'winning' }, winning),
    null
  );
  assert.match(
    motivationWantsOutReason({ ...base, motivation: 'winning' }, rebuild) ?? '',
    /winner/
  );

  // 85 OVR expects ~29.5 minutes; 6 is under half.
  assert.match(
    motivationWantsOutReason(
      { ...base, motivation: 'stats', rotationMinutes: 6 },
      winning
    ) ?? '',
    /bigger role/
  );
  assert.equal(
    motivationWantsOutReason({ ...base, motivation: 'stats' }, winning),
    null
  );
  // Money, loyalty and security never refuse on team quality or role.
  for (const motivation of ['money', 'loyalty', 'security'] as const) {
    assert.equal(
      motivationWantsOutReason(
        { ...base, motivation, rotationMinutes: 0 },
        losing
      ),
      null
    );
  }
});

test('resignPlayer: a winning-first player refuses to re-sign with a losing team', () => {
  const star = {
    ...makePlayer({ id: 'star', teamId: 'ME', pos: 'SF', ovr: 88, age: 27, years: 1 }),
    motivation: 'winning' as const,
  };
  const snap: LeagueSnapshot = makeSnapshotShell(
    [makeTeam('ME', { wins: 12, losses: 58 }), makeTeam('CPU')],
    [star],
    { offseason: { ...resignOffseason, expiringPlayerIds: ['star'] } }
  );
  const res = resignPlayer(snap, 'star', 3);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /will not re-sign: he wants to play for a winner/);

  // Same player on a winning team can re-sign.
  const goodSnap: LeagueSnapshot = {
    ...snap,
    teams: snap.teams.map((t) =>
      t.id === 'ME' ? { ...t, wins: 50, losses: 30 } : t
    ),
  };
  const ok = resignPlayer(goodSnap, 'star', 3);
  assert.ok(ok.ok && ok.data, ok.error);
});

test('resignPlayer and resignAllExpiring: a benched stats-first player wants out', () => {
  const benched = {
    ...makePlayer({ id: 'bench', teamId: 'ME', pos: 'SG', ovr: 82, age: 26, years: 1 }),
    motivation: 'stats' as const,
    rotationMinutes: 5,
  };
  const willing = makePlayer({
    id: 'willing',
    teamId: 'ME',
    pos: 'PG',
    ovr: 76,
    age: 26,
    years: 1,
  });
  const snap: LeagueSnapshot = makeSnapshotShell(
    [makeTeam('ME', { wins: 40, losses: 40 }), makeTeam('CPU')],
    [benched, willing],
    { offseason: { ...resignOffseason, expiringPlayerIds: ['bench', 'willing'] } }
  );
  const refused = resignPlayer(snap, 'bench', 2);
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? '', /will not re-sign: he wants a bigger role/);

  const all = resignAllExpiring(snap);
  assert.ok(all.ok && all.data, all.error);
  assert.ok(all.data.offseason?.news.some((line) => line.includes('willing')));
  assert.equal(all.data.offseason?.expiringPlayerIds.includes('bench'), true);
  assert.equal(all.data.offseason?.expiringPlayerIds.includes('willing'), false);
});

test('motivationResignFactor: money players test the market, loyal players stay', () => {
  const base = makePlayer({ id: 'p1', teamId: 'T1', ovr: 80 });
  assert.equal(motivationResignFactor(base), 1);
  const moneyRole = motivationResignFactor({ ...base, motivation: 'money' });
  assert.ok(moneyRole < 1);
  // Money-first stars stay likelier than money-first role players (team pays the max).
  const moneyStar = motivationResignFactor({
    ...makePlayer({ id: 'p-star', teamId: 'T1', ovr: 88 }),
    motivation: 'money',
  });
  assert.equal(moneyStar, 0.85);
  assert.ok(moneyStar > moneyRole);
  assert.ok(motivationResignFactor({ ...base, motivation: 'loyalty' }) > 1);
  assert.ok(motivationResignFactor({ ...base, motivation: 'security' }) > 1);
});

test('freeAgentTeamPreference: motivation weights fit and stays bounded', () => {
  const player = {
    ...makePlayer({ id: 'fa', teamId: null, ovr: 80, age: 30 }),
    lastTeamId: 'A',
  };
  const contender = { ...makeTeam('A'), franchisePlan: { direction: 'contending' as const } };
  const rebuilder = { ...makeTeam('B'), franchisePlan: { direction: 'rebuilding' as const } };
  const blocked = [makePlayer({ id: 'starter', teamId: 'B', ovr: 90, pos: player.position })];

  const winning = { ...player, motivation: 'winning' as const };
  assert.ok(
    freeAgentTeamPreference(winning, contender, [], 2) >
      freeAgentTeamPreference(winning, rebuilder, blocked, 2)
  );
  assert.ok(Math.abs(freeAgentTeamPreference(winning, contender, [], 2)) <= 0.1);

  // Loyalty cares more about the old team than an otherwise neutral player.
  const loyal = { ...player, motivation: 'loyalty' as const };
  assert.ok(
    freeAgentTeamPreference(loyal, contender, [], 2) >
      freeAgentTeamPreference(player, contender, [], 2)
  );
  // Stats-first cares more about a clear role than an otherwise neutral player.
  const stats = { ...player, motivation: 'stats' as const };
  assert.ok(
    freeAgentTeamPreference(stats, contender, [], 2) >
      freeAgentTeamPreference(player, contender, [], 2)
  );
  // Money-first cares mostly about the salary, so fit matters less.
  const money = { ...player, motivation: 'money' as const };
  assert.ok(
    freeAgentTeamPreference(money, contender, [], 2) <
      freeAgentTeamPreference(player, contender, [], 2)
  );
});

test('player options: a winning-first player opts out of a losing team', () => {
  const base = makePlayer({ id: 'p', teamId: 'T', ovr: 84, age: 29 });
  const ctx = {
    marketAsk: 10_000_000,
    optionSalary: 10_000_000,
    teamWins: 35,
    teamLosses: 46,
    playoffResult: 'Missed the playoffs',
  };
  assert.equal(decidePlayerOption(base, ctx).optsOut, false);
  const winning = { ...base, motivation: 'winning' as const };
  const d = decidePlayerOption(winning, ctx);
  assert.equal(d.optsOut, true);
  assert.match(d.reason, /contender/);
});

test('migration v25 -> v26: every player gets a valid motivation, existing ones stay', () => {
  assert.equal(CURRENT_SCHEMA_VERSION, 27);
  const plain = makePlayer({ id: 'old-1', teamId: 'T1', ovr: 75 });
  const kept = { ...makePlayer({ id: 'old-2', teamId: 'T1', ovr: 75 }), motivation: 'loyalty' as const };
  const snap: LeagueSnapshot = {
    ...makeSnapshotShell([makeTeam('T1')], [plain, kept]),
    schemaVersion: 25,
  };
  const migrated = migrateSnapshot(snap);
  assert.equal(migrated.schemaVersion, CURRENT_SCHEMA_VERSION);
  const stamped = migrated.players.find((p) => p.id === 'old-1');
  assert.equal(stamped?.motivation, motivationForId('old-1'));
  assert.ok(PLAYER_MOTIVATIONS.includes(stamped?.motivation as PlayerMotivation));
  assert.equal(migrated.players.find((p) => p.id === 'old-2')?.motivation, 'loyalty');
});
