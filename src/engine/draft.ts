import { createRookiePlayer, gaussianRandom } from './generateLeague';
import { ActionResult, buildContract } from './gmActions';
import {
  DraftPick,
  FutureDraftPick,
  LeagueSnapshot,
  LotteryResult,
  OffseasonState,
  Player,
  PlayoffState,
  Team,
} from './types';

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

/**
 * Tiered NBA-style rookie scale:
 * - #1 pick: $12.5M, tapering smoothly through lottery (#14: ~$4.6M)
 * - Late 1st (#15-#30): $4.3M down to $2.5M
 * - 2nd round (#31+): $2.1M minimum
 */
export function rookieSalary(pick: number): number {
  if (pick <= 14) {
    const t = (pick - 1) / 13;
    return Math.round((12_500_000 - t * 7_900_000) / 100_000) * 100_000;
  }
  if (pick <= 30) {
    const t = (pick - 15) / 15;
    return Math.round((4_300_000 - t * 1_800_000) / 100_000) * 100_000;
  }
  return 2_100_000;
}

export function rookieContractYears(pick: number): number {
  return pick <= 30 ? 4 : 2;
}

/** How a scout would rank a prospect: current ability, upside, and youth. */
export function prospectValue(p: Player): number {
  return (
    p.ratings.overall * 0.55 +
    p.ratings.potential * 0.45 +
    (p.age <= 19 ? 2 : p.age === 20 ? 1 : 0)
  );
}

export function generateDraftClass(draftYear: number, size = DRAFT_CLASS_SIZE): Player[] {
  const out: Player[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < size; i++) {
    const mean = i < 10 ? 69 : i < 28 ? 65 : 61;
    out.push(createRookiePlayer(`r-${draftYear}-${String(i + 1).padStart(2, '0')}`, mean, usedNames));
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
  draftYear?: number
): {
  order: DraftPick[];
  lottery: LotteryResult[];
  futurePicks?: FutureDraftPick[];
  notes?: string[];
} {
  const byWorst = (a: Team, b: Team) => winPct(a) - winPct(b) || a.id.localeCompare(b.id);

  const nonPlayoff = teams.filter((t) => playoffExitRound(playoffs, t.id) === 0).sort(byWorst);
  const playoffTeams = teams
    .filter((t) => playoffExitRound(playoffs, t.id) > 0)
    .sort(
      (a, b) =>
        playoffExitRound(playoffs, a.id) - playoffExitRound(playoffs, b.id) || byWorst(a, b)
    );

  const pool = nonPlayoff.map((t, i) => ({ team: t, weight: LOTTERY_WEIGHTS[i] ?? 0.25 }));
  const winners: Team[] = [];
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
    winners.push(pool[idx].team);
    pool.splice(idx, 1);
  }

  const winnerIds = new Set(winners.map((t) => t.id));
  const round1Slots = [
    ...winners,
    ...nonPlayoff.filter((t) => !winnerIds.has(t.id)),
    ...playoffTeams,
  ];

  // Round 2 follows pure inverse standings / playoff exit order (no lottery jump)
  const round2Slots = [...nonPlayoff, ...playoffTeams];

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
    if (!prot || match.ownerTeamId === match.originalTeamId) return match.ownerTeamId;

    // NBA lottery slots are the non-playoff picks at the top of round 1.
    const boundary = prot.lottery ? nonPlayoff.length : (prot.topN ?? 0);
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
    for (const fp of pickList) {
      if (fp.seasonYear !== draftYear || fp.round !== 1 || !fp.swap) continue;
      const holderTeamId = fp.swap.holderTeamId;
      fp.swap = undefined;
      const grantedSlot = round1Order.find((p) => p.originalTeamId === fp.originalTeamId);
      const ownSlot = round1Order.find((p) => p.originalTeamId === holderTeamId);
      if (!grantedSlot || !ownSlot || grantedSlot.pick >= ownSlot.pick) continue;
      const betterPick = grantedSlot.pick;
      const worsePick = ownSlot.pick;
      const previousGrantorTeam = grantedSlot.teamId;
      grantedSlot.teamId = ownSlot.teamId;
      ownSlot.teamId = previousGrantorTeam;
      notes.push(
        `${abbr(holderTeamId)} exercises the ${draftYear} pick swap with ${abbr(fp.originalTeamId)}: ` +
          `takes pick #${betterPick} instead of #${worsePick}.`
      );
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
    seedBefore: nonPlayoff.findIndex((x) => x.id === t.id) + 1,
  }));

  return {
    order: [...round1Order, ...round2Order],
    lottery,
    ...(pickList ? { futurePicks: pickList } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

/** CPU front offices rank by value with some scouting noise. */
export function aiChooseProspect(prospects: Player[]): Player {
  let best = prospects[0];
  let bestScore = -Infinity;
  for (const p of prospects) {
    const score = prospectValue(p) + gaussianRandom(0, 2.5);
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
    rotationMinutes: slot.pick <= 14 ? 14 : 6,
    // First-round picks sign rookie deals with a team option on the final season.
    contract: buildContract(
      prospect.age,
      rookieSalary(slot.pick),
      rookieContractYears(slot.pick),
      false,
      slot.round === 1
    ),
  });
  const abbr = ctx.teams.find((t) => t.id === slot.teamId)?.abbreviation ?? '???';
  const origAbbr =
    slot.originalTeamId && slot.originalTeamId !== slot.teamId
      ? ` (via ${ctx.teams.find((t) => t.id === slot.originalTeamId)?.abbreviation ?? '???'})`
      : '';
  ctx.news.unshift(
    `Draft #${slot.pick} - ${abbr}${origAbbr}: ${prospect.firstName} ${prospect.lastName} (${prospect.position}, ${prospect.ratings.overall}/${prospect.ratings.potential})`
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
      news: ctx.news.slice(0, 80),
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
    const prospect = isUser
      ? (bestAvailableProspect(ctx.prospects) as Player)
      : aiChooseProspect(ctx.prospects);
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
