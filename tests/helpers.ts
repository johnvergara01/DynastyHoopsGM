/**
 * Shared builders for the engine unit tests (npm test).
 * Every builder returns fresh plain objects; tests never mutate engine output.
 */
import type {
  FutureDraftPick,
  InjuryHistoryEntry,
  LeagueSnapshot,
  Player,
  PlayerInjury,
  PlayerMotivation,
  PlayerRatings,
  Position,
  SeasonStats,
  Team,
} from '../src/engine/types';

export function zeroStats(): SeasonStats {
  return {
    gamesPlayed: 0,
    minutes: 0,
    points: 0,
    rebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fgMade: 0,
    fgAttempted: 0,
    threePtMade: 0,
    threePtAttempted: 0,
    ftMade: 0,
    ftAttempted: 0,
  };
}

export function makeRatings(ovr: number, pot = ovr, durability = 72): PlayerRatings {
  return {
    overall: ovr,
    potential: pot,
    finishing: ovr,
    closeRange: ovr,
    midRange: ovr,
    threePoint: ovr,
    freeThrow: ovr,
    passing: ovr,
    ballHandling: ovr,
    offensiveRebounding: ovr,
    offenseIQ: ovr,
    perimeterDefense: ovr,
    interiorDefense: ovr,
    steals: ovr,
    blocks: ovr,
    defensiveRebounding: ovr,
    defenseIQ: ovr,
    speed: ovr,
    strength: ovr,
    vertical: ovr,
    hustle: ovr,
    stamina: ovr,
    durability,
  };
}

export interface PlayerOpts {
  id: string;
  teamId: string | null;
  pos?: Position;
  ovr: number;
  age?: number;
  yearsPro?: number;
  pot?: number;
  /** Salary in $M (converted to dollars, rounded) */
  salaryM?: number;
  years?: number;
  option?: boolean;
  durability?: number;
  secPos?: Position | null;
  injury?: PlayerInjury | null;
  history?: InjuryHistoryEntry[];
  jersey?: number;
  motivation?: PlayerMotivation;
}

export function makePlayer(o: PlayerOpts): Player {
  return {
    id: o.id,
    teamId: o.teamId,
    firstName: o.id,
    lastName: 'Tester',
    position: o.pos ?? 'SG',
    secondaryPosition: o.secPos ?? null,
    age: o.age ?? 27,
    ...(o.yearsPro !== undefined ? { yearsPro: o.yearsPro } : {}),
    heightInches: 78,
    jerseyNumber: o.jersey ?? 1,
    fatigue: 0,
    rotationMinutes: 30,
    ratings: makeRatings(o.ovr, o.pot ?? o.ovr, o.durability ?? 72),
    contract: {
      annualSalary: Math.round((o.salaryM ?? 10) * 1_000_000),
      yearsRemaining: o.years ?? 2,
      playerOption: o.option ?? false,
    },
    seasonStats: zeroStats(),
    injury: o.injury ?? null,
    injuryHistory: o.history ?? [],
    ...(o.motivation ? { motivation: o.motivation } : {}),
  };
}

export interface TeamOpts {
  conference?: 'East' | 'West';
  wins?: number;
  losses?: number;
  city?: string;
  name?: string;
}

export function makeTeam(id: string, opts: TeamOpts = {}): Team {
  return {
    id,
    ownerUserId: null,
    city: opts.city ?? id,
    name: opts.name ?? 'Club',
    abbreviation: id.slice(0, 3).toUpperCase(),
    conference: opts.conference ?? 'East',
    wins: opts.wins ?? 0,
    losses: opts.losses ?? 0,
    logo: {
      primaryColor: '#000000',
      secondaryColor: '#ffffff',
      shape: 'circle',
      monogram: id.slice(0, 2).toUpperCase(),
    },
    startingLineupIds: [],
  };
}

export function makePick(
  id: string,
  seasonYear: number,
  round: 1 | 2,
  originalTeamId: string,
  ownerTeamId = originalTeamId
): FutureDraftPick {
  return { id, seasonYear, round, originalTeamId, ownerTeamId };
}

/** Round-1 and round-2 picks for each team across the given draft years. */
export function picksFor(teamIds: string[], years: number[]): FutureDraftPick[] {
  const out: FutureDraftPick[] = [];
  for (const id of teamIds) {
    const prefix = id.toLowerCase();
    for (const year of years) {
      out.push(makePick(`${prefix}-${year}-1`, year, 1, id));
      out.push(makePick(`${prefix}-${year}-2`, year, 2, id));
    }
  }
  return out;
}

/** A plain snapshot shell with no schedule/history (for pure unit checks). */
export function makeSnapshotShell(
  teams: Team[],
  players: Player[],
  extra: Partial<LeagueSnapshot> = {}
): LeagueSnapshot {
  const userTeamId = teams[0]?.id ?? '';
  return {
    league: {
      id: 'test-league',
      name: 'Test League',
      seasonYear: 2026,
      currentGameDay: 1,
      nextSimTimestamp: new Date(0).toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
    },
    teams,
    players,
    schedule: [],
    futurePicks: [],
    userTeamId,
    lastSyncedAt: new Date(0).toISOString(),
    history: [],
    ...extra,
  };
}

/** Small deterministic PRNG (same algorithm as scripts/seededRandom.ts). */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Temporarily seeds Math.random for synchronous test work. */
export function withSeededRandom<T>(seed: number, action: () => T): T {
  const originalRandom = Math.random;
  Math.random = createSeededRandom(seed);
  try {
    return action();
  } finally {
    Math.random = originalRandom;
  }
}
