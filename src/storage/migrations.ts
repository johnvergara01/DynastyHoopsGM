/**
 * Pure snapshot migrations (no AsyncStorage / Supabase imports, so unit tests
 * can run them under Node). hybridStore.ts re-exports CURRENT_SCHEMA_VERSION
 * and calls migrateSnapshot on local load and cloud pull.
 */
import {
  draftClassSizeFor,
  ensureFutureDraftPicks,
  FUTURE_DRAFT_YEARS,
  generateDraftClass,
} from '../engine/draft';
import {
  LEAGUE_TEAM_ABBR,
  LEAGUE_TEAM_COLORS,
  LEAGUE_TEAM_LOGOS,
  LEAGUE_TEAM_NAMES,
  secondaryPositionFor,
} from '../engine/generateLeague';
import { motivationForId } from '../engine/motivation';
import { maybeStartPlayoffs } from '../engine/playoffs';
import { newsItemKey } from '../utils/news';
import type { FranchiseDirection, LeagueSnapshot, Team, TeamStrategy } from '../engine/types';

/**
 * Current storage schema version for `LeagueSnapshot`. Bump this and add a new
 * step to MIGRATION_STEPS whenever the snapshot shape changes. Saves without
 * a `schemaVersion` are version 0.
 */
export const CURRENT_SCHEMA_VERSION = 27;

/**
 * v0 -> v1: all backfills that existed before schemaVersion was introduced
 * (ownerUserId cleanup, secondary positions, strategy rename, future picks,
 * news watermark, day-by-day playoff bracket for finished seasons).
 */
export function migrateV0ToV1(snapshot: LeagueSnapshot): LeagueSnapshot {
  let next = snapshot;
  if (next.teams.some((t) => t.ownerUserId === 'local-user-1')) {
    next = {
      ...next,
      teams: next.teams.map((t) =>
        t.ownerUserId === 'local-user-1' ? { ...t, ownerUserId: null } : t
      ),
    };
  }
  // Backfill secondary positions for players generated before the feature.
  // null marks "rolled, no secondary" so this only runs once per save.
  if (next.players.some((p) => p.secondaryPosition === undefined)) {
    next = {
      ...next,
      players: next.players.map((p) =>
        p.secondaryPosition === undefined
          ? {
              ...p,
              secondaryPosition: secondaryPositionFor(p.position, p.ratings) ?? null,
            }
          : p
      ),
    };
  }
  // Rename defensivePressure -> defensiveScheme (semantics changed to paint/perimeter)
  if (
    next.teams.some(
      (t) =>
        t.strategy &&
        (t.strategy as { defensivePressure?: number }).defensivePressure !== undefined &&
        t.strategy.defensiveScheme === undefined
    )
  ) {
    next = {
      ...next,
      teams: next.teams.map((t) => {
        const s = t.strategy as
          | ({ defensivePressure?: number } & Team['strategy'])
          | undefined;
        if (!s || s.defensiveScheme !== undefined || s.defensivePressure === undefined) {
          return t;
        }
        const { defensivePressure, ...rest } = s as { defensivePressure: number } & TeamStrategy;
        return { ...t, strategy: { ...rest, defensiveScheme: defensivePressure } };
      }),
    };
  }
  // Ensure future draft picks exist for 3 years out (Rounds 1 & 2)
  next = {
    ...next,
    futurePicks: ensureFutureDraftPicks(
      next.futurePicks,
      next.teams,
      next.league.seasonYear,
      FUTURE_DRAFT_YEARS
    ),
  };
  // Backfill the news-read watermark so pre-existing saves don't badge
  // their entire backlog as unread.
  if (next.newsSeenKey === undefined && next.news && next.news.length > 0) {
    next = { ...next, newsSeenKey: newsItemKey(next.news[0]) };
  }
  // Saves from before day-by-day playoffs that finished the regular season get a bracket
  return maybeStartPlayoffs(next);
}

/** v1 -> v2: career peak rating for Hall of Fame entries (best effort: current rating). */
export function migrateV1ToV2(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.players.every((p) => p.peakOverall !== undefined)) return snapshot;
  return {
    ...snapshot,
    players: snapshot.players.map((p) =>
      p.peakOverall === undefined ? { ...p, peakOverall: p.ratings.overall } : p
    ),
  };
}

/** v2 -> v3: dead-money ledger on teams (waived salary still counts against the cap). */
export function migrateV2ToV3(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.teams.every((t) => t.deadMoney !== undefined)) return snapshot;
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) =>
      t.deadMoney === undefined ? { ...t, deadMoney: [] } : t
    ),
  };
}

/**
 * v3 -> v4: `PlayerContract.over36` (optional over-36 cap-hit terms) was added.
 * Contracts already signed under the old rules keep their flat cap hit, so old
 * saves need no field backfill; only the schema version moves.
 */
export function migrateV3ToV4(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/**
 * v4 -> v5: optional `PlayerContract.teamOption` and `OffseasonState.teamOptionIds`
 * were added. Old saves have no team options and every field is optional, so
 * only the schema version moves.
 */
export function migrateV4ToV5(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/**
 * v5 -> v6: optional `LeagueSnapshot.lotteryHistory` (own-pick slots of the
 * last two 3-2-1 lottery draws) was added. Old saves start with no lottery
 * history, so the consecutive-pick restrictions apply from the first draw on.
 */
export function migrateV5ToV6(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/**
 * v6 -> v7: optional `LeagueSnapshot.draftPreview` (upcoming draft class shown
 * in League > Draft) was added. Saves before the draft (regular season or
 * re-sign phase) get a preview of the next class; saves during or after the
 * draft get one when the next season starts.
 */
export function migrateV6ToV7(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.draftPreview || snapshot.teams.length === 0) return snapshot;
  if (snapshot.offseason?.phase === 'draft' || snapshot.offseason?.phase === 'freeAgency') {
    return snapshot;
  }
  const draftYear = snapshot.league.seasonYear + 1;
  return {
    ...snapshot,
    draftPreview: {
      draftYear,
      prospects: generateDraftClass(draftYear, draftClassSizeFor(snapshot.teams.length)),
    },
  };
}

/**
 * v7 -> v8: optional gameplay fields were added: `Team.trainingFocus`,
 * `Team.tradeBlockIds`, `Player.morale`, `Player.buyoutBlock` and
 * `PlayerContract.twoWay`. Old saves use the defaults (balanced training, no
 * trade block, neutral morale, no buyout blocks, no two-way deals), so only
 * the schema version moves.
 */
export function migrateV7ToV8(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/**
 * v8 -> v9: optional `Team.trainingIntensity` was added (absent = Medium), the
 * `Team.trainingFocus` value 'conditioning' was merged into 'athleticism'
 * (stamina and hustle now develop under Athleticism; durability no longer
 * trains), and 'balanced' is shown as Rest. Old saves keep their focus; a
 * 'conditioning' focus moves to 'athleticism'.
 */
export function migrateV8ToV9(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (!snapshot.teams.some((t) => (t.trainingFocus as string | undefined) === 'conditioning')) {
    return snapshot;
  }
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) =>
      (t.trainingFocus as string | undefined) === 'conditioning'
        ? { ...t, trainingFocus: 'athleticism' }
        : t
    ),
  };
}

/**
 * v9 -> v10: `trainingFocus: 'balanced'` used to mean Rest. Now 'balanced' is
 * a real training focus (small gains across offense, defense and athleticism)
 * and Rest is only intensity 'rest' or no focus. Teams saved with focus
 * 'balanced' move to no focus + intensity 'rest' so they keep resting.
 */
export function migrateV9ToV10(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (!snapshot.teams.some((t) => (t.trainingFocus as string | undefined) === 'balanced')) {
    return snapshot;
  }
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) =>
      (t.trainingFocus as string | undefined) === 'balanced'
        ? { ...t, trainingFocus: undefined, trainingIntensity: 'rest' }
        : t
    ),
  };
}

/**
 * v10 -> v11: the default sim interval changed from 24 hours to 8 hours.
 * Saves on the old default move to 8; custom intervals stay as they are.
 */
export function migrateV10ToV11(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.league.simIntervalHours !== 24) return snapshot;
  return { ...snapshot, league: { ...snapshot.league, simIntervalHours: 8 } };
}

/**
 * v11 -> v12: team logo colors now follow the real-life NBA team in each
 * city. Standard generated teams (`team-01` .. `team-30`) get the new colors;
 * custom team ids are left unchanged.
 */
export function migrateV11ToV12(snapshot: LeagueSnapshot): LeagueSnapshot {
  let changed = false;
  const teams = snapshot.teams.map((t) => {
    const colors = LEAGUE_TEAM_COLORS[t.id];
    if (!colors) return t;
    if (t.logo.primaryColor === colors.primary && t.logo.secondaryColor === colors.secondary) {
      return t;
    }
    changed = true;
    return {
      ...t,
      logo: {
        ...t.logo,
        primaryColor: colors.primary,
        secondaryColor: colors.secondary,
      },
    };
  });
  return changed ? { ...snapshot, teams } : snapshot;
}

/**
 * v12 -> v13: team names were renamed to fit their cities (for example
 * Dallas Dynamos -> Wranglers, Chicago Cobras -> Wind). Standard generated
 * teams (`team-01` .. `team-30`) get the new name; custom team ids stay.
 */
export function migrateV12ToV13(snapshot: LeagueSnapshot): LeagueSnapshot {
  let changed = false;
  const teams = snapshot.teams.map((t) => {
    const name = LEAGUE_TEAM_NAMES[t.id];
    if (!name || t.name === name) return t;
    changed = true;
    return { ...t, name };
  });
  return changed ? { ...snapshot, teams } : snapshot;
}

/**
 * v13 -> v14: optional `Player.seasonStartRatings` was added (start-of-season
 * snapshot that offseason progression is computed from). Old saves have no
 * snapshot; progression falls back to current ratings until the next season
 * starts, and the field is nested on players so it travels in cloud
 * `state_json` with no mapping change.
 */
export function migrateV13ToV14(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/**
 * v14 -> v15: standard generated teams (`team-01` .. `team-30`) get logo
 * monograms that are the acronym of their current name (city + nickname
 * initials) and name-themed logo shapes. Custom team ids stay unchanged.
 */
export function migrateV14ToV15(snapshot: LeagueSnapshot): LeagueSnapshot {
  let changed = false;
  const teams = snapshot.teams.map((t) => {
    const cfg = LEAGUE_TEAM_LOGOS[t.id];
    if (!cfg) return t;
    if (t.logo.monogram === cfg.monogram && t.logo.shape === cfg.shape) return t;
    changed = true;
    return { ...t, logo: { ...t.logo, monogram: cfg.monogram, shape: cfg.shape } };
  });
  return changed ? { ...snapshot, teams } : snapshot;
}

/** v15 -> v16: scouting visits are optional and begin empty. */
export function migrateV15ToV16(snapshot: LeagueSnapshot): LeagueSnapshot {
  return { ...snapshot, prospectScouting: snapshot.prospectScouting ?? {} };
}

/**
 * v16 -> v17: three standard teams had abbreviations left over from old
 * nicknames (San Francisco SFA, Los Angeles LAM, New Orleans NOL). They now
 * match the team name acronym (SFS, LAS, NOC). Custom team ids stay unchanged.
 */
export function migrateV16ToV17(snapshot: LeagueSnapshot): LeagueSnapshot {
  let changed = false;
  const teams = snapshot.teams.map((t) => {
    const abbr = LEAGUE_TEAM_ABBR[t.id];
    if (!abbr || t.abbreviation === abbr) return t;
    changed = true;
    return { ...t, abbreviation: abbr };
  });
  return changed ? { ...snapshot, teams } : snapshot;
}

/** v17 -> v18: trade history log starts empty. */
export function migrateV17ToV18(snapshot: LeagueSnapshot): LeagueSnapshot {
  return { ...snapshot, tradeHistory: snapshot.tradeHistory ?? [] };
}

/**
 * v18 -> v19: multiplayer prep. `league.draftTimerMinutes` defaults to 5 and
 * the pending CPU trade queue starts empty.
 */
export function migrateV18ToV19(snapshot: LeagueSnapshot): LeagueSnapshot {
  return {
    ...snapshot,
    league: {
      ...snapshot.league,
      draftTimerMinutes: snapshot.league.draftTimerMinutes ?? 5,
    },
    pendingCpuTrades: snapshot.pendingCpuTrades ?? [],
  };
}

/** v19 -> v20: user-to-user trade proposals start empty. */
export function migrateV19ToV20(snapshot: LeagueSnapshot): LeagueSnapshot {
  return { ...snapshot, pendingUserTrades: snapshot.pendingUserTrades ?? [] };
}

export function migrateV20ToV21(snapshot: LeagueSnapshot): LeagueSnapshot {
  return { ...snapshot, league: { ...snapshot.league, inactivitySeasons: snapshot.league.inactivitySeasons ?? 1 },
    pendingThreeTeamTrades: snapshot.pendingThreeTeamTrades ?? [],
    pendingTradeOffers: snapshot.pendingTradeOffers ?? [], sharedBoxScores: snapshot.sharedBoxScores ?? {} };
}

export function migrateV21ToV22(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/** v22 -> v23: optional commissioner clock controls and team push tokens. */
export function migrateV22ToV23(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/** v23 -> v24: optional league.multiplayer flag (single-player leagues skip cloud). */
export function migrateV23ToV24(snapshot: LeagueSnapshot): LeagueSnapshot {
  return snapshot;
}

/** v24 -> v25: one-time league alerts queue starts empty. */
export function migrateV24ToV25(snapshot: LeagueSnapshot): LeagueSnapshot {
  return { ...snapshot, leagueAlerts: snapshot.leagueAlerts ?? [] };
}

/**
 * v25 -> v26: every player gains a motivation (money, winning, stats, loyalty
 * or security) from a deterministic hash of his id. Players that already have
 * one keep it.
 */
export function migrateV25ToV26(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (snapshot.players.every((p) => p.motivation !== undefined)) return snapshot;
  return {
    ...snapshot,
    players: snapshot.players.map((p) =>
      p.motivation === undefined ? { ...p, motivation: motivationForId(p.id) } : p
    ),
  };
}

/** v26 -> v27: team statuses split into contending, buying, selling and rebuilding. */
export function migrateV26ToV27(snapshot: LeagueSnapshot): LeagueSnapshot {
  if (!snapshot.teams.some((t) => t.franchisePlan)) return snapshot;
  const mapDirection = (team: Team, value: string | undefined): FranchiseDirection => {
    if (value === 'contender') return 'contending';
    if (value === 'bubble') {
      const gp = team.wins + team.losses;
      return gp > 0 && team.wins / gp < 0.5 ? 'selling' : 'buying';
    }
    return value as FranchiseDirection;
  };
  return {
    ...snapshot,
    teams: snapshot.teams.map((t) => {
      if (!t.franchisePlan) return t;
      const plan = t.franchisePlan;
      return {
        ...t,
        franchisePlan: {
          direction: mapDirection(t, plan.direction as string),
          ...(plan.pending !== undefined
            ? { pending: mapDirection(t, plan.pending as string) }
            : {}),
          ...(plan.observations !== undefined ? { observations: plan.observations } : {}),
        },
      };
    }),
  };
}

export type SnapshotMigration = (snapshot: LeagueSnapshot) => LeagueSnapshot;

/** Ordered migrations: MIGRATION_STEPS[i] upgrades version i to i + 1. */
export const MIGRATION_STEPS: SnapshotMigration[] = [
  migrateV0ToV1,
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
  migrateV4ToV5,
  migrateV5ToV6,
  migrateV6ToV7,
  migrateV7ToV8,
  migrateV8ToV9,
  migrateV9ToV10,
  migrateV10ToV11,
  migrateV11ToV12,
  migrateV12ToV13,
  migrateV13ToV14,
  migrateV14ToV15,
  migrateV15ToV16,
  migrateV16ToV17,
  migrateV17ToV18,
  migrateV18ToV19,
  migrateV19ToV20,
  migrateV20ToV21,
  migrateV21ToV22,
  migrateV22ToV23,
  migrateV23ToV24,
  migrateV24ToV25,
  migrateV25ToV26,
  migrateV26ToV27,
];

/**
 * Migrates older saves to the current schema. Runs only the steps newer than
 * the save's version (missing = 0) and stamps the result with
 * CURRENT_SCHEMA_VERSION.
 */
export function migrateSnapshot(snapshot: LeagueSnapshot): LeagueSnapshot {
  let next = snapshot;
  const from = typeof next.schemaVersion === 'number' ? next.schemaVersion : 0;
  if (from >= CURRENT_SCHEMA_VERSION) return next;
  for (let version = from; version < MIGRATION_STEPS.length; version++) {
    next = MIGRATION_STEPS[version](next);
  }
  return { ...next, schemaVersion: CURRENT_SCHEMA_VERSION };
}
