import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleProp,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { Text } from '../components/AppText';
import { PlayerFilterModal } from '../components/PlayerFilterModal';
import { TeamLogo } from '../components/TeamLogo';
import {
  Collapsible,
  EmptyState,
  GradientOverlay,
  Icon,
  Reveal,
  Skeleton,
  SoftGlow,
} from '../components/ui';
import { useReducedMotion } from '../components/menuBackgroundShared';
import {
  findTradePackages,
  findTradePackagesForAssets,
  getSalaryFloor,
  apronTierLabel,
  getTeamPayroll,
} from '../engine/gmActions';
import { projectTeamFinances } from '../engine/finances';
import { isFreeAgent } from '../engine/generateLeague';
import { getWaiverPriorityOrder } from '../engine/waivers';
import {
  isRestingTeam,
  normalizeTrainingFocus,
  normalizeTrainingIntensity,
  suggestedTraining,
  TRAINING_FOCUSES,
  TRAINING_INTENSITIES,
} from '../engine/training';
import { countTwoWayPlayers, MAX_TWO_WAY_PLAYERS } from '../engine/twoWay';
import { standardRosterCount } from '../engine/twoWayRules';
import { pickNumberSuffix, pickSlotLabel } from '../utils/pickLabels';
import { formatProtection } from './trade/tradeModel';
import type { TradeFinderPackage } from '../engine/gmActions';
import { findThreeTeamPackages } from '../engine/threeTeamTrades';
import type { ThreeTeamTradeFinderPackage } from '../engine/threeTeamTrades';
import { FutureDraftPick, PickProtection, Player, PlayoffState, Position, ScheduledGame, Team, TeamStrategy, TrainingFocus, TrainingIntensity } from '../engine/types';
import { GameSimulationResult } from '../engine/simulateGame';
import { ratingGrade, ratingGradeColor, ratingValueColor } from '../utils/grades';
import { growthAccessibilityLabel, growthText, playerGrowth } from '../utils/playerGrowth';
import {
  DEF_STYLE_LABELS,
  defStyleOf,
  OFF_STYLE_LABELS,
  offStyleOf,
  profileForRotation,
  suggestedStrategy,
} from '../engine/teamStyle';
import { textOn, useTheme, withAlpha } from '../theme';
import { hapticSelection } from '../app/haptics';
import {
  clampRotationMinutes,
  GAME_TEAM_MINUTES,
  MAX_PLAYER_MINUTES,
} from '../app/lineupRules';
import {
  countActiveFilters,
  DEFAULT_PLAYER_FILTERS,
  filterPlayersByFilters,
  PlayerFilterState,
  playerFilterKey,
} from '../utils/playerFilters';
import {
  RatingCategory,
  SortKey,
  formatHeight,
  TeamSeasonTotals,
  ROW_BATCH,
  MAX_MOUNTED_ROWS,
  ROW_KEEP_BUFFER,
  ROW_HEIGHT_FALLBACK,
  EMPTY_WATCHLIST,
  COLUMNS,
  STAT_COLUMNS,
  makeAdvancedColumns,
  ATTRIBUTE_FILTER_OPTIONS,
} from './roster/rosterTable';
import { PlayerCompareModal } from './roster/PlayerCompareModal';
import { TeamPickerModal } from './roster/TeamPickerModal';
import { TradeFinderModal } from './roster/TradeFinderModal';
import { FutureFinancesModal } from './roster/FutureFinancesModal';
import { StylePickerModal } from './roster/StylePickerModal';
import { StyleGuideModal } from './roster/StyleGuideModal';
import { LineupEditorModal } from './roster/LineupEditorModal';
import { PlayerDetailModal } from './roster/PlayerDetailModal';
import { makeStyles } from './roster/rosterStyles';


interface RosterScreenProps {
  teams: Team[];
  players: Player[];
  salaryCap: number;
  userTeamId: string;
  onSignFreeAgent?: (
    playerId: string
  ) => { ok: boolean; error?: string; handled?: boolean } | void;
  onOfferFreeAgent?: (
    playerId: string,
    salary: number,
    years: number,
    noTrade?: boolean
  ) => { ok: boolean; error?: string } | void;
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
  /** Draft market (final pick order after the lottery) for pick numbers. */
  draftMarket?: import('../engine/types').DraftPickMarket | null;
  /** Offseason: the stats shown are from the season that just ended. */
  isOffseason?: boolean;
  /** First draft year the Stepien rule checks (current/past draft picks are ignored) */
  stepienFromYear?: number;
  /** Offseason free agency is open (after the draft). In season it is always open. */
  freeAgencyOpen?: boolean;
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
  /** Quick search: jump to this team roster when the signal changes. */
  focusTeamId?: string | null;
  focusTeamSignal?: number;
}

export function RosterScreen({
  teams,
  players,
  salaryCap,
  userTeamId,
  nextOpponentId,
  onSignFreeAgent,
  onOfferFreeAgent,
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
  draftMarket = null,
  isOffseason = false,
  stepienFromYear,
  freeAgencyOpen = true,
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
  focusTeamId,
  focusTeamSignal,
}: RosterScreenProps) {
  const { theme, showExactRatings } = useTheme();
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
  const [prevFocusSignal, setPrevFocusSignal] = useState(0);
  const [selectedScope, setSelectedScopeState] = useState<string>(userTeamId || teams[0]?.id || 'FREE_AGENTS');
  const [filters, setFilters] = useState<PlayerFilterState>(DEFAULT_PLAYER_FILTERS);
  if ((focusTeamSignal ?? 0) !== prevFocusSignal) {
    setPrevFocusSignal(focusTeamSignal ?? 0);
    if (
      focusTeamId &&
      ((focusTeamId === 'FREE_AGENTS' && freeAgencyOpen) ||
        teams.some((team) => team.id === focusTeamId))
    ) {
      setSelectedScopeState(focusTeamId);
      // A team jump from search should show the whole roster, not stale filters.
      setFilters(DEFAULT_PLAYER_FILTERS);
    }
  }
  // Free agents cannot be offered a contract until free agency opens; leave the
  // free-agent list if the phase moves on while it is open.
  if (!freeAgencyOpen && selectedScope === 'FREE_AGENTS') {
    setSelectedScopeState(userTeamId || teams[0]?.id || 'ALL_PLAYERS');
  }
  const [category, setCategory] = useState<RatingCategory>('all');
  const [sortKey, setSortKey] = useState<SortKey>('overall');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [finderPlayerId, setFinderPlayerId] = useState<string | null>(null);
  const [finderPackages, setFinderPackages] = useState<TradeFinderPackage[]>([]);
  const [finderThreePackages, setFinderThreePackages] = useState<
    ThreeTeamTradeFinderPackage[]
  >([]);
  const [finderPackage, setFinderPackage] = useState<{
    playerIds: string[];
    pickIds: string[];
  } | null>(null);
  const [packageMode, setPackageMode] = useState(false);
  const [packagePlayerIds, setPackagePlayerIds] = useState<string[]>([]);
  const [packagePickIds, setPackagePickIds] = useState<string[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [teamPickerOpen, setTeamPickerOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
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

  const togglePackagePlayer = useCallback((playerId: string) => {
    hapticSelection();
    setPackagePlayerIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId]
    );
  }, []);

  const togglePackagePick = useCallback((pickId: string) => {
    hapticSelection();
    setPackagePickIds((prev) =>
      prev.includes(pickId) ? prev.filter((id) => id !== pickId) : [...prev, pickId]
    );
  }, []);

  const allowTeamFilter = selectedScope === 'ALL_PLAYERS' || selectedScope === 'WATCHLIST';
  const activeFilterCount = countActiveFilters(filters, allowTeamFilter);

  const inspectedPlayer = useMemo(
    () => players.find((p) => p.id === inspectedPlayerId) ?? null,
    [players, inspectedPlayerId]
  );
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
        salaryCap,
        undefined,
        draftMarket,
        isOffseason,
        stepienFromYear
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
              salaryCap,
              undefined,
              draftMarket,
              isOffseason,
              stepienFromYear
            )
          : []
      );
      setFinderPlayerId(player.id);
      setFinderPackage(null);
      // Hide the player card while the finder window is open (no nested modals).
      setInspectedPlayerId(null);
    };
    if (onRunBusy) void onRunBusy('Searching for trades...', async () => search());
    else search();
  };

  const runPackageTradeFinder = () => {
    const playerIds = packagePlayerIds.filter(
      (id) => players.find((p) => p.id === id)?.teamId === userTeamId
    );
    const pickIds = packagePickIds.filter(
      (id) => futurePicks.find((fp) => fp.id === id)?.ownerTeamId === userTeamId
    );
    if (playerIds.length + pickIds.length === 0) return;
    const search = () => {
      const direct = findTradePackagesForAssets(
        userTeamId,
        playerIds,
        pickIds,
        teams,
        players,
        futurePicks,
        seasonYear,
        salaryCap,
        undefined,
        draftMarket,
        isOffseason,
        stepienFromYear
      );
      setFinderPackages(direct);
      setFinderThreePackages([]);
      setFinderPlayerId(null);
      setFinderPackage({ playerIds, pickIds });
      setInspectedPlayerId(null);
    };
    if (onRunBusy) void onRunBusy('Searching for trades...', async () => search());
    else search();
  };

  const closeTradeFinder = () => {
    setFinderPlayerId(null);
    setFinderPackage(null);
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
      const protLabel = prot ? formatProtection(prot) : '';
      return `${pickSlotLabel(fp, draftMarket)}${protLabel}`;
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
        return `${holder} can swap ${original}'s ${fp.seasonYear} 1st${pickNumberSuffix(
          fp,
          draftMarket
        )}`;
      })
      .filter(Boolean)
      .join(', ');
  };

  const openFinderPackage = (pkg: TradeFinderPackage) => {
    onUseTradePackage?.(pkg);
    if (finderPackage) {
      setPackageMode(false);
      setPackagePlayerIds([]);
      setPackagePickIds([]);
    }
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

  const selectedTeamPicks = useMemo(() => {
    if (!selectedTeam) return [];
    return futurePicks
      .filter((fp) => fp.ownerTeamId === selectedTeam.id)
      .sort(
        (a, b) =>
          a.seasonYear - b.seasonYear ||
          a.round - b.round ||
          a.originalTeamId.localeCompare(b.originalTeamId)
      );
  }, [futurePicks, selectedTeam]);

  const pickChipSubLabel = (fp: FutureDraftPick): string => {
    const parts: string[] = [];
    if (fp.originalTeamId !== fp.ownerTeamId) {
      const orig = teamMap.get(fp.originalTeamId)?.abbreviation ?? fp.originalTeamId;
      parts.push(`via ${orig}`);
    }
    if (fp.protection) {
      parts.push(
        fp.protection.lottery ? 'Lottery protected' : `Top ${fp.protection.topN} protected`
      );
    }
    if (fp.swap && fp.swap.holderTeamId !== fp.ownerTeamId) {
      const holder = teamMap.get(fp.swap.holderTeamId)?.abbreviation ?? fp.swap.holderTeamId;
      parts.push(`Swap: ${holder}`);
    }
    return parts.join(' · ');
  };

  const activePackagePlayerIds = useMemo(
    () =>
      packagePlayerIds.filter((id) => players.find((p) => p.id === id)?.teamId === userTeamId),
    [packagePlayerIds, players, userTeamId]
  );
  const activePackagePickIds = useMemo(
    () =>
      packagePickIds.filter(
        (id) => futurePicks.find((fp) => fp.id === id)?.ownerTeamId === userTeamId
      ),
    [packagePickIds, futurePicks, userTeamId]
  );
  const packagePlayerSet = useMemo(
    () => new Set(activePackagePlayerIds),
    [activePackagePlayerIds]
  );
  const packagePickSet = useMemo(
    () => new Set(activePackagePickIds),
    [activePackagePickIds]
  );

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

  // Match the game engine: only healthy players with rotation minutes shape
  // the style suggestion.
  const suggestedTeamStyle = useMemo(
    () =>
      selectedTeam?.id === userTeamId
        ? suggestedStrategy(profileForRotation(userRosterSorted))
        : null,
    [selectedTeam?.id, userTeamId, userRosterSorted]
  );

  const matchupStyle = useMemo(() => {
    const opponent = teams.find((t) => t.id === nextOpponentId);
    if (!opponent || selectedTeam?.id !== userTeamId) return null;
    return suggestedStrategy(profileForRotation(userRosterSorted), {
      profile: profileForRotation(players.filter((p) => p.teamId === opponent.id)),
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

  // Never sort by a column that is hidden in the current category/scope.
  if (!visibleColumns.some((c) => c.key === sortKey)) {
    setSortKey((visibleColumns[0]?.key as SortKey | undefined) ?? 'overall');
    setSortAsc(false);
  }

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
  // Y offset of the table inside the page ScrollView content (banner + tools).
  const tableTopRef = useRef(0);
  const reducedMotion = useReducedMotion();
  const [tableOpacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reducedMotion) {
      tableOpacity.setValue(1);
      return;
    }
    tableOpacity.setValue(0.45);
    const anim = Animated.timing(tableOpacity, {
      toValue: 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [category, selectedScope, loading, reducedMotion, tableOpacity]);

  // Clear the stored sliding window and jump the table to the top. Called from
  // every scope/filter/sort handler so returning to an old filter never restores
  // a stale scrolled window at scroll offset 0.
  const resetTableWindow = () => {
    const reset = { key: '', start: 0, end: ROW_BATCH, topHeight: 0 };
    rowWindowRef.current = reset;
    setRowWindow(reset);
    tableScrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  // A team jump from Quick Search switches the scope during render; bring the
  // page back to the top so the searched team banner is visible.
  useEffect(() => {
    if (!focusTeamSignal) return;
    tableScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [focusTeamSignal]);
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
    // The whole page scrolls now: contentOffset.y is from the page top. The
    // table starts below the banner/tools, so subtract its layout offset.
    const tableTop = tableTopRef.current;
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
    const y = Math.max(0, contentOffset.y - tableTop);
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
        const inPackage = packageMode && item.teamId === userTeamId;
        const selectedForPackage = packagePlayerSet.has(item.id);
        const teamTag =
          selectedScope === 'ALL_PLAYERS' || selectedScope === 'WATCHLIST'
            ? `${item.teamId ? teamMap.get(item.teamId)?.abbreviation ?? '—' : 'FA'} • `
            : '';
        return (
          <View
            key={item.id}
            style={[
              styles.row,
              rowNumber % 2 === 1 && styles.altRow,
              selectedForPackage && styles.rowSelected,
            ]}
            onLayout={(ev) => recordRowHeight(item.id, ev.nativeEvent.layout.height)}
          >
            <TouchableOpacity
              style={styles.playerCol}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={
                inPackage
                  ? `${selectedForPackage ? 'Remove' : 'Add'} ${item.firstName} ${item.lastName} ${
                      selectedForPackage ? 'from' : 'to'
                    } package`
                  : `Open ${item.firstName} ${item.lastName}`
              }
              onPress={() => {
                if (inPackage) {
                  togglePackagePlayer(item.id);
                  return;
                }
                hapticSelection();
                setInspectedPlayerId(item.id);
                onPlayerOpened?.();
              }}
            >
              <View style={styles.playerNameRow}>
                {inPackage && (
                  <View
                    style={[styles.packageCheck, selectedForPackage && styles.packageCheckOn]}
                  >
                    {selectedForPackage && (
                      <Text style={styles.packageCheckText}>✓</Text>
                    )}
                  </View>
                )}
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
              const growth = col.key === 'overall' ? playerGrowth(item) : null;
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
                  {growth && growth.delta !== 0 && (
                    <Text
                      style={[
                        styles.growthText,
                        { color: growth.delta > 0 ? theme.success : theme.danger },
                      ]}
                      accessibilityLabel={growthAccessibilityLabel(growth.delta)}
                    >
                      {growthText(growth.delta)}
                    </Text>
                  )}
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
      packageMode,
      packagePlayerSet,
      userTeamId,
      togglePackagePlayer,
      theme.goldLight,
      theme.success,
      theme.danger,
      showExactRatings,
    ]
  );

  const selectScope = (scope: string) => {
    hapticSelection();
    resetTableWindow();
    setSelectedScopeState(scope);
  };

  const togglePackageMode = () => {
    if (packageMode) {
      hapticSelection();
      setPackageMode(false);
      setPackagePlayerIds([]);
      setPackagePickIds([]);
      return;
    }
    setPackageMode(true);
    if (selectedScope !== userTeamId) selectScope(userTeamId);
    else hapticSelection();
  };

  const cycleTeam = (dir: -1 | 1) => {
    const scopes = [
      ...sortedTeams.map((t) => t.id),
      ...(freeAgencyOpen ? ['FREE_AGENTS'] : []),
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
            borderTopColor: withAlpha(bannerFg, 0.42),
          },
        ]}
      >
        <GradientOverlay
          colors={[withAlpha('#000000', 0), withAlpha('#000000', 0.34)]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        />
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
          {selectedTeam && (
            <View style={styles.bannerLogoWrap}>
              <SoftGlow
                color={selectedTeam.logo.secondaryColor}
                size={76}
                opacity={0.55}
                style={styles.bannerLogoGlow}
              />
              <TeamLogo logo={selectedTeam.logo} size={32} />
            </View>
          )}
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
          <Collapsible open={capDetailsOpen}>
            <Text style={styles.capDetailsText}>{capDetails.join(' · ')}</Text>
          </Collapsible>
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
        {freeAgencyOpen && (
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
        )}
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

      {selectedTeam && (
        <View style={styles.picksCard}>
          <View style={styles.picksHeader}>
            <Text style={styles.picksTitle}>DRAFT PICKS ({selectedTeamPicks.length})</Text>
            {selectedTeam.id === userTeamId && (
              <TouchableOpacity
                style={styles.picksBuildBtn}
                activeOpacity={0.75}
                onPress={togglePackageMode}
                accessibilityRole="button"
                accessibilityLabel={
                  packageMode ? 'Close trade package builder' : 'Build trade package'
                }
              >
                <Text style={styles.picksBuildBtnText}>
                  {packageMode ? 'Done' : 'Build package'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          {selectedTeamPicks.length === 0 ? (
            <Text style={styles.picksEmpty}>No draft picks.</Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.picksScroll}
              contentContainerStyle={styles.picksRow}
            >
              {selectedTeamPicks.map((fp) => {
                const label = pickSlotLabel(fp, draftMarket);
                const sub = pickChipSubLabel(fp);
                const selectable = packageMode && selectedTeam.id === userTeamId;
                const selected = packagePickSet.has(fp.id);
                const chipContent = (
                  <>
                    <Text
                      style={[styles.pickChipLabel, selected && styles.pickChipLabelSelected]}
                    >
                      {label}
                    </Text>
                    {sub ? (
                      <Text style={[styles.pickChipSub, selected && styles.pickChipSubSelected]}>
                        {sub}
                      </Text>
                    ) : null}
                  </>
                );
                if (!selectable) {
                  return (
                    <View key={fp.id} style={styles.pickChip}>
                      {chipContent}
                    </View>
                  );
                }
                return (
                  <TouchableOpacity
                    key={fp.id}
                    style={[styles.pickChip, selected && styles.pickChipSelected]}
                    activeOpacity={0.75}
                    onPress={() => togglePackagePick(fp.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${label} pick`}
                    accessibilityState={{ selected }}
                  >
                    {chipContent}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          )}
        </View>
      )}

      {packageMode && (
        <View style={styles.packageBar}>
          <View style={styles.packageBarHead}>
            <Text style={styles.packageBarTitle}>TRADE PACKAGE</Text>
            <Text style={styles.packageBarSummary}>
              {activePackagePlayerIds.length === 0 && activePackagePickIds.length === 0
                ? 'Tap players and picks to add them'
                : `${activePackagePlayerIds.length} ${
                    activePackagePlayerIds.length === 1 ? 'player' : 'players'
                  }, ${activePackagePickIds.length} ${
                    activePackagePickIds.length === 1 ? 'pick' : 'picks'
                  } selected`}
            </Text>
          </View>
          <View style={styles.packageBarBtns}>
            <TouchableOpacity
              style={styles.packageClearBtn}
              activeOpacity={0.75}
              onPress={() => {
                hapticSelection();
                setPackagePlayerIds([]);
                setPackagePickIds([]);
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear trade package"
            >
              <Text style={styles.packageClearText}>Clear</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.packageFindBtn,
                activePackagePlayerIds.length + activePackagePickIds.length === 0 &&
                  styles.packageFindBtnDisabled,
              ]}
              activeOpacity={0.75}
              disabled={activePackagePlayerIds.length + activePackagePickIds.length === 0}
              onPress={runPackageTradeFinder}
              accessibilityRole="button"
              accessibilityLabel="Find trades for package"
            >
              <Text style={styles.packageFindText}>Find Trades</Text>
            </TouchableOpacity>
          </View>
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
          <Collapsible
            open={moreCategoriesOpen}
            collapseWidth
            contentStyle={styles.groupsReveal}
          >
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
          </Collapsible>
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

      <Animated.View
        style={[styles.tableWrap, { opacity: tableOpacity }]}
        onLayout={(ev) => {
          tableTopRef.current = ev.nativeEvent.layout.y;
        }}
      >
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
      </Animated.View>
      </ScrollView>

      {/* Team picker — jump straight to any franchise or free agency */}
      <TeamPickerModal
        visible={teamPickerOpen}
        onClose={() => setTeamPickerOpen(false)}
        playersCount={players.length}
        watchlistCount={watchlistIds.length}
        sortedTeams={sortedTeams}
        userTeamId={userTeamId}
        selectedScope={selectedScope}
        onSelectScope={selectScope}
        showFreeAgents={freeAgencyOpen}
      />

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
        <PlayerDetailModal
          inspectedPlayer={inspectedPlayer}
          teams={teams}
          players={players}
          userTeamId={userTeamId}
          salaryCap={salaryCap}
          totalRotationMinutes={totalRotationMinutes}
          playoffs={playoffs}
          schedule={schedule}
          isOffseason={isOffseason}
          freeAgencyOpen={freeAgencyOpen}
          waiverRank={waiverRank}
          watchlistIds={watchlistIds}
          compareIds={compareIds}
          onClose={() => setInspectedPlayerId(null)}
          onOpenCompare={() => {
            setInspectedPlayerId(null);
            setCompareOpen(true);
          }}
          toggleCompare={toggleCompare}
          onToggleWatchlist={onToggleWatchlist}
          onLoadBoxScore={onLoadBoxScore}
          onSignFreeAgent={onSignFreeAgent}
          onOfferFreeAgent={onOfferFreeAgent}
          onWaivePlayer={onWaivePlayer}
          onClaimWaiver={onClaimWaiver}
          onBuyoutPlayer={onBuyoutPlayer}
          onToggleTradeBlock={onToggleTradeBlock}
          onExtendPlayer={onExtendPlayer}
          onToggleStarter={onToggleStarter}
          onUpdateMinutes={onUpdateMinutes}
          onTradeForPlayer={onTradeForPlayer}
          runTradeFinder={runTradeFinder}
        />
      )}

      {/* Trade Finder results Modal */}
      {(finderPlayer || finderPackage) && (
        <TradeFinderModal
          player={finderPlayer ?? undefined}
          packageLabel={
            finderPackage
              ? finderAssetLabel(finderPackage.playerIds, finderPackage.pickIds)
              : undefined
          }
          teams={teams}
          players={players}
          userTeamId={userTeamId}
          packages={finderPackages}
          threeTeamPackages={finderThreePackages}
          onClose={closeTradeFinder}
          onOpenPackage={onUseTradePackage ? openFinderPackage : undefined}
          onOpenThreeTeamPackage={
            onUseThreeTeamTradePackage ? openThreeTeamPackage : undefined
          }
          onExecuteThreeTeamPackage={
            onExecuteThreeTeamTrade ? confirmThreeTeamTrade : undefined
          }
          assetLabel={finderAssetLabel}
          swapLabel={finderSwapLabel}
        />
      )}

      {/* Future finances Modal */}
      {financeOpen && selectedTeam && financeSelected && (
        <FutureFinancesModal
          visible={financeOpen}
          onClose={() => setFinanceOpen(false)}
          selectedTeam={selectedTeam}
          financeSeasons={financeSeasons}
          financeSelected={financeSelected}
          safeFinanceIdx={safeFinanceIdx}
          onSelectYear={setFinanceYearOffset}
        />
      )}

      {/* Offense / Defense Style Picker Modal */}
      <StylePickerModal
        axis={stylePickerAxis}
        selectedTeam={selectedTeam}
        onUpdateStrategy={onUpdateStrategy}
        onClose={() => setStylePickerAxis(null)}
      />

      {/* Team Style Guide (?) Modal */}
      <StyleGuideModal
        visible={styleGuideOpen}
        onClose={() => setStyleGuideOpen(false)}
      />

      {/* Side-by-side player comparison (2 or 3 players) */}
      <PlayerCompareModal
        visible={compareOpen && comparePlayers.length >= 2}
        players={comparePlayers}
        schedule={schedule}
        onLoadBoxScore={onLoadBoxScore}
        onClose={() => setCompareOpen(false)}
        onClear={() => {
          setCompareIds([]);
          setCompareOpen(false);
        }}
      />
      {/* Lineup editor — starters + rotation minutes for the user team */}
      <LineupEditorModal
        visible={lineupEditOpen}
        onClose={() => setLineupEditOpen(false)}
        userStarterIds={userStarterIds}
        userRosterSorted={userRosterSorted}
        positionMinutes={positionMinutes}
        totalRotationMinutes={totalRotationMinutes}
        onAutoOptimizeTeam={onAutoOptimizeTeam}
        onUpdateMinutes={onUpdateMinutes}
        onToggleStarter={onToggleStarter}
        adjustStarterMinutes={adjustStarterMinutes}
        canAddStarterMinutes={canAddStarterMinutes}
        canRemoveStarterMinutes={canRemoveStarterMinutes}
      />
    </View>
  );
}
