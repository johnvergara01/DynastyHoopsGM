/// <reference types="node" />
/**
 * Engine tests for scouting reports:
 *  - teamModeOf: record fallback and the roster-strength early read
 *  - scoutTeam: report shape, untouchables kept off the block, rebuilding
 *    teams target youth, and secondaryPosition is counted for logjam and
 *    weakest-position targets (regression guard for the §91 fix)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { getTeamDirection } from '../src/engine/gmActions';
import {
  TEAM_MODE_INFO,
  scoutTeam,
  teamModeOf,
  type TradeBlockEntry,
} from '../src/engine/scouting';
import type { Player, Team } from '../src/engine/types';
import { makePlayer, makeTeam, type PlayerOpts } from './helpers';

/** Standard cheap, non-expiring test player (no contract-noise scores). */
function player(
  id: string,
  teamId: string | null,
  pos: Player['position'],
  ovr: number,
  extra: Partial<PlayerOpts> = {}
): Player {
  return makePlayer({
    id,
    teamId,
    pos,
    ovr,
    age: 26,
    salaryM: 2.1,
    years: 3,
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// teamModeOf
// ---------------------------------------------------------------------------

test('teamModeOf: record fallback uses win% thresholds only with 10+ games played', () => {
  assert.equal(teamModeOf(makeTeam('A', { wins: 58, losses: 42 })), 'contender');
  assert.equal(teamModeOf(makeTeam('B', { wins: 57, losses: 43 })), 'bubble');
  assert.equal(teamModeOf(makeTeam('C', { wins: 42, losses: 58 })), 'rebuilding');
  assert.equal(teamModeOf(makeTeam('D', { wins: 43, losses: 57 })), 'bubble');

  // Fewer than 10 games played: always bubble, even undefeated / winless.
  assert.equal(teamModeOf(makeTeam('E', { wins: 9, losses: 0 })), 'bubble');
  assert.equal(teamModeOf(makeTeam('F', { wins: 0, losses: 9 })), 'bubble');

  // An empty player list falls back to the record.
  assert.equal(teamModeOf(makeTeam('G', { wins: 60, losses: 20 }), []), 'contender');
});

test('teamModeOf: roster strength drives the early read before 10 games', () => {
  const strongRoster = Array.from({ length: 8 }, (_, i) => player(`s${i}`, 'STR', 'SF', 85));
  const strong = makeTeam('STR', { wins: 0, losses: 0 });
  assert.equal(teamModeOf(strong, strongRoster), 'contender');
  assert.equal(getTeamDirection('STR', [strong], strongRoster)?.mode, 'contender');

  const weakRoster = Array.from({ length: 8 }, (_, i) => player(`w${i}`, 'WEA', 'SF', 65));
  const weak = makeTeam('WEA', { wins: 0, losses: 0 });
  assert.equal(teamModeOf(weak, weakRoster), 'rebuilding');
  assert.equal(getTeamDirection('WEA', [weak], weakRoster)?.mode, 'rebuilding');

  const midRoster = Array.from({ length: 8 }, (_, i) => player(`m${i}`, 'MID', 'SF', 78));
  const mid = makeTeam('MID', { wins: 0, losses: 0 });
  assert.equal(teamModeOf(mid, midRoster), 'bubble');
  assert.equal(getTeamDirection('MID', [mid], midRoster)?.mode, 'bubble');
});

// ---------------------------------------------------------------------------
// scoutTeam: report shape + trade block
// ---------------------------------------------------------------------------

function contenderWorld() {
  const team = makeTeam('WIN', { wins: 35, losses: 15, city: 'Win City', name: 'Winners' });
  const roster: Player[] = [
    player('w1', 'WIN', 'PG', 88),
    player('w2', 'WIN', 'SG', 86),
    player('w3', 'WIN', 'SF', 85),
    player('w4', 'WIN', 'PF', 84),
    player('w5', 'WIN', 'C', 83),
    // A starter outside the top 5: still untouchable in win-now mode.
    player('w6', 'WIN', 'PG', 75, { age: 32, years: 1 }),
    // Non-untouchable bench veterans.
    player('w7', 'WIN', 'SG', 72, { age: 33, years: 1 }),
    player('w8', 'WIN', 'C', 68),
    player('w9', 'WIN', 'PF', 65, { age: 24, years: 1 }),
  ];
  team.startingLineupIds = ['w1', 'w2', 'w3', 'w4', 'w6'];
  return { team, roster };
}

test('scoutTeam: report shape and untouchables stay off the trade block', () => {
  const { team, roster } = contenderWorld();
  const report = scoutTeam('WIN', [team], roster);
  assert.ok(report);
  assert.equal(report.team.id, 'WIN');
  assert.equal(report.mode, 'contender');
  assert.equal(report.modeLabel, TEAM_MODE_INFO.contender.label);
  // 50 games played: no early-read prefix.
  assert.equal(report.summary, TEAM_MODE_INFO.contender.summary);

  const dir = getTeamDirection('WIN', [team], roster);
  assert.ok(dir);
  assert.ok(dir.untouchableIds.includes('w6'), 'a starter outside the top 5 is untouchable');
  const blockIds = report.tradeBlock.map((e) => e.player.id);
  for (const id of dir.untouchableIds) {
    assert.ok(!blockIds.includes(id), `${id} is untouchable and must not be on the block`);
  }
  for (const id of ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']) {
    assert.ok(!blockIds.includes(id), `${id} must not be on the block`);
  }

  const w7 = report.tradeBlock.find((e) => e.player.id === 'w7');
  assert.ok(w7, 'aging expiring bench player is on the block');
  assert.ok(w7.score > 0);
  assert.match(w7.reason, /aging vet/);
  assert.match(w7.reason, /expiring/);

  // Every block entry is rostered, positive-score, and sorted by score then OVR.
  const rosterIds = new Set(roster.map((p) => p.id));
  assert.ok(report.tradeBlock.length <= 6);
  const seen = new Set<string>();
  for (const e of report.tradeBlock) {
    assert.ok(rosterIds.has(e.player.id));
    assert.ok(!seen.has(e.player.id), 'no duplicate block entries');
    seen.add(e.player.id);
    assert.ok(e.score > 0);
    assert.ok(e.reason.length > 0);
  }
  for (let i = 1; i < report.tradeBlock.length; i++) {
    const prev: TradeBlockEntry = report.tradeBlock[i - 1];
    const cur: TradeBlockEntry = report.tradeBlock[i];
    const ordered: boolean =
      prev.score > cur.score ||
      (prev.score === cur.score &&
        prev.player.ratings.overall <= cur.player.ratings.overall);
    assert.ok(
      ordered,
      `block sort broken at ${prev.player.id} (${prev.score}) -> ${cur.player.id} (${cur.score})`
    );
  }
});

test('scoutTeam: early-season reports use the roster-strength prior and say so', () => {
  const { team, roster } = contenderWorld();
  const early: Team = { ...team, wins: 0, losses: 0 };
  const report = scoutTeam('WIN', [early], roster);
  assert.ok(report);
  assert.equal(report.mode, 'contender');
  assert.ok(
    report.summary.startsWith('Early read — projected from roster strength. '),
    report.summary
  );
  assert.ok(report.summary.endsWith(TEAM_MODE_INFO.contender.summary));
});

test('scoutTeam: returns null for an unknown team or an empty roster', () => {
  const empty = makeTeam('EMP', {});
  const team = makeTeam('WIN', { wins: 10, losses: 40 });
  const roster = [player('x1', 'WIN', 'PG', 80)];

  assert.equal(scoutTeam('NOPE', [team], roster), null);
  assert.equal(scoutTeam('EMP', [empty, team], roster), null);
  const ok = scoutTeam('WIN', [empty, team], roster);
  assert.ok(ok);
  assert.equal(ok.team.id, 'WIN');
});

// ---------------------------------------------------------------------------
// Secondary positions: logjam + weakest-position targets
// ---------------------------------------------------------------------------

test('scoutTeam: a secondary position creates a logjam on the trade block', () => {
  // Bubble team (25-25) of mid players; only the shared position creates a score.
  const team = makeTeam('BUB', { wins: 25, losses: 25 });
  const roster: Player[] = [
    // Primary SF, secondary SG — shares SG with `peer` only via the secondary spot.
    player('logsec', 'BUB', 'SF', 80, { age: 25, secPos: 'SG' }),
    player('peer', 'BUB', 'SG', 79, { age: 25 }),
    // Fillers at other positions, each far enough away in OVR to avoid extra logjams.
    player('f1', 'BUB', 'PG', 60),
    player('f2', 'BUB', 'PF', 70),
    player('f3', 'BUB', 'C', 68),
    player('f4', 'BUB', 'C', 55, { age: 24 }),
    player('f5', 'BUB', 'PG', 72),
    player('f6', 'BUB', 'SF', 66),
  ];
  const report = scoutTeam('BUB', [team], roster);
  assert.ok(report);
  assert.equal(report.mode, 'bubble', 'fixture must not be a contender/rebuilding mode');

  const logsec = report.tradeBlock.find((e) => e.player.id === 'logsec');
  assert.ok(logsec, 'logsec should be on the block because of the logjam');
  assert.match(logsec.reason, /logjam/);
  assert.equal(logsec.score, 2, 'logjam is the only reason for logsec');
});

test('scoutTeam: a secondary position fills the weakest-position map for trade targets', () => {
  // NEED has no primary center, but a PF/C counts at C (85). Without counting the
  // secondary position, C would look like a 0-rated hole and a C target would appear.
  const need = makeTeam('NEED', { wins: 25, losses: 25 });
  const needRoster: Player[] = [
    player('n-pg1', 'NEED', 'PG', 60),
    player('n-pg2', 'NEED', 'PG', 65),
    player('n-sg1', 'NEED', 'SG', 85),
    player('n-sg2', 'NEED', 'SG', 80),
    player('n-sf1', 'NEED', 'SF', 85),
    player('n-sf2', 'NEED', 'SF', 82),
    player('n-pf1', 'NEED', 'PF', 85),
    player('n-flex', 'NEED', 'PF', 85, { secPos: 'C' }),
    player('n-pf2', 'NEED', 'PF', 80),
  ];

  const sup = makeTeam('SUP', { wins: 20, losses: 30 });
  const supRoster: Player[] = [
    player('s-pg', 'SUP', 'PG', 82),
    player('s-c', 'SUP', 'C', 80),
  ];

  const report = scoutTeam('NEED', [need, sup], [...needRoster, ...supRoster]);
  assert.ok(report);
  assert.equal(report.mode, 'bubble');

  // Only the PG upgrade qualifies: SG is not a hole because bestAtPos('SG') is 85.
  assert.deepEqual(
    report.targets.map((t) => t.player.id),
    ['s-pg'],
    'C must not be treated as a hole when a PF/C covers it'
  );
  const target = report.targets[0];
  assert.equal(target.fromTeamId, 'SUP');
  assert.equal(target.fromTeamAbbr, 'SUP');
  assert.match(target.reason, /PG/);
});

// ---------------------------------------------------------------------------
// Rebuilding targets
// ---------------------------------------------------------------------------

test('scoutTeam: rebuilding teams target young, high-potential players league-wide', () => {
  const reb = makeTeam('REB', { wins: 5, losses: 45 });
  const rebRoster: Player[] = [
    player('r1', 'REB', 'PG', 70),
    player('r2', 'REB', 'SG', 71),
    player('r3', 'REB', 'SF', 72),
    player('r4', 'REB', 'PF', 70),
    player('r5', 'REB', 'C', 69),
    // Own young cornerstone must not be listed as a target.
    player('ownYoung', 'REB', 'PF', 75, { age: 22, pot: 90 }),
    player('r7', 'REB', 'SG', 68),
    player('r8', 'REB', 'C', 67),
  ];
  const oth = makeTeam('OTH', { wins: 20, losses: 30 });
  const othRoster: Player[] = [
    player('yA', 'OTH', 'SF', 75, { age: 22, pot: 88 }),
    player('yB', 'OTH', 'PG', 74, { age: 24, pot: 78 }),
    player('oldStar', 'OTH', 'C', 92, { age: 30, pot: 95 }),
    player('lowPot', 'OTH', 'SG', 68, { age: 21, pot: 70 }),
    player('filler', 'OTH', 'PF', 72, { age: 29, pot: 72 }),
  ];
  // Free agents are not trade targets, even when young with high potential.
  const faYoung = player('faYoung', null, 'PF', 76, { age: 22, pot: 90 });

  const players = [...rebRoster, ...othRoster, faYoung];
  const report = scoutTeam('REB', [reb, oth], players);
  assert.ok(report);
  assert.equal(report.mode, 'rebuilding');
  assert.equal(report.modeLabel, TEAM_MODE_INFO.rebuilding.label);
  assert.equal(report.summary, TEAM_MODE_INFO.rebuilding.summary);

  assert.deepEqual(
    report.targets.map((t) => t.player.id),
    ['yA', 'yB'],
    'only young (<=25) high-potential (>=74) rostered opponents, best potential first'
  );
  for (const t of report.targets) {
    assert.ok(t.player.age <= 25);
    assert.ok(t.player.ratings.potential >= 74);
    assert.ok(t.player.teamId !== null && t.player.teamId !== 'REB');
    assert.equal(t.fromTeamId, t.player.teamId);
    assert.equal(t.fromTeamAbbr, 'OTH');
    assert.equal(t.reason, `${t.player.age}yo · POT ${t.player.ratings.potential}`);
  }
  assert.ok(report.targets.length <= 6);
});
