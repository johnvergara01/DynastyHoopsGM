/// <reference types="node" />
/**
 * Engine tests for the draft model:
 *  - computeDraftOrder: lottery draw count for every non-playoff pool size,
 *    winner slots, non-winner and playoff ordering, round-2 inverse order,
 *    pick ownership via futurePicks, determinism and purity
 *  - future picks: generateFutureDraftPicks / ensureFutureDraftPicks
 *  - rookie scale: rookieSalary / rookieContractYears
 *  - draft class: draftClassSizeFor / generateDraftClass
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeDraftOrder,
  draftClassSizeFor,
  draftClassStrength,
  draftPickAssetError,
  draftPickMarket,
  draftPickNumberFor,
  ensureFutureDraftPicks,
  FUTURE_DRAFT_YEARS,
  GENERATIONAL_PROSPECT_CHANCE,
  generateDraftClass,
  generateFutureDraftPicks,
  getTradeableDraftPicks,
  rookieContractYears,
  rookieSalary,
  syncDraftOrderWithPicks,
} from '../src/engine/draft';
import { createRookiePlayer } from '../src/engine/generateLeague';
import type {
  FutureDraftPick,
  LeagueSnapshot,
  PlayoffSeries,
  PlayoffState,
  Team,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

test('draft class strength: strong classes score above 1, weak classes below 1', () => {
  const strong = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `s${i}`, teamId: null, ovr: 86, pot: 99, age: 19 })
  );
  const weak = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `w${i}`, teamId: null, ovr: 68, pot: 74, age: 22 })
  );
  assert.equal(draftClassStrength([]), 1);
  assert.ok(draftClassStrength(strong) > 1.05, `${draftClassStrength(strong)}`);
  assert.ok(draftClassStrength(weak) < 0.95, `${draftClassStrength(weak)}`);
  // Generated classes stay in the modelled band around 1.
  const generated = draftClassStrength(generateDraftClass(2035, 100));
  assert.ok(generated >= 0.72 && generated <= 1.32, `${generated}`);
});

test('draftPickMarket: class strength during the season, order once the lottery has run', () => {
  const strong = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `s${i}`, teamId: null, ovr: 86, pot: 99, age: 19 })
  );
  const weak = Array.from({ length: 10 }, (_, i) =>
    makePlayer({ id: `w${i}`, teamId: null, ovr: 68, pot: 74, age: 22 })
  );
  const base = { league: { seasonYear: 2030 } } as unknown as LeagueSnapshot;
  const preview = draftPickMarket({ ...base, draftPreview: { draftYear: 2031, prospects: strong } });
  assert.ok(preview);
  assert.equal(preview.draftYear, 2031);
  assert.equal(preview.order, undefined);
  assert.ok(preview.classStrength > 1.05, `${preview.classStrength}`);
  // A preview for a different year does not apply to this draft.
  assert.equal(
    draftPickMarket({ ...base, draftPreview: { draftYear: 2032, prospects: strong } }),
    null
  );
  const order = [
    { pick: 1, teamId: 'A', originalTeamId: 'A', round: 1 as const, playerId: null },
    { pick: 2, teamId: 'B', originalTeamId: 'B', round: 1 as const, playerId: null },
  ];
  const lottery = draftPickMarket({
    ...base,
    offseason: { phase: 'lottery', draftOrder: order, prospects: weak },
  } as unknown as LeagueSnapshot);
  assert.ok(lottery);
  assert.equal(lottery.draftYear, 2031);
  assert.equal(lottery.order?.length, 2);
  assert.ok(lottery.classStrength < 0.95, `${lottery.classStrength}`);
  // With a previewed class, removing prospects during the draft does not change
  // class strength: the full previewed class stays the reference.
  const lotteryWithPreview = draftPickMarket({
    ...base,
    draftPreview: { draftYear: 2031, prospects: strong },
    offseason: { phase: 'draft', draftOrder: order, prospects: weak },
  } as unknown as LeagueSnapshot);
  assert.ok(lotteryWithPreview);
  assert.equal(lotteryWithPreview.classStrength, preview.classStrength);
});

const SEED = 20261221;
const DRAFT_YEAR = 2027;

/** 30 teams, T01 worst (5 wins) to T30 best (63 wins). */
function league30(): Team[] {
  return Array.from({ length: 30 }, (_, i) => {
    const wins = 5 + i * 2;
    return makeTeam(`T${String(i + 1).padStart(2, '0')}`, { wins, losses: 82 - wins });
  });
}

const byWorst = (a: Team, b: Team) =>
  (a.wins + a.losses > 0 ? a.wins / (a.wins + a.losses) : 0) -
    (b.wins + b.losses > 0 ? b.wins / (b.wins + b.losses) : 0) || a.id.localeCompare(b.id);

function makeSeries(high: string, low: string): PlayoffSeries {
  return {
    id: `S-${high}-${low}`,
    round: 1,
    conference: 'East',
    slot: 0,
    highSeedId: high,
    lowSeedId: low,
    highWins: 0,
    lowWins: 0,
    games: [],
    playerStats: {},
    winnerId: null,
  };
}

/**
 * Minimal playoff state: every team in `playoffTeamIds` appears in a round-1
 * series, so only the teams left out count as non-playoff teams for the draft.
 */
function playoffsFor(playoffTeamIds: string[], championId?: string): PlayoffState {
  const series: PlayoffSeries[] = [];
  for (let i = 0; i < playoffTeamIds.length; i += 2) {
    series.push(makeSeries(playoffTeamIds[i], playoffTeamIds[i + 1] ?? playoffTeamIds[0]));
  }
  return {
    seasonYear: 2026,
    round: 4,
    seeds: {},
    series,
    championId: championId ?? null,
  };
}

const idsOf = (teams: Team[]) => teams.map((t) => t.id);

/** 30 teams in two 15-team conferences (T01..T15 East, T16..T30 West), wins rise with the number. */
function league30WithConferences(): Team[] {
  return Array.from({ length: 30 }, (_, i) => {
    const wins = 5 + i * 2;
    return makeTeam(`T${String(i + 1).padStart(2, '0')}`, {
      conference: i < 15 ? 'East' : 'West',
      wins,
      losses: 82 - wins,
    });
  });
}

/**
 * Finished postseason with a Play-In for league30WithConferences. Per conference:
 * 7 beats 8 (game A), 9 beats 10 (game B), the 8 seed beats the 10 seed in game C
 * (so the 7/8 loser makes the playoffs), seeds 1-8 play round 1.
 */
function playInPlayoffs(teams: Team[]): PlayoffState {
  const series: PlayoffSeries[] = [];
  const seeds: Record<string, number> = {};
  for (const conf of ['East', 'West'] as const) {
    // Worst to best in the conference, then seed order (1 = best).
    const ranked = teams.filter((t) => t.conference === conf);
    const bySeed = [...ranked].reverse();
    bySeed.slice(0, 10).forEach((t, i) => {
      seeds[t.id] = i + 1;
    });
    const s7 = bySeed[6];
    const s8 = bySeed[7];
    const s9 = bySeed[8];
    const s10 = bySeed[9];
    const pi = (suffix: string, hi: Team, lo: Team, hiNum: number, loNum: number, winner: Team, slot: number) => ({
      ...makeSeries(hi.id, lo.id),
      id: `${conf[0]}-PI-${suffix}`,
      round: 0 as const,
      conference: conf,
      slot,
      highSeedId: hi.id,
      lowSeedId: lo.id,
      highSeedNum: hiNum,
      lowSeedNum: loNum,
      winnerId: winner.id,
    });
    series.push(
      pi('A', s7, s8, 7, 8, s7, 0),
      pi('B', s9, s10, 9, 10, s9, 1),
      pi('C', s8, s9, 8, 9, s8, 2)
    );
    const r1Pairs: [number, number][] = [
      [0, 7],
      [3, 4],
      [2, 5],
      [1, 6],
    ];
    r1Pairs.forEach(([hi, lo], slot) => {
      series.push({
        ...makeSeries(bySeed[hi].id, bySeed[lo].id),
        id: `${conf[0]}-R1-${slot + 1}`,
        round: 1,
        conference: conf,
        slot,
        highSeedNum: hi + 1,
        lowSeedNum: lo + 1,
        winnerId: null,
      });
    });
  }
  return {
    seasonYear: 2026,
    round: 4,
    seeds,
    series,
    championId: 'T15',
  };
}

// ---------------------------------------------------------------------------
// Lottery draw count (the small-pool regression)
// ---------------------------------------------------------------------------

test('computeDraftOrder: lottery draws min(4, non-playoff teams) winners', () => {
  const teams = league30();
  const allIds = idsOf(teams);

  // Fewer than 4 non-playoff teams: every one of them is a lottery winner.
  for (const poolSize of [1, 2, 3, 4]) {
    const nonPlayoff = teams.slice(0, poolSize).sort(byWorst);
    const playoffs = playoffsFor(allIds.slice(poolSize));
    const { order, lottery } = withSeededRandom(SEED + poolSize, () =>
      computeDraftOrder(teams, playoffs)
    );

    assert.equal(lottery.length, poolSize, `pool of ${poolSize}`);
    assert.deepEqual(
      lottery.map((l) => l.pick),
      Array.from({ length: poolSize }, (_, i) => i + 1),
      `pool of ${poolSize} fills picks 1..${poolSize}`
    );
    const winnerIds = lottery.map((l) => l.teamId);
    assert.equal(new Set(winnerIds).size, poolSize, 'each team wins at most once');
    for (const id of winnerIds) assert.ok(nonPlayoff.some((t) => t.id === id));
    assert.deepEqual(
      order.filter((p) => p.round === 1).slice(0, poolSize).map((p) => p.teamId),
      winnerIds,
      'lottery winners own picks 1..poolSize in draw order'
    );
    const worstFirst = nonPlayoff.map((t) => t.id);
    for (const l of lottery) {
      assert.equal(l.seedBefore, worstFirst.indexOf(l.teamId) + 1, 'seedBefore is the record rank');
    }
  }

  // 10 non-playoff teams: 4 winners, then the 6 non-winners by record.
  const pool = teams.slice(0, 10);
  const playoffs = playoffsFor(allIds.slice(10));
  const { order, lottery } = withSeededRandom(SEED + 10, () =>
    computeDraftOrder(teams, playoffs)
  );
  assert.equal(lottery.length, 4);
  assert.deepEqual(
    lottery.map((l) => l.pick),
    [1, 2, 3, 4]
  );
  const winners = lottery.map((l) => l.teamId);
  assert.equal(new Set(winners).size, 4);
  for (const id of winners) assert.ok(pool.some((t) => t.id === id), `${id} missed the playoffs`);
  const r1 = order.filter((p) => p.round === 1);
  assert.deepEqual(
    r1.slice(0, 4).map((p) => p.teamId),
    winners,
    'lottery winners own picks 1-4'
  );
  const nonWinners = pool
    .filter((t) => !winners.includes(t.id))
    .sort(byWorst)
    .map((t) => t.id);
  assert.deepEqual(
    r1.slice(4, 10).map((p) => p.teamId),
    nonWinners,
    'non-winners pick 5-10 by inverse record'
  );
});

// ---------------------------------------------------------------------------
// Order rules
// ---------------------------------------------------------------------------

test('computeDraftOrder: non-playoff order, playoff exit order and round-2 inverse order', () => {
  const teams = league30();
  const poolSize = 6;
  const playoffs = playoffsFor(idsOf(teams).slice(poolSize), 'T30');
  const { order, lottery } = withSeededRandom(SEED, () => computeDraftOrder(teams, playoffs));

  assert.equal(order.length, 60);
  assert.deepEqual(
    order.map((p) => p.pick),
    Array.from({ length: 60 }, (_, i) => i + 1)
  );
  assert.ok(order.every((p) => p.playerId === null));
  const r1 = order.filter((p) => p.round === 1);
  const r2 = order.filter((p) => p.round === 2);
  assert.equal(r1.length, 30);
  assert.equal(r2.length, 30);
  // Every team owns one slot per round (no traded picks in this check).
  assert.equal(new Set(r1.map((p) => p.teamId)).size, 30);
  assert.equal(new Set(r2.map((p) => p.teamId)).size, 30);

  // Round 2: pure inverse standings / playoff exit order, no lottery jump.
  const expectedR2 = [
    ...teams.slice(0, poolSize).sort(byWorst),
    ...teams.slice(poolSize).sort(
      (a, b) =>
        (a.id === 'T30' ? 5 : 1) - (b.id === 'T30' ? 5 : 1) || byWorst(a, b)
    ),
  ].map((t) => t.id);
  assert.deepEqual(
    r2.map((p) => p.teamId),
    expectedR2,
    'round 2 is non-playoff by record, then playoff teams by exit (champion last)'
  );
  assert.deepEqual(
    r2.map((p) => p.originalTeamId),
    expectedR2
  );
  assert.equal(r2[r2.length - 1].teamId, 'T30', 'the champion picks last');

  // Round 1: lottery winners, then the remaining non-playoff teams by record, then playoff teams.
  const winners = lottery.map((l) => l.teamId);
  const nonWinners = teams
    .slice(0, poolSize)
    .filter((t) => !winners.includes(t.id))
    .sort(byWorst)
    .map((t) => t.id);
  assert.deepEqual(
    r1.map((p) => p.teamId),
    [...winners, ...nonWinners, ...expectedR2.slice(poolSize)]
  );
});

test('computeDraftOrder: equal records break ties by team id', () => {
  const teams = [
    makeTeam('ZZ', { wins: 10, losses: 72 }),
    makeTeam('AA', { wins: 10, losses: 72 }),
    makeTeam('MM', { wins: 10, losses: 72 }),
  ];
  const { order, lottery } = withSeededRandom(SEED, () => computeDraftOrder(teams, null));
  assert.equal(lottery.length, 3, 'with no playoffs every team is in the lottery pool');
  assert.deepEqual(
    order.filter((p) => p.round === 2).map((p) => p.teamId),
    ['AA', 'MM', 'ZZ']
  );
});

// ---------------------------------------------------------------------------
// Pick ownership
// ---------------------------------------------------------------------------

test('computeDraftOrder: futurePicks owner and original team are applied to both rounds', () => {
  const teams = league30();
  const picks = generateFutureDraftPicks(teams, 2026);

  // T01's 2027 first-round pick traded to T30; T02's 2027 second-round pick traded to T05.
  const traded: FutureDraftPick[] = picks.map((fp) => {
    if (fp.id === 'pick-2027-r1-T01') return { ...fp, ownerTeamId: 'T30' };
    if (fp.id === 'pick-2027-r2-T02') return { ...fp, ownerTeamId: 'T05' };
    return fp;
  });
  const tradedBefore = JSON.stringify(traded);

  // 4 non-playoff teams: T01 is always a lottery winner.
  const smallPool = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), traded, DRAFT_YEAR)
  );
  const t01WinnerSlot = smallPool.order.find(
    (p) => p.round === 1 && p.originalTeamId === 'T01'
  );
  assert.ok(t01WinnerSlot && t01WinnerSlot.pick <= 4);
  assert.equal(t01WinnerSlot.teamId, 'T30', 'the pick goes to its owner');
  const winEntry = smallPool.lottery.find((l) => l.teamId === 'T30');
  assert.ok(winEntry, 'the lottery result names the pick owner');
  assert.equal(winEntry.pick, t01WinnerSlot.pick);
  assert.equal(winEntry.seedBefore, 1, 'lottery odds stay with the original team record');

  // 10 non-playoff teams: T01 may or may not win the lottery; the owner is applied either way.
  const bigPool = withSeededRandom(SEED + 7, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(10)), traded, DRAFT_YEAR)
  );
  const t01Slot = bigPool.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.ok(t01Slot);
  assert.equal(t01Slot.teamId, 'T30');
  if (t01Slot.pick <= 4) {
    const entry = bigPool.lottery.find((l) => l.seedBefore === 1);
    assert.ok(entry);
    assert.equal(entry.teamId, 'T30');
    assert.equal(entry.pick, t01Slot.pick);
  } else {
    assert.equal(bigPool.lottery.find((l) => l.teamId === 'T30'), undefined);
    assert.equal(bigPool.lottery.find((l) => l.seedBefore === 1), undefined);
  }

  // Second round: T02's pick is now pick 32 (T01's is 31) and belongs to T05.
  const t02r2 = bigPool.order.find((p) => p.round === 2 && p.originalTeamId === 'T02');
  assert.ok(t02r2);
  assert.equal(t02r2.pick, 32);
  assert.equal(t02r2.teamId, 'T05');
  assert.equal(t02r2.originalTeamId, 'T02');

  // Untraded picks stay with their original team.
  for (const p of bigPool.order) {
    if (p.originalTeamId === 'T01' && p.round === 1) continue;
    if (p.originalTeamId === 'T02' && p.round === 2) continue;
    assert.equal(p.teamId, p.originalTeamId, `${p.round} ${p.originalTeamId}`);
  }

  // Picks from other draft years, and calls without a draft year, do not change owners.
  const nextYear = generateFutureDraftPicks(teams, DRAFT_YEAR).map((fp) =>
    fp.id === 'pick-2028-r1-T01' ? { ...fp, ownerTeamId: 'T30' } : fp
  );
  const otherYear = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(10)), nextYear, DRAFT_YEAR)
  );
  assert.equal(
    otherYear.order.find((p) => p.round === 1 && p.originalTeamId === 'T01')?.teamId,
    'T01'
  );
  const noYear = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(10)), traded)
  );
  assert.equal(
    noYear.order.find((p) => p.round === 1 && p.originalTeamId === 'T01')?.teamId,
    'T01'
  );

  // Inputs were not mutated.
  assert.equal(JSON.stringify(traded), tradedBefore);
});

test('computeDraftOrder: a multi-year top-N protection rolls with its terms, then falls back to an unprotected first', () => {
  const teams = league30(); // T01 worst, T30 best
  const picks = generateFutureDraftPicks(teams, 2026);
  // T01's 2027 first is owned by T30, top-4 protected through 2028, then unprotected.
  const withProtection: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'pick-2027-r1-T01'
      ? {
          ...fp,
          ownerTeamId: 'T30',
          protection: { topN: 4, throughYear: 2028, fallback: 'unprotected' },
        }
      : fp
  );
  const before = JSON.stringify(withProtection);
  // 4 non-playoff teams: T01 is always a lottery winner (slot 1-4 -> protected).
  const res = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), withProtection, DRAFT_YEAR)
  );
  const t01Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.ok(t01Slot && t01Slot.pick <= 4);
  assert.equal(t01Slot.teamId, 'T01', 'the protected pick stays with the original team');
  // The 2027 protection is used up on that pick.
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T01')?.protection, undefined);
  // T30 gets T01's 2028 first with the same protection (still through 2028).
  const rolled = res.futurePicks?.find((fp) => fp.id === 'pick-2028-r1-T01');
  assert.equal(rolled?.ownerTeamId, 'T30');
  assert.deepEqual(rolled?.protection, {
    topN: 4,
    throughYear: 2028,
    fallback: 'unprotected',
  });
  // Unrelated picks are not involved.
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2028-r1-T30')?.ownerTeamId, 'T30');
  // The lottery result names the team that picks, not the owner of the protected pick.
  assert.equal(res.lottery.find((l) => l.seedBefore === 1)?.teamId, 'T01');
  assert.ok((res.notes ?? []).some((n) => /protected/i.test(n)), 'rollover note recorded');
  assert.equal(JSON.stringify(withProtection), before, 'input picks are not mutated');

  // 2028 draft: T01 is still the worst team, so the protection holds once
  // more. This is the final protected year, so T30 gets T01's 2029 first with
  // no protection instead.
  const res2 = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), res.futurePicks, 2028)
  );
  const t01Slot2028 = res2.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.ok(t01Slot2028 && t01Slot2028.pick <= 4);
  assert.equal(t01Slot2028.teamId, 'T01');
  const finalPick = res2.futurePicks?.find((fp) => fp.id === 'pick-2029-r1-T01');
  assert.equal(finalPick?.ownerTeamId, 'T30');
  assert.equal(finalPick?.protection, undefined);
  assert.equal(res2.futurePicks?.find((fp) => fp.id === 'pick-2029-r1-T30')?.ownerTeamId, 'T30');
});

test('computeDraftOrder: lottery protection holds for non-playoff slots and falls back to a second-round pick; playoff picks convey', () => {
  const teams = league30(); // T01 worst, T30 best
  const picks = generateFutureDraftPicks(teams, 2026);
  const withProtection: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'pick-2027-r1-T01'
      ? {
          ...fp,
          ownerTeamId: 'T30',
          protection: { lottery: true, throughYear: 2027, fallback: 'second' },
        }
      : fp.id === 'pick-2027-r1-T30'
        ? {
            ...fp,
            ownerTeamId: 'T01',
            protection: { lottery: true, throughYear: 2027, fallback: 'unprotected' },
          }
        : fp
  );
  const before = JSON.stringify(withProtection);
  // 20 non-playoff teams, 10 playoff teams: T01 (worst) is inside the lottery,
  // T30 (best) picks last and is outside it.
  const res = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(10)), withProtection, DRAFT_YEAR)
  );
  const t01Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.ok(t01Slot && t01Slot.pick <= 20);
  assert.equal(t01Slot.teamId, 'T01', 'a lottery-protected pick stays with the original team');
  // Final protected year with a second-round fallback: T30 gets T01's 2028 2nd.
  const fallback = res.futurePicks?.find((fp) => fp.id === 'pick-2028-r2-T01');
  assert.equal(fallback?.ownerTeamId, 'T30');
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2028-r1-T01')?.ownerTeamId, 'T01');
  // T30's protected pick lands outside the lottery, so it conveys to T01 and
  // the protection is cleared; T30's 2028 first is not involved.
  const t30Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T30');
  assert.ok(t30Slot && t30Slot.pick > 20);
  assert.equal(t30Slot.teamId, 'T01');
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T30')?.protection, undefined);
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2028-r1-T30')?.ownerTeamId, 'T30');
  assert.equal(JSON.stringify(withProtection), before, 'input picks are not mutated');
});

test('computeDraftOrder: the holder exercises a pick swap when the granted pick is better', () => {
  const teams = league30(); // T01 worst, T30 best
  const picks = generateFutureDraftPicks(teams, 2026);
  // T01 gives T30 swap rights on T01's 2027 first (T01 keeps the pick).
  const withSwap: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'pick-2027-r1-T01'
      ? { ...fp, swap: { holderTeamId: 'T30' } }
      : fp
  );
  const before = JSON.stringify(withSwap);
  const res = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), withSwap, DRAFT_YEAR)
  );
  const t01Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  const t30Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T30');
  assert.ok(t01Slot && t30Slot);
  assert.ok(t01Slot.pick < t30Slot.pick, 'T01 projects to the better pick');
  assert.equal(t01Slot.teamId, 'T30', 'T30 exercises the swap and takes T01\'s early pick');
  assert.equal(t30Slot.teamId, 'T01', 'T01 gets T30\'s late pick in the swap');
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T01')?.swap, undefined);
  // The future picks swap owners too, so pick trades match the swapped order.
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T01')?.ownerTeamId, 'T30');
  assert.equal(res.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T30')?.ownerTeamId, 'T01');
  assert.ok((res.notes ?? []).some((n) => /exercises the 2027 pick swap/i.test(n)));
  assert.equal(JSON.stringify(withSwap), before, 'input picks are not mutated');

  // A good team's pick swap given to the worst team is not exercised.
  const reverseSwap: FutureDraftPick[] = picks.map((fp) =>
    fp.id === 'pick-2027-r1-T30'
      ? { ...fp, swap: { holderTeamId: 'T01' } }
      : fp
  );
  const res2 = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), reverseSwap, DRAFT_YEAR)
  );
  const t30Slot2 = res2.order.find((p) => p.round === 1 && p.originalTeamId === 'T30');
  const t01Slot2 = res2.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.equal(t30Slot2?.teamId, 'T30');
  assert.equal(t01Slot2?.teamId, 'T01');
  assert.equal(res2.futurePicks?.find((fp) => fp.id === 'pick-2027-r1-T30')?.swap, undefined);
  assert.ok(!(res2.notes ?? []).some((n) => /pick swap/i.test(n)));
});

test('getTradeableDraftPicks and syncDraftOrderWithPicks follow the offseason phase', () => {
  const teams = league30();
  const picks = generateFutureDraftPicks(teams, 2026);
  const base = makeSnapshotShell(teams, [], {
    futurePicks: picks,
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  // Before the draft: every pick is tradeable.
  assert.equal(getTradeableDraftPicks(base).length, picks.length);
  assert.equal(
    getTradeableDraftPicks({ ...base, offseason: { ...base.offseason!, phase: 'lottery' } }).length,
    picks.length
  );
  // During the draft and in free agency, that draft's picks are spent and hidden.
  for (const phase of ['draft', 'freeAgency'] as const) {
    const snap: LeagueSnapshot = { ...base, offseason: { ...base.offseason!, phase } };
    const tradeable = getTradeableDraftPicks(snap);
    assert.equal(tradeable.length, picks.length - 60);
    assert.ok(tradeable.every((fp) => fp.seasonYear > DRAFT_YEAR));
  }

  // Lottery period: trading a pick moves its draft slot and lottery line.
  const drawn = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), picks, DRAFT_YEAR)
  );
  const lotterySnap: LeagueSnapshot = {
    ...base,
    futurePicks: drawn.futurePicks ?? picks,
    lotteryHistory: drawn.lotteryHistory,
    offseason: {
      ...base.offseason!,
      phase: 'lottery',
      draftOrder: drawn.order,
      lottery: drawn.lottery,
    },
  };
  const pick = (lotterySnap.futurePicks ?? []).find(
    (fp) => fp.seasonYear === DRAFT_YEAR && fp.round === 1 && fp.originalTeamId === 'T01'
  );
  assert.ok(pick);
  // Once the lottery sets the order, the pick shows its overall slot and no new
  // protections or swap rights can be added to picks in that draft.
  const market = draftPickMarket(lotterySnap);
  // Every pick in the draft maps to one unique overall slot 1..60, and each
  // number matches the slot with that pick number in the drawn order.
  const marketPicks = (lotterySnap.futurePicks ?? []).filter((fp) => fp.seasonYear === DRAFT_YEAR);
  const numbers = marketPicks.map((fp) => draftPickNumberFor(fp, market));
  assert.equal(numbers.filter((n) => n !== null).length, marketPicks.length);
  assert.equal(new Set(numbers).size, marketPicks.length);
  assert.deepEqual(
    [...numbers].sort((a, b) => (a ?? 0) - (b ?? 0)),
    drawn.order.map((_, i) => i + 1)
  );
  for (const fp of marketPicks) {
    const n = draftPickNumberFor(fp, market);
    assert.ok(n !== null);
    const slot = drawn.order.find((s) => s.pick === n);
    assert.equal(slot?.originalTeamId, fp.originalTeamId);
    assert.equal(slot?.round, fp.round);
  }
  assert.match(
    draftPickAssetError(lotterySnap, [pick.id], {
      [pick.id]: { topN: 4, throughYear: DRAFT_YEAR, fallback: 'unprotected' },
    }) ?? '',
    /Protections and swap rights/
  );
  const moved: LeagueSnapshot = {
    ...lotterySnap,
    futurePicks: (lotterySnap.futurePicks ?? []).map((fp) =>
      fp.id === pick.id ? { ...fp, ownerTeamId: 'T30' } : fp
    ),
  };
  const synced = syncDraftOrderWithPicks(moved);
  const slot = synced.offseason?.draftOrder.find(
    (p) => p.round === 1 && p.originalTeamId === 'T01'
  );
  assert.equal(slot?.teamId, 'T30');
  const drawnSlot = drawn.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  assert.ok(drawnSlot && drawnSlot.pick <= 4, 'the worst team is in the lottery');
  assert.equal(synced.offseason?.lottery.find((l) => l.pick === drawnSlot.pick)?.teamId, 'T30');
  assert.ok((synced.offseason?.lottery ?? []).every((l) => l.teamId !== 'T01'));
  // During the draft, a trade still moves an unpicked slot and the lottery line.
  const inDraft: LeagueSnapshot = {
    ...moved,
    offseason: { ...moved.offseason!, phase: 'draft' },
  };
  const syncedDraft = syncDraftOrderWithPicks(inDraft);
  const draftSlot = syncedDraft.offseason?.draftOrder.find(
    (p) => p.round === 1 && p.originalTeamId === 'T01'
  );
  assert.equal(draftSlot?.teamId, 'T30');
  assert.equal(
    syncedDraft.offseason?.lottery.find((l) => l.pick === drawnSlot.pick)?.teamId,
    'T30'
  );

  // Draft day: only picks whose slot has not been used are tradeable, and
  // trading one moves that unpicked slot without changing a pick already made.
  const pickedSlot = drawn.order.find(
    (p) => p.round === 1 && p.originalTeamId === 'T01'
  );
  assert.ok(pickedSlot);
  const draftDayOrder = drawn.order.map((slot) =>
    slot.pick === pickedSlot.pick ? { ...slot, teamId: 'T01', playerId: 'used-pick' } : { ...slot }
  );
  const draftDay: LeagueSnapshot = {
    ...lotterySnap,
    offseason: { ...lotterySnap.offseason!, phase: 'draft', draftOrder: draftDayOrder },
  };
  const draftDayPicks = getTradeableDraftPicks(draftDay);
  assert.ok(!draftDayPicks.some((fp) => fp.id === pick.id), 'a used pick cannot be traded');
  const secondRound = (draftDay.futurePicks ?? []).find(
    (fp) => fp.seasonYear === DRAFT_YEAR && fp.round === 2 && fp.originalTeamId === 'T01'
  );
  assert.ok(secondRound, 'an unpicked second-round pick is available');
  assert.ok(draftDayPicks.some((fp) => fp.id === secondRound.id));
  assert.match(
    draftPickAssetError(draftDay, [pick.id]) ?? '',
    /no longer available/
  );
  assert.equal(draftPickAssetError(draftDay, [secondRound.id]), null);
  assert.match(
    draftPickAssetError(draftDay, [secondRound.id], {
      [secondRound.id]: { topN: 4, throughYear: DRAFT_YEAR, fallback: 'unprotected' },
    }) ?? '',
    /Protections and swap rights/
  );
  const movedDraftDay: LeagueSnapshot = {
    ...draftDay,
    futurePicks: (draftDay.futurePicks ?? []).map((fp) => {
      if (fp.id === secondRound.id) return { ...fp, ownerTeamId: 'T30' };
      if (fp.id === pick.id) return { ...fp, ownerTeamId: 'T30' };
      return fp;
    }),
  };
  const syncedDay = syncDraftOrderWithPicks(movedDraftDay);
  const movedRound2 = syncedDay.offseason?.draftOrder.find(
    (p) => p.round === 2 && p.originalTeamId === 'T01'
  );
  assert.equal(movedRound2?.teamId, 'T30');
  const usedSlot = syncedDay.offseason?.draftOrder.find((p) => p.pick === pickedSlot.pick);
  assert.equal(usedSlot?.teamId, 'T01', 'a used pick stays with the team that made it');
  assert.equal(usedSlot?.playerId, 'used-pick');
});

test('syncDraftOrderWithPicks resolves protections and swaps created during the lottery', () => {
  const teams = league30();
  const picks = generateFutureDraftPicks(teams, 2026);
  const base = makeSnapshotShell(teams, [], {
    futurePicks: picks,
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  const drawn = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), picks, DRAFT_YEAR)
  );
  const lotterySnap: LeagueSnapshot = {
    ...base,
    futurePicks: drawn.futurePicks ?? picks,
    lotteryHistory: drawn.lotteryHistory,
    offseason: {
      ...base.offseason!,
      phase: 'lottery',
      draftOrder: drawn.order,
      lottery: drawn.lottery,
    },
  };
  const slotOf = (snap: LeagueSnapshot, teamId: string) =>
    snap.offseason?.draftOrder.find(
      (p) => (p.round ?? 1) === 1 && p.originalTeamId === teamId
    );
  const t01Slot = slotOf(lotterySnap, 'T01');
  const t30Slot = slotOf(lotterySnap, 'T30');
  assert.ok(t01Slot && t30Slot, 'both first-round slots exist');
  assert.ok(t01Slot.pick <= 4, 'T01 is a lottery team');
  assert.ok(t30Slot.pick > t01Slot.pick, 'T30 picks after T01');

  const movePick = (
    snap: LeagueSnapshot,
    patch: Partial<FutureDraftPick>
  ): LeagueSnapshot => ({
    ...snap,
    futurePicks: (snap.futurePicks ?? []).map((fp) =>
      fp.seasonYear === DRAFT_YEAR && fp.round === 1 && fp.originalTeamId === 'T01'
        ? { ...fp, ...patch }
        : fp
    ),
  });

  // 1. Top-4 protected first traded to T30 after the draw: the lottery slot
  //    stays with T01 and T30 gets T01's next-year first with the protection.
  const protectedSnap = movePick(lotterySnap, {
    ownerTeamId: 'T30',
    protection: { topN: 4, throughYear: DRAFT_YEAR + 1, fallback: 'second' },
  });
  const syncedProt = syncDraftOrderWithPicks(protectedSnap);
  assert.equal(slotOf(syncedProt, 'T01')?.teamId, 'T01');
  const ownPick = (syncedProt.futurePicks ?? []).find(
    (fp) => fp.seasonYear === DRAFT_YEAR && fp.round === 1 && fp.originalTeamId === 'T01'
  );
  assert.equal(ownPick?.ownerTeamId, 'T01');
  assert.equal(ownPick?.protection, undefined);
  const rollover = (syncedProt.futurePicks ?? []).find(
    (fp) => fp.seasonYear === DRAFT_YEAR + 1 && fp.round === 1 && fp.originalTeamId === 'T01'
  );
  assert.equal(rollover?.ownerTeamId, 'T30');
  assert.equal(rollover?.protection?.topN, 4);
  assert.equal(rollover?.protection?.throughYear, DRAFT_YEAR + 1);

  // 2. A top-1 protection on a non-#1 lottery slot does not hold: the slot
  //    conveys to T30 and the protection is cleared.
  const lotteryOther = drawn.order.find(
    (p) =>
      (p.round ?? 1) === 1 &&
      p.originalTeamId !== 'T01' &&
      p.originalTeamId !== 'T30' &&
      (p.originalTeamId ?? '') >= 'T01' &&
      (p.originalTeamId ?? '') <= 'T04' &&
      p.pick > 1
  );
  const otherId = lotteryOther?.originalTeamId;
  assert.ok(lotteryOther && otherId, 'another lottery team picks after #1');
  const conveySnap: LeagueSnapshot = {
    ...lotterySnap,
    futurePicks: (lotterySnap.futurePicks ?? []).map((fp) =>
      fp.seasonYear === DRAFT_YEAR &&
      fp.round === 1 &&
      fp.originalTeamId === otherId
        ? {
            ...fp,
            ownerTeamId: 'T30',
            protection: { topN: 1, throughYear: DRAFT_YEAR, fallback: 'unprotected' as const },
          }
        : fp
    ),
  };
  const syncedConv = syncDraftOrderWithPicks(conveySnap);
  assert.equal(slotOf(syncedConv, otherId)?.teamId, 'T30');
  const conveyed = (syncedConv.futurePicks ?? []).find(
    (fp) =>
      fp.seasonYear === DRAFT_YEAR &&
      fp.round === 1 &&
      fp.originalTeamId === otherId
  );
  assert.equal(conveyed?.protection, undefined);

  // 3. A swap granted to T30 on T01's better first-round slot is exercised
  //    against the fixed slot order.
  const swapSnap = movePick(lotterySnap, {
    ownerTeamId: 'T01',
    swap: { holderTeamId: 'T30' },
  });
  const syncedSwap = syncDraftOrderWithPicks(swapSnap);
  assert.equal(slotOf(syncedSwap, 'T01')?.teamId, 'T30');
  assert.equal(slotOf(syncedSwap, 'T30')?.teamId, 'T01');
  const swapped = (syncedSwap.futurePicks ?? []).find(
    (fp) => fp.seasonYear === DRAFT_YEAR && fp.round === 1 && fp.originalTeamId === 'T01'
  );
  assert.equal(swapped?.ownerTeamId, 'T30');
  assert.equal(swapped?.swap, undefined);
});

// ---------------------------------------------------------------------------
// 3-2-1 lottery (2027 draft onward, with a Play-In)
// ---------------------------------------------------------------------------

test('computeDraftOrder: 3-2-1 lottery draws all 16 lottery picks and orders the rest by record', () => {
  const teams = league30WithConferences();
  const playoffs = playInPlayoffs(teams);
  const { order, lottery, lotteryHistory } = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffs, undefined, 2027)
  );

  assert.equal(order.length, 60);
  assert.equal(lottery.length, 16, 'all 16 lottery picks are drawn');
  assert.deepEqual(
    lottery.map((l) => l.pick),
    Array.from({ length: 16 }, (_, i) => i + 1)
  );
  const r1 = order.filter((p) => p.round === 1);
  const r2 = order.filter((p) => p.round === 2);
  const lotteryIds = lottery.map((l) => l.teamId);
  assert.equal(new Set(lotteryIds).size, 16);
  // Pool: the 10 non-Play-In teams (T01-T05, T16-T20), the four 9/10 Play-In
  // seeds (T06, T07, T21, T22) and the two 7/8 Play-In losers (T08, T23 — they
  // stay in the lottery even though they win game C and make the playoffs).
  const expectedPool = [
    ...Array.from({ length: 8 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 8 }, (_, i) => `T${String(i + 16).padStart(2, '0')}`),
  ].sort();
  assert.deepEqual([...lotteryIds].sort(), expectedPool);
  // Picks 1-16 are the draw; 17-30 the 14 non-lottery teams by record (worst first).
  assert.deepEqual(r1.slice(0, 16).map((p) => p.teamId), lotteryIds);
  const nonLottery = [
    'T09',
    'T10',
    'T11',
    'T12',
    'T13',
    'T14',
    'T15',
    'T24',
    'T25',
    'T26',
    'T27',
    'T28',
    'T29',
    'T30',
  ];
  assert.deepEqual(r1.slice(16).map((p) => p.teamId), nonLottery);
  // Second round: picks 31-46 reverse the first-round lottery order; 47-60 the
  // non-lottery teams by record.
  assert.deepEqual(
    r2.slice(0, 16).map((p) => p.originalTeamId),
    [...lotteryIds].reverse()
  );
  assert.deepEqual(r2.slice(16).map((p) => p.originalTeamId), nonLottery);
  // seedBefore is the record rank among the 16 lottery teams (1 = worst).
  assert.equal(lottery.find((l) => l.teamId === 'T01')?.seedBefore, 1);
  assert.equal(lottery.find((l) => l.teamId === 'T16')?.seedBefore, 9);
  assert.equal(lottery.find((l) => l.teamId === 'T23')?.seedBefore, 16);
  // The draw history records the own-pick slot of each original team.
  assert.equal(lotteryHistory?.length, 1);
  assert.equal(lotteryHistory?.[0].draftYear, 2027);
  assert.equal(lotteryHistory?.[0].slots.length, 16);
  assert.deepEqual(
    lotteryHistory?.[0].slots.map((s) => s.pick),
    Array.from({ length: 16 }, (_, i) => i + 1)
  );
  assert.deepEqual(
    lotteryHistory?.[0].slots.map((s) => s.teamId),
    r1.slice(0, 16).map((p) => p.originalTeamId)
  );
});

test('computeDraftOrder: 3-2-1 pick floors and consecutive high-pick restrictions', () => {
  const teams = league30WithConferences();
  const playoffs = playInPlayoffs(teams);

  // Draft-relegated teams (the three worst records) never pick lower than #12.
  for (let i = 0; i < 40; i++) {
    const { order } = withSeededRandom(SEED + i, () =>
      computeDraftOrder(teams, playoffs, undefined, 2027)
    );
    for (const id of ['T01', 'T02', 'T03']) {
      const slot = order.find((p) => p.round === 1 && p.originalTeamId === id);
      assert.ok(slot && slot.pick <= 12, `seed ${i}: ${id} pick ${slot?.pick}`);
    }
  }

  // No own pick can be #1 in two consecutive drafts.
  const history1 = [{ draftYear: 2027, slots: [{ teamId: 'T01', pick: 1 }] }];
  for (let i = 0; i < 40; i++) {
    const { order } = withSeededRandom(SEED + i, () =>
      computeDraftOrder(teams, playoffs, undefined, 2028, history1)
    );
    const slot = order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
    assert.notEqual(slot?.pick, 1, `seed ${i}: T01 cannot pick #1 again`);
  }

  // No own pick can be a top-five pick in three consecutive drafts.
  const history2 = [
    { draftYear: 2027, slots: [{ teamId: 'T02', pick: 3 }] },
    { draftYear: 2028, slots: [{ teamId: 'T02', pick: 5 }] },
  ];
  for (let i = 0; i < 40; i++) {
    const { order } = withSeededRandom(SEED + i, () =>
      computeDraftOrder(teams, playoffs, undefined, 2029, history2)
    );
    const slot = order.find((p) => p.round === 1 && p.originalTeamId === 'T02');
    assert.ok(slot && slot.pick > 5, `seed ${i}: T02 pick ${slot?.pick} must be outside the top five`);
  }

  // One top-five year in the last two drafts does not restrict a team.
  const history3 = [{ draftYear: 2028, slots: [{ teamId: 'T03', pick: 2 }] }];
  let sawTopFive = false;
  for (let i = 0; i < 200 && !sawTopFive; i++) {
    const { order } = withSeededRandom(SEED + i, () =>
      computeDraftOrder(teams, playoffs, undefined, 2029, history3)
    );
    const slot = order.find((p) => p.round === 1 && p.originalTeamId === 'T03');
    if (slot && slot.pick <= 5) sawTopFive = true;
  }
  assert.ok(sawTopFive, 'T03 is not restricted after a single top-five pick');

  // History keeps only the last two draws.
  const older = [
    { draftYear: 2026, slots: [{ teamId: 'T01', pick: 1 }] },
    { draftYear: 2027, slots: [{ teamId: 'T01', pick: 1 }] },
  ];
  const res = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffs, undefined, 2028, older)
  );
  assert.deepEqual(
    res.lotteryHistory?.map((h) => h.draftYear),
    [2027, 2028]
  );
});

test('computeDraftOrder: same seed gives the same order and the input is not mutated', () => {
  const teams = league30();
  const teamsBefore = JSON.stringify(teams);
  const playoffs = playoffsFor(idsOf(teams).slice(10), 'T30');
  const a = withSeededRandom(SEED, () => computeDraftOrder(teams, playoffs));
  const b = withSeededRandom(SEED, () => computeDraftOrder(teams, playoffs));
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(teams), teamsBefore);
});

// ---------------------------------------------------------------------------
// Future picks
// ---------------------------------------------------------------------------

test('generateFutureDraftPicks: 7 years x 2 rounds per team with stable ids', () => {
  const teams = league30();
  const picks = generateFutureDraftPicks(teams, 2026);
  assert.equal(FUTURE_DRAFT_YEARS, 7);
  assert.equal(picks.length, 30 * 2 * FUTURE_DRAFT_YEARS);
  assert.deepEqual(
    [...new Set(picks.map((p) => p.seasonYear))].sort((a, b) => a - b),
    [2027, 2028, 2029, 2030, 2031, 2032, 2033]
  );
  for (const p of picks) {
    assert.equal(p.id, `pick-${p.seasonYear}-r${p.round}-${p.originalTeamId}`);
    assert.equal(p.ownerTeamId, p.originalTeamId);
    assert.ok(p.round === 1 || p.round === 2);
  }
  assert.equal(new Set(picks.map((p) => p.id)).size, picks.length);
  for (const t of teams) {
    assert.equal(picks.filter((p) => p.originalTeamId === t.id).length, 14);
  }
});

test('ensureFutureDraftPicks: adds missing picks, keeps ownership and drops expired years', () => {
  const teams = league30();
  const sortPicks = (a: FutureDraftPick, b: FutureDraftPick) =>
    a.seasonYear - b.seasonYear ||
    a.round - b.round ||
    a.originalTeamId.localeCompare(b.originalTeamId);

  // Existing set: one traded pick, one missing pick, one expired pick.
  const existing: FutureDraftPick[] = generateFutureDraftPicks(teams, 2026)
    .filter((p) => p.id !== 'pick-2029-r1-T30')
    .map((p) => (p.id === 'pick-2027-r1-T01' ? { ...p, ownerTeamId: 'T20' } : p));
  existing.push({
    id: 'pick-2026-r1-T01',
    seasonYear: 2026,
    round: 1,
    originalTeamId: 'T01',
    ownerTeamId: 'T01',
  });
  const existingBefore = JSON.stringify(existing);

  const ensured = ensureFutureDraftPicks(existing, teams, 2026);
  assert.equal(ensured.length, 30 * 2 * FUTURE_DRAFT_YEARS);
  assert.equal(
    ensured.find((p) => p.id === 'pick-2027-r1-T01')?.ownerTeamId,
    'T20',
    'custom ownership is preserved'
  );
  assert.equal(
    ensured.find((p) => p.id === 'pick-2029-r1-T30')?.ownerTeamId,
    'T30',
    'missing pick is restored'
  );
  assert.ok(!ensured.some((p) => p.seasonYear <= 2026), 'expired picks are dropped');
  assert.deepEqual([...ensured].sort(sortPicks), ensured, 'sorted by year, round, original team');

  // A new team gets its full set of picks added.
  const expanded = ensureFutureDraftPicks(existing, [...teams, makeTeam('T31')], 2026);
  assert.equal(expanded.length, 31 * 2 * FUTURE_DRAFT_YEARS);
  assert.equal(expanded.filter((p) => p.originalTeamId === 'T31').length, 14);

  // No existing picks behaves like a clean generated set (sorted).
  const clean = [...generateFutureDraftPicks(teams, 2026)].sort(sortPicks);
  assert.deepEqual(ensureFutureDraftPicks(undefined, teams, 2026), clean);
  assert.equal(JSON.stringify(existing), existingBefore);
});

// ---------------------------------------------------------------------------
// Rookie scale and draft class
// ---------------------------------------------------------------------------

test('rookieSalary and rookieContractYears: tier boundaries at picks 1, 14, 15, 30, 31', () => {
  assert.equal(rookieSalary(1), 12_500_000);
  assert.equal(rookieSalary(14), 4_600_000);
  assert.equal(rookieSalary(15), 4_300_000);
  assert.equal(rookieSalary(30), 2_500_000);
  assert.equal(rookieSalary(31), 1_000_000);
  assert.equal(rookieSalary(60), 1_000_000);

  // Never rises with pick number, and every value is rounded to $100K.
  for (let pick = 2; pick <= 60; pick++) {
    assert.ok(rookieSalary(pick) <= rookieSalary(pick - 1), `pick ${pick}`);
    assert.equal(rookieSalary(pick) % 100_000, 0, `pick ${pick} rounded`);
  }
  for (let pick = 1; pick <= 30; pick++) assert.equal(rookieContractYears(pick), 4);
  for (let pick = 31; pick <= 60; pick++) assert.equal(rookieContractYears(pick), 2);
});

test('draftClassSizeFor and generateDraftClass: sizes, ids and unique names', () => {
  assert.equal(draftClassSizeFor(30), 100);
  assert.equal(draftClassSizeFor(18), 60);
  assert.equal(draftClassSizeFor(3), 10, 'minimum class size');

  const cls = withSeededRandom(SEED, () => generateDraftClass(2027, 30));
  assert.equal(cls.length, 30);
  const ids = cls.map((p) => p.id);
  assert.equal(new Set(ids).size, 30);
  ids.forEach((id, i) => assert.equal(id, `r-2027-${String(i + 1).padStart(2, '0')}`));
  const names = cls.map((p) => `${p.firstName} ${p.lastName}`);
  assert.equal(new Set(names).size, 30, 'all prospect names are unique');
  for (const p of cls) {
    assert.equal(p.teamId, null);
    assert.equal(p.contract.annualSalary, 0);
    assert.equal(p.contract.yearsRemaining, 0);
    assert.ok(p.age >= 19 && p.age <= 22, `age ${p.age}`);
    assert.ok(p.ratings.overall >= 45 && p.ratings.overall <= 95, `overall ${p.ratings.overall}`);
    assert.ok(p.ratings.potential >= p.ratings.overall && p.ratings.potential <= 99);
  }

  // Default class size.
  const big = withSeededRandom(SEED, () => generateDraftClass(2027));
  assert.equal(big.length, 100);
});

test('generational prospects: about one draft class in ten has a 19-20 year old at 87+ with a 97+ ceiling', () => {
  assert.ok(
    GENERATIONAL_PROSPECT_CHANCE > 0.05 && GENERATIONAL_PROSPECT_CHANCE < 0.12,
    `chance ${GENERATIONAL_PROSPECT_CHANCE}`
  );

  // A forced generational prospect always enters at 19-20 with 87+ overall, a
  // 97+ ceiling and a body that can carry a franchise.
  withSeededRandom(SEED, () => {
    for (let i = 0; i < 40; i += 1) {
      const p = createRookiePlayer(`gen-${i}`, 70, undefined, true);
      assert.ok(p.age === 19 || p.age === 20, `age ${p.age}`);
      assert.ok(p.ratings.overall >= 87 && p.ratings.overall <= 94, `overall ${p.ratings.overall}`);
      assert.ok(p.ratings.potential >= 97 && p.ratings.potential <= 99, `potential ${p.ratings.potential}`);
    }
  });

  // Natural draft classes: roughly one class in ten has a 19-20 year old at 87+.
  let generationalClasses = 0;
  let youngStars = 0;
  withSeededRandom(SEED, () => {
    for (let c = 0; c < 200; c += 1) {
      const cls = generateDraftClass(DRAFT_YEAR + c, 60);
      const stars = cls.filter((p) => p.age <= 20 && p.ratings.overall >= 87);
      if (stars.length > 0) generationalClasses += 1;
      youngStars += stars.length;
    }
  });
  assert.ok(
    generationalClasses >= 10 && generationalClasses <= 35,
    `${generationalClasses} generational classes in 200 drafts`
  );
  assert.ok(youngStars >= generationalClasses, 'every generational class has a 19-20 year old star');
});

test('computeDraftOrder: a swap is skipped when the holder no longer owns its own first', () => {
  const teams = league30(); // T01 worst, T30 best
  const picks = generateFutureDraftPicks(teams, 2026);
  // T01 gave T30 swap rights on T01's 2027 first, then T30 traded its own 2027
  // first to T29 (an old save could hold this state).
  const stale: FutureDraftPick[] = picks.map((fp) => {
    if (fp.id === 'pick-2027-r1-T01') return { ...fp, swap: { holderTeamId: 'T30' } };
    if (fp.id === 'pick-2027-r1-T30') return { ...fp, ownerTeamId: 'T29' };
    return fp;
  });
  const res = withSeededRandom(SEED, () =>
    computeDraftOrder(teams, playoffsFor(idsOf(teams).slice(4)), stale, DRAFT_YEAR)
  );
  const t01Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  const t30Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T30');
  assert.equal(t01Slot?.teamId, 'T01', 'the granted pick is not handed to a team that lost its own pick');
  assert.equal(t30Slot?.teamId, 'T29');
  assert.ok(!(res.notes ?? []).some((n) => /pick swap/i.test(n)));
});

test('computeDraftOrder: a swap chain cannot move a slot that an earlier swap already moved', () => {
  const teams = league30(); // T01 worst ... T30 best
  const picks = generateFutureDraftPicks(teams, 2026);
  // Old/bad save state: T01 granted T02 a swap on T01's 2027 first, and T02
  // (while holding that swap) granted T03 a swap on T02's own 2027 first.
  const chained: FutureDraftPick[] = picks.map((fp) => {
    if (fp.id === 'pick-2027-r1-T01') return { ...fp, swap: { holderTeamId: 'T02' } };
    if (fp.id === 'pick-2027-r1-T02') return { ...fp, swap: { holderTeamId: 'T03' } };
    return fp;
  });
  // Ensure T01's pick is processed before T02's.
  const ordered = [
    ...chained.filter((fp) => fp.id === 'pick-2027-r1-T01'),
    ...chained.filter((fp) => fp.id !== 'pick-2027-r1-T01'),
  ];
  const playoffTeams = playoffsFor(idsOf(teams).slice(2)); // only T01 and T02 miss the playoffs
  let res: ReturnType<typeof computeDraftOrder> | undefined;
  for (let salt = 0; salt < 60; salt++) {
    const trial = withSeededRandom(SEED + salt, () =>
      computeDraftOrder(teams, playoffTeams, ordered, DRAFT_YEAR)
    );
    const t01 = trial.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
    const t02 = trial.order.find((p) => p.round === 1 && p.originalTeamId === 'T02');
    if (t01 && t02 && t01.pick < t02.pick) {
      res = trial;
      break;
    }
  }
  assert.ok(res, 'found a lottery seed where the first swap executes');
  const t01Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T01');
  const t02Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T02');
  const t03Slot = res.order.find((p) => p.round === 1 && p.originalTeamId === 'T03');
  // Swap 1 ran: T02 took T01's better slot and T01 got T02's slot.
  assert.equal(t01Slot?.teamId, 'T02');
  assert.equal(t02Slot?.teamId, 'T01');
  // Swap 2 must be skipped: T02 no longer owns the granted slot, so T03 stays put.
  assert.equal(t03Slot?.teamId, 'T03');
  assert.ok(!(res.notes ?? []).some((n) => /T03 exercises/i.test(n)));
});
