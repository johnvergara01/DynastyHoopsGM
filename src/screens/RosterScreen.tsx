import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { RatingBar } from '../components/charts';
import { PlayerFilterModal } from '../components/PlayerFilterModal';
import { PlayerGameLog } from '../components/PlayerGameLog';
import { PlayerPortrait } from '../components/PlayerPortrait';
import { PlayerRatingsBreakdown } from '../components/PlayerRatingsBreakdown';
import { TeamLogo } from '../components/TeamLogo';
import { EmptyState, Icon, ModalShell, Reveal, Skeleton } from '../components/ui';
import { getPlayerArchetype } from '../engine/archetype';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  findTradePackages,
  getCareerHorizonYears,
  getExtensionAsk,
  getExtensionMaxYearsToAdd,
  getExtensionOffer,
  getSalaryFloor,
  apronTierLabel,
  getTeamPayroll,
  minimumSalaryFor,
  playerTradeValue,
} from '../engine/gmActions';
import { projectTeamFinances } from '../engine/finances';
import { isFreeAgent } from '../engine/generateLeague';
import { getWaiverPriorityOrder } from '../engine/waivers';
import { buyoutDeadMoneyFor } from '../engine/buyouts';
import { getMorale } from '../engine/morale';
import { isOnTradeBlock } from '../engine/tradeBlock';
import {
  isRestingTeam,
  normalizeTrainingFocus,
  normalizeTrainingIntensity,
  suggestedTraining,
  TRAINING_FOCUSES,
  TRAINING_INTENSITIES,
} from '../engine/training';
import { countTwoWayPlayers, MAX_TWO_WAY_PLAYERS } from '../engine/twoWay';
import { ntcAdjustedSalary, NTC_SALARY_PREMIUM } from '../engine/noTradeClause';
import { standardRosterCount } from '../engine/twoWayRules';
import type { TradeFinderPackage } from '../engine/gmActions';
import { findThreeTeamPackages } from '../engine/threeTeamTrades';
import type { ThreeTeamTradeFinderPackage } from '../engine/threeTeamTrades';
import { DefensiveSchemeStyle, FutureDraftPick, PickProtection, Player, PlayoffState, Position, ScheduledGame, SeasonStats, Team, TeamStrategy, TrainingFocus, TrainingIntensity } from '../engine/types';
import { GameSimulationResult } from '../engine/simulateGame';
import { ratingGrade, ratingGradeColor, ratingValueColor } from '../utils/grades';
import {
  DEF_PRESETS,
  DEF_STYLE_DETAILS,
  DEF_STYLE_LABELS,
  defStyleOf,
  OFF_PRESETS,
  OFF_STYLE_DETAILS,
  OFF_STYLE_LABELS,
  offStyleOf,
  OffStyle,
  profileForRoster,
  suggestedStrategy,
} from '../engine/teamStyle';
import { TYPE, textOn, Theme, useTheme, withAlpha } from '../theme';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import {
  clampRotationMinutes,
  GAME_TEAM_MINUTES,
  MAX_PLAYER_MINUTES,
} from '../app/lineupRules';
import {
  AttributeFilterKey,
  countActiveFilters,
  DEFAULT_PLAYER_FILTERS,
  filterPlayersByFilters,
  PlayerFilterState,
  playerFilterKey,
} from '../utils/playerFilters';

type RatingCategory =
  | 'all'
  | 'stats'
  | 'advanced'
  | 'overview'
  | 'offense'
  | 'defense'
  | 'athleticism';

type SortKey =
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

interface ColumnDef {
  key: SortKey;
  label: string;
  group: 'overview' | 'offense' | 'defense' | 'athleticism' | 'stats' | 'advanced';
  width?: number;
  getValue: (p: Player) => number;
  format?: (p: Player) => string;
  isRating?: boolean;
}

const formatHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;

const formatSalary = (salary: number) => {
  if (salary <= 0) return 'FA';
  return `$${(salary / 1_000_000).toFixed(1)}M`;
};

const statPerGame = (total: number, gp: number) =>
  gp > 0 ? (total / gp).toFixed(1) : '—';

const statPct = (made: number, attempted: number) =>
  attempted > 0 ? ((made / attempted) * 100).toFixed(1) : '—';

const trueShootingPct = (s: SeasonStats) => {
  const denom = 2 * (s.fgAttempted + 0.44 * s.ftAttempted);
  return denom > 0 ? (s.points / denom) * 100 : 0;
};

const effectiveFgPct = (s: SeasonStats) =>
  s.fgAttempted > 0 ? ((s.fgMade + 0.5 * s.threePtMade) / s.fgAttempted) * 100 : 0;

const statPer36 = (total: number, minutes: number) =>
  minutes > 0 ? (total / minutes) * 36 : 0;

const formatPer36 = (total: number, minutes: number) =>
  minutes > 0 ? statPer36(total, minutes).toFixed(1) : '—';

interface TeamSeasonTotals {
  minutes: number;
  fgMade: number;
  fgAttempted: number;
  ftAttempted: number;
  turnovers: number;
}

const usagePct = (s: SeasonStats, t?: TeamSeasonTotals) => {
  if (!t || s.minutes <= 0 || t.minutes <= 0) return 0;
  const teamPoss = t.fgAttempted + 0.44 * t.ftAttempted + t.turnovers;
  if (teamPoss <= 0) return 0;
  return (
    (100 * (s.fgAttempted + 0.44 * s.ftAttempted + s.turnovers) * (t.minutes / 5)) /
    (s.minutes * teamPoss)
  );
};

const assistPctDenom = (s: SeasonStats, t: TeamSeasonTotals) =>
  (s.minutes / (t.minutes / 5)) * t.fgMade - s.fgMade;

const assistPct = (s: SeasonStats, t?: TeamSeasonTotals) => {
  if (!t || s.minutes <= 0 || t.minutes <= 0) return 0;
  const denom = assistPctDenom(s, t);
  return denom > 0 ? (100 * s.assists) / denom : 0;
};

/** Rows rendered per batch — keeps the league-wide view (470 players) smooth. */
const ROW_BATCH = 60;
/** Most rows mounted at once in the table body (a few batches). */
const MAX_MOUNTED_ROWS = ROW_BATCH * 3;
/** Rows kept mounted above/below the viewport before a batch is dropped. */
const ROW_KEEP_BUFFER = 600;
/** Height guess for rows that are not mounted yet (bottom spacer only). */
const ROW_HEIGHT_FALLBACK = 48;

/** Stable default so memoized row elements do not rebuild on every render. */
const EMPTY_WATCHLIST: string[] = [];

const COLUMNS: ColumnDef[] = [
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
const STAT_COLUMNS: ColumnDef[] = [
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
type TeamTotalsLookup = (teamId: string | null | undefined) => TeamSeasonTotals | undefined;

const makeAdvancedColumns = (getTeamTotals: TeamTotalsLookup): ColumnDef[] => [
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
const ATTRIBUTE_FILTER_OPTIONS = COLUMNS.filter(
  (c) => c.isRating && c.group !== 'overview'
).map((c) => ({ key: c.key as AttributeFilterKey, label: c.label }));

interface RosterScreenProps {
  teams: Team[];
  players: Player[];
  salaryCap: number;
  userTeamId: string;
  onSignFreeAgent?: (
    playerId: string
  ) => { ok: boolean; error?: string; handled?: boolean } | void;
  onWaivePlayer?: (playerId: string) => { ok: boolean; error?: string } | void;
  onClaimWaiver?: (playerId: string) => { ok: boolean; error?: string } | void;
  onBuyoutPlayer?: (playerId: string) => { ok: boolean; error?: string } | void;
  onToggleTradeBlock?: (playerId: string) => void;
  onUpdateTrainingFocus?: (focus: TrainingFocus) => void;
  onUpdateTrainingIntensity?: (intensity: TrainingIntensity) => void;
  onUpdateMinutes?: (playerId: string, minutes: number) => void;
  /** Applies several minutes targets at once (bulk starter tweak, 240-minute team budget). */
  onUpdateMinutesBulk?: (targets: Record<string, number>) => void;
  onToggleStarter?: (playerId: string) => { ok: boolean; error?: string } | void;
  /** Called when a player card opens (Getting started checklist). */
  onPlayerOpened?: () => void;
  /** Runs a heavy search behind the global busy overlay. */
  onRunBusy?: (label: string, work: () => void | Promise<void>) => Promise<void>;
  onExtendPlayer?: (
    playerId: string,
    years: number,
    salary: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string };
  onAutoOptimizeTeam?: () => void;
  onUpdateStrategy?: (patch: Partial<TeamStrategy>) => void;
  /** AUTO: applies the suggested team style and training in one update. */
  onAutoTeamPlan?: (
    strategy: TeamStrategy,
    focus: TrainingFocus,
    intensity: TrainingIntensity
  ) => void;
  onTradeForPlayer?: (player: Player) => void;
  futurePicks?: FutureDraftPick[];
  seasonYear?: number;
  nextOpponentId?: string;
  /** Opens the Trade screen with a Trade Finder package's assets selected. */
  onUseTradePackage?: (pkg: TradeFinderPackage) => void;
  /** Executes a three-team Trade Finder package (both CPU teams already accept it). */
  onExecuteThreeTeamTrade?: (pkg: ThreeTeamTradeFinderPackage) => { ok: boolean; error?: string };
  /** Opens the Trade screen in three-team mode with a package's legs pre-filled. */
  onUseThreeTeamTradePackage?: (pkg: ThreeTeamTradeFinderPackage) => void;
  /** Starred players for the watchlist scope */
  watchlistIds?: string[];
  onToggleWatchlist?: (playerId: string) => void;
  /** Shows skeleton rows while players are still loading (cloud pull / first load). */
  loading?: boolean;
  /** League schedule + playoff state for the player detail game log. */
  schedule?: ScheduledGame[];
  playoffs?: PlayoffState | null;
  /** Lazy per-game box-score loader for the game log tab. */
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
}

export function RosterScreen({
  teams,
  players,
  salaryCap,
  userTeamId,
  nextOpponentId,
  onSignFreeAgent,
  onWaivePlayer,
  onClaimWaiver,
  onBuyoutPlayer,
  onToggleTradeBlock,
  onUpdateTrainingFocus,
  onUpdateTrainingIntensity,
  onUpdateMinutes,
  onUpdateMinutesBulk,
  onToggleStarter,
  onPlayerOpened,
  onExtendPlayer,
  onAutoOptimizeTeam,
  onUpdateStrategy,
  onAutoTeamPlan,
  onTradeForPlayer,
  futurePicks = [],
  seasonYear = 2026,
  onUseTradePackage,
  onExecuteThreeTeamTrade,
  onUseThreeTeamTradePackage,
  onRunBusy,
  watchlistIds = EMPTY_WATCHLIST,
  onToggleWatchlist,
  loading = false,
  schedule,
  playoffs,
  onLoadBoxScore,
}: RosterScreenProps) {
  const { theme, showValuations, showExactRatings, showIds, showPlayerNumbers } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const teamTotalsByTeam = useMemo(() => {
    const totals = new Map<string, TeamSeasonTotals>();
    for (const p of players) {
      if (!p.teamId) continue;
      let t = totals.get(p.teamId);
      if (!t) {
        t = { minutes: 0, fgMade: 0, fgAttempted: 0, ftAttempted: 0, turnovers: 0 };
        totals.set(p.teamId, t);
      }
      const s = p.seasonStats;
      t.minutes += s.minutes;
      t.fgMade += s.fgMade;
      t.fgAttempted += s.fgAttempted;
      t.ftAttempted += s.ftAttempted;
      t.turnovers += s.turnovers;
    }
    return totals;
  }, [players]);
  const advancedColumns = useMemo(
    () => makeAdvancedColumns((teamId) => (teamId ? teamTotalsByTeam.get(teamId) : undefined)),
    [teamTotalsByTeam]
  );
  const tableColumns = useMemo(
    () => [...COLUMNS, ...STAT_COLUMNS, ...advancedColumns],
    [advancedColumns]
  );
  // Column cell style objects are the same for every row; build them once.
  const colStyles = useMemo(() => {
    const result: Partial<Record<SortKey, StyleProp<ViewStyle>>> = {};
    for (const col of tableColumns) {
      result[col.key] = [styles.cell, { width: col.width ?? 44 }];
    }
    return result as Record<SortKey, StyleProp<ViewStyle>>;
  }, [styles, tableColumns]);
  const [selectedScope, setSelectedScopeState] = useState<string>(userTeamId || teams[0]?.id || 'FREE_AGENTS');
  const [filters, setFilters] = useState<PlayerFilterState>(DEFAULT_PLAYER_FILTERS);
  const [category, setCategory] = useState<RatingCategory>('all');
  const [sortKey, setSortKey] = useState<SortKey>('overall');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [finderPlayerId, setFinderPlayerId] = useState<string | null>(null);
  const [finderPackages, setFinderPackages] = useState<TradeFinderPackage[]>([]);
  const [finderThreePackages, setFinderThreePackages] = useState<
    ThreeTeamTradeFinderPackage[]
  >([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [teamPickerOpen, setTeamPickerOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendYears, setExtendYears] = useState(1);
  const [extendSalary, setExtendSalary] = useState(0);
  const [extendNoTrade, setExtendNoTrade] = useState(false);
  const [lineupEditOpen, setLineupEditOpen] = useState(false);
  const [stylePickerAxis, setStylePickerAxis] = useState<'offense' | 'defense' | null>(null);
  const [styleGuideOpen, setStyleGuideOpen] = useState(false);
  const [styleCollapsed, setStyleCollapsed] = useState(true);
  const [capDetailsOpen, setCapDetailsOpen] = useState(false);
  const [financeOpen, setFinanceOpen] = useState(false);
  const [financeYearOffset, setFinanceYearOffset] = useState(0);
  const [moreCategoriesOpen, setMoreCategoriesOpen] = useState(false);
  // Render window keyed to the current filter/sort — auto-resets on change
  // without an effect (react-hooks/set-state-in-effect).
  const filterKey = `${selectedScope}|${playerFilterKey(filters)}|${sortKey}|${sortAsc}`;

  const comparePlayers = useMemo(
    () => compareIds.map((id) => players.find((p) => p.id === id)).filter(Boolean) as Player[],
    [compareIds, players]
  );

  const toggleCompare = (playerId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(playerId)) return prev.filter((id) => id !== playerId);
      // Keep up to three players; adding a fourth drops the oldest pick.
      if (prev.length >= 3) return [...prev.slice(1), playerId];
      return [...prev, playerId];
    });
  };

  const allowTeamFilter = selectedScope === 'ALL_PLAYERS' || selectedScope === 'WATCHLIST';
  const activeFilterCount = countActiveFilters(filters);

  const inspectedPlayer = useMemo(
    () => players.find((p) => p.id === inspectedPlayerId) ?? null,
    [players, inspectedPlayerId]
  );
  // Tab inside the player detail window. The stored id makes a newly opened
  // player start on Overview without an effect.
  const [inspectedTabState, setInspectedTabState] = useState<{
    id: string | null;
    tab: 'overview' | 'games' | 'actions';
  }>({ id: null, tab: 'overview' });
  const inspectedTab =
    inspectedTabState.id === inspectedPlayerId ? inspectedTabState.tab : 'overview';
  const selectInspectedTab = (tab: 'overview' | 'games' | 'actions') => {
    hapticSelection();
    setInspectedTabState({ id: inspectedPlayerId, tab });
  };

  const finderPlayer = useMemo(
    () => players.find((p) => p.id === finderPlayerId) ?? null,
    [players, finderPlayerId]
  );

  const runTradeFinder = (player: Player) => {
    const search = () => {
      const direct = findTradePackages(
        userTeamId,
        player.id,
        teams,
        players,
        futurePicks,
        seasonYear,
        salaryCap
      );
      setFinderPackages(direct);
      // Three-team deals are the fallback when no two-team package fills the list.
      setFinderThreePackages(
        direct.length < 5
          ? findThreeTeamPackages(
              userTeamId,
              player.id,
              teams,
              players,
              futurePicks,
              seasonYear,
              salaryCap
            )
          : []
      );
      setFinderPlayerId(player.id);
      // Hide the player card while the finder window is open (no nested modals).
      setInspectedPlayerId(null);
    };
    if (onRunBusy) void onRunBusy('Searching for trades...', async () => search());
    else search();
  };

  const closeTradeFinder = () => {
    setFinderPlayerId(null);
    setFinderPackages([]);
    setFinderThreePackages([]);
  };

  const finderAssetLabel = (
    playerIds: string[],
    pickIds: string[],
    protections?: Record<string, PickProtection>
  ): string => {
    const playerNames = playerIds.map((id) => {
      const p = players.find((x) => x.id === id);
      return p
        ? `${p.firstName} ${p.lastName} (${p.position}, ${p.ratings.overall} OVR)`
        : id;
    });
    const pickNames = pickIds.map((id) => {
      const fp = futurePicks.find((x) => x.id === id);
      if (!fp) return 'pick';
      const prot = protections?.[id] ?? fp.protection;
      const protLabel = prot
        ? ` (${prot.lottery ? 'Lottery' : `Top ${prot.topN}`} protected thru ${prot.throughYear}, then ${
            prot.fallback === 'second' ? '2nd' : '1st'
          })`
        : '';
      return `${fp.seasonYear} R${fp.round}${protLabel}`;
    });
    return [...playerNames, ...pickNames].join(', ') || 'nothing';
  };

  const confirmThreeTeamTrade = (pkg: ThreeTeamTradeFinderPackage) => {
    const summary = [
      ...pkg.legs.map((leg) => {
        const from = teams.find((t) => t.id === leg.fromTeamId)?.abbreviation ?? leg.fromTeamId;
        const to = teams.find((t) => t.id === leg.toTeamId)?.abbreviation ?? leg.toTeamId;
        return `${from} → ${to}: ${finderAssetLabel(leg.playerIds, leg.pickIds, pkg.pickProtections)}`;
      }),
      ...(pkg.pickSwaps && Object.keys(pkg.pickSwaps).length > 0
        ? [`Swap: ${finderSwapLabel(pkg)}`]
        : []),
    ].join('\n');
    Alert.alert('Execute three-team trade?', summary, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Trade',
        onPress: () => {
          const res = onExecuteThreeTeamTrade?.(pkg);
          if (res?.ok) {
            closeTradeFinder();
          } else {
            Alert.alert('Trade rejected', res?.error ?? 'The trade could not be completed.');
          }
        },
      },
    ]);
  };

  const finderSwapLabel = (pkg: { pickSwaps?: Record<string, string> }): string => {
    if (!pkg.pickSwaps) return '';
    return Object.entries(pkg.pickSwaps)
      .map(([pickId, holderId]) => {
        const fp = futurePicks.find((x) => x.id === pickId);
        if (!fp) return '';
        const holder =
          holderId === userTeamId ? 'You' : (teams.find((t) => t.id === holderId)?.abbreviation ?? holderId);
        const original = teams.find((t) => t.id === fp.originalTeamId)?.abbreviation ?? fp.originalTeamId;
        return `${holder} can swap ${original}'s ${fp.seasonYear} 1st`;
      })
      .filter(Boolean)
      .join(', ');
  };

  const openFinderPackage = (pkg: TradeFinderPackage) => {
    onUseTradePackage?.(pkg);
    closeTradeFinder();
  };

  const openThreeTeamPackage = (pkg: ThreeTeamTradeFinderPackage) => {
    onUseThreeTeamTradePackage?.(pkg);
    closeTradeFinder();
  };

  const waiverRank = useMemo(() => {
    const idx = getWaiverPriorityOrder(teams).findIndex((t) => t.id === userTeamId);
    return idx >= 0 ? idx + 1 : null;
  }, [teams, userTeamId]);

  const selectedTeam = useMemo(
    () => teams.find((t) => t.id === selectedScope) ?? null,
    [teams, selectedScope]
  );

  const teamMap = useMemo(() => {
    const map = new Map<string, Team>();
    for (const t of teams) map.set(t.id, t);
    return map;
  }, [teams]);

  // Team picker lists franchises alphabetically by city name.
  const sortedTeams = useMemo(
    () =>
      [...teams].sort(
        (a, b) =>
          a.city.toLowerCase().localeCompare(b.city.toLowerCase()) ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      ),
    [teams]
  );

  const watchlistSet = useMemo(() => new Set(watchlistIds), [watchlistIds]);

  // Standard roster count (two-way deals live in separate slots and do not
  // count toward the 15-man limit).
  const selectedRosterCount = useMemo(
    () => (selectedTeam ? standardRosterCount(players, selectedTeam.id) : 0),
    [players, selectedTeam]
  );
  const selectedTwoWayCount = useMemo(
    () => (selectedTeam ? countTwoWayPlayers(selectedTeam.id, players) : 0),
    [players, selectedTeam]
  );

  const freeAgentCount = useMemo(() => players.filter(isFreeAgent).length, [players]);

  const userRosterSorted = useMemo(
    () =>
      players
        .filter((p) => p.teamId === userTeamId)
        .sort((a, b) => b.rotationMinutes - a.rotationMinutes),
    [players, userTeamId]
  );

  const userStarterIds = useMemo(
    () => teams.find((t) => t.id === userTeamId)?.startingLineupIds ?? [],
    [teams, userTeamId]
  );
  const starterSet = useMemo(() => new Set(userStarterIds), [userStarterIds]);

  const positionMinutes = useMemo(() => {
    const sums: Record<Position, number> = { PG: 0, SG: 0, SF: 0, PF: 0, C: 0 };
    for (const p of userRosterSorted) sums[p.position] += p.rotationMinutes;
    return sums;
  }, [userRosterSorted]);

  const totalRotationMinutes = useMemo(
    () => userRosterSorted.reduce((sum, p) => sum + p.rotationMinutes, 0),
    [userRosterSorted]
  );
  const canAddStarterMinutes = useMemo(
    () =>
      totalRotationMinutes < GAME_TEAM_MINUTES &&
      userRosterSorted.some(
        (p) => starterSet.has(p.id) && p.rotationMinutes < MAX_PLAYER_MINUTES
      ),
    [totalRotationMinutes, userRosterSorted, starterSet]
  );
  const canRemoveStarterMinutes = useMemo(
    () =>
      userRosterSorted.some((p) => starterSet.has(p.id) && p.rotationMinutes > 0),
    [userRosterSorted, starterSet]
  );
  const inspectedMinusMinutes = inspectedPlayer
    ? clampRotationMinutes(inspectedPlayer.rotationMinutes - 2)
    : 0;
  const inspectedPlusMinutes = inspectedPlayer
    ? clampRotationMinutes(inspectedPlayer.rotationMinutes + 2)
    : 0;
  const canDecreaseInspected =
    inspectedPlayer !== null &&
    inspectedPlayer.teamId === userTeamId &&
    inspectedMinusMinutes !== inspectedPlayer.rotationMinutes;
  const canIncreaseInspected =
    inspectedPlayer !== null &&
    inspectedPlayer.teamId === userTeamId &&
    inspectedPlusMinutes > inspectedPlayer.rotationMinutes &&
    totalRotationMinutes +
      (inspectedPlusMinutes - inspectedPlayer.rotationMinutes) <=
      GAME_TEAM_MINUTES;

  // Bulk rotation tweak: add or subtract minutes for every starter at once.
  // Clamped to 0-42 per player and the 240-minute team budget; unchanged
  // players are skipped.
  const adjustStarterMinutes = useCallback(
    (delta: number) => {
      const targets: Record<string, number> = {};
      for (const p of userRosterSorted) {
        if (!starterSet.has(p.id)) continue;
        const next = clampRotationMinutes(p.rotationMinutes + delta);
        if (next !== p.rotationMinutes) targets[p.id] = next;
      }
      if (Object.keys(targets).length === 0) return;
      hapticSelection();
      if (onUpdateMinutesBulk) {
        onUpdateMinutesBulk(targets);
        return;
      }
      if (!onUpdateMinutes) return;
      for (const [id, next] of Object.entries(targets)) onUpdateMinutes(id, next);
    },
    [onUpdateMinutes, onUpdateMinutesBulk, userRosterSorted, starterSet]
  );

  const suggestedTeamStyle = useMemo(
    () =>
      selectedTeam?.id === userTeamId
        ? suggestedStrategy(profileForRoster(userRosterSorted))
        : null,
    [selectedTeam?.id, userTeamId, userRosterSorted]
  );

  const matchupStyle = useMemo(() => {
    const opponent = teams.find((t) => t.id === nextOpponentId);
    if (!opponent || selectedTeam?.id !== userTeamId) return null;
    return suggestedStrategy(profileForRoster(userRosterSorted), {
      profile: profileForRoster(players.filter((p) => p.teamId === opponent.id), (p) => p.injury ? 0 : p.rotationMinutes),
      strategy: opponent.strategy,
    });
  }, [teams, players, nextOpponentId, selectedTeam?.id, userTeamId, userRosterSorted]);

  const suggestedRosterTraining = useMemo(
    () => (selectedTeam?.id === userTeamId ? suggestedTraining(userRosterSorted) : null),
    [selectedTeam?.id, userTeamId, userRosterSorted]
  );

  const visibleColumns = useMemo(() => {
    const cols =
      category === 'stats'
        ? STAT_COLUMNS
        : category === 'advanced'
          ? advancedColumns
          : category === 'all'
          ? COLUMNS
          : COLUMNS.filter((c) => c.group === 'overview' || c.group === category);
    // Rotation minutes only matter on the user's own team — hide the column
    // for other franchises, free agents, watchlist, and league-wide views.
    return selectedScope === userTeamId
      ? cols
      : cols.filter((c) => c.key !== 'rotationMinutes');
  }, [category, selectedScope, userTeamId, advancedColumns]);

  const scopePlayers = useMemo(() => {
    if (selectedScope === 'FREE_AGENTS') return players.filter(isFreeAgent);
    if (selectedScope === 'ALL_PLAYERS') return players;
    if (selectedScope === 'WATCHLIST') {
      return players.filter((p) => watchlistSet.has(p.id));
    }
    return players.filter((p) => p.teamId === selectedScope);
  }, [players, selectedScope, watchlistSet]);

  const filteredPlayers = useMemo(() => {
    const matched = filterPlayersByFilters(scopePlayers, teams, filters, allowTeamFilter);
    const colDef = tableColumns.find((c) => c.key === sortKey) ?? COLUMNS[0];
    return [...matched].sort((a, b) => {
      const diff = colDef.getValue(a) - colDef.getValue(b);
      return sortAsc ? diff : -diff;
    });
  }, [scopePlayers, teams, filters, allowTeamFilter, sortKey, sortAsc, tableColumns]);

  const payroll = useMemo(() => {
    if (
      selectedScope === 'FREE_AGENTS' ||
      selectedScope === 'ALL_PLAYERS' ||
      selectedScope === 'WATCHLIST'
    )
      return 0;
    return getTeamPayroll(selectedScope, players, teams);
  }, [players, selectedScope, teams]);

  const deadMoney = useMemo(() => {
    if (
      selectedScope === 'FREE_AGENTS' ||
      selectedScope === 'ALL_PLAYERS' ||
      selectedScope === 'WATCHLIST'
    )
      return 0;
    const team = teams.find((t) => t.id === selectedScope);
    return (team?.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
  }, [selectedScope, teams]);

  // Extra cap items stay behind a compact toggle so the team banner stays short.
  const capDetails = useMemo(() => {
    if (!selectedTeam) return [];
    const notes: string[] = [];
    if (deadMoney > 0) notes.push(`Dead money $${(deadMoney / 1_000_000).toFixed(1)}M`);
    const apron = apronTierLabel(payroll, salaryCap);
    if (apron) notes.push(apron);
    const floor = getSalaryFloor(salaryCap);
    if (payroll < floor) {
      notes.push(`Below floor $${(floor / 1_000_000).toFixed(0)}M`);
    }
    if (selectedTeam.id === userTeamId && selectedTeam.usedMidLevelException) {
      notes.push('MLE used');
    }
    if (
      selectedTeam.id === userTeamId &&
      (selectedTeam.tradeExceptionAmount ?? 0) > 0
    ) {
      notes.push(
        `TPE $${((selectedTeam.tradeExceptionAmount ?? 0) / 1_000_000).toFixed(1)}M`
      );
    }
    if (selectedTeam.id === userTeamId && waiverRank) notes.push(`Waiver #${waiverRank}`);
    return notes;
  }, [selectedTeam, deadMoney, payroll, salaryCap, userTeamId, waiverRank]);

  // Contracts and cap situation for this season and the next five seasons.
  const financeSeasons = useMemo(
    () =>
      selectedTeam
        ? projectTeamFinances(selectedTeam.id, players, teams, seasonYear, salaryCap)
        : [],
    [selectedTeam, players, teams, seasonYear, salaryCap]
  );
  const safeFinanceIdx = Math.min(
    Math.max(0, financeYearOffset),
    Math.max(0, financeSeasons.length - 1)
  );
  const financeSelected = financeSeasons[safeFinanceIdx] ?? null;

  const styleSummary = useMemo(() => {
    if (!selectedTeam) return '';
    const parts = [
      `Offense: ${OFF_STYLE_LABELS[offStyleOf(selectedTeam.strategy)]}`,
      `Defense: ${DEF_STYLE_LABELS[defStyleOf(selectedTeam)]}`,
    ];
    if (selectedTeam.id === userTeamId) {
      const storedFocus = normalizeTrainingFocus(selectedTeam);
      const focusValue = storedFocus === 'none' ? 'offense' : storedFocus;
      const focusLabel =
        TRAINING_FOCUSES.find((f) => f.value === focusValue)?.label ?? 'Offense';
      const intensityValue = isRestingTeam(selectedTeam)
        ? 'rest'
        : normalizeTrainingIntensity(selectedTeam);
      const intensityLabel =
        TRAINING_INTENSITIES.find((i) => i.value === intensityValue)?.label ?? 'Low';
      parts.push(`Training: ${focusLabel}/${intensityLabel}`);
    }
    return parts.join(' · ');
  }, [selectedTeam, userTeamId]);

  const isSubsetCategory =
    category === 'offense' || category === 'defense' || category === 'athleticism';

  // Sliding render window: keeps the mounted row count bounded while scrolling.
  // Dropped top rows are replaced by a spacer with their measured height, so
  // the layout above the viewport stays the same and visible rows do not jump.
  const [rowWindow, setRowWindow] = useState({
    key: '',
    start: 0,
    end: ROW_BATCH,
    topHeight: 0,
  });
  const rowWindowRef = useRef(rowWindow);
  const tableScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Clear the stored sliding window and jump the table to the top. Called from
  // every scope/filter/sort handler so returning to an old filter never restores
  // a stale scrolled window at scroll offset 0.
  const resetTableWindow = () => {
    const reset = { key: '', start: 0, end: ROW_BATCH, topHeight: 0 };
    rowWindowRef.current = reset;
    setRowWindow(reset);
    tableScrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const rowHeightsRef = useRef<Map<string, number>>(new Map());
  const rowHeightSumRef = useRef(0);
  const rowHeightAvgRef = useRef(ROW_HEIGHT_FALLBACK);
  const rowHeightVersionRef = useRef(0);
  const heightPrefixRef = useRef<{
    version: number;
    filterKey: string;
    total: number;
    prefix: number[];
  } | null>(null);

  const recordRowHeight = useCallback((id: string, height: number) => {
    if (!(height > 0)) return;
    const heights = rowHeightsRef.current;
    const prev = heights.get(id);
    if (prev === height) return;
    heights.set(id, height);
    rowHeightSumRef.current += prev === undefined ? height : height - prev;
    rowHeightAvgRef.current = rowHeightSumRef.current / heights.size;
    rowHeightVersionRef.current += 1;
  }, []);

  const totalPlayers = filteredPlayers.length;
  const activeWindow =
    rowWindow.key === filterKey
      ? rowWindow
      : {
          key: filterKey,
          start: 0,
          end: Math.min(ROW_BATCH, totalPlayers),
          topHeight: 0,
        };
  const shownEnd = Math.min(activeWindow.end, totalPlayers);
  const shownPlayers = useMemo(
    () => filteredPlayers.slice(activeWindow.start, activeWindow.end),
    [filteredPlayers, activeWindow.start, activeWindow.end]
  );
  const topSpacerHeight = activeWindow.start > 0 ? activeWindow.topHeight : 0;
  const bottomSpacerHeight =
    Math.max(0, totalPlayers - shownEnd) * ROW_HEIGHT_FALLBACK;

  // Frozen header: the column header lives in its own horizontal ScrollView
  // above the vertically-scrolling body. The two horizontal scrolls mirror
  // each other's offset, throttled to one scrollTo per animation frame —
  // syncing on every native scroll event makes the pair stutter.
  const headerHScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const bodyHScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lastHeaderX = useRef(0);
  const lastBodyX = useRef(0);
  // Which view is currently receiving programmatic scrollTo commands. Its
  // onScroll events are echoes, not user input — propagating them back
  // causes an oscillation that looks like stutter. With echoes suppressed,
  // scrollTo can run per-event with no added frame of latency.
  const syncingView = useRef<'header' | 'body' | null>(null);
  const syncTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clear the scroll-sync timer if the screen unmounts mid-scroll
  useEffect(
    () => () => {
      if (syncTimeout.current) clearTimeout(syncTimeout.current);
    },
    []
  );

  const scheduleHSync = (target: 'header' | 'body', x: number) => {
    syncingView.current = target;
    if (syncTimeout.current) clearTimeout(syncTimeout.current);
    syncTimeout.current = setTimeout(() => {
      syncingView.current = null;
    }, 120);
    const ref = target === 'header' ? headerHScrollRef : bodyHScrollRef;
    ref.current?.scrollTo({ x, animated: false });
  };

  const handleHeaderScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    lastHeaderX.current = x;
    if (syncingView.current === 'header') return;
    if (Math.abs(x - lastBodyX.current) > 2) {
      lastBodyX.current = x;
      scheduleHSync('body', x);
    }
  };

  const handleBodyHScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    lastBodyX.current = x;
    if (syncingView.current === 'body') return;
    if (Math.abs(x - lastHeaderX.current) > 2) {
      lastHeaderX.current = x;
      scheduleHSync('header', x);
    }
  };

  const handleTableScroll = (e: {
    nativeEvent: {
      layoutMeasurement: { height: number };
      contentOffset: { y: number };
    };
  }) => {
    const { layoutMeasurement, contentOffset } = e.nativeEvent;
    const total = filteredPlayers.length;
    if (total === 0) return;
    const stored = rowWindowRef.current;
    const base =
      stored.key === filterKey
        ? stored
        : {
            key: filterKey,
            start: 0,
            end: Math.min(ROW_BATCH, total),
            topHeight: 0,
          };
    let start = base.start;
    let end = base.end;
    let topHeight = base.topHeight;
    const y = contentOffset.y;
    const viewportH = layoutMeasurement.height;
    const heights = rowHeightsRef.current;

    // Cache prefix sums of row heights so each scroll event uses O(1) range
    // sums instead of rescanning rows up to three times.
    const version = rowHeightVersionRef.current;
    let prefixCache = heightPrefixRef.current;
    if (
      !prefixCache ||
      prefixCache.version !== version ||
      prefixCache.filterKey !== filterKey ||
      prefixCache.total !== total
    ) {
      const prefix = new Array<number>(total + 1);
      prefix[0] = 0;
      let running = 0;
      for (let i = 0; i < total; i++) {
        running += heights.get(filteredPlayers[i].id) ?? rowHeightAvgRef.current;
        prefix[i + 1] = running;
      }
      prefixCache = { version, filterKey, total, prefix };
      heightPrefixRef.current = prefixCache;
    }
    const prefix = prefixCache.prefix;
    const sumHeights = (from: number, to: number) =>
      prefix[Math.min(to, total)] - prefix[Math.min(from, total)];

    // Load the next batch when the viewport nears the bottom of mounted rows.
    if (end < total && y + viewportH > topHeight + sumHeights(start, end) - 500) {
      end = Math.min(total, end + ROW_BATCH);
    }

    // Bring rows back above the window as the user scrolls up toward its top.
    if (start > 0 && y - topHeight < viewportH) {
      const nextStart = Math.max(0, start - ROW_BATCH);
      topHeight = Math.max(0, topHeight - sumHeights(nextStart, start));
      start = nextStart;
    }

    // Drop batches far above the viewport. Only trim when every dropped row
    // has a measured height, so the spacer never changes the scroll height.
    while (end - start > MAX_MOUNTED_ROWS && start + ROW_BATCH <= end) {
      let batchHeight = 0;
      let complete = true;
      for (let i = start; i < start + ROW_BATCH; i++) {
        const h = heights.get(filteredPlayers[i].id);
        if (h === undefined) {
          complete = false;
          break;
        }
        batchHeight += h;
      }
      if (!complete || y - topHeight <= batchHeight + ROW_KEEP_BUFFER) break;
      topHeight += batchHeight;
      start += ROW_BATCH;
    }

    // Drop batches far below the viewport (no offset change needed).
    while (end - start > MAX_MOUNTED_ROWS && start + ROW_BATCH < end) {
      const newEnd = end - ROW_BATCH;
      const batchTop = topHeight + sumHeights(start, newEnd);
      if (batchTop <= y + viewportH + ROW_KEEP_BUFFER) break;
      end = newEnd;
    }

    if (start !== base.start || end !== base.end || topHeight !== base.topHeight) {
      const next = { key: filterKey, start, end, topHeight };
      rowWindowRef.current = next;
      setRowWindow(next);
    }
  };

  // Keep the table rows as one memoized block. Opening the player popup only
  // changes inspectedPlayerId; without this, every tap rebuilt all mounted
  // rows (up to 60+ in All Players), which delayed the popup on Android.
  const tableRows = useMemo(
    () =>
      shownPlayers.map((item, index) => {
        const rowNumber = activeWindow.start + index;
        const isStarter = starterSet.has(item.id);
        const teamTag =
          selectedScope === 'ALL_PLAYERS' || selectedScope === 'WATCHLIST'
            ? `${item.teamId ? teamMap.get(item.teamId)?.abbreviation ?? '—' : 'FA'} • `
            : '';
        return (
          <View
            key={item.id}
            style={[styles.row, rowNumber % 2 === 1 && styles.altRow]}
            onLayout={(ev) => recordRowHeight(item.id, ev.nativeEvent.layout.height)}
          >
            <TouchableOpacity
              style={styles.playerCol}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.firstName} ${item.lastName}`}
              onPress={() => {
                hapticSelection();
                setInspectedPlayerId(item.id);
                setExtendOpen(false);
                onPlayerOpened?.();
              }}
            >
              <View style={styles.playerNameRow}>
                {isStarter && (
                  <View style={styles.starterBadge}>
                    <Text style={styles.starterBadgeText}>S</Text>
                  </View>
                )}
                <Text style={styles.playerName} numberOfLines={1}>
                  {item.firstName} {item.lastName}
                </Text>
                {watchlistSet.has(item.id) && (
                  <Icon name="star-filled" size={11} color={theme.goldLight} />
                )}
              </View>
              <View style={styles.playerMetaRow}>
                <View style={styles.posPill}>
                  <Text style={styles.posPillText}>
                    {item.position}
                    {item.secondaryPosition ? `/${item.secondaryPosition}` : ''}
                  </Text>
                </View>
                <Text style={styles.playerMeta} numberOfLines={1}>
                  {teamTag}
                  {item.contract.twoWay ? '• 2W • ' : ''}
                  {formatHeight(item.heightInches)} • #{item.jerseyNumber}
                  {item.onWaivers ? ' • ON WAIVERS' : ''}
                </Text>
                {item.injury && item.injury.daysRemaining > 0 && (
                  <View style={styles.injuryPill}>
                    <Text style={styles.injuryPillText}>
                      {item.injury.seasonEnding ? 'OUT' : `INJ ${item.injury.daysRemaining}d`}
                    </Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>

            {visibleColumns.map((col) => {
              const numVal = col.getValue(item);
              // Attribute ratings display as letter grades for everyone
              const grade =
                !showExactRatings &&
                col.isRating &&
                col.key !== 'overall' &&
                col.key !== 'potential'
                  ? ratingGrade(numVal)
                  : null;
              const display = grade ?? (col.format ? col.format(item) : String(numVal));
              return (
                <View key={col.key} style={colStyles[col.key]}>
                  <Text
                    style={[
                      styles.cellText,
                      col.isRating && {
                        color: grade
                          ? ratingGradeColor(grade)
                          : ratingValueColor(numVal),
                        fontWeight: '700',
                      },
                    ]}
                  >
                    {display}
                  </Text>
                </View>
              );
            })}
          </View>
        );
      }),
    [
      shownPlayers,
      activeWindow.start,
      starterSet,
      selectedScope,
      teamMap,
      watchlistSet,
      visibleColumns,
      colStyles,
      styles,
      recordRowHeight,
      onPlayerOpened,
      theme.goldLight,
      showExactRatings,
    ]
  );

  const selectScope = (scope: string) => {
    hapticSelection();
    resetTableWindow();
    setSelectedScopeState(scope);
  };

  const cycleTeam = (dir: -1 | 1) => {
    const scopes = [
      ...sortedTeams.map((t) => t.id),
      'FREE_AGENTS',
      'ALL_PLAYERS',
      'WATCHLIST',
    ];
    const idx = scopes.indexOf(selectedScope);
    const nextIdx = (idx + dir + scopes.length) % scopes.length;
    selectScope(scopes[nextIdx]);
  };

  const handleSort = (key: SortKey) => {
    hapticSelection();
    resetTableWindow();
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  return (
    <View style={styles.wrapper}>
      {/* One vertical scroll for the whole page: the team banner, tools and
          table header scroll away together so the roster can use the full screen. */}
      <ScrollView
        ref={tableScrollRef}
        style={styles.pageScroll}
        contentContainerStyle={styles.pageContent}
        onScroll={handleTableScroll}
        scrollEventThrottle={50}
      >
      {(() => {
        const bannerBg = selectedTeam ? selectedTeam.logo.primaryColor : theme.border;
        const bannerFg = selectedTeam ? textOn(bannerBg) : theme.text;
        return (
      <View
        style={[
          styles.banner,
          {
            backgroundColor: bannerBg,
            borderColor: withAlpha(bannerFg, 0.16),
          },
        ]}
      >
        <TouchableOpacity
          style={[styles.navArrow, { backgroundColor: withAlpha(bannerFg, 0.16) }]}
          onPress={() => cycleTeam(-1)}
          accessibilityRole="button"
          accessibilityLabel="Previous team or list"
        >
          <Icon name="chevron-left" size={18} color={bannerFg} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.bannerCenter}
          onPress={() => setTeamPickerOpen(true)}
          activeOpacity={0.7}
        >
          {selectedTeam && <TeamLogo logo={selectedTeam.logo} size={32} />}
          <View style={styles.bannerTextColumn}>
            <Text style={[styles.bannerTitle, { color: bannerFg }]}>
              {selectedTeam
                ? `${selectedTeam.city} ${selectedTeam.name} (${selectedTeam.abbreviation})`
                : selectedScope === 'ALL_PLAYERS'
                  ? 'All League Players'
                  : selectedScope === 'WATCHLIST'
                    ? 'Watchlist'
                    : 'Unsigned Free Agents'}
            </Text>
            <Text style={[styles.bannerSub, { color: withAlpha(bannerFg, 0.85) }]}>
              {selectedTeam
                ? `${selectedRosterCount}/15 Roster${selectedTwoWayCount > 0 ? ` (+${selectedTwoWayCount}/${MAX_TWO_WAY_PLAYERS} two-way)` : ''} • Payroll: $${(payroll / 1_000_000).toFixed(1)}M / $${(salaryCap / 1_000_000).toFixed(1)}M`
                : selectedScope === 'ALL_PLAYERS'
                  ? `${filteredPlayers.length} Players League-Wide`
                  : selectedScope === 'WATCHLIST'
                    ? `${filteredPlayers.length} Starred Players`
                    : `${filteredPlayers.length} Available Free Agents`}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navArrow, { backgroundColor: withAlpha(bannerFg, 0.16) }]}
          onPress={() => cycleTeam(1)}
          accessibilityRole="button"
          accessibilityLabel="Next team or list"
        >
          <Icon name="chevron-right" size={18} color={bannerFg} />
        </TouchableOpacity>
      </View>
        );
      })()}

      {selectedTeam && capDetails.length > 0 && (
        <View style={styles.capDetailsWrap}>
          <View style={styles.capDetailsBtnRow}>
                      <TouchableOpacity
              style={styles.capDetailsToggle}
              activeOpacity={0.7}
              onPress={() => {
                hapticSelection();
                setCapDetailsOpen((v) => !v);
              }}
              accessibilityRole="button"
            accessibilityLabel={
              capDetailsOpen ? 'Hide cap details' : 'Show cap details'
            }
            accessibilityState={{ expanded: capDetailsOpen }}
          >
            <Text style={styles.capDetailsToggleText}>Cap details</Text>
            <Icon
              name={capDetailsOpen ? 'chevron-down' : 'chevron-right'}
              size={14}
              color={theme.accentText}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.capDetailsToggle}
            activeOpacity={0.7}
            onPress={() => {
              hapticSelection();
              setFinanceYearOffset(0);
              setFinanceOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Open future finances"
          >
            <Text style={styles.capDetailsToggleText}>Future finances</Text>
            <Icon name="chevron-right" size={14} color={theme.accentText} />
          </TouchableOpacity>
          </View>
          {capDetailsOpen && (
            <Reveal>
              <Text style={styles.capDetailsText}>{capDetails.join(' · ')}</Text>
            </Reveal>
          )}
        </View>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.quickScroll}
        contentContainerStyle={styles.quickRow}
      >
        <TouchableOpacity
          style={[styles.chip, selectedScope === (userTeamId || teams[0]?.id) && styles.chipActive]}
          onPress={() => selectScope(userTeamId || teams[0]?.id || 'FREE_AGENTS')}
        >
          <Text
            style={[
              styles.chipText,
              selectedScope === (userTeamId || teams[0]?.id) && styles.chipTextActive,
            ]}
          >
            My Team
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'FREE_AGENTS' && styles.chipActive]}
          onPress={() => selectScope('FREE_AGENTS')}
        >
          <Text
            style={[
              styles.chipText,
              selectedScope === 'FREE_AGENTS' && styles.chipTextActive,
            ]}
          >
            Free Agents ({freeAgentCount})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'ALL_PLAYERS' && styles.chipActive]}
          onPress={() => selectScope('ALL_PLAYERS')}
        >
          <Text
            style={[
              styles.chipText,
              selectedScope === 'ALL_PLAYERS' && styles.chipTextActive,
            ]}
          >
            All Players ({players.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'WATCHLIST' && styles.chipActive]}
          onPress={() => selectScope('WATCHLIST')}
        >
          <View style={styles.chipContent}>
            <Icon
              name={selectedScope === 'WATCHLIST' ? 'star-filled' : 'star'}
              size={12}
              color={selectedScope === 'WATCHLIST' ? theme.accentText : theme.textMuted}
            />
            <Text
              style={[
                styles.chipText,
                selectedScope === 'WATCHLIST' && styles.chipTextActive,
              ]}
            >
              Watchlist ({watchlistIds.length})
            </Text>
          </View>
        </TouchableOpacity>
      </ScrollView>

      {selectedScope === userTeamId && (
        <TouchableOpacity
          style={styles.editLineupBtn}
          activeOpacity={0.75}
          onPress={() => {
            hapticSelection();
            setLineupEditOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Edit Lineup"
        >
          <Icon name="roster" size={16} color={theme.accentText} />
          <Text style={styles.editLineupBtnText}>Edit Lineup</Text>
        </TouchableOpacity>
      )}

      {selectedTeam && (
        <View style={styles.strategyCard}>
          <View style={styles.strategyHeader}>
            <TouchableOpacity
              style={styles.strategyToggle}
              activeOpacity={0.7}
              onPress={() => {
                hapticSelection();
                setStyleCollapsed((v) => !v);
              }}
              accessibilityRole="button"
              accessibilityLabel={styleCollapsed ? 'Expand team style' : 'Collapse team style'}
              accessibilityState={{ expanded: !styleCollapsed }}
            >
              <Text style={styles.strategyTitle}>
                TEAM STYLE{selectedTeam.id === userTeamId ? '' : ' (CPU — read only)'}
              </Text>
              <Icon
                name={styleCollapsed ? 'chevron-right' : 'chevron-down'}
                size={16}
                color={theme.textMuted}
              />
            </TouchableOpacity>
            <View style={styles.strategyHeaderActions}>
              <TouchableOpacity
                style={styles.strategyHelpBtn}
                onPress={() => {
                  hapticSelection();
                  setStyleGuideOpen(true);
                }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="Open style guide"
                hitSlop={5}
              >
                <Icon name="help" size={18} color={theme.textBody} />
              </TouchableOpacity>
              {selectedTeam.id === userTeamId && matchupStyle && onUpdateStrategy && (
                <TouchableOpacity
                  style={styles.strategyAutoBtn}
                  onPress={() => {
                    hapticSelection();
                    onUpdateStrategy(matchupStyle);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Apply next opponent style"
                  hitSlop={5}
                >
                  <Text style={styles.strategyAutoBtnText}>NEXT MATCH</Text>
                </TouchableOpacity>
              )}
              {selectedTeam.id === userTeamId &&
                onAutoTeamPlan &&
                suggestedTeamStyle &&
                suggestedRosterTraining && (
                  <TouchableOpacity
                    style={styles.strategyAutoBtn}
                    onPress={() => {
                      hapticSelection();
                      onAutoTeamPlan(
                        suggestedTeamStyle,
                        suggestedRosterTraining.focus,
                        suggestedRosterTraining.intensity
                      );
                    }}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel="Auto team style and training"
                    hitSlop={5}
                  >
                    <Text style={styles.strategyAutoBtnText}>AUTO</Text>
                  </TouchableOpacity>
                )}
            </View>
          </View>
          {styleCollapsed && (
            <Text style={styles.strategySummary}>{styleSummary}</Text>
          )}
          {!styleCollapsed && (() => {
            const editable = selectedTeam.id === userTeamId && !!onUpdateStrategy;
            const curOff = offStyleOf(selectedTeam.strategy);
            const curDef = defStyleOf(selectedTeam);
            return (
              <Reveal style={styles.strategySingleRow}>
                <View style={styles.strategySlot}>
                  <Text style={styles.strategyLabel}>OFFENSE</Text>
                  <TouchableOpacity
                    style={[styles.strategySelectBtn, editable && styles.strategySelectBtnEditable]}
                    disabled={!editable}
                    onPress={() => {
                      if (!editable) return;
                      hapticSelection();
                      setStylePickerAxis('offense');
                    }}
                  >
                    <Text style={styles.strategySelectBtnText} numberOfLines={1}>
                      {OFF_STYLE_LABELS[curOff]}
                    </Text>
                    {editable && (
                      <Icon name="chevron-down" size={14} color={theme.textMuted} />
                    )}
                  </TouchableOpacity>
                </View>
                <View style={styles.strategySlot}>
                  <Text style={styles.strategyLabel}>DEFENSE</Text>
                  <TouchableOpacity
                    style={[styles.strategySelectBtn, editable && styles.strategySelectBtnEditable]}
                    disabled={!editable}
                    onPress={() => {
                      if (!editable) return;
                      hapticSelection();
                      setStylePickerAxis('defense');
                    }}
                  >
                    <Text style={styles.strategySelectBtnText} numberOfLines={1}>
                      {DEF_STYLE_LABELS[curDef]}
                    </Text>
                    {editable && (
                      <Icon name="chevron-down" size={14} color={theme.textMuted} />
                    )}
                  </TouchableOpacity>
                </View>
              </Reveal>
            );
          })()}
          {!styleCollapsed && selectedTeam.id === userTeamId && onUpdateTrainingFocus && (() => {
            const storedFocus = normalizeTrainingFocus(selectedTeam);
            // A team with no focus yet shows Offense as the default focus;
            // picking an intensity then starts that training.
            const displayFocus = storedFocus === 'none' ? 'offense' : storedFocus;
            const resting = isRestingTeam(selectedTeam);
            const activeIntensity = resting
              ? 'rest'
              : normalizeTrainingIntensity(selectedTeam);
            return (
              <Reveal style={{ marginTop: 8 }}>
                <Text style={styles.strategyLabel}>TRAINING FOCUS</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {TRAINING_FOCUSES.map((f) => {
                    const active = displayFocus === f.value;
                    return (
                      <TouchableOpacity
                        key={f.value}
                        style={[styles.extChip, active && styles.extChipActive]}
                        onPress={() => onUpdateTrainingFocus(f.value)}
                        accessibilityRole="button"
                        accessibilityLabel={`Training focus ${f.label}`}
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.extChipText, active && styles.extChipTextActive]}>
                          {f.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {onUpdateTrainingIntensity && (
                  <>
                    <Text style={[styles.strategyLabel, { marginTop: 8 }]}>
                      TRAINING INTENSITY
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {TRAINING_INTENSITIES.map((it) => {
                        const active = activeIntensity === it.value;
                        return (
                          <TouchableOpacity
                            key={it.value}
                            style={[styles.extChip, active && styles.extChipActive]}
                            onPress={() => onUpdateTrainingIntensity(it.value)}
                            accessibilityRole="button"
                            accessibilityLabel={`Training intensity ${it.label}`}
                            accessibilityState={{ selected: active }}
                          >
                            <Text style={[styles.extChipText, active && styles.extChipTextActive]}>
                              {it.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}
              </Reveal>
            );
          })()}
        </View>
      )}

      <View style={styles.tabFilterRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabBar}
          contentContainerStyle={styles.tabBarContent}
        >
          {(
            [
              { id: 'all', label: 'All Ratings' },
              { id: 'stats', label: 'Season Stats' },
              { id: 'advanced', label: 'Advanced Stats' },
              { id: 'overview', label: 'Contract & Info' },
            ] as const
          ).map((tab) => (
            <TouchableOpacity
              key={tab.id}
              style={[styles.catTab, category === tab.id && styles.catTabActive]}
              activeOpacity={0.7}
              onPress={() => {
                hapticSelection();
                setCategory(tab.id);
              }}
            >
              <Text style={[styles.catTabText, category === tab.id && styles.catTabTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[
              styles.catTab,
              moreCategoriesOpen && styles.catTabActive,
              !moreCategoriesOpen && isSubsetCategory && styles.catTabActive,
            ]}
            activeOpacity={0.7}
            onPress={() => {
              hapticSelection();
              if (moreCategoriesOpen) {
                if (isSubsetCategory) setCategory('all');
                setMoreCategoriesOpen(false);
              } else {
                setMoreCategoriesOpen(true);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={
              moreCategoriesOpen ? 'Hide rating groups' : 'Show rating groups'
            }
            accessibilityState={{ expanded: moreCategoriesOpen }}
          >
            <View style={styles.catTabContent}>
              <Text
                style={[
                  styles.catTabText,
                  (moreCategoriesOpen || isSubsetCategory) && styles.catTabTextActive,
                ]}
              >
                {moreCategoriesOpen ? 'Hide' : 'Groups'}
              </Text>
              <Icon
                name={moreCategoriesOpen ? 'chevron-down' : 'chevron-right'}
                size={13}
                color={
                  moreCategoriesOpen || isSubsetCategory ? theme.accentText : theme.textMuted
                }
              />
            </View>
          </TouchableOpacity>
          {moreCategoriesOpen && (
            <Reveal style={styles.groupsReveal}>
              {(
                [
                  { id: 'offense', label: 'Offense' },
                  { id: 'defense', label: 'Defense' },
                  { id: 'athleticism', label: 'Athleticism' },
                ] as const
              ).map((tab) => (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.catTab, category === tab.id && styles.catTabActive]}
                  activeOpacity={0.7}
                  onPress={() => {
                    hapticSelection();
                    setCategory(tab.id);
                  }}
                >
                  <Text
                    style={[styles.catTabText, category === tab.id && styles.catTabTextActive]}
                  >
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </Reveal>
          )}
        </ScrollView>

        <TouchableOpacity
          style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
          onPress={() => setFilterOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={
            activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filters'
          }
        >
          <Text
            style={[
              styles.filterBtnText,
              activeFilterCount > 0 && styles.filterBtnTextActive,
            ]}
          >
            {activeFilterCount > 0 ? `FILTERS (${activeFilterCount})` : 'FILTERS'}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.tableWrap}>
        {loading ? (
          <View style={styles.tableSkeleton} accessibilityLabel="Loading players">
            <Skeleton rows={8} />
          </View>
        ) : shownPlayers.length === 0 ? (
          <EmptyState
            icon="roster"
            title="No players found."
            hint="Try another team or clear your filters."
          />
        ) : (
        <>
        <ScrollView
          ref={headerHScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onScroll={handleHeaderScroll}
          scrollEventThrottle={16}
          // ScrollView's base style is flexGrow:1 — without this the frozen
          // header expands to fill half the table area.
          style={styles.headerScroll}
        >
          <View style={[styles.row, styles.headerRow]}>
            <View style={styles.playerCol}>
              <Text style={[styles.headerText, { textAlign: 'left', paddingLeft: 10 }]}>
                Player
              </Text>
            </View>
            {visibleColumns.map((col) => {
              const active = sortKey === col.key;
              return (
                <TouchableOpacity
                  key={col.key}
                  style={colStyles[col.key]}
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${col.label}`}
                  onPress={() => handleSort(col.key)}
                >
                  <Text style={[styles.headerText, active && styles.sortedHeader]}>
                    {col.label}
                    {active ? (sortAsc ? '↑' : '↓') : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
            </View>
          </ScrollView>

          <ScrollView
            horizontal
            ref={bodyHScrollRef}
            showsHorizontalScrollIndicator={true}
            onScroll={handleBodyHScroll}
            scrollEventThrottle={16}
          >
            <View>
            {topSpacerHeight > 0 && <View style={{ height: topSpacerHeight }} />}
            {tableRows}
            {shownEnd < totalPlayers && (
              <>
                <Text style={styles.loadMoreText}>
                  Showing {shownEnd} of {totalPlayers} — keep scrolling
                </Text>
                <View style={{ height: bottomSpacerHeight }} />
              </>
            )}
            </View>
          </ScrollView>
        </>
        )}
      </View>
      </ScrollView>

      {/* Team picker — jump straight to any franchise or free agency */}
      {teamPickerOpen && (
      <ModalShell
        visible={teamPickerOpen}
        onClose={() => setTeamPickerOpen(false)}
        closeLabel="Close team picker"
        title="Choose Team"
        variant="sheet"
      >
            <ScrollView style={styles.teamPickerScroll}>
              <View style={styles.teamPickerGrid}>
                <TouchableOpacity
                  style={[
                    styles.teamPickChip,
                    selectedScope === 'ALL_PLAYERS' && styles.teamPickChipActive,
                  ]}
                  onPress={() => {
                    selectScope('ALL_PLAYERS');
                    setTeamPickerOpen(false);
                  }}
                >
                  <Text
                    style={[
                      styles.teamPickText,
                      selectedScope === 'ALL_PLAYERS' && styles.teamPickTextActive,
                    ]}
                  >
                    All Players ({players.length})
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.teamPickChip,
                    selectedScope === 'FREE_AGENTS' && styles.teamPickChipActive,
                  ]}
                  onPress={() => {
                    selectScope('FREE_AGENTS');
                    setTeamPickerOpen(false);
                  }}
                >
                  <Text
                    style={[
                      styles.teamPickText,
                      selectedScope === 'FREE_AGENTS' && styles.teamPickTextActive,
                    ]}
                  >
                    Free Agents
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.teamPickChip,
                    selectedScope === 'WATCHLIST' && styles.teamPickChipActive,
                  ]}
                  onPress={() => {
                    selectScope('WATCHLIST');
                    setTeamPickerOpen(false);
                  }}
                >
                  <Text
                    style={[
                      styles.teamPickText,
                      selectedScope === 'WATCHLIST' && styles.teamPickTextActive,
                    ]}
                  >
                    Watchlist ({watchlistIds.length})
                  </Text>
                </TouchableOpacity>
                {sortedTeams.map((t) => {
                  const active = t.id === selectedScope;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                      onPress={() => {
                        selectScope(t.id);
                        setTeamPickerOpen(false);
                      }}
                    >
                      <TeamLogo logo={t.logo} size={18} />
                      <Text
                        style={[
                          styles.teamPickText,
                          active && styles.teamPickTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {t.city} {t.name}
                      </Text>
                      {t.id === userTeamId && (
                        <Icon name="star-filled" size={11} color={theme.goldLight} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
      </ModalShell>
      )}

      {/* Player filters — edits stay in a draft until Apply or close */}
      {filterOpen && (
        <PlayerFilterModal
          initial={filters}
          scopePlayers={scopePlayers}
          teams={teams}
          allowTeamFilter={allowTeamFilter}
          attributeOptions={ATTRIBUTE_FILTER_OPTIONS}
          onApply={(next) => {
            resetTableWindow();
            setFilters(next);
            setFilterOpen(false);
          }}
        />
      )}

      {/* Player Detail & GM Action Modal */}
      {inspectedPlayer && (
      <ModalShell
        visible={Boolean(inspectedPlayer)}
        animationType="slide"
        onClose={() => setInspectedPlayerId(null)}
        closeLabel="Close player details"
        cardStyle={styles.playerModalCard}
        title={(() => {
          const modalTeam = teams.find((t) => t.id === inspectedPlayer.teamId);
          const teamColor = modalTeam?.logo.primaryColor ?? theme.accent;
          return (
            <View style={styles.playerModalTitleWrap}>
              <View style={[styles.playerTeamBand, { backgroundColor: teamColor }]} />
              <View style={styles.playerHero}>
                <PlayerPortrait
                  player={inspectedPlayer}
                  team={modalTeam ?? null}
                  size={92}
                />
                <View style={styles.modalHeaderInfo}>
                  <View style={styles.playerHeroNameRow}>
                    <View
                      style={[
                        styles.jerseyBadge,
                        { backgroundColor: teamColor, borderColor: teamColor },
                      ]}
                    >
                      <DisplayText style={[styles.jerseyBadgeText, { color: textOn(teamColor) }]}>
                        #{inspectedPlayer.jerseyNumber}
                      </DisplayText>
                    </View>
                    <Text style={styles.modalTitle} numberOfLines={2}>
                      {inspectedPlayer.firstName} {inspectedPlayer.lastName}
                    </Text>
                  </View>
              <Text style={styles.modalSub}>
                {inspectedPlayer.position}
                {inspectedPlayer.secondaryPosition
                  ? `/${inspectedPlayer.secondaryPosition}`
                  : ''}{' '}
                • {formatHeight(inspectedPlayer.heightInches)} • Age{' '}
                {inspectedPlayer.age}
              </Text>
              <View style={styles.archetypeBadge}>
                <Text style={styles.archetypeBadgeText}>
                  {getPlayerArchetype(inspectedPlayer)}
                </Text>
              </View>
              {compareIds.length >= 2 && (
                <TouchableOpacity
                  style={styles.compareBtn}
                  onPress={() => setCompareOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Compare ${compareIds.length} players`}
                >
                  <Text style={styles.compareBtnText}>
                    {compareIds.length > 2 ? `Compare (${compareIds.length}) →` : 'Compare →'}
                  </Text>
                </TouchableOpacity>
              )}
                </View>
              </View>
            </View>
          );
        })()}
      >
        <View style={styles.detailTabs}>
          {(['overview', 'games', 'actions'] as const).map((tab) => {
            const active = inspectedTab === tab;
            return (
              <TouchableOpacity
                key={tab}
                style={[styles.detailTab, active && styles.detailTabActive]}
                activeOpacity={0.75}
                onPress={() => selectInspectedTab(tab)}
                accessibilityRole="button"
                accessibilityLabel={
                  tab === 'overview'
                    ? 'Player overview'
                    : tab === 'games'
                      ? 'Player game log'
                      : 'Player actions'
                }
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[styles.detailTabText, active && styles.detailTabTextActive]}
                >
                  {tab === 'overview' ? 'Overview' : tab === 'games' ? 'Games' : 'Actions'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
              <ScrollView
                style={styles.playerModalScroll}
                contentContainerStyle={styles.playerModalScrollContent}
                nestedScrollEnabled
              >
              {inspectedTab === 'overview' && (
                <>
              <View style={styles.detailStatRow}>
                {(() => {
                  const teamColor =
                    teams.find((t) => t.id === inspectedPlayer.teamId)?.logo.primaryColor ??
                    theme.accent;
                  return (
                    <>
                      <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                        <DisplayText
                          style={[
                            styles.detailStatNum,
                            { color: ratingValueColor(inspectedPlayer.ratings.overall) },
                          ]}
                        >
                          {inspectedPlayer.ratings.overall}
                        </DisplayText>
                        <Text style={styles.detailStatLabel}>OVR</Text>
                      </View>
                      <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                        <DisplayText
                          style={[
                            styles.detailStatNum,
                            { color: ratingValueColor(inspectedPlayer.ratings.potential) },
                          ]}
                        >
                          {inspectedPlayer.ratings.potential}
                        </DisplayText>
                        <Text style={styles.detailStatLabel}>POT</Text>
                      </View>
                      {showValuations && (
                        <View style={[styles.detailStatBox, { borderTopColor: teamColor }]}>
                          <DisplayText style={styles.detailStatNum}>
                            ~{Math.round(playerTradeValue(inspectedPlayer))}
                          </DisplayText>
                          <Text style={styles.detailStatLabel}>VALUE</Text>
                        </View>
                      )}
                    </>
                  );
                })()}
              </View>
              <Text style={styles.modalSection}>SEASON AVERAGES</Text>
              {inspectedPlayer.seasonStats.gamesPlayed === 0 ? (
                <View style={styles.infoBox}>
                  <Text style={styles.infoText}>No games played yet this season.</Text>
                </View>
              ) : (
              <View style={styles.statGrid}>
                {(() => {
                  const s = inspectedPlayer.seasonStats;
                  const gp = Math.max(1, s.gamesPlayed);
                  const fgPct =
                    s.fgAttempted > 0
                      ? ((s.fgMade / s.fgAttempted) * 100).toFixed(1)
                      : '0.0';
                  const tpPct =
                    s.threePtAttempted > 0
                      ? ((s.threePtMade / s.threePtAttempted) * 100).toFixed(1)
                      : '0.0';
                  return [
                    { k: 'GP', v: String(s.gamesPlayed) },
                    { k: 'MIS', v: String(inspectedPlayer.gamesMissed ?? 0) },
                    { k: 'PPG', v: (s.points / gp).toFixed(1) },
                    { k: 'RPG', v: (s.rebounds / gp).toFixed(1) },
                    { k: 'APG', v: (s.assists / gp).toFixed(1) },
                    { k: 'FG%', v: `${fgPct}%` },
                    { k: '3P%', v: `${tpPct}%` },
                  ].map((item, idx) => (
                    <View
                      key={item.k}
                      style={[styles.statBox, idx > 0 && styles.statBoxDivider]}
                    >
                      <Text style={styles.statVal}>{item.v}</Text>
                      <Text style={styles.statLbl}>{item.k}</Text>
                    </View>
                  ));
                })()}
              </View>
              )}

              {inspectedPlayer.injury && inspectedPlayer.injury.daysRemaining > 0 && (
                <Text style={[styles.noteText, { color: theme.danger, fontWeight: '700' }]}>
                  INJURED: {inspectedPlayer.injury.description} (
                  {inspectedPlayer.injury.seasonEnding
                    ? 'out for the season'
                    : `${inspectedPlayer.injury.daysRemaining}d left`}
                  )
                </Text>
              )}

              {inspectedPlayer.injuryHistory && inspectedPlayer.injuryHistory.length > 0 && (
                <Text style={styles.noteText}>
                  Injury history: {inspectedPlayer.injuryHistory.length} recorded
                  {inspectedPlayer.injuryHistory.some((h) => h.daysOut >= 400)
                    ? ' (incl. season-ending)'
                    : ''}
                </Text>
              )}

              {(inspectedPlayer.careerStats || inspectedPlayer.awards) && (
                <>
                  <Text style={styles.modalSection}>CAREER & LEGACY</Text>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoText}>
                      {inspectedPlayer.careerStats
                        ? `${inspectedPlayer.careerStats.gamesPlayed} GP • ${statPerGame(inspectedPlayer.careerStats.points, inspectedPlayer.careerStats.gamesPlayed)} PPG • ${statPerGame(inspectedPlayer.careerStats.rebounds, inspectedPlayer.careerStats.gamesPlayed)} RPG • ${statPerGame(inspectedPlayer.careerStats.assists, inspectedPlayer.careerStats.gamesPlayed)} APG`
                        : 'Rookie / Year 1'}
                    </Text>
                    {inspectedPlayer.awards &&
                      (inspectedPlayer.awards.championships > 0 ||
                        inspectedPlayer.awards.mvps > 0 ||
                        inspectedPlayer.awards.finalsMvps > 0 ||
                        (inspectedPlayer.awards.roy ?? 0) > 0 ||
                        (inspectedPlayer.awards.dpoy ?? 0) > 0 ||
                        (inspectedPlayer.awards.allStar ?? 0) > 0 ||
                        (inspectedPlayer.awards.allNba ?? 0) > 0) && (
                        <View style={styles.awardBadgeRow}>
                          {inspectedPlayer.awards.championships > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="trophy" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.championships}x Champ
                              </Text>
                            </View>
                          )}
                          {inspectedPlayer.awards.mvps > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="star-filled" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.mvps}x MVP
                              </Text>
                            </View>
                          )}
                          {inspectedPlayer.awards.finalsMvps > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="star" size={12} color={theme.goldLight} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.finalsMvps}x FMVP
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.roy ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="check" size={12} color={theme.success} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.roy}x ROY
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.dpoy ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Icon name="lock" size={12} color={theme.textBody} />
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.dpoy}x DPOY
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.allNba ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.allNba}x All-NBA
                              </Text>
                            </View>
                          )}
                          {(inspectedPlayer.awards.allStar ?? 0) > 0 && (
                            <View style={styles.awardBadge}>
                              <Text style={styles.awardBadgeText}>
                                {inspectedPlayer.awards.allStar}x All-Star
                              </Text>
                            </View>
                          )}
                        </View>
                      )}
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>ATTRIBUTES</Text>
              <View style={styles.attributesWrap}>
                <PlayerRatingsBreakdown ratings={inspectedPlayer.ratings} />
              </View>

              {showPlayerNumbers && (
                <>
                  <Text style={styles.modalSection}>DEBUG NUMBERS</Text>
                  <View style={styles.infoBox}>
                    <Text style={styles.infoText}>
                      Morale {getMorale(inspectedPlayer)}/100 · Rotation{' '}
                      {inspectedPlayer.rotationMinutes} min · Durability{' '}
                      {inspectedPlayer.ratings.durability} · Games missed{' '}
                      {inspectedPlayer.gamesMissed ?? 0}
                    </Text>
                    <Text style={styles.infoText}>
                      Injury:{' '}
                      {inspectedPlayer.injury
                        ? `${inspectedPlayer.injury.daysRemaining}d remaining`
                        : 'none'}
                      {' · '}OVR {inspectedPlayer.ratings.overall} / POT{' '}
                      {inspectedPlayer.ratings.potential}
                    </Text>
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>CONTRACT</Text>
              <View style={styles.infoBox}>
                <Text style={styles.contractMain}>
                  {inspectedPlayer.teamId
                    ? `$${(inspectedPlayer.contract.annualSalary / 1_000_000).toFixed(1)}M / yr • ${inspectedPlayer.contract.yearsRemaining} yr(s) left`
                    : `Unsigned Free Agent (Est. $${(estimateFreeAgentSalary(inspectedPlayer, capScaleFor(salaryCap)) / 1_000_000).toFixed(1)}M/yr)`}
                </Text>
                {inspectedPlayer.contract.teamOption && (
                  <Text style={styles.contractNote}>Final season is a team option</Text>
                )}
                {getCareerHorizonYears(inspectedPlayer) <= 1 && (
                  <Text style={styles.contractNote}>
                    Final season — plans to retire after this one
                  </Text>
                )}
                {inspectedPlayer.contract.over36 && (
                  <Text style={styles.contractNote}>
                    Over-36 deal: ${(inspectedPlayer.contract.over36.capHit / 1_000_000).toFixed(1)}M cap
                    hit this season
                  </Text>
                )}
                {inspectedPlayer.contract.twoWay && (
                  <Text style={styles.contractNote}>
                    Two-way contract — cannot play in the playoffs
                  </Text>
                )}
                {inspectedPlayer.contract.noTrade && (
                  <Text style={styles.contractNote}>
                    No-trade clause — he must approve any trade destination
                  </Text>
                )}
                {inspectedPlayer.teamId && (
                  <Text style={styles.contractNote}>Morale: {getMorale(inspectedPlayer)}/100</Text>
                )}
                {showIds && (
                  <Text style={styles.contractNote}>
                    Player ID: {inspectedPlayer.id}
                    {inspectedPlayer.teamId ? ` · Team ID: ${inspectedPlayer.teamId}` : ''}
                  </Text>
                )}
              </View>
                </>
              )}

              {inspectedTab === 'games' && (
                <>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    GAME LOG
                  </Text>
                  <PlayerGameLog
                    player={inspectedPlayer}
                    teams={teams}
                    schedule={schedule}
                    playoffs={playoffs}
                    players={players}
                    onLoadBoxScore={onLoadBoxScore}
                  />
                </>
              )}

              {inspectedTab === 'actions' && (
                <>
              {inspectedPlayer.teamId === userTeamId && (
                <View style={styles.gmActions}>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    CONTRACT & ROLE
                  </Text>
                  <View style={styles.minutesRow}>
                    <Text style={styles.minutesLabel}>
                      Rotation Target: {inspectedPlayer.rotationMinutes} min
                    </Text>
                    <View style={styles.minBtns}>
                      <TouchableOpacity
                        style={[styles.minBtn, !canDecreaseInspected && styles.btnDisabled]}
                        disabled={!canDecreaseInspected}
                        onPress={() =>
                          onUpdateMinutes?.(inspectedPlayer.id, inspectedMinusMinutes)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="Decrease rotation minutes by 2"
                        accessibilityState={{ disabled: !canDecreaseInspected }}
                      >
                        <Text style={styles.minBtnText}>-2</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.minBtn, !canIncreaseInspected && styles.btnDisabled]}
                        disabled={!canIncreaseInspected}
                        onPress={() =>
                          onUpdateMinutes?.(inspectedPlayer.id, inspectedPlusMinutes)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="Increase rotation minutes by 2"
                        accessibilityState={{ disabled: !canIncreaseInspected }}
                      >
                        <Text style={styles.minBtnText}>+2</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {inspectedPlayer.contract.yearsRemaining <= 2 && onExtendPlayer && (
                    (() => {
                      const capScale = capScaleFor(salaryCap);
                      const maxAdded = getExtensionMaxYearsToAdd(inspectedPlayer);
                      if (maxAdded <= 0) {
                        return (
                          <Text style={styles.noteText}>
                            Not eligible for an extension: he does not plan to play beyond this contract.
                          </Text>
                        );
                      }
                      const offer = getExtensionOffer(inspectedPlayer, capScale);
                      if (!extendOpen) {
                        return (
                          <TouchableOpacity
                            style={styles.extendBtn}
                            onPress={() => {
                              setExtendOpen(true);
                              setExtendNoTrade(false);
                              setExtendYears(offer.yearsToAdd);
                              setExtendSalary(offer.annualSalary);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Negotiate Extension (default +${offer.yearsToAdd}y @ $${(offer.annualSalary / 1_000_000).toFixed(1)}M/yr)`}
                          >
                            <Text style={styles.extendBtnTitle}>Negotiate Extension</Text>
                            <Text style={styles.extendBtnSub}>
                              Default +{offer.yearsToAdd}y @ ${(offer.annualSalary / 1_000_000).toFixed(1)}M/yr
                            </Text>
                          </TouchableOpacity>
                        );
                      }
                      const ask = getExtensionAsk(inspectedPlayer, capScale, extendYears);
                      const displayAsk = extendNoTrade ? ntcAdjustedSalary(ask) : ask;
                      const newTotal = inspectedPlayer.contract.yearsRemaining + extendYears;
                      return (
                        <View style={styles.extBox}>
                          <View style={styles.extRow}>
                            <Text style={styles.extLabel}>Salary</Text>
                            <TouchableOpacity
                              style={styles.extChip}
                              onPress={() =>
                                setExtendSalary((v) => Math.max(minimumSalaryFor(inspectedPlayer), v - 500_000))
                              }
                            >
                              <Text style={styles.extChipText}>−$0.5M</Text>
                            </TouchableOpacity>
                            <Text style={styles.extSalary}>
                              ${(extendSalary / 1_000_000).toFixed(1)}M/yr
                            </Text>
                            <TouchableOpacity
                              style={styles.extChip}
                              onPress={() => setExtendSalary((v) => v + 500_000)}
                            >
                              <Text style={styles.extChipText}>+$0.5M</Text>
                            </TouchableOpacity>
                            {extendSalary !== displayAsk && (
                              <TouchableOpacity
                                style={styles.extChip}
                                onPress={() => setExtendSalary(displayAsk)}
                              >
                                <Text style={styles.extChipText}>
                                  Ask ${(displayAsk / 1_000_000).toFixed(1)}M
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          <View style={styles.extRow}>
                            <Text style={styles.extLabel}>Add years</Text>
                            {Array.from({ length: maxAdded }, (_, i) => i + 1).map((y) => (
                              <TouchableOpacity
                                key={y}
                                style={[styles.extChip, extendYears === y && styles.extChipActive]}
                                onPress={() => {
                                  setExtendYears(y);
                                  const base = getExtensionAsk(inspectedPlayer, capScale, y);
                                  setExtendSalary(extendNoTrade ? ntcAdjustedSalary(base) : base);
                                }}
                              >
                                <Text
                                  style={[
                                    styles.extChipText,
                                    extendYears === y && styles.extChipTextActive,
                                  ]}
                                >
                                  +{y}y
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                          <Text style={styles.extAsk}>
                            He asks ${(displayAsk / 1_000_000).toFixed(1)}M/yr to add {extendYears} year
                            {extendYears === 1 ? '' : 's'} ({newTotal} total)
                            {extendNoTrade ? ` — includes a no-trade clause (+${Math.round((NTC_SALARY_PREMIUM - 1) * 100)}%)` : ''}
                          </Text>
                          {inspectedPlayer.contract.noTrade && !extendNoTrade && (
                            <Text style={styles.extWarn}>
                              His current no-trade clause is not part of this extension.
                            </Text>
                          )}
                          {extendSalary < displayAsk ? (
                            <Text style={styles.extWarn}>
                              Below his asking price — he will reject this offer.
                            </Text>
                          ) : extendSalary > ask ? (
                            <Text style={styles.extAsk}>Above his asking price — he will sign.</Text>
                          ) : null}
                          <TouchableOpacity
                            style={[styles.extChip, extendNoTrade && styles.extChipActive]}
                            onPress={() => {
                              const next = !extendNoTrade;
                              setExtendNoTrade(next);
                              // Keep the offer at the asking price when the
                              // clause changes the ask (same as re-sign/offers).
                              if (extendSalary === ask || extendSalary === displayAsk) {
                                setExtendSalary(next ? ntcAdjustedSalary(ask) : ask);
                              }
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="Include a no-trade clause"
                            accessibilityState={{ selected: extendNoTrade }}
                          >
                            <Text
                              style={[
                                styles.extChipText,
                                extendNoTrade && styles.extChipTextActive,
                              ]}
                            >
                              No-trade clause
                            </Text>
                          </TouchableOpacity>
                          <View style={styles.extBtns}>
                            <TouchableOpacity
                              style={styles.extCancelBtn}
                              onPress={() => setExtendOpen(false)}
                            >
                              <Text style={styles.extChipText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.extSubmitBtn}
                              onPress={() => {
                                const res = onExtendPlayer(
                                  inspectedPlayer.id,
                                  extendYears,
                                  extendSalary,
                                  extendNoTrade
                                );
                                if (res.ok) {
                                  hapticSuccess();
                                  setExtendOpen(false);
                                } else {
                                  Alert.alert('Extension', res.error ?? 'The offer was rejected.');
                                }
                              }}
                            >
                              <Text style={styles.extSubmitText}>Submit Offer</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })()
                  )}

                  <View style={styles.gmBtnGrid}>
                    <TouchableOpacity
                      style={styles.gmActionBtn}
                      onPress={() => {
                        const res = onToggleStarter?.(inspectedPlayer.id);
                        if (res && !res.ok) {
                          Alert.alert('Lineup', res.error ?? 'Could not change the starter.');
                        }
                      }}
                    >
                      <Text style={styles.gmActionText}>
                        {teams
                          .find((t) => t.id === userTeamId)
                          ?.startingLineupIds?.includes(inspectedPlayer.id)
                          ? 'Remove Starter'
                          : 'Make Starter'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {inspectedPlayer.teamId !== null && (
                <>
                  <Text
                    style={[
                      styles.modalSection,
                      inspectedPlayer.teamId !== userTeamId && styles.modalSectionFirst,
                    ]}
                  >
                    TRADE
                  </Text>
                  {inspectedPlayer.teamId === userTeamId && onToggleTradeBlock && (
                    <View style={styles.gmBtnGrid}>
                      <TouchableOpacity
                        style={styles.gmActionBtn}
                        onPress={() => onToggleTradeBlock(inspectedPlayer.id)}
                      >
                        <Text style={styles.gmActionText}>
                          {isOnTradeBlock(
                            teams.find((t) => t.id === userTeamId),
                            inspectedPlayer.id
                          )
                            ? 'Remove from Trade Block'
                            : 'Put on Trade Block'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  <View style={styles.finderBox}>
                    <TouchableOpacity
                      style={styles.finderBtn}
                      onPress={() => runTradeFinder(inspectedPlayer)}
                    >
                      <Text style={styles.finderBtnText}>Trade Finder</Text>
                    </TouchableOpacity>
                  </View>
                  {inspectedPlayer.teamId !== userTeamId && onTradeForPlayer && (
                    <TouchableOpacity
                      style={[styles.signBtn, styles.signBtnFlat]}
                      onPress={() => {
                        onTradeForPlayer(inspectedPlayer);
                        setInspectedPlayerId(null);
                      }}
                    >
                      <Text style={styles.signBtnText}>
                        Trade for {inspectedPlayer.firstName} {inspectedPlayer.lastName}
                      </Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {inspectedPlayer.teamId === null && (
                <>
                  <Text style={[styles.modalSection, styles.modalSectionFirst]}>
                    ACQUIRE
                  </Text>
                  {inspectedPlayer.onWaivers ? (
                    <>
                      <Text style={styles.noteText}>
                        On waivers (priority #{waiverRank ?? '—'}) — claim before it clears or a
                        CPU team with better priority does.
                      </Text>
                      <TouchableOpacity
                        style={[styles.signBtn, styles.signBtnFlat]}
                        onPress={() => {
                          const res = onClaimWaiver?.(inspectedPlayer.id);
                          if (res && !res.ok) {
                            Alert.alert('Waivers', res.error ?? 'Could not claim the player.');
                            return;
                          }
                          hapticSuccess();
                          setInspectedPlayerId(null);
                        }}
                      >
                        <Text style={styles.signBtnText}>Claim off Waivers</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <TouchableOpacity
                      style={[styles.signBtn, styles.signBtnFlat]}
                      onPress={() => {
                        const res = onSignFreeAgent?.(inspectedPlayer.id);
                        if (res && !res.ok) {
                          // A rival-offer Alert was already shown by App; do not stack another.
                          if (!res.handled) {
                            Alert.alert('Free Agency', res.error ?? 'Could not sign the player.');
                          }
                          return;
                        }
                        hapticSuccess();
                        setInspectedPlayerId(null);
                      }}
                    >
                      <Text style={styles.signBtnText}>Sign to Roster</Text>
                    </TouchableOpacity>
                  )}
                </>
              )}

              {inspectedPlayer.teamId === userTeamId && (
                <>
                  <Text style={[styles.modalSection, styles.dangerSection]}>RELEASE</Text>
                  <View style={styles.gmBtnGrid}>
                    <TouchableOpacity
                      style={[styles.gmActionBtn, styles.gmDangerBtn]}
                      onPress={() => {
                        Alert.alert(
                          'Waive player?',
                          `Waive ${inspectedPlayer.firstName} ${inspectedPlayer.lastName}? He leaves your roster and his salary stays on your cap. You can tap Undo right after.`,
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Waive',
                              style: 'destructive',
                              onPress: () => {
                                const res = onWaivePlayer?.(inspectedPlayer.id);
                                if (res && !res.ok) {
                                  Alert.alert(
                                    'Waivers',
                                    res.error ?? 'Could not waive the player.'
                                  );
                                  return;
                                }
                                setInspectedPlayerId(null);
                              },
                            },
                          ]
                        );
                      }}
                    >
                      <Text style={[styles.gmActionText, styles.gmDangerText]}>
                        Waive Player
                      </Text>
                    </TouchableOpacity>
                    {onBuyoutPlayer && (
                      <TouchableOpacity
                        style={[styles.gmActionBtn, styles.gmDangerBtn]}
                        onPress={() => {
                          const cost = buyoutDeadMoneyFor(inspectedPlayer.contract);
                          const years = Math.max(1, inspectedPlayer.contract.yearsRemaining);
                          Alert.alert(
                            'Buy out contract?',
                            `Release ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} and pay $${(cost / 1_000_000).toFixed(1)}M/yr for ${years} year(s) against the cap. He cannot re-sign with you this season.`,
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Buy Out',
                                style: 'destructive',
                                onPress: () => {
                                  const res = onBuyoutPlayer(inspectedPlayer.id);
                                  if (res && !res.ok) {
                                    Alert.alert(
                                      'Buyout',
                                      res.error ?? 'Could not buy out the contract.'
                                    );
                                    return;
                                  }
                                  setInspectedPlayerId(null);
                                },
                              },
                            ]
                          );
                        }}
                      >
                        <Text style={[styles.gmActionText, styles.gmDangerText]}>
                          Buy Out
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </>
              )}

              <Text style={styles.modalSection}>TRACK</Text>
              <View style={styles.vsBtnRow}>
                {onToggleWatchlist && (
                  <TouchableOpacity
                    style={[
                      styles.vsBtn,
                      styles.vsBtnHalf,
                      watchlistIds.includes(inspectedPlayer.id) && styles.watchBtnActive,
                    ]}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={
                      watchlistIds.includes(inspectedPlayer.id)
                        ? `Remove ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} from watchlist`
                        : `Add ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} to watchlist`
                    }
                    accessibilityState={{ selected: watchlistIds.includes(inspectedPlayer.id) }}
                    onPress={() => {
                      hapticSelection();
                      onToggleWatchlist(inspectedPlayer.id);
                    }}
                  >
                    <View style={styles.vsBtnContent}>
                      <Icon
                        name={
                          watchlistIds.includes(inspectedPlayer.id) ? 'star-filled' : 'star'
                        }
                        size={14}
                        color={
                          watchlistIds.includes(inspectedPlayer.id)
                            ? theme.accentText
                            : theme.textBody
                        }
                      />
                      <Text
                        style={[
                          styles.vsBtnText,
                          watchlistIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                        ]}
                      >
                        {watchlistIds.includes(inspectedPlayer.id)
                          ? 'On Watchlist'
                          : 'Add to Watchlist'}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[
                    styles.vsBtn,
                    styles.vsBtnHalf,
                    compareIds.includes(inspectedPlayer.id) && styles.vsBtnActive,
                  ]}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={
                    compareIds.includes(inspectedPlayer.id)
                      ? `Remove ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} from compare`
                      : `Add ${inspectedPlayer.firstName} ${inspectedPlayer.lastName} to compare`
                  }
                  accessibilityState={{ selected: compareIds.includes(inspectedPlayer.id) }}
                  onPress={() => {
                    hapticSelection();
                    toggleCompare(inspectedPlayer.id);
                  }}
                >
                  <View style={styles.vsBtnContent}>
                    {compareIds.includes(inspectedPlayer.id) && (
                      <Icon name="check" size={14} color={theme.accentText} />
                    )}
                    <Text
                      style={[
                        styles.vsBtnText,
                        compareIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                      ]}
                    >
                      {compareIds.includes(inspectedPlayer.id)
                        ? 'Added to Compare'
                        : 'Add to Compare'}
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
                </>
              )}
              </ScrollView>
      </ModalShell>
      )}

      {/* Trade Finder results Modal */}
      {finderPlayer && (
      <ModalShell
        visible={Boolean(finderPlayer)}
        onClose={closeTradeFinder}
        closeLabel="Close Trade Finder"
        cardStyle={styles.finderModalCard}
        title={
          <View>
            <Text style={styles.modalTitle}>Trade Finder</Text>
            <Text style={styles.modalSub}>
              {finderPlayer.firstName} {finderPlayer.lastName} • {finderPlayer.position} • OVR{' '}
              <Text
                style={{
                  color: ratingValueColor(finderPlayer.ratings.overall),
                  fontWeight: '800',
                }}
              >
                {finderPlayer.ratings.overall}
              </Text>
            </Text>
          </View>
        }
      >
              <ScrollView
                style={styles.finderScroll}
                contentContainerStyle={styles.finderResults}
              >
                {finderPackages.length === 0 ? (
                  <Text style={styles.finderHint}>
                    No realistic trade packages found for {finderPlayer.firstName}{' '}
                    {finderPlayer.lastName} right now.
                  </Text>
                ) : (
                  <>
                    <Text style={styles.finderHint}>
                      Pick a package to open it in the Trade screen. You can still change it
                      there before you propose it.
                    </Text>
                    {finderPackages.map((pkg, idx) => {
                      const partner = teams.find((t) => t.id === pkg.partnerTeamId);
                      return (
                        <View key={idx} style={styles.finderCard}>
                          <Text style={styles.finderPartner}>
                            {partner ? `${partner.city} ${partner.name}` : pkg.partnerTeamId}
                          </Text>
                          <Text style={styles.finderLine}>
                            You send: {finderAssetLabel(pkg.userPlayerIds, pkg.userPickIds)}
                          </Text>
                          <Text style={styles.finderLine}>
                            You get: {finderAssetLabel(
                              pkg.partnerPlayerIds,
                              pkg.partnerPickIds,
                              pkg.pickProtections
                            )}
                          </Text>
                          {pkg.pickSwaps && Object.keys(pkg.pickSwaps).length > 0 && (
                            <Text style={styles.finderLine}>Swap: {finderSwapLabel(pkg)}</Text>
                          )}
                          {onUseTradePackage && (
                            <TouchableOpacity
                              style={styles.finderAcceptBtn}
                              onPress={() => openFinderPackage(pkg)}
                            >
                              <Text style={styles.finderAcceptText}>Open in Trade Screen</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}
                  </>
                )}
                {finderThreePackages.length > 0 && (
                  <>
                    <Text style={styles.finderHint}>
                      Three-team deals: both CPU teams accept these as-is.
                    </Text>
                    {finderThreePackages.map((pkg, idx) => (
                      <View key={`three-${idx}`} style={styles.finderCard}>
                        <Text style={styles.finderPartner}>
                          Three-team deal ·{' '}
                          {pkg.partnerTeamIds
                            .map((id) => {
                              const t = teams.find((x) => x.id === id);
                              return t ? t.abbreviation : id;
                            })
                            .join(' + ')}
                        </Text>
                        {pkg.legs.map((leg, legIdx) => {
                          const from = teams.find((t) => t.id === leg.fromTeamId);
                          const to = teams.find((t) => t.id === leg.toTeamId);
                          const fromLabel = leg.fromTeamId === userTeamId ? 'You' : from?.abbreviation ?? leg.fromTeamId;
                          const toLabel = leg.toTeamId === userTeamId ? 'you' : to?.abbreviation ?? leg.toTeamId;
                          return (
                            <Text key={legIdx} style={styles.finderLine}>
                              {fromLabel} send to {toLabel}:{' '}
                              {finderAssetLabel(leg.playerIds, leg.pickIds, pkg.pickProtections)}
                            </Text>
                          );
                        })}
                        {pkg.pickSwaps && Object.keys(pkg.pickSwaps).length > 0 && (
                          <Text style={styles.finderLine}>Swap: {finderSwapLabel(pkg)}</Text>
                        )}
                        <View style={styles.finderBtnRow}>
                          {onUseThreeTeamTradePackage && (
                            <TouchableOpacity
                              style={[styles.finderAcceptBtn, styles.finderBtnFlex]}
                              onPress={() => openThreeTeamPackage(pkg)}
                            >
                              <Text style={styles.finderAcceptText}>Open in Trade Screen</Text>
                            </TouchableOpacity>
                          )}
                          {onExecuteThreeTeamTrade && (
                            <TouchableOpacity
                              style={[styles.finderAcceptBtn, styles.finderBtnFlex]}
                              onPress={() => confirmThreeTeamTrade(pkg)}
                            >
                              <Text style={styles.finderAcceptText}>Execute Now</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    ))}
                  </>
                )}
              </ScrollView>
      </ModalShell>
      )}

      {/* Future finances Modal */}
      {financeOpen && selectedTeam && financeSelected && (
      <ModalShell
        visible={financeOpen}
        onClose={() => setFinanceOpen(false)}
        closeLabel="Close future finances"
        cardStyle={styles.financeModalCard}
        title={
          <View>
            <Text style={styles.modalTitle}>Future Finances</Text>
            <Text style={styles.modalSub}>
              {selectedTeam.city} {selectedTeam.name} • {financeSeasons.length}-season outlook
            </Text>
          </View>
        }
      >
        <ScrollView
          style={styles.financeScroll}
          contentContainerStyle={styles.financeContent}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.financeYearsRow}
          >
            {financeSeasons.map((season, idx) => {
              const active = idx === safeFinanceIdx;
              return (
                <TouchableOpacity
                  key={season.seasonYear}
                  style={[styles.financeYearChip, active && styles.financeYearChipActive]}
                  onPress={() => {
                    hapticSelection();
                    setFinanceYearOffset(idx);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`View ${season.seasonYear} finances`}
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    style={[
                      styles.financeYearChipText,
                      active && styles.financeYearChipTextActive,
                    ]}
                  >
                    {season.seasonYear}{idx === 0 ? ' now' : ''}
                  </Text>
                  <Text
                    style={[
                      styles.financeYearChipSub,
                      active && styles.financeYearChipTextActive,
                    ]}
                  >
                    ${(season.payroll / 1_000_000).toFixed(1)}M
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <View style={styles.financeSummary}>
            <Text style={styles.financeSeasonTitle}>
              {financeSelected.seasonYear} salary cap ${(financeSelected.salaryCap / 1_000_000).toFixed(1)}M
            </Text>
            <View style={styles.financeSummaryRow}>
              <Text style={styles.financeSummaryLabel}>Payroll</Text>
              <Text style={styles.financeSummaryValue}>
                ${(financeSelected.payroll / 1_000_000).toFixed(1)}M
              </Text>
            </View>
            <View style={styles.financeSummaryRow}>
              <Text style={styles.financeSummaryLabel}>
                {financeSelected.capSpace >= 0 ? 'Cap space' : 'Over the cap'}
              </Text>
              <Text
                style={[
                  styles.financeSummaryValue,
                  financeSelected.capSpace < 0 && { color: theme.danger },
                ]}
              >
                ${(Math.abs(financeSelected.capSpace) / 1_000_000).toFixed(1)}M
              </Text>
            </View>
            <View style={styles.financeSummaryRow}>
              <Text style={styles.financeSummaryLabel}>Salary floor</Text>
              <Text style={styles.financeSummaryValue}>
                ${(financeSelected.salaryFloor / 1_000_000).toFixed(1)}M
              </Text>
            </View>
            <View style={styles.financeSummaryRow}>
              <Text style={styles.financeSummaryLabel}>Apron lines</Text>
              <Text style={styles.financeSummaryValue}>
                ${(financeSelected.firstApron / 1_000_000).toFixed(1)}M / ${(financeSelected.secondApron / 1_000_000).toFixed(1)}M
              </Text>
            </View>
            <Text style={styles.financeTier}>
              {financeSelected.tier === 'under-cap'
                ? 'Under the cap'
                : financeSelected.tier === 'over-cap'
                  ? 'Over the cap'
                  : apronTierLabel(financeSelected.payroll, financeSelected.salaryCap)}
              {' · '}{financeSelected.expiringCount} contract{financeSelected.expiringCount === 1 ? '' : 's'} expiring after this season
            </Text>
          </View>

          <Text style={styles.modalSection}>
            CONTRACTS ({financeSelected.contracts.length})
          </Text>
          {financeSelected.contracts.length === 0 ? (
            <Text style={styles.finderHint}>
              No contracts on the books for {financeSelected.seasonYear}.
            </Text>
          ) : (
            financeSelected.contracts.map((c) => (
              <View key={c.playerId} style={styles.financeRow}>
                <View style={styles.financeRowMain}>
                  <Text style={styles.financeRowName} numberOfLines={1}>
                    {c.name}
                  </Text>
                  <Text style={styles.financeRowSub} numberOfLines={1}>
                    {c.position} · {c.age}y · {c.yearsRemaining}y left
                    {c.playerOption ? ' · player option' : ''}
                    {c.teamOption ? ' · team option' : ''}
                    {c.twoWay ? ' · two-way' : ''}
                    {c.over36 ? ' · over-36' : ''}
                    {c.expiring ? ' · expiring' : ''}
                  </Text>
                </View>
                <Text style={styles.financeRowValue}>
                  ${(c.capHit / 1_000_000).toFixed(1)}M
                </Text>
              </View>
            ))
          )}

          {financeSelected.deadMoneyRows.length > 0 && (
            <>
              <Text style={styles.modalSection}>DEAD MONEY</Text>
              {financeSelected.deadMoneyRows.map((d) => (
                <View key={`dead-${d.playerId}`} style={styles.financeRow}>
                  <View style={styles.financeRowMain}>
                    <Text style={styles.financeRowName} numberOfLines={1}>
                      {d.name}
                    </Text>
                    <Text style={styles.financeRowSub}>{d.yearsRemaining}y left</Text>
                  </View>
                  <Text style={styles.financeRowValue}>
                    ${(d.capHit / 1_000_000).toFixed(1)}M
                  </Text>
                </View>
              ))}
            </>
          )}

          <Text style={styles.financeFootnote}>
            Projection assumes no new signings, trades, waiver claims or retirements. The salary cap and standard contracts rise 3% per year; minimum deals stay flat.
          </Text>
        </ScrollView>
      </ModalShell>
      )}

      {/* Offense / Defense Style Picker Modal */}
      {stylePickerAxis !== null && (
      <ModalShell
        visible={stylePickerAxis !== null}
        onClose={() => setStylePickerAxis(null)}
        closeLabel="Close style picker"
        title={
          stylePickerAxis === 'offense' ? 'Select Offense Style' : 'Select Defense Style'
        }
        variant="sheet"
      >
            <ScrollView style={styles.teamPickerScroll}>
              {stylePickerAxis === 'offense' &&
                (Object.keys(OFF_STYLE_DETAILS) as OffStyle[]).map((key) => {
                  const info = OFF_STYLE_DETAILS[key];
                  const active = selectedTeam && offStyleOf(selectedTeam.strategy) === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.styleOptionCard, active && styles.styleOptionCardActive]}
                      onPress={() => {
                        const p = OFF_PRESETS[key];
                        onUpdateStrategy?.({ pace: p.pace, threePointRate: p.threePointRate, offStyle: key });
                        setStylePickerAxis(null);
                      }}
                    >
                      <Text style={styles.styleOptionTitle}>
                        {info.label} {active ? '✓' : ''}
                      </Text>
                      <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                      <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                      <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
                    </TouchableOpacity>
                  );
                })}
              {stylePickerAxis === 'defense' &&
                (Object.keys(DEF_STYLE_DETAILS) as DefensiveSchemeStyle[]).map((key) => {
                  const info = DEF_STYLE_DETAILS[key];
                  const active = selectedTeam && defStyleOf(selectedTeam) === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.styleOptionCard, active && styles.styleOptionCardActive]}
                      onPress={() => {
                        onUpdateStrategy?.({ defensiveScheme: DEF_PRESETS[key].scheme, defStyle: key });
                        setStylePickerAxis(null);
                      }}
                    >
                      <Text style={styles.styleOptionTitle}>
                        {info.label} {active ? '✓' : ''}
                      </Text>
                      <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                      <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                      <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
      </ModalShell>
      )}

      {/* Team Style Guide (?) Modal */}
      {styleGuideOpen && (
      <ModalShell
        visible={styleGuideOpen}
        onClose={() => setStyleGuideOpen(false)}
        closeLabel="Close style guide"
        title="Team Style & Training Guide"
      >
            <ScrollView style={styles.teamPickerScroll}>
              <Text style={styles.modalSection}>OFFENSE</Text>
              {(Object.keys(OFF_STYLE_DETAILS) as OffStyle[]).map((key) => {
                const info = OFF_STYLE_DETAILS[key];
                return (
                  <View key={key} style={styles.styleOptionCard}>
                    <Text style={styles.styleOptionTitle}>{info.label}</Text>
                    <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                    <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                    <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
                  </View>
                );
              })}
              <Text style={[styles.modalSection, { marginTop: 10 }]}>DEFENSE</Text>
              {(Object.keys(DEF_STYLE_DETAILS) as DefensiveSchemeStyle[]).map((key) => {
                const info = DEF_STYLE_DETAILS[key];
                return (
                  <View key={key} style={styles.styleOptionCard}>
                    <Text style={styles.styleOptionTitle}>{info.label}</Text>
                    <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                    <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                    <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
                  </View>
                );
              })}
              <Text style={[styles.modalSection, { marginTop: 12 }]}>TRAINING</Text>
              <View style={styles.styleOptionCard}>
                <Text style={styles.styleOptionTitle}>How training works</Text>
                <Text style={styles.styleOptionMeta}>
                  Runs every 10th game day. Every rostered player takes the fatigue cost,
                  even with no gain. Only players below their potential improve, and gains
                  slow as they near their ceiling. Tired players play worse and have a
                  slightly higher injury risk.
                </Text>
                <Text style={styles.styleOptionIdeal}>
                  AUTO picks the best team style and training for your current roster.
                </Text>
              </View>
              <Text style={styles.modalSection}>TRAINING FOCUS</Text>
              {TRAINING_FOCUSES.map((f) => (
                <View key={f.value} style={styles.styleOptionCard}>
                  <Text style={styles.styleOptionTitle}>{f.label}</Text>
                  <Text style={styles.styleOptionMeta}>{f.description}</Text>
                </View>
              ))}
              <Text style={styles.modalSection}>TRAINING INTENSITY</Text>
              {TRAINING_INTENSITIES.map((it) => (
                <View key={it.value} style={styles.styleOptionCard}>
                  <Text style={styles.styleOptionTitle}>{it.label}</Text>
                  <Text style={styles.styleOptionMeta}>{it.description}</Text>
                </View>
              ))}
            </ScrollView>
      </ModalShell>
      )}

      {/* Side-by-side player comparison (2 or 3 players) */}
      {compareOpen && comparePlayers.length >= 2 && (
      <ModalShell
        visible={compareOpen && comparePlayers.length >= 2}
        onClose={() => setCompareOpen(false)}
        closeLabel="Close player comparison"
        title="Player Comparison"
      >
            <View style={styles.cmpTopRow}>
              <Text style={styles.cmpCount}>
                {comparePlayers.length} players selected
              </Text>
              <TouchableOpacity
                style={styles.cmpClearBtn}
                onPress={() => {
                  setCompareIds([]);
                  setCompareOpen(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Clear player comparison"
              >
                <Text style={styles.cmpClearText}>Clear</Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View>
                <View style={[styles.cmpRow, styles.cmpHeader]}>
                  <View style={styles.cmpLabelCell} />
                  {comparePlayers.map((p) => (
                    <View key={p.id} style={styles.cmpNameCell}>
                      <Text style={styles.cmpName} numberOfLines={1}>
                        {p.firstName} {p.lastName}
                      </Text>
                      <Text style={styles.cmpMeta}>
                        {p.position} • {formatHeight(p.heightInches)} • Age {p.age}
                      </Text>
                      <View style={styles.cmpBarRow}>
                        <Text style={styles.cmpBarLabel}>OVR</Text>
                        <Text
                          style={[
                            styles.cmpBarVal,
                            { color: ratingValueColor(p.ratings.overall) },
                          ]}
                        >
                          {p.ratings.overall}
                        </Text>
                        <RatingBar
                          value={p.ratings.overall}
                          color={ratingValueColor(p.ratings.overall)}
                          height={4}
                          style={styles.cmpBar}
                        />
                      </View>
                      <View style={styles.cmpBarRow}>
                        <Text style={styles.cmpBarLabel}>POT</Text>
                        <Text
                          style={[
                            styles.cmpBarVal,
                            { color: ratingValueColor(p.ratings.potential) },
                          ]}
                        >
                          {p.ratings.potential}
                        </Text>
                        <RatingBar
                          value={p.ratings.potential}
                          color={ratingValueColor(p.ratings.potential)}
                          height={4}
                          style={styles.cmpBar}
                        />
                      </View>
                    </View>
                  ))}
                </View>
                {COMPARE_ROWS.map((row) => {
                  const values = comparePlayers.map((p) => row.get(p));
                  const best = Math.max(...values);
                  const hasWinner = values.some((v) => v !== best);
                  const isOverall = row.key === 'overall' || row.key === 'potential';
                  return (
                    <View key={row.key} style={styles.cmpRow}>
                      <Text style={styles.cmpLabel}>{row.label}</Text>
                      {comparePlayers.map((p, i) => {
                        const value = values[i];
                        const text = row.format ? row.format(p) : String(value);
                        const wins = hasWinner && value === best;
                        const grade = ATTRIBUTE_RATING_KEYS.has(row.key)
                          ? ratingGrade(Number(value))
                          : null;
                        const color = grade
                          ? ratingGradeColor(grade)
                          : isOverall
                            ? ratingValueColor(Number(value))
                            : null;
                        const shown = grade ?? text;
                        return (
                          <Text
                            key={p.id}
                            style={[
                              styles.cmpVal,
                              wins && styles.cmpWin,
                              color ? { color } : null,
                            ]}
                            accessibilityLabel={`${p.firstName} ${p.lastName} ${row.label}: ${shown}${wins ? ', best' : ''}`}
                          >
                            {shown}
                          </Text>
                        );
                      })}
                    </View>
                  );
                })}
              </View>
            </ScrollView>
      </ModalShell>
      )}
      {/* Lineup editor — starters + rotation minutes for the user team */}
      {lineupEditOpen && (
      <ModalShell
        visible={lineupEditOpen}
        onClose={() => setLineupEditOpen(false)}
        closeLabel="Close lineup editor"
        title={
          <>
            <Text style={styles.modalTitle}>Edit Lineup</Text>
            <Text style={styles.modalSub}>
              Starters {userStarterIds.length}/5 •{' '}
              {userRosterSorted.filter((p) => p.rotationMinutes > 0).length} in rotation
            </Text>
          </>
        }
      >
            <View style={styles.posMinRow}>
              {(['PG', 'SG', 'SF', 'PF', 'C'] as const).map((pos) => (
                <View key={pos} style={styles.posMinBox}>
                  <Text style={styles.posMinVal}>{positionMinutes[pos]}</Text>
                  <Text style={styles.posMinLbl}>{pos}</Text>
                </View>
              ))}
            </View>
            <Text
              style={[
                styles.posMinHint,
                totalRotationMinutes === GAME_TEAM_MINUTES && { color: theme.success },
                totalRotationMinutes > GAME_TEAM_MINUTES && { color: theme.danger },
              ]}
            >
              {totalRotationMinutes > GAME_TEAM_MINUTES
                ? `Rotation minutes by position — ${totalRotationMinutes}′ allocated, ${
                    totalRotationMinutes - GAME_TEAM_MINUTES
                  }′ over the ${GAME_TEAM_MINUTES}′ game limit. Reduce minutes to add more.`
                : `Rotation minutes by position — ${totalRotationMinutes}′ allocated, ${
                    GAME_TEAM_MINUTES - totalRotationMinutes
                  }′ remaining of a ${GAME_TEAM_MINUTES}′ game.`}
            </Text>
            {onAutoOptimizeTeam && (
              <TouchableOpacity
                style={styles.autoLineupBtn}
                onPress={onAutoOptimizeTeam}
                accessibilityRole="button"
                accessibilityLabel="Auto-Set Lineup"
              >
                <Text style={styles.autoLineupBtnText}>Auto-Set Lineup</Text>
              </TouchableOpacity>
            )}
            {onUpdateMinutes && userStarterIds.length > 0 && (
              <View style={styles.bulkMinRow}>
                <Text style={styles.bulkMinLabel}>ALL STARTERS</Text>
                <TouchableOpacity
                  style={[styles.bulkMinBtn, !canRemoveStarterMinutes && styles.btnDisabled]}
                  disabled={!canRemoveStarterMinutes}
                  onPress={() => adjustStarterMinutes(-2)}
                  accessibilityRole="button"
                  accessibilityLabel="Remove 2 minutes from every starter"
                  accessibilityState={{ disabled: !canRemoveStarterMinutes }}
                >
                  <Text style={styles.bulkMinBtnText}>−2 Starters</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.bulkMinBtn, !canAddStarterMinutes && styles.btnDisabled]}
                  disabled={!canAddStarterMinutes}
                  onPress={() => adjustStarterMinutes(2)}
                  accessibilityRole="button"
                  accessibilityLabel="Add 2 minutes to every starter"
                  accessibilityState={{ disabled: !canAddStarterMinutes }}
                >
                  <Text style={styles.bulkMinBtnText}>+2 Starters</Text>
                </TouchableOpacity>
              </View>
            )}
            <ScrollView style={styles.lineupScroll}>
              {userRosterSorted.map((p) => {
                const isStarter = userStarterIds.includes(p.id);
                const starterLocked = !isStarter && userStarterIds.length >= 5;
                const injured = (p.injury?.daysRemaining ?? 0) > 0;
                return (
                  <View key={p.id} style={styles.lineupRow}>
                    <TouchableOpacity
                      style={[
                        styles.lineupStar,
                        starterLocked && { opacity: 0.35 },
                      ]}
                      disabled={starterLocked}
                      onPress={() => onToggleStarter?.(p.id)}
                      accessibilityRole="button"
                      accessibilityLabel={
                        isStarter
                          ? `Remove ${p.firstName} ${p.lastName} from starters`
                          : `Set ${p.firstName} ${p.lastName} as starter`
                      }
                      accessibilityState={{ selected: isStarter, disabled: starterLocked }}
                    >
                      <Icon
                        name={isStarter ? 'star-filled' : 'star'}
                        size={18}
                        color={isStarter ? theme.goldLight : theme.textMuted}
                      />
                    </TouchableOpacity>
                    <View style={styles.lineupPlayerCol}>
                      <Text style={styles.lineupName} numberOfLines={1}>
                        {p.firstName} {p.lastName}
                      </Text>
                      <Text style={styles.lineupMeta}>
                        {p.position} • OVR {p.ratings.overall}
                        {injured ? ' • OUT' : ''}
                      </Text>
                    </View>
                    <View style={styles.lineupMinCol}>
                      <View style={styles.lineupMinBtns}>
                        {[-5, -1, 1, 5].map((d) => {
                          const next = clampRotationMinutes(p.rotationMinutes + d);
                          const delta = next - p.rotationMinutes;
                          const blockedByBudget =
                            delta > 0 &&
                            totalRotationMinutes + delta > GAME_TEAM_MINUTES;
                          const disabled = delta === 0 || blockedByBudget;
                          return (
                            <TouchableOpacity
                              key={d}
                              style={[
                                styles.lineupMinBtn,
                                disabled && styles.btnDisabled,
                              ]}
                              disabled={disabled}
                              onPress={() => onUpdateMinutes?.(p.id, next)}
                              accessibilityRole="button"
                              accessibilityLabel={
                                d > 0
                                  ? `Increase ${p.firstName} ${p.lastName} minutes by ${d}`
                                  : `Decrease ${p.firstName} ${p.lastName} minutes by ${-d}`
                              }
                              accessibilityState={{ disabled }}
                            >
                              <Text style={styles.lineupMinBtnText}>
                                {d > 0 ? `+${d}` : d}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <Text style={styles.lineupMinValue}>{p.rotationMinutes}′</Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
            <Text style={styles.lineupHint}>
              Tap the star to set starters (max 5). Minutes are per-game rotation targets
              (0–42). Injured players stay listed — they return automatically.
            </Text>
      </ModalShell>
      )}
    </View>
  );
}

const ATTRIBUTE_RATING_KEYS = new Set([
  'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow', 'passing',
  'ballHandling', 'offensiveRebounding', 'offenseIQ', 'perimeterDefense',
  'interiorDefense', 'steals', 'blocks', 'defensiveRebounding', 'defenseIQ',
  'speed', 'strength', 'vertical', 'hustle', 'stamina', 'durability',
]);

const COMPARE_ROWS: {
  key: string;
  label: string;
  /** Numeric value used for the higher-value highlight. */
  get: (p: Player) => number;
  /** Optional display text (defaults to the numeric value). */
  format?: (p: Player) => string;
}[] = [
  { key: 'overall', label: 'OVR', get: (p) => p.ratings.overall },
  { key: 'potential', label: 'POT', get: (p) => p.ratings.potential },
  { key: 'finishing', label: 'FIN', get: (p) => p.ratings.finishing },
  { key: 'closeRange', label: 'CLOSE', get: (p) => p.ratings.closeRange },
  { key: 'midRange', label: 'MID', get: (p) => p.ratings.midRange },
  { key: 'threePoint', label: '3PT', get: (p) => p.ratings.threePoint },
  { key: 'freeThrow', label: 'FT', get: (p) => p.ratings.freeThrow },
  { key: 'passing', label: 'PAS', get: (p) => p.ratings.passing },
  { key: 'ballHandling', label: 'HB', get: (p) => p.ratings.ballHandling },
  { key: 'offenseIQ', label: 'OIQ', get: (p) => p.ratings.offenseIQ },
  { key: 'perimeterDefense', label: 'PDEF', get: (p) => p.ratings.perimeterDefense },
  { key: 'interiorDefense', label: 'IDEF', get: (p) => p.ratings.interiorDefense },
  { key: 'steals', label: 'STL', get: (p) => p.ratings.steals },
  { key: 'blocks', label: 'BLK', get: (p) => p.ratings.blocks },
  { key: 'defenseIQ', label: 'DIQ', get: (p) => p.ratings.defenseIQ },
  { key: 'speed', label: 'SPD', get: (p) => p.ratings.speed },
  { key: 'strength', label: 'STR', get: (p) => p.ratings.strength },
  { key: 'vertical', label: 'VERT', get: (p) => p.ratings.vertical },
  { key: 'stamina', label: 'STA', get: (p) => p.ratings.stamina },
  { key: 'hustle', label: 'HUS', get: (p) => p.ratings.hustle },
  { key: 'durability', label: 'DUR', get: (p) => p.ratings.durability },
  {
    key: 'ppg',
    label: 'PPG',
    get: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.points / p.seasonStats.gamesPlayed : -1,
    format: (p) =>
      p.seasonStats.gamesPlayed > 0
        ? (p.seasonStats.points / p.seasonStats.gamesPlayed).toFixed(1)
        : '—',
  },
  {
    key: 'rpg',
    label: 'RPG',
    get: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.rebounds / p.seasonStats.gamesPlayed : -1,
    format: (p) =>
      p.seasonStats.gamesPlayed > 0
        ? (p.seasonStats.rebounds / p.seasonStats.gamesPlayed).toFixed(1)
        : '—',
  },
  {
    key: 'apg',
    label: 'APG',
    get: (p) =>
      p.seasonStats.gamesPlayed > 0 ? p.seasonStats.assists / p.seasonStats.gamesPlayed : -1,
    format: (p) =>
      p.seasonStats.gamesPlayed > 0
        ? (p.seasonStats.assists / p.seasonStats.gamesPlayed).toFixed(1)
        : '—',
  },
];

const makeStyles = (t: Theme) => StyleSheet.create({
  wrapper: {
    flex: 1,
    backgroundColor: t.bg,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  navArrow: {
    flexShrink: 0,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: 6,
  },
  bannerCenter: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bannerTextColumn: {
    flex: 1,
    minWidth: 0,
  },
  bannerTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  bannerSub: {
    color: t.textBody,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  capDetailsWrap: {
    marginHorizontal: 12,
    marginBottom: 8,
  },
  capDetailsBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  capDetailsToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  capDetailsToggleText: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '700',
  },
  capDetailsText: {
    color: t.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  strategyCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: t.border,
    gap: 8,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  strategyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  strategyToggle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
  },
  strategyHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  strategyHelpBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  strategyAutoBtn: {
    backgroundColor: t.accent,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
  },
  strategyAutoBtnText: {
    color: t.onAccent,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  strategyTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  strategySummary: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '600',
  },
  strategySingleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  strategySlot: {
    flex: 1,
    gap: 4,
  },
  strategyLabel: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  strategySelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    backgroundColor: t.inset,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: t.border,
  },
  strategySelectBtnEditable: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  strategySelectBtnText: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
  },
  styleOptionCard: {
    backgroundColor: t.inset,
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: t.border,
    gap: 2,
  },
  styleOptionCardActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  styleOptionTitle: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  styleOptionMeta: {
    color: t.textBody,
    fontSize: 12,
    lineHeight: 15,
  },
  styleOptionIdeal: {
    color: t.textMuted,
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 2,
  },
  teamPickerScroll: {
    flexShrink: 1,
    maxHeight: 420,
  },
  teamPickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 4,
  },
  teamPickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    maxWidth: '48%',
  },
  teamPickChipActive: {
    borderColor: t.brand,
    backgroundColor: t.warningSoft,
  },
  teamPickText: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  teamPickTextActive: {
    color: t.goldPale,
  },
  filterBtn: {
    flexShrink: 0,
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  filterBtnText: {
    color: t.text,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  filterBtnTextActive: {
    color: t.accentText,
  },
  searchInput: {
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    color: t.text,
    fontSize: 14,
    marginBottom: 14,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInputRow: {
    flex: 1,
    marginBottom: 0,
  },
  searchClearBtn: {
    paddingVertical: 9,
    paddingHorizontal: 10,
  },
  searchClearText: {
    color: t.accentText,
    fontSize: 13,
    fontWeight: '800',
  },
  filterCount: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
  },
  filterToggleRow: {
    marginTop: 6,
  },
  filterHint: {
    color: t.textMuted,
    fontSize: 12,
    marginTop: 6,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  attrFilterBlock: {
    marginTop: 12,
  },
  attrFilterHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  attrRemoveText: {
    color: t.danger,
    fontSize: 12,
    fontWeight: '800',
  },
  filterModalCard: {
    maxHeight: '88%',
  },
  filterModalScroll: {
    flexShrink: 1,
    paddingHorizontal: 14,
    paddingBottom: 20,
  },
  filterLabel: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.5,
    marginTop: 12,
    marginBottom: 6,
  },
  filterChipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    backgroundColor: t.card,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 6,
  },
  filterRowBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  filterRowBtnActive: {
    borderColor: t.accentBorder,
  },
  filterRowBtnText: {
    color: t.text,
    fontSize: 14,
    fontWeight: '700',
  },
  filterRowBtnChevron: {
    color: t.textDim,
    fontSize: 16,
    fontWeight: '900',
  },
  clearAllBtn: {
    backgroundColor: t.dangerSoft,
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 18,
  },
  clearAllBtnText: {
    color: t.danger,
    fontSize: 13,
    fontWeight: '800',
  },
  backText: {
    color: t.accentText,
    fontSize: 14,
    fontWeight: '800',
  },
  quickScroll: {
    flexGrow: 0,
    marginBottom: 6,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  chip: {
    flexShrink: 0,
    backgroundColor: t.card,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallChip: {
    flex: 1,
    backgroundColor: t.card,
    paddingVertical: 6,
    borderRadius: 6,
    alignItems: 'center',
  },
  chipActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  chipText: {
    color: t.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  chipTextActive: {
    color: t.accentText,
  },
  editLineupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 2,
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  editLineupBtnText: {
    color: t.accentText,
    fontSize: 14,
    fontWeight: '800',
  },
  tabFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  tabBar: {
    flex: 1,
    maxHeight: 34,
    borderRightWidth: 1,
    borderRightColor: t.borderSoft,
  },
  tabBarContent: {
    paddingRight: 8,
    gap: 6,
    alignItems: 'center',
  },
  tableWrap: {
    minHeight: 160,
  },
  pageScroll: {
    flex: 1,
  },
  pageContent: {
    paddingBottom: 12,
  },
  headerScroll: {
    flexGrow: 0,
    flexShrink: 0,
    zIndex: 2,
  },
  loadMoreText: {
    color: t.textDim,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 12,
  },
  catTab: {
    backgroundColor: t.card,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  catTabActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  catTabText: {
    color: t.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  catTabTextActive: {
    color: t.accentText,
    fontWeight: '800',
  },
  catTabContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  groupsReveal: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  altRow: {
    backgroundColor: t.card,
  },
  headerRow: {
    backgroundColor: t.card,
    borderBottomColor: t.border,
    borderBottomWidth: 2,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  playerCol: {
    width: 148,
    paddingVertical: 7,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  playerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  starterBadge: {
    backgroundColor: t.accentSoft,
    borderWidth: 1,
    borderColor: t.accentBorder,
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 0.5,
  },
  starterBadgeText: {
    color: t.accentText,
    fontSize: 9,
    fontWeight: '900',
  },
  playerName: {
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  playerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  playerMeta: {
    color: t.textMuted,
    fontSize: TYPE.small.fontSize,
    fontWeight: TYPE.small.fontWeight,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  posPill: {
    backgroundColor: t.bg,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  posPillText: {
    color: t.textMuted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  injuryPill: {
    backgroundColor: t.dangerSoft,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  injuryPillText: {
    color: t.danger,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  chipContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cell: {
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  sortedHeader: {
    color: t.accentText,
  },
  cellText: {
    color: t.textBody,
    fontSize: 13,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  tableSkeleton: {
    padding: 12,
  },
  playerModalCard: {
    maxHeight: '88%',
  },
  playerModalScroll: {
    flexShrink: 1,
    maxHeight: 560,
  },
  playerModalScrollContent: {
    paddingBottom: 8,
  },
  // No flex here: these sit in a column whose height comes from the content,
  // so flex: 1 collapsed the header to zero height and overlapped the scroll.
  playerModalTitleWrap: {},
  playerTeamBand: {
    height: 4,
    borderRadius: 2,
    marginBottom: 10,
  },
  playerHero: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailTabs: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.borderSoft,
    padding: 4,
  },
  detailTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    borderRadius: 8,
  },
  detailTabActive: {
    backgroundColor: t.accentSoft,
    borderWidth: 1,
    borderColor: t.accentBorder,
  },
  detailTabText: {
    color: t.textMuted,
    fontSize: 14,
    fontWeight: '800',
  },
  detailTabTextActive: {
    color: t.accentText,
  },
  playerHeroNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  jerseyBadge: {
    minWidth: 34,
    height: 28,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jerseyBadgeText: {
    fontSize: 18,
    fontWeight: '400',
    lineHeight: 22,
  },
  modalHeaderInfo: { flex: 1, paddingRight: 10 },
  compareBtn: {
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  compareBtnText: { color: t.text, fontWeight: '800', fontSize: 13 },
  vsBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  vsBtnRow: { flexDirection: 'row', gap: 8, marginTop: 0 },
  vsBtnHalf: { flex: 1 },
  watchBtnActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  vsBtnActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  vsBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  vsBtnText: { color: t.textBody, fontWeight: '700', fontSize: 13 },
  vsBtnTextActive: { color: t.accentText },
  awardBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  awardBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  awardBadgeText: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  cmpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  cmpHeader: { borderBottomWidth: 2, borderBottomColor: t.textFaint },
  cmpTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cmpCount: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
  cmpClearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.inset,
  },
  cmpClearText: { color: t.textBody, fontSize: 12, fontWeight: '800' },
  cmpLabelCell: { width: 52 },
  cmpNameCell: { width: 130, paddingHorizontal: 6 },
  cmpName: { color: t.text, fontSize: 13, fontWeight: '800' },
  cmpMeta: { color: t.textMuted, fontSize: 11, marginBottom: 4 },
  cmpBarRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  cmpBarLabel: { color: t.textMuted, fontSize: 10, fontWeight: '700', width: 24 },
  cmpBarVal: { fontSize: 11, fontWeight: '800', width: 20, textAlign: 'right' },
  cmpBar: { flex: 1, minWidth: 24 },
  cmpLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', width: 52 },
  cmpVal: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
    width: 130,
    textAlign: 'center',
  },
  cmpWin: { color: t.success },
  modalTitle: { color: t.text, fontSize: 20, fontWeight: '800', flexShrink: 1, lineHeight: 24 },
  modalSub: { color: t.textMuted, fontSize: 13, marginTop: 2 },
  archetypeBadge: {
    alignSelf: 'flex-start',
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 6,
  },
  archetypeBadgeText: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '800',
  },
  modalSection: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginTop: 14,
    marginBottom: 6,
  },
  modalSectionFirst: { marginTop: 2 },
  detailStatRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  detailStatBox: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderTopWidth: 3,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  detailStatNum: {
    color: t.text,
    fontSize: 26,
    fontWeight: '400',
    lineHeight: 30,
    fontVariant: ['tabular-nums'],
  },
  detailStatLabel: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 2,
  },
  attributesWrap: {
    marginTop: 2,
    marginBottom: 2,
  },
  statGrid: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderRadius: 8,
    paddingVertical: 10,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  statBoxDivider: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: t.border,
  },
  statVal: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statLbl: { color: t.textMuted, fontSize: 11, marginTop: 2 },
  noteText: { color: t.textMuted, fontSize: 13, lineHeight: 18, marginTop: 6 },
  infoBox: {
    backgroundColor: t.inset,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  infoText: { color: t.textBody, fontSize: 13, lineHeight: 18 },
  contractMain: { color: t.text, fontSize: 14, fontWeight: '800' },
  contractNote: { color: t.textMuted, fontSize: 13, lineHeight: 18, marginTop: 5 },
  gmActions: { gap: 8, marginTop: 0 },
  dangerSection: { color: t.danger },
  signBtnFlat: { marginTop: 0 },
  minutesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: t.inset,
    padding: 10,
    borderRadius: 8,
  },
  minutesLabel: { color: t.text, fontSize: 14, fontWeight: '700' },
  minBtns: { flexDirection: 'row', gap: 8 },
  minBtn: {
    backgroundColor: t.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  minBtnText: { color: t.text, fontWeight: '800', fontSize: 13 },
  gmBtnGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gmActionBtn: {
    flexGrow: 1,
    flexBasis: '42%',
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gmDangerBtn: {
    backgroundColor: t.dangerSoft,
    borderColor: t.danger,
  },
  gmActionText: {
    color: t.text,
    fontWeight: '700',
    fontSize: 13,
    textAlign: 'center',
  },
  gmDangerText: { color: t.danger },
  extendBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.success,
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 2,
  },
  extendBtnTitle: { color: t.success, fontWeight: '800', fontSize: 14 },
  extendBtnSub: { color: t.textMuted, fontWeight: '600', fontSize: 12 },
  signBtn: {
    backgroundColor: t.successSoft,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 10,
  },
  finderBox: { marginTop: 10 },
  finderBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  finderBtnText: { color: t.text, fontWeight: '700', fontSize: 13 },
  finderModalCard: { maxHeight: '85%' },
  financeModalCard: { maxHeight: '88%' },
  financeScroll: { flexShrink: 1, maxHeight: 520 },
  financeContent: { paddingBottom: 8 },
  financeYearsRow: { gap: 8, paddingBottom: 10, paddingRight: 4 },
  financeYearChip: {
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: t.inset,
    alignItems: 'center',
  },
  financeYearChipActive: {
    borderColor: t.accent,
    backgroundColor: withAlpha(t.accent, 0.16),
  },
  financeYearChipText: { color: t.textBody, fontSize: 12, fontWeight: '800' },
  financeYearChipTextActive: { color: t.text },
  financeYearChipSub: {
    color: t.textMuted,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  financeSummary: {
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 10,
    padding: 10,
    backgroundColor: withAlpha(t.inset, 0.6),
    gap: 4,
    marginBottom: 4,
  },
  financeSeasonTitle: {
    color: t.text,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  financeSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  financeSummaryLabel: { color: t.textMuted, fontSize: 12 },
  financeSummaryValue: {
    color: t.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  financeTier: {
    color: t.accentText,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  financeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  financeRowMain: { flex: 1 },
  financeRowName: { color: t.text, fontSize: 13, fontWeight: '700' },
  financeRowSub: { color: t.textMuted, fontSize: 11, marginTop: 1 },
  financeRowValue: {
    color: t.text,
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  financeFootnote: {
    color: t.textMuted,
    fontSize: 11,
    lineHeight: 15,
    marginTop: 10,
  },
  finderScroll: { flexShrink: 1, maxHeight: 480 },
  finderResults: { gap: 8, paddingBottom: 4 },
  finderHint: { color: t.textMuted, fontSize: 13 },
  finderCard: {
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    padding: 8,
    gap: 4,
  },
  finderPartner: { color: t.text, fontSize: 13, fontWeight: '800' },
  finderBtnRow: { flexDirection: 'row', gap: 8 },
  finderBtnFlex: { flex: 1 },
  finderLine: { color: t.textBody, fontSize: 12, lineHeight: 15 },
  finderAcceptBtn: {
    backgroundColor: t.successSoft,
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
    marginTop: 4,
  },
  finderAcceptText: { color: t.success, fontSize: 13, fontWeight: '800' },
  signBtnText: { color: t.success, fontWeight: '800', fontSize: 14 },
  extBox: {
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.accentBorder,
    padding: 8,
    gap: 8,
  },
  extRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  extLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
  extChip: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, backgroundColor: t.border },
  extChipActive: { backgroundColor: t.accent },
  extChipText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  extChipTextActive: { color: t.onAccent },
  extSalary: { color: t.text, fontSize: 13, fontWeight: '800' },
  extAsk: { color: t.goldLight, fontSize: 12, fontWeight: '700' },
  extWarn: { color: t.brand, fontSize: 12, fontWeight: '700' },
  extBtns: { flexDirection: 'row', gap: 8 },
  extCancelBtn: {
    flex: 1,
    backgroundColor: t.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  extSubmitBtn: {
    flex: 1,
    backgroundColor: t.accent,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  extSubmitText: { color: t.onAccent, fontSize: 13, fontWeight: '800' },
  lineupScroll: {
    maxHeight: 460,
    flexShrink: 1,
  },
  lineupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  lineupStar: {
    width: 34,
    alignItems: 'center',
    paddingVertical: 4,
  },
  lineupPlayerCol: {
    flex: 1,
    paddingHorizontal: 6,
  },
  lineupName: {
    color: t.text,
    fontSize: 14,
    fontWeight: '700',
  },
  lineupMeta: {
    color: t.textMuted,
    fontSize: 12,
    marginTop: 1,
  },
  lineupMinCol: {
    alignItems: 'center',
    gap: 4,
  },
  lineupMinBtns: {
    flexDirection: 'row',
    gap: 4,
  },
  lineupMinBtn: {
    backgroundColor: t.border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    minWidth: 34,
    alignItems: 'center',
  },
  lineupMinBtnText: {
    color: t.text,
    fontWeight: '800',
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.35,
  },
  lineupMinValue: {
    color: t.accentText,
    fontSize: 14,
    fontWeight: '800',
  },
  posMinRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
  },
  posMinBox: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 8,
    alignItems: 'center',
  },
  posMinVal: {
    color: t.accentText,
    fontSize: 15,
    fontWeight: '800',
  },
  posMinLbl: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 1,
  },
  posMinHint: {
    color: t.textDim,
    fontSize: 11,
    marginBottom: 10,
  },
  autoLineupBtn: {
    backgroundColor: t.successSoft,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: 10,
  },
  autoLineupBtnText: {
    color: t.success,
    fontWeight: '800',
    fontSize: 14,
  },
  bulkMinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  bulkMinLabel: {
    flex: 1,
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  bulkMinBtn: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: t.border,
  },
  bulkMinBtnText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
  },
  lineupHint: {
    color: t.textDim,
    fontSize: 11,
    marginTop: 10,
    lineHeight: 14,
  },
});