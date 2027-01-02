import { scoutedRatings } from './prospectScouting';
import {
  createRookiePlayer,
  gaussianRandom,
  rookieContractYears,
  rookieSalary,
} from './generateLeague';
import { ActionResult, buildContract, getTeamDirection } from './gmActions';
import { addRotationMinutes } from './rotation';
import { schemeFitForPlayer } from './teamStyle';
import {
  DraftPick,
  DraftPickMarket,
  FranchiseDirection,
  FutureDraftPick,
  LeagueSnapshot,
  LotteryHistoryEntry,
  LotteryResult,
  OffseasonState,
  PickProtection,
  Player,
  PlayoffState,
  Team,
  TeamStrategy,
} from './types';

// Rookie scale lives with the league generator (initial contracts reuse it);
// re-exported here so draft callers keep importing from the draft module.
export { rookieContractYears, rookieSalary };

/** Draft class size for a 30-team league (kept for callers that use the default). */
export const DRAFT_CLASS_SIZE = 100;
export const FUTURE_DRAFT_YEARS = 7;

/**
 * Prospects per team in a draft class; the class scales with league size
 * (30 teams → 100 prospects). The draft itself stays two rounds (60 picks), so
 * the rest become undrafted free agents.
 */
const DRAFT_PROSPECTS_PER_TEAM = 100 / 30;
const MIN_DRAFT_CLASS_SIZE = 10;

/** Draft class size for a league with `teamCount` teams. */
export function draftClassSizeFor(teamCount: number): number {
  return Math.max(MIN_DRAFT_CLASS_SIZE, Math.round(teamCount * DRAFT_PROSPECTS_PER_TEAM));
}

/** NBA-style lottery weights for the worst teams, worst record first. */
const LOTTERY_WEIGHTS = [14, 14, 14, 12.5, 10.5, 9, 7.5, 6, 4.5, 3, 2, 1.5, 1, 0.5];
const LOTTERY_PICKS = 4;

/** 3-2-1 lottery (NBA, 2027 draft onward): lists and ball counts. */
const THREE_TWO_ONE_START_YEAR = 2027;
const RELEGATED_COUNT = 3;
const RELEGATED_BALLS = 2;
const NON_PLAY_IN_BALLS = 3;
const PLAY_IN_SEED_BALLS = 2;
const PLAY_IN_LOSER_BALLS = 1;
/** Draft-relegated teams cannot pick lower than this slot. */
const RELEGATED_PICK_FLOOR = 12;

const winPct = (t: Team): number =>
  t.wins + t.losses > 0 ? t.wins / (t.wins + t.losses) : 0;

/**
 * Generates future draft picks (Rounds 1 & 2) for each team across `yearsOut` upcoming drafts.
 */
export function generateFutureDraftPicks(
  teams: Team[],
  baseSeasonYear: number,
  yearsOut = FUTURE_DRAFT_YEARS
): FutureDraftPick[] {
  const picks: FutureDraftPick[] = [];
  for (let offset = 1; offset <= yearsOut; offset++) {
    const draftYear = baseSeasonYear + offset;
    for (const team of teams) {
      for (const round of [1, 2] as const) {
        picks.push({
          id: `pick-${draftYear}-r${round}-${team.id}`,
          seasonYear: draftYear,
          round,
          originalTeamId: team.id,
          ownerTeamId: team.id,
        });
      }
    }
  }
  return picks;
}

/**
 * Ensures `futurePicks` contains entries for all active teams across the next `yearsOut` draft years,
 * preserving any existing ownership changes.
 */
export function ensureFutureDraftPicks(
  existing: FutureDraftPick[] | undefined,
  teams: Team[],
  baseSeasonYear: number,
  yearsOut = FUTURE_DRAFT_YEARS
): FutureDraftPick[] {
  const byId = new Map<string, FutureDraftPick>();
  for (const p of existing ?? []) {
    if (p.seasonYear > baseSeasonYear) {
      byId.set(p.id, p);
    }
  }
  for (let offset = 1; offset <= yearsOut; offset++) {
    const draftYear = baseSeasonYear + offset;
    for (const team of teams) {
      for (const round of [1, 2] as const) {
        const id = `pick-${draftYear}-r${round}-${team.id}`;
        if (!byId.has(id)) {
          byId.set(id, {
            id,
            seasonYear: draftYear,
            round,
            originalTeamId: team.id,
            ownerTeamId: team.id,
          });
        }
      }
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) =>
      a.seasonYear - b.seasonYear ||
      a.round - b.round ||
      a.originalTeamId.localeCompare(b.originalTeamId)
  );
}

/** How a scout would rank a prospect: current ability, upside, and youth. */
export function prospectValue(p: Player): number {
  return (
    p.ratings.overall * 0.55 +
    p.ratings.potential * 0.45 +
    (p.age <= 19 ? 2 : p.age === 20 ? 1 : 0)
  );
}

/**
 * Chance a draft class has a generational prospect (19-20 years old, 87+ overall,
 * 97-99 ceiling). Natural 87+ 19-20 year olds from the normal rolls still occur
 * on their own about once every 40+ classes, so this puts the combined rate at
 * roughly one generational rookie every ten drafts.
 */
export const GENERATIONAL_PROSPECT_CHANCE = 0.08;

/** Typical top-10 prospect value across generated classes (mean, spread). */
const CLASS_TOP10_BASELINE = 81.72;
const CLASS_TOP10_SPREAD = 1.53;

/**
 * Strength of a draft class as a multiplier on pick value: 1 is an average
 * class, below 1 a weak class, above 1 a strong one. Measured from the top ten
 * prospects (the players who move the top of the draft).
 */
export function draftClassStrength(prospects: Player[]): number {
  if (prospects.length === 0) return 1;
  const top = [...prospects]
    .sort((a, b) => prospectValue(b) - prospectValue(a))
    .slice(0, 10);
  const avg = top.reduce((sum, p) => sum + prospectValue(p), 0) / top.length;
  const z = (avg - CLASS_TOP10_BASELINE) / CLASS_TOP10_SPREAD;
  return Math.round(Math.max(0.72, Math.min(1.32, 1 + z * 0.13)) * 100) / 100;
}

/**
 * Draft market for the next draft (league seasonYear + 1): the class strength
 * when that class is known (preview during the season, prospects in the
 * offseason) and the final draft order once the lottery has run.
 */
export function draftPickMarket(snapshot: LeagueSnapshot): DraftPickMarket | null {
  const draftYear = snapshot.league.seasonYear + 1;
  const off = snapshot.offseason;
  const preview =
    snapshot.draftPreview && snapshot.draftPreview.draftYear === draftYear
      ? snapshot.draftPreview
      : null;
  if (
    off &&
    (off.phase === 'lottery' || off.phase === 'draft') &&
    (off.draftOrder?.length ?? 0) > 0
  ) {
    // Use the previewed full class so class strength stays fixed while the
    // draft runs and `off.prospects` shrinks pick by pick.
    const prospects =
      preview && preview.prospects.length > 0
        ? preview.prospects
        : (off.prospects ?? []);
    return {
      draftYear,
      order: off.draftOrder,
      classStrength: draftClassStrength(prospects),
    };
  }
  if (preview && preview.prospects.length > 0) {
    return { draftYear, classStrength: draftClassStrength(preview.prospects) };
  }
  return null;
}

export function generateDraftClass(draftYear: number, size = DRAFT_CLASS_SIZE): Player[] {
  const out: Player[] = [];
  const usedNames = new Set<string>();
  // The top prospect is the generational talent when the class has one.
  const hasGenerational = size > 0 && Math.random() < GENERATIONAL_PROSPECT_CHANCE;
  for (let i = 0; i < size; i++) {
    const mean = i < 10 ? 69 : i < 28 ? 65 : 61;
    out.push(
      createRookiePlayer(
        `r-${draftYear}-${String(i + 1).padStart(2, '0')}`,
        mean,
        usedNames,
        hasGenerational && i === 0
      )
    );
  }
  return out;
}

/** Furthest round a team reached (champion = 5, missed the playoffs = 0). */
function playoffExitRound(playoffs: PlayoffState | null | undefined, teamId: string): number {
  if (!playoffs) return 0;
  if (playoffs.championId === teamId) return 5;
  const rounds = playoffs.series
    .filter((s) => s.highSeedId === teamId || s.lowSeedId === teamId)
    .map((s) => s.round);
  return rounds.length ? Math.max(...rounds) : 0;
}

/**
 * Lottery for the teams that missed the playoffs (top 4 picks), then the rest of
 * the non-playoff teams by record, then playoff teams by how far they got.
 * Resolves Round 1 and Round 2 pick ownership via `futurePicks` when provided,
 * preserving lottery odds based on the original team's record.
 */
export function computeDraftOrder(
  teams: Team[],
  playoffs: PlayoffState | null | undefined,
  futurePicks?: FutureDraftPick[],
  draftYear?: number,
  lotteryHistory?: LotteryHistoryEntry[]
): {
  order: DraftPick[];
  lottery: LotteryResult[];
  futurePicks?: FutureDraftPick[];
  notes?: string[];
  lotteryHistory?: LotteryHistoryEntry[];
} {
  const byWorst = (a: Team, b: Team) => winPct(a) - winPct(b) || a.id.localeCompare(b.id);

  const nonPlayoff = teams.filter((t) => playoffExitRound(playoffs, t.id) === 0).sort(byWorst);
  const playoffTeams = teams
    .filter((t) => playoffExitRound(playoffs, t.id) > 0)
    .sort(
      (a, b) =>
        playoffExitRound(playoffs, a.id) - playoffExitRound(playoffs, b.id) || byWorst(a, b)
    );

  // 3-2-1 lottery: with a Play-In and the 2027 draft onward, all 16 teams that
  // miss the playoffs (plus the 7-vs-8 Play-In losers, even when they reach the
  // playoffs) are drawn one at a time from 37 balls. The three worst records get
  // two balls and a pick floor of #12; the other non-Play-In teams get three
  // balls; the 9 and 10 Play-In seeds get two; the 7-vs-8 Play-In losers get one.
  const hasPlayIn = Boolean(playoffs?.series.some((s) => s.round === 0));
  const use321 =
    hasPlayIn &&
    playoffs !== null &&
    playoffs !== undefined &&
    draftYear !== undefined &&
    draftYear >= THREE_TWO_ONE_START_YEAR;

  let winners: Team[] = [];
  let round1Slots: Team[] = [];
  let round2Slots: Team[] = [];
  let seedBeforeOf: (teamId: string) => number;
  let lotteryBoundary: number;
  let nextLotteryHistory: LotteryHistoryEntry[] | undefined;

  if (use321 && playoffs && draftYear !== undefined) {
    const round0 = playoffs.series.filter((s) => s.round === 0);
    const piA = round0.filter((s) => s.highSeedNum === 7 && s.lowSeedNum === 8);
    const piB = round0.filter((s) => s.highSeedNum === 9 && s.lowSeedNum === 10);
    const inSeries = new Set<string>();
    for (const s of playoffs.series) {
      inSeries.add(s.highSeedId);
      inSeries.add(s.lowSeedId);
    }
    const nonPlayIn = teams
      .filter((t) => !inSeries.has(t.id) && t.id !== playoffs.championId)
      .sort(byWorst);
    const nineTen = new Set<string>();
    for (const s of piB) {
      nineTen.add(s.highSeedId);
      nineTen.add(s.lowSeedId);
    }
    const sevenEightLosers = new Set<string>();
    for (const s of piA) {
      if (!s.winnerId) continue;
      sevenEightLosers.add(s.winnerId === s.highSeedId ? s.lowSeedId : s.highSeedId);
    }
    const relegated = nonPlayIn.slice(0, RELEGATED_COUNT);
    const relegatedIds = new Set(relegated.map((t) => t.id));
    const lotteryTeams: { team: Team; balls: number }[] = [];
    const seen = new Set<string>();
    const entries: { team: Team; balls: number }[] = [
      ...relegated.map((t) => ({ team: t, balls: RELEGATED_BALLS })),
      ...nonPlayIn.slice(RELEGATED_COUNT).map((t) => ({ team: t, balls: NON_PLAY_IN_BALLS })),
      ...teams
        .filter((t) => nineTen.has(t.id))
        .sort(byWorst)
        .map((t) => ({ team: t, balls: PLAY_IN_SEED_BALLS })),
      ...teams
        .filter((t) => sevenEightLosers.has(t.id))
        .sort(byWorst)
        .map((t) => ({ team: t, balls: PLAY_IN_LOSER_BALLS })),
    ];
    for (const e of entries) {
      if (seen.has(e.team.id)) continue;
      seen.add(e.team.id);
      lotteryTeams.push(e);
    }
    // Pick restrictions from the last two draws: no own pick can be #1 in two
    // consecutive drafts, and none can be a top-five pick in three in a row.
    const prevSlots = (offset: number): Map<string, number> => {
      const entry = lotteryHistory?.find((h) => h.draftYear === draftYear - offset);
      const map = new Map<string, number>();
      if (entry) for (const s of entry.slots) map.set(s.teamId, s.pick);
      return map;
    };
    const prev1 = prevSlots(1);
    const prev2 = prevSlots(2);
    const barred = (teamId: string, pick: number): boolean => {
      if (pick === 1 && prev1.get(teamId) === 1) return true;
      if (pick <= 5) {
        const a = prev1.get(teamId);
        const b = prev2.get(teamId);
        if (a !== undefined && b !== undefined && a <= 5 && b <= 5) return true;
      }
      return false;
    };
    // Standings rank of the lottery teams (1 = worst record), for seedBefore.
    const ranked = [...lotteryTeams].sort((a, b) => byWorst(a.team, b.team));
    const seedRank = new Map(ranked.map((e, i) => [e.team.id, i + 1]));
    // Draw every lottery pick, one at a time, weighted by remaining balls. A
    // team barred from a slot is skipped for that slot only.
    const remaining = lotteryTeams.map((e) => ({ ...e }));
    const drawn: Team[] = [];
    const poolSize = remaining.length;
    for (let slot = 1; slot <= poolSize; slot++) {
      const eligible = remaining.filter((e) => !barred(e.team.id, slot));
      const poolNow = eligible.length > 0 ? eligible : remaining;
      const total = poolNow.reduce((s, e) => s + e.balls, 0);
      let roll = Math.random() * total;
      let idx = poolNow.length - 1;
      for (let i = 0; i < poolNow.length; i++) {
        roll -= poolNow[i].balls;
        if (roll <= 0) {
          idx = i;
          break;
        }
      }
      const picked = poolNow[idx];
      drawn.push(picked.team);
      remaining.splice(remaining.indexOf(picked), 1);
    }
    // Pick floors: a draft-relegated team cannot fall past #12. Swap it with the
    // highest non-relegated team above the floor.
    const floor = Math.min(RELEGATED_PICK_FLOOR, poolSize);
    for (let i = poolSize - 1; i >= floor; i--) {
      if (!relegatedIds.has(drawn[i].id)) continue;
      for (let j = floor - 1; j >= 0; j--) {
        if (relegatedIds.has(drawn[j].id)) continue;
        if (barred(drawn[i].id, j + 1) || barred(drawn[j].id, i + 1)) continue;
        const tmp = drawn[i];
        drawn[i] = drawn[j];
        drawn[j] = tmp;
        break;
      }
    }
    const drawnIds = new Set(drawn.map((t) => t.id));
    const nonLottery = teams.filter((t) => !drawnIds.has(t.id)).sort(byWorst);
    winners = drawn;
    // Picks 1-16 are the draw; 17-30 the non-lottery teams by record (worst first).
    round1Slots = [...drawn, ...nonLottery];
    // Second round: picks 31-46 reverse the first-round lottery order; 47-60 the
    // non-lottery teams by record.
    round2Slots = [...[...drawn].reverse(), ...nonLottery];
    seedBeforeOf = (teamId) =>
      seedRank.get(teamId) ?? teams.findIndex((t) => t.id === teamId) + 1;
    lotteryBoundary = poolSize;
    nextLotteryHistory = [
      ...(lotteryHistory ?? []).filter((h) => h.draftYear < draftYear),
      { draftYear, slots: drawn.map((t, i) => ({ teamId: t.id, pick: i + 1 })) },
    ].slice(-2);
  } else {
    const pool = nonPlayoff.map((t, i) => ({ team: t, weight: LOTTERY_WEIGHTS[i] ?? 0.25 }));
    const drawWinners: Team[] = [];
    // Fix the draw count up front: the pool shrinks by one after each winner.
    const drawCount = Math.min(LOTTERY_PICKS, pool.length);
    for (let n = 0; n < drawCount; n++) {
      const total = pool.reduce((s, e) => s + e.weight, 0);
      let roll = Math.random() * total;
      let idx = pool.length - 1;
      for (let i = 0; i < pool.length; i++) {
        roll -= pool[i].weight;
        if (roll <= 0) {
          idx = i;
          break;
        }
      }
      drawWinners.push(pool[idx].team);
      pool.splice(idx, 1);
    }
    const winnerIds = new Set(drawWinners.map((t) => t.id));
    winners = drawWinners;
    round1Slots = [
      ...drawWinners,
      ...nonPlayoff.filter((t) => !winnerIds.has(t.id)),
      ...playoffTeams,
    ];
    // Round 2 follows pure inverse standings / playoff exit order (no lottery jump)
    round2Slots = [...nonPlayoff, ...playoffTeams];
    seedBeforeOf = (teamId) => nonPlayoff.findIndex((x) => x.id === teamId) + 1;
    lotteryBoundary = nonPlayoff.length;
  }

  // Copy the picks so protection rollovers can move ownership without touching
  // the caller's array.
  const pickList: FutureDraftPick[] | undefined = futurePicks
    ? futurePicks.map((fp) => ({ ...fp }))
    : undefined;
  const pickOf = (originalTeamId: string, round: 1 | 2): FutureDraftPick | undefined =>
    pickList?.find(
      (fp) =>
        fp.seasonYear === draftYear &&
        fp.round === round &&
        fp.originalTeamId === originalTeamId
    );

  const notes: string[] = [];
  const abbr = (teamId: string) => teams.find((t) => t.id === teamId)?.abbreviation ?? teamId;
  const findPick = (year: number, round: 1 | 2, originalTeamId: string) =>
    pickList?.find(
      (fp) =>
        fp.seasonYear === year && fp.round === round && fp.originalTeamId === originalTeamId
    );

  /** Resolves the owner of a slot; `slotNum` is the 1-based pick number in the round. */
  const resolveOwner = (originalTeamId: string, round: 1 | 2, slotNum: number): string => {
    if (!pickList || draftYear === undefined) return originalTeamId;
    const match = pickOf(originalTeamId, round);
    if (!match) return originalTeamId;
    const prot = match.protection;
    if (!prot || match.ownerTeamId === match.originalTeamId) {
      // A protected pick sent back to its original team keeps no protection.
      match.protection = undefined;
      return match.ownerTeamId;
    }

    // NBA lottery slots are the lottery picks at the top of round 1.
    const boundary = prot.lottery ? lotteryBoundary : (prot.topN ?? 0);
    if (slotNum > boundary) {
      // The pick conveys to its owner; the protection is used up.
      match.protection = undefined;
      return match.ownerTeamId;
    }

    // Protected: the original team keeps this slot and the owner moves to the
    // original team's next-year pick (same protection until the final year).
    const prevOwner = match.ownerTeamId;
    const finalYear = Math.min(prot.throughYear, draftYear + 2);
    const rollsOn = draftYear < finalYear;
    const targetRound: 1 | 2 = !rollsOn && prot.fallback === 'second' ? 2 : 1;
    const target = findPick(draftYear + 1, targetRound, originalTeamId);
    if (!target || target.ownerTeamId !== originalTeamId) {
      // Safety net: no valid rollover pick, so the pick conveys after all.
      match.protection = undefined;
      return prevOwner;
    }
    match.ownerTeamId = originalTeamId;
    match.protection = undefined;
    target.ownerTeamId = prevOwner;
    target.protection = rollsOn ? { ...prot, throughYear: finalYear } : undefined;
    const roundLabel = (r: 1 | 2) => (r === 1 ? 'first' : 'second');
    notes.push(
      `${abbr(originalTeamId)}'s ${draftYear} ${roundLabel(round)}-round pick is protected; ` +
        `${abbr(prevOwner)} receives ${abbr(originalTeamId)}'s ${draftYear + 1} ` +
        `${roundLabel(targetRound)}-round pick instead.`
    );
    return originalTeamId;
  };

  const round1Order: DraftPick[] = round1Slots.map((t, i) => ({
    pick: i + 1,
    teamId: resolveOwner(t.id, 1, i + 1),
    originalTeamId: t.id,
    round: 1,
    playerId: null,
  }));

  // Resolve pick swaps: the holder of a swap right may take the better of the
  // granted pick and its own pick in the same draft.
  if (pickList && draftYear !== undefined) {
    const exercised: { fp: FutureDraftPick; grantorTeamId: string; holderTeamId: string }[] = [];
    for (const fp of pickList) {
      if (fp.seasonYear !== draftYear || fp.round !== 1 || !fp.swap) continue;
      const holderTeamId = fp.swap.holderTeamId;
      fp.swap = undefined;
      const grantedSlot = round1Order.find((p) => p.originalTeamId === fp.originalTeamId);
      const ownSlot = round1Order.find((p) => p.originalTeamId === holderTeamId);
      if (!grantedSlot || !ownSlot || grantedSlot.pick >= ownSlot.pick) continue;
      // The holder must still own its own first-round pick in this draft, and
      // the granted slot must still belong to the granting team (an earlier
      // swap may have moved it; no multi-team swap chains).
      if (ownSlot.teamId !== holderTeamId) continue;
      if (grantedSlot.teamId !== fp.ownerTeamId) continue;
      const betterPick = grantedSlot.pick;
      const worsePick = ownSlot.pick;
      const previousGrantorTeam = grantedSlot.teamId;
      const previousHolderTeam = ownSlot.teamId;
      grantedSlot.teamId = previousHolderTeam;
      ownSlot.teamId = previousGrantorTeam;
      exercised.push({ fp, grantorTeamId: previousGrantorTeam, holderTeamId });
      notes.push(
        `${abbr(holderTeamId)} exercises the ${draftYear} pick swap with ${abbr(fp.originalTeamId)}: ` +
          `takes pick #${betterPick} instead of #${worsePick}.`
      );
    }
    // Swap the two future picks' owners after all swaps are checked, so pick
    // trades and the draft order agree. A chained swap in an old save still
    // sees the granting team's original ownership and stays skipped.
    for (const { fp, grantorTeamId, holderTeamId } of exercised) {
      fp.ownerTeamId = holderTeamId;
      const holderOwnPick = pickList.find(
        (p) =>
          p.seasonYear === draftYear &&
          p.round === 1 &&
          p.originalTeamId === holderTeamId
      );
      if (holderOwnPick) holderOwnPick.ownerTeamId = grantorTeamId;
    }
  }

  // Every team gets one second-round pick; prospects left after round 2 become
  // undrafted free agents.
  const round2Order: DraftPick[] = round2Slots.map((t, i) => ({
      pick: round1Order.length + i + 1,
      teamId: resolveOwner(t.id, 2, i + 1),
      originalTeamId: t.id,
      round: 2,
      playerId: null,
    }));

  const lottery: LotteryResult[] = winners.map((t, i) => ({
    teamId: round1Order.find((p) => p.originalTeamId === t.id)?.teamId ?? t.id,
    pick: i + 1,
    seedBefore: seedBeforeOf(t.id),
  }));

  return {
    order: [...round1Order, ...round2Order],
    lottery,
    ...(pickList ? { futurePicks: pickList } : {}),
    ...(notes.length ? { notes } : {}),
    ...(nextLotteryHistory ? { lotteryHistory: nextLotteryHistory } : {}),
  };
}

/** CPU front offices rank by value with some scouting noise, position need, and team direction. */
export function aiChooseProspect(
  prospects: Player[],
  roster: Player[] = [],
  status?: FranchiseDirection,
  strategy?: TeamStrategy
): Player {
  let best = prospects[0];
  let bestScore = -Infinity;
  for (const p of prospects) {
    const covers = roster.filter((r) =>
      r.position === p.position || r.secondaryPosition === p.position
    );
    const positionDepth = covers.length;
    // Keep fit modest so a clearly superior prospect remains the preferred pick.
    const bestAtPosition = covers.reduce((best, r) => Math.max(best, r.ratings.overall), 0);
    const needBoost = positionDepth === 0 ? 0.5 : bestAtPosition > 0 && bestAtPosition < 72 ? 0.4 : 0;
    const fit = roster.length ? Math.max(-1.5, 2.5 - positionDepth * 1.1 + needBoost) : 0;
    // Rebuilding and selling teams lean toward young upside; contending and
    // buying teams lean toward players who can help sooner.
    let statusFit = 0;
    if (status === 'rebuilding' || status === 'selling') {
      statusFit = Math.min(
        3.5,
        Math.max(0, p.ratings.potential - p.ratings.overall) * 0.35 +
          Math.max(0, 23 - p.age) * 0.25
      );
    } else if (status === 'contending' || status === 'buying') {
      statusFit = Math.min(2.5, Math.max(0, p.ratings.overall - 68) * 0.12);
    }
    const schemeFit = (schemeFitForPlayer(p, strategy) - 1) * 8;
    const score =
      prospectValue({ ...p, ratings: scoutedRatings(p) }) +
      fit +
      statusFit +
      schemeFit +
      gaussianRandom(0, 2.5);
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return best;
}

export function bestAvailableProspect(prospects: Player[]): Player | undefined {
  return [...prospects].sort((a, b) => prospectValue(b) - prospectValue(a))[0];
}

export function getOnTheClock(offseason: OffseasonState | null | undefined): DraftPick | null {
  if (!offseason || offseason.phase !== 'draft') return null;
  return offseason.draftOrder.find((p) => p.playerId === null) ?? null;
}

interface DraftContext {
  players: Player[];
  prospects: Player[];
  order: DraftPick[];
  news: string[];
  teams: Team[];
}

function makePick(ctx: DraftContext, slot: DraftPick, prospect: Player): void {
  slot.playerId = prospect.id;
  ctx.prospects = ctx.prospects.filter((p) => p.id !== prospect.id);
  ctx.players.push({
    ...prospect,
    teamId: slot.teamId,
    rotationMinutes: addRotationMinutes(
      ctx.players,
      slot.teamId,
      slot.pick <= 14 ? 14 : 6
    ),
    // First-round picks sign rookie deals with a team option on the final season.
    contract: {
      ...buildContract(
        prospect.age,
        rookieSalary(slot.pick),
        rookieContractYears(slot.pick),
        false,
        slot.round === 1
      ),
      signedThisOffseason: true,
    },
  });
  const team = ctx.teams.find((t) => t.id === slot.teamId);
  const teamLabel = team ? `${team.city} ${team.name}` : '???';
  const origTeam =
    slot.originalTeamId && slot.originalTeamId !== slot.teamId
      ? ctx.teams.find((t) => t.id === slot.originalTeamId)
      : undefined;
  const viaNote = origTeam ? ` (via ${origTeam.city} ${origTeam.name})` : '';
  const pickLine =
    slot.pick === 1
      ? `With the No. 1 pick, ${teamLabel} select ${prospect.firstName} ${prospect.lastName}${viaNote}`
      : `${teamLabel} select ${prospect.firstName} ${prospect.lastName} with the No. ${slot.pick} pick${viaNote}`;
  ctx.news.unshift(
    `${pickLine} (${prospect.position}, ${prospect.ratings.overall}/${prospect.ratings.potential})`
  );
}

function applyContext(snapshot: LeagueSnapshot, ctx: DraftContext): LeagueSnapshot {
  const off = snapshot.offseason as OffseasonState;
  return {
    ...snapshot,
    players: ctx.players,
    offseason: {
      ...off,
      prospects: ctx.prospects,
      draftOrder: ctx.order,
      news: ctx.news.slice(0, 100),
    },
  };
}

function newContext(snapshot: LeagueSnapshot): DraftContext {
  const off = snapshot.offseason as OffseasonState;
  return {
    players: [...snapshot.players],
    prospects: [...off.prospects],
    order: off.draftOrder.map((p) => ({ ...p })),
    news: [...off.news],
    teams: snapshot.teams,
  };
}

/** The user makes their pick (only while they are on the clock). */
export function draftProspect(
  snapshot: LeagueSnapshot,
  prospectId: string
): ActionResult<LeagueSnapshot> {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'draft') return { ok: false, error: 'The draft is not in progress.' };
  const clock = getOnTheClock(off);
  if (!clock) return { ok: false, error: 'The draft is complete.' };
  if (clock.teamId !== snapshot.userTeamId) {
    return { ok: false, error: 'You are not on the clock. Sim to your pick first.' };
  }
  const prospect = off.prospects.find((p) => p.id === prospectId);
  if (!prospect) return { ok: false, error: 'That prospect is no longer available.' };

  const ctx = newContext(snapshot);
  const slot = ctx.order.find((p) => p.playerId === null) as DraftPick;
  makePick(ctx, slot, prospect);
  return { ok: true, data: applyContext(snapshot, ctx) };
}

/**
 * Runs one pick of the draft. With stopAtUser, stops when the user is on the
 * clock; otherwise auto-picks the best available for the user too.
 * Returns progress=false when no pick can be made (done, or waiting on the user).
 */
export function simulateDraftStep(
  snapshot: LeagueSnapshot,
  stopAtUser: boolean
): { snapshot: LeagueSnapshot; progress: boolean } {
  const off = snapshot.offseason;
  if (!off || off.phase !== 'draft') return { snapshot, progress: false };

  const ctx = newContext(snapshot);
  for (const slot of ctx.order) {
    if (slot.playerId) continue;
    if (ctx.prospects.length === 0) return { snapshot, progress: false };
    const isUser = slot.teamId === snapshot.userTeamId;
    if (isUser && stopAtUser) return { snapshot, progress: false };
    let status: FranchiseDirection | undefined;
    const team = snapshot.teams.find((t) => t.id === slot.teamId);
    if (!isUser) {
      const liveTeams = snapshot.teams.map((t) =>
        t.id === slot.teamId ? { ...t, franchisePlan: undefined } : t
      );
      status = getTeamDirection(slot.teamId, liveTeams, snapshot.players, {
        salaryCap: snapshot.league.salaryCap,
        futurePicks: snapshot.futurePicks ?? [],
      })?.mode;
    }
    const prospect = isUser
      ? (bestAvailableProspect(ctx.prospects) as Player)
      : aiChooseProspect(
          ctx.prospects,
          snapshot.players.filter((p) => p.teamId === slot.teamId),
          status,
          team?.strategy
        );
    makePick(ctx, slot, prospect);
    return { snapshot: applyContext(snapshot, ctx), progress: true };
  }
  return { snapshot, progress: false };
}

/**
 * Runs CPU picks. With stopAtUser, stops when the user is on the clock; otherwise
 * finishes the whole draft (auto-picking the best available for the user).
 */
export function simulateDraft(snapshot: LeagueSnapshot, stopAtUser: boolean): LeagueSnapshot {
  let current = snapshot;
  for (;;) {
    const step = simulateDraftStep(current, stopAtUser);
    if (!step.progress) return step.snapshot;
    current = step.snapshot;
  }
}

/** Round of a draft-order slot; older saves may omit the round field. */
function draftSlotRound(slot: { round?: 1 | 2; pick: number }, order: DraftPick[]): 1 | 2 {
  return slot.round ?? (slot.pick <= order.length / 2 ? 1 : 2);
}

/**
 * Overall pick number for a future pick once the lottery has set that draft's
 * order. Returns null before the lottery, for other draft years, or when the
 * pick's slot is not in the order. Matches by original team and round, which is
 * unique in the 30-team order (two rounds, one slot per team per round); if a
 * future slot model allows duplicate originals, match on a slot id instead.
 */
export function draftPickNumberFor(
  fp: FutureDraftPick,
  market?: DraftPickMarket | null
): number | null {
  const order = market?.order;
  if (!market || !order || market.draftYear !== fp.seasonYear) return null;
  const slot = order.find(
    (s) => draftSlotRound(s, order) === fp.round && s.originalTeamId === fp.originalTeamId
  );
  return slot?.pick ?? null;
}

/**
 * Draft picks that can be traded right now. During the draft, picks for that
 * draft can still be traded until their slot is used; once a pick is made (and
 * in free agency after the draft), that pick is spent even though it stays in
 * `futurePicks` until the new season starts, so hide it from trades.
 */
export function getTradeableDraftPicks(snapshot: LeagueSnapshot): FutureDraftPick[] {
  const picks = snapshot.futurePicks ?? [];
  const off = snapshot.offseason;
  if (!off) return picks;
  const draftYear = snapshot.league.seasonYear + 1;
  if (off.phase === 'draft') {
    const order = off.draftOrder ?? [];
    if (order.length === 0) return picks.filter((fp) => fp.seasonYear !== draftYear);
    return picks.filter((fp) => {
      if (fp.seasonYear !== draftYear) return true;
      const slot = order.find(
        (s) => draftSlotRound(s, order) === fp.round && s.originalTeamId === fp.originalTeamId
      );
      return slot !== undefined && slot.playerId === null;
    });
  }
  if (off.phase === 'freeAgency') {
    return picks.filter((fp) => fp.seasonYear > draftYear);
  }
  return picks;
}

/**
 * Season year whose pick rights are locked. Once the lottery has set that
 * draft's order (or while the draft itself runs), picks in that draft can still
 * be traded, but they cannot gain new protections or swap rights, so a shown
 * pick number can never roll over. Returns undefined before the lottery order
 * exists and outside the draft.
 */
export function lockedPickRightsSeasonYear(snapshot: LeagueSnapshot): number | undefined {
  const off = snapshot.offseason;
  if (!off) return undefined;
  if (off.phase === 'draft') return snapshot.league.seasonYear + 1;
  if (off.phase === 'lottery' && (off.draftOrder?.length ?? 0) > 0) {
    return snapshot.league.seasonYear + 1;
  }
  return undefined;
}

/**
 * Shared draft-day asset check for every trade path. Rejects picks that are no
 * longer tradeable (a used pick in the draft being run) and rejects new
 * protections or swap rights on picks in the current draft.
 */
export function draftPickAssetError(
  snapshot: LeagueSnapshot,
  pickIds: string[],
  pickProtections: Record<string, PickProtection> = {},
  pickSwaps: Record<string, string> = {}
): string | null {
  const rightIds = [...Object.keys(pickProtections), ...Object.keys(pickSwaps)];
  const tradeable = new Set(getTradeableDraftPicks(snapshot).map((fp) => fp.id));
  if ([...new Set([...pickIds, ...rightIds])].some((id) => !tradeable.has(id))) {
    return 'One or more draft picks are no longer available.';
  }
  const lockedYear = lockedPickRightsSeasonYear(snapshot);
  if (lockedYear !== undefined) {
    const pickById = new Map((snapshot.futurePicks ?? []).map((fp) => [fp.id, fp]));
    if (rightIds.some((id) => pickById.get(id)?.seasonYear === lockedYear)) {
      return 'Protections and swap rights cannot be added to picks in the current draft.';
    }
  }
  return null;
}

/**
 * Re-applies future-pick ownership to the draft order. In the lottery period
 * trades can move picks before the draft starts and protections/swaps are
 * resolved; during the draft, trades can still move picks whose slot has not
 * been used yet, and protections/swaps added to those picks resolve against
 * the remaining slots. The lottery draw and the original slot order stay
 * fixed; only the picking team changes.
 */
export function syncDraftOrderWithPicks(snapshot: LeagueSnapshot): LeagueSnapshot {
  const off = snapshot.offseason;
  if (
    !off ||
    (off.phase !== 'lottery' && off.phase !== 'draft') ||
    !off.draftOrder ||
    off.draftOrder.length === 0
  ) {
    return snapshot;
  }
  const draftYear = snapshot.league.seasonYear + 1;
  const picks = (snapshot.futurePicks ?? []).map((fp) =>
    fp.protection ? { ...fp, protection: { ...fp.protection } } : { ...fp }
  );
  if (!picks.some((fp) => fp.seasonYear === draftYear)) return snapshot;
  const draftOrder = off.draftOrder.map((slot) => ({ ...slot }));
  const roundOf = (slot: { round?: 1 | 2; pick: number }): 1 | 2 =>
    draftSlotRound(slot, draftOrder);
  const isDraft = off.phase === 'draft';
  const skipUsed = (slot: DraftPick) => isDraft && slot.playerId !== null;
  const clockPick = isDraft ? off.draftClock?.pick : undefined;
  const clockTeamBefore =
    clockPick !== undefined
      ? draftOrder.find((s) => s.pick === clockPick)?.teamId
      : undefined;

  const round1Count = draftOrder.filter((s) => roundOf(s) === 1).length;
  // Lottery slot boundary: the 3-2-1 draw stores all its slots in
  // lotteryHistory; older leagues keep the non-playoff team count.
  const draw = (snapshot.lotteryHistory ?? []).find((h) => h.draftYear === draftYear);
  let lotteryBoundary: number;
  if (draw) {
    lotteryBoundary = draw.slots.length;
  } else {
    const playoffIds = new Set<string>();
    for (const s of snapshot.playoffs?.series ?? []) {
      if (s.round >= 1) {
        playoffIds.add(s.highSeedId);
        playoffIds.add(s.lowSeedId);
      }
    }
    lotteryBoundary = Math.max(1, snapshot.teams.length - playoffIds.size);
  }
  let changed = false;

  // 1. Copy ownership onto the fixed draft slots and resolve protections that
  //    were added or moved after the lottery draw (same rules as
  //    computeDraftOrder: protected picks roll over to the next draft). Used
  //    slots during the draft stay with the team that made the pick.
  for (const slot of draftOrder) {
    if (skipUsed(slot)) continue;
    const round = roundOf(slot);
    const fp = picks.find(
      (p) =>
        p.seasonYear === draftYear &&
        p.round === round &&
        p.originalTeamId === slot.originalTeamId
    );
    if (!fp) continue;
    if (slot.teamId !== fp.ownerTeamId) {
      slot.teamId = fp.ownerTeamId;
      changed = true;
    }
    if (!fp.protection || fp.ownerTeamId === fp.originalTeamId) {
      if (fp.protection) {
        fp.protection = undefined;
        changed = true;
      }
      continue;
    }
    const prot = fp.protection;
    const slotNum = round === 1 ? slot.pick : slot.pick - round1Count;
    const boundary = prot.lottery ? lotteryBoundary : (prot.topN ?? 0);
    if (slotNum > boundary) {
      // Conveys to its owner; the protection is used up.
      fp.protection = undefined;
      changed = true;
      continue;
    }
    // Protected: the original team keeps the slot and the owner receives the
    // original team's next-year pick (same protection until the final year).
    const prevOwner = fp.ownerTeamId;
    const finalYear = Math.min(prot.throughYear, draftYear + 2);
    const rollsOn = draftYear < finalYear;
    const targetRound: 1 | 2 = !rollsOn && prot.fallback === 'second' ? 2 : 1;
    const target = picks.find(
      (p) =>
        p.seasonYear === draftYear + 1 &&
        p.round === targetRound &&
        p.originalTeamId === fp.originalTeamId
    );
    if (!target || target.ownerTeamId !== fp.originalTeamId) {
      // Safety net: no valid rollover pick, so the pick conveys after all.
      fp.protection = undefined;
      changed = true;
      continue;
    }
    fp.ownerTeamId = fp.originalTeamId;
    fp.protection = undefined;
    target.ownerTeamId = prevOwner;
    target.protection = rollsOn ? { ...prot, throughYear: finalYear } : undefined;
    slot.teamId = fp.originalTeamId;
    changed = true;
  }

  // 2. Exercise swap rights granted or changed after the draw, against the
  //    fixed round-1 slot order (same rules as computeDraftOrder). During the
  //    draft a swap that involves a used slot is void.
  const exercised: { fp: FutureDraftPick; grantorTeamId: string; holderTeamId: string }[] = [];
  for (const fp of picks) {
    if (fp.seasonYear !== draftYear || fp.round !== 1 || !fp.swap) continue;
    const holderTeamId = fp.swap.holderTeamId;
    fp.swap = undefined;
    changed = true;
    const grantedSlot = draftOrder.find(
      (s) => roundOf(s) === 1 && s.originalTeamId === fp.originalTeamId
    );
    const ownSlot = draftOrder.find(
      (s) => roundOf(s) === 1 && s.originalTeamId === holderTeamId
    );
    if (!grantedSlot || !ownSlot || grantedSlot.pick >= ownSlot.pick) continue;
    if (grantedSlot.playerId !== null || ownSlot.playerId !== null) continue;
    if (ownSlot.teamId !== holderTeamId) continue;
    if (grantedSlot.teamId !== fp.ownerTeamId) continue;
    const previousGrantor = grantedSlot.teamId;
    const previousHolder = ownSlot.teamId;
    grantedSlot.teamId = previousHolder;
    ownSlot.teamId = previousGrantor;
    exercised.push({ fp, grantorTeamId: previousGrantor, holderTeamId });
  }
  for (const { fp, grantorTeamId, holderTeamId } of exercised) {
    fp.ownerTeamId = holderTeamId;
    const holderOwn = picks.find(
      (p) =>
        p.seasonYear === draftYear &&
        p.round === 1 &&
        p.originalTeamId === holderTeamId
    );
    if (holderOwn) holderOwn.ownerTeamId = grantorTeamId;
  }

  if (!changed) return snapshot;
  const slotByPick = new Map(draftOrder.map((slot) => [slot.pick, slot]));
  const lottery = off.lottery.map((entry) => {
    const slot = slotByPick.get(entry.pick);
    return slot && slot.teamId !== entry.teamId
      ? { ...entry, teamId: slot.teamId }
      : entry;
  });
  const nextOff = { ...off, draftOrder, lottery };
  if (isDraft && clockPick !== undefined) {
    // A new team on the clock gets a full timer, not the old team's deadline.
    const clockTeamAfter = draftOrder.find((s) => s.pick === clockPick)?.teamId;
    if (clockTeamAfter !== clockTeamBefore) delete nextOff.draftClock;
  }
  return { ...snapshot, futurePicks: picks, offseason: nextOff };
}
