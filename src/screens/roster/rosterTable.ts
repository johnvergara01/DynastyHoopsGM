/**
 * Roster table column definitions, stat math and formatting helpers used by
 * RosterScreen and the player compare modal. Pure functions, no views.
 */
import type { Player, SeasonStats } from '../../engine/types';
import type { AttributeFilterKey } from '../../utils/playerFilters';

export type RatingCategory =
  | 'all'
  | 'stats'
  | 'advanced'
  | 'overview'
  | 'offense'
  | 'defense'
  | 'athleticism';

export type SortKey =
  | 'overall'
  | 'potential'
  | 'age'
  | 'rotationMinutes'
  | 'salary'
  | 'finishing'
  | 'closeRange'
  | 'midRange'
  | 'threePoint'
  | 'freeThrow'
  | 'passing'
  | 'ballHandling'
  | 'offensiveRebounding'
  | 'offenseIQ'
  | 'perimeterDefense'
  | 'interiorDefense'
  | 'steals'
  | 'blocks'
  | 'defensiveRebounding'
  | 'defenseIQ'
  | 'speed'
  | 'strength'
  | 'vertical'
  | 'hustle'
  | 'stamina'
  | 'durability'
  | 'gamesPlayed'
  | 'mpg'
  | 'ppg'
  | 'rpg'
  | 'apg'
  | 'spg'
  | 'bpg'
  | 'tpg'
  | 'fgPct'
  | 'threePtPct'
  | 'ftPct'
  | 'tsPct'
  | 'eFgPct'
  | 'usgPct'
  | 'astPct'
  | 'astTo'
  | 'p36'
  | 'r36'
  | 'a36';

export interface ColumnDef {
  key: SortKey;
  label: string;
  group: 'overview' | 'offense' | 'defense' | 'athleticism' | 'stats' | 'advanced';
  width?: number;
  getValue: (p: Player) => number;
  format?: (p: Player) => string;
  isRating?: boolean;
}

export const formatHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;

export const formatSalary = (salary: number) => {
  if (salary <= 0) return 'FA';
  return `$${(salary / 1_000_000).toFixed(1)}M`;
};

export const statPerGame = (total: number, gp: number) =>
  gp > 0 ? (total / gp).toFixed(1) : '—';

export const statPct = (made: number, attempted: number) =>
  attempted > 0 ? ((made / attempted) * 100).toFixed(1) : '—';

export const trueShootingPct = (s: SeasonStats) => {
  const denom = 2 * (s.fgAttempted + 0.44 * s.ftAttempted);
  return denom > 0 ? (s.points / denom) * 100 : 0;
};

export const effectiveFgPct = (s: SeasonStats) =>
  s.fgAttempted > 0 ? ((s.fgMade + 0.5 * s.threePtMade) / s.fgAttempted) * 100 : 0;

export const statPer36 = (total: number, minutes: number) =>
  minutes > 0 ? (total / minutes) * 36 : 0;

export const formatPer36 = (total: number, minutes: number) =>
  minutes > 0 ? statPer36(total, minutes).toFixed(1) : '—';

export interface TeamSeasonTotals {
  minutes: number;
  fgMade: number;
  fgAttempted: number;
  ftAttempted: number;
  turnovers: number;
}

export const usagePct = (s: SeasonStats, t?: TeamSeasonTotals) => {
  if (!t || s.minutes <= 0 || t.minutes <= 0) return 0;
  const teamPoss = t.fgAttempted + 0.44 * t.ftAttempted + t.turnovers;
  if (teamPoss <= 0) return 0;
  return (
    (100 * (s.fgAttempted + 0.44 * s.ftAttempted + s.turnovers) * (t.minutes / 5)) /
    (s.minutes * teamPoss)
  );
};

export const assistPctDenom = (s: SeasonStats, t: TeamSeasonTotals) =>
  (s.minutes / (t.minutes / 5)) * t.fgMade - s.fgMade;

export const assistPct = (s: SeasonStats, t?: TeamSeasonTotals) => {
  if (!t || s.minutes <= 0 || t.minutes <= 0) return 0;
  const denom = assistPctDenom(s, t);
  return denom > 0 ? (100 * s.assists) / denom : 0;
};

/** Rows rendered per batch — keeps the league-wide view (470 players) smooth. */
export const ROW_BATCH = 60;
/** Most rows mounted at once in the table body (a few batches). */
export const MAX_MOUNTED_ROWS = ROW_BATCH * 3;
/** Rows kept mounted above/below the viewport before a batch is dropped. */
export const ROW_KEEP_BUFFER = 600;
/** Height guess for rows that are not mounted yet (bottom spacer only). */
export const ROW_HEIGHT_FALLBACK = 48;

/** Stable default so memoized row elements do not rebuild on every render. */
export const EMPTY_WATCHLIST: string[] = [];

export const COLUMNS: ColumnDef[] = [
  { key: 'overall', label: 'OVR', group: 'overview', getValue: (p) => p.ratings.overall, isRating: true },
  { key: 'potential', label: 'POT', group: 'overview', getValue: (p) => p.ratings.potential, isRating: true },
  { key: 'age', label: 'AGE', group: 'overview', getValue: (p) => p.age },
  { key: 'rotationMinutes', label: 'MIN', group: 'overview', getValue: (p) => p.rotationMinutes },
  {
    key: 'salary',
    label: 'SAL',
    group: 'overview',
    width: 64,
    getValue: (p) => p.contract.annualSalary,
    format: (p) => formatSalary(p.contract.annualSalary),
  },

  // Offense
  { key: 'finishing', label: 'FIN', group: 'offense', getValue: (p) => p.ratings.finishing, isRating: true },
  { key: 'closeRange', label: 'CLS', group: 'offense', getValue: (p) => p.ratings.closeRange, isRating: true },
  { key: 'midRange', label: 'MID', group: 'offense', getValue: (p) => p.ratings.midRange, isRating: true },
  { key: 'threePoint', label: '3PT', group: 'offense', getValue: (p) => p.ratings.threePoint, isRating: true },
  { key: 'freeThrow', label: 'FT', group: 'offense', getValue: (p) => p.ratings.freeThrow, isRating: true },
  { key: 'passing', label: 'PAS', group: 'offense', getValue: (p) => p.ratings.passing, isRating: true },
  { key: 'ballHandling', label: 'HDL', group: 'offense', getValue: (p) => p.ratings.ballHandling, isRating: true },
  { key: 'offensiveRebounding', label: 'ORB', group: 'offense', getValue: (p) => p.ratings.offensiveRebounding, isRating: true },
  { key: 'offenseIQ', label: 'OIQ', group: 'offense', getValue: (p) => p.ratings.offenseIQ, isRating: true },

  // Defense
  { key: 'perimeterDefense', label: 'PER', group: 'defense', getValue: (p) => p.ratings.perimeterDefense, isRating: true },
  { key: 'interiorDefense', label: 'INT', group: 'defense', getValue: (p) => p.ratings.interiorDefense, isRating: true },
  { key: 'steals', label: 'STL', group: 'defense', getValue: (p) => p.ratings.steals, isRating: true },
  { key: 'blocks', label: 'BLK', group: 'defense', getValue: (p) => p.ratings.blocks, isRating: true },
  { key: 'defensiveRebounding', label: 'DRB', group: 'defense', getValue: (p) => p.ratings.defensiveRebounding, isRating: true },
  { key: 'defenseIQ', label: 'DIQ', group: 'defense', getValue: (p) => p.ratings.defenseIQ, isRating: true },

  // Athleticism
  { key: 'speed', label: 'SPD', group: 'athleticism', getValue: (p) => p.ratings.speed, isRating: true },
  { key: 'strength', label: 'STR', group: 'athleticism', getValue: (p) => p.ratings.strength, isRating: true },
  { key: 'vertical', label: 'VRT', group: 'athleticism', getValue: (p) => p.ratings.vertical, isRating: true },
  { key: 'hustle', label: 'HSL', group: 'athleticism', getValue: (p) => p.ratings.hustle, isRating: true },
  { key: 'stamina', label: 'STM', group: 'athleticism', getValue: (p) => p.ratings.stamina, isRating: true },
  { key: 'durability', label: 'DUR', group: 'athleticism', getValue: (p) => p.ratings.durability, isRating: true },
];

/** Season per-game stat columns, shown in the Season Stats table view. */
export const STAT_COLUMNS: ColumnDef[] = [
  {
    key: 'gamesPlayed',
    label: 'GP',
    group: 'stats',
    getValue: (p) => p.seasonStats.gamesPlayed,
    format: (p) => String(p.seasonStats.gamesPlayed),
  },
  {
    key: 'mpg',
    label: 'MPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.minutes / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.minutes, p.seasonStats.gamesPlayed),
  },
  {
    key: 'ppg',
    label: 'PPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.points / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.points, p.seasonStats.gamesPlayed),
  },
  {
    key: 'rpg',
    label: 'RPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.rebounds / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.rebounds, p.seasonStats.gamesPlayed),
  },
  {
    key: 'apg',
    label: 'APG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.assists / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.assists, p.seasonStats.gamesPlayed),
  },
  {
    key: 'spg',
    label: 'SPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.steals / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.steals, p.seasonStats.gamesPlayed),
  },
  {
    key: 'bpg',
    label: 'BPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.blocks / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.blocks, p.seasonStats.gamesPlayed),
  },
  {
    key: 'tpg',
    label: 'TPG',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.turnovers / p.seasonStats.gamesPlayed : 0,
    format: (p) => statPerGame(p.seasonStats.turnovers, p.seasonStats.gamesPlayed),
  },
  {
    key: 'fgPct',
    label: 'FG%',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.fgAttempted > 0 ? p.seasonStats.fgMade / p.seasonStats.fgAttempted : 0,
    format: (p) => statPct(p.seasonStats.fgMade, p.seasonStats.fgAttempted),
  },
  {
    key: 'threePtPct',
    label: '3P%',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.threePtAttempted > 0
        ? p.seasonStats.threePtMade / p.seasonStats.threePtAttempted
        : 0,
    format: (p) => statPct(p.seasonStats.threePtMade, p.seasonStats.threePtAttempted),
  },
  {
    key: 'ftPct',
    label: 'FT%',
    group: 'stats',
    getValue: (p) =>
      p.seasonStats.ftAttempted > 0 ? p.seasonStats.ftMade / p.seasonStats.ftAttempted : 0,
    format: (p) => statPct(p.seasonStats.ftMade, p.seasonStats.ftAttempted),
  },
];

/** Popular advanced rates and per-36 averages, shown in the Advanced Stats view. */
export type TeamTotalsLookup = (teamId: string | null | undefined) => TeamSeasonTotals | undefined;

export const makeAdvancedColumns = (getTeamTotals: TeamTotalsLookup): ColumnDef[] => [
  {
    key: 'gamesPlayed',
    label: 'GP',
    group: 'advanced',
    getValue: (p) => p.seasonStats.gamesPlayed,
    format: (p) => String(p.seasonStats.gamesPlayed),
  },
  {
    key: 'tsPct',
    label: 'TS%',
    group: 'advanced',
    getValue: (p) => trueShootingPct(p.seasonStats),
    format: (p) =>
      p.seasonStats.fgAttempted > 0 || p.seasonStats.ftAttempted > 0
        ? trueShootingPct(p.seasonStats).toFixed(1)
        : '—',
  },
  {
    key: 'eFgPct',
    label: 'eFG%',
    group: 'advanced',
    width: 50,
    getValue: (p) => effectiveFgPct(p.seasonStats),
    format: (p) =>
      p.seasonStats.fgAttempted > 0 ? effectiveFgPct(p.seasonStats).toFixed(1) : '—',
  },
  {
    key: 'usgPct',
    label: 'USG%',
    group: 'advanced',
    width: 50,
    getValue: (p) => usagePct(p.seasonStats, getTeamTotals(p.teamId)),
    format: (p) => {
      const s = p.seasonStats;
      const t = getTeamTotals(p.teamId);
      const teamPoss = t ? t.fgAttempted + 0.44 * t.ftAttempted + t.turnovers : 0;
      return t && t.minutes > 0 && s.minutes > 0 && teamPoss > 0
        ? usagePct(s, t).toFixed(1)
        : '—';
    },
  },
  {
    key: 'astPct',
    label: 'AST%',
    group: 'advanced',
    width: 50,
    getValue: (p) => assistPct(p.seasonStats, getTeamTotals(p.teamId)),
    format: (p) => {
      const s = p.seasonStats;
      const t = getTeamTotals(p.teamId);
      const denom = t && t.minutes > 0 ? assistPctDenom(s, t) : 0;
      return t && s.minutes > 0 && denom > 0 ? assistPct(s, t).toFixed(1) : '—';
    },
  },
  {
    key: 'astTo',
    label: 'AST/TO',
    group: 'advanced',
    width: 58,
    getValue: (p) =>
      p.seasonStats.turnovers > 0
        ? p.seasonStats.assists / p.seasonStats.turnovers
        : p.seasonStats.assists > 0
          ? 99
          : 0,
    format: (p) =>
      p.seasonStats.turnovers > 0
        ? (p.seasonStats.assists / p.seasonStats.turnovers).toFixed(2)
        : '—',
  },
  {
    key: 'p36',
    label: 'P36',
    group: 'advanced',
    getValue: (p) => statPer36(p.seasonStats.points, p.seasonStats.minutes),
    format: (p) => formatPer36(p.seasonStats.points, p.seasonStats.minutes),
  },
  {
    key: 'r36',
    label: 'R36',
    group: 'advanced',
    getValue: (p) => statPer36(p.seasonStats.rebounds, p.seasonStats.minutes),
    format: (p) => formatPer36(p.seasonStats.rebounds, p.seasonStats.minutes),
  },
  {
    key: 'a36',
    label: 'A36',
    group: 'advanced',
    getValue: (p) => statPer36(p.seasonStats.assists, p.seasonStats.minutes),
    format: (p) => formatPer36(p.seasonStats.assists, p.seasonStats.minutes),
  },
];

/** Attributes usable as filters, with display labels for the filter window. */
export const ATTRIBUTE_FILTER_OPTIONS = COLUMNS.filter(
  (c) => c.isRating && c.group !== 'overview'
).map((c) => ({ key: c.key as AttributeFilterKey, label: c.label }));
