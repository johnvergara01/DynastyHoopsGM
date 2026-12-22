import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { TeamLogo } from '../components/TeamLogo';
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
  MIN_VETERAN_SALARY,
} from '../engine/gmActions';
import { isFreeAgent } from '../engine/generateLeague';
import { getWaiverPriorityOrder } from '../engine/waivers';
import type { TradeFinderPackage } from '../engine/gmActions';
import { DefensiveSchemeStyle, FutureDraftPick, Player, Position, Team, TeamStrategy } from '../engine/types';
import { ratingGrade, ratingGradeColor } from '../utils/grades';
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
import { Theme, useTheme } from '../theme';

type RatingCategory = 'all' | 'overview' | 'offense' | 'defense' | 'athleticism';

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
  | 'durability';

interface ColumnDef {
  key: SortKey;
  label: string;
  group: 'overview' | 'offense' | 'defense' | 'athleticism';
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

/** Rows rendered per batch — keeps the league-wide view (470 players) smooth. */
const ROW_BATCH = 60;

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

/** The 21 individual attributes usable as filter criteria. */
const ATTRIBUTE_FILTERS = COLUMNS.filter((c) => c.isRating && c.group !== 'overview');

const ATTRIBUTE_MIN_OPTIONS = [60, 70, 75, 80, 85, 90];

function ratingColor(val: number, t: Theme): string {
  if (val >= 88) return t.success;
  if (val >= 80) return t.accentText;
  if (val >= 70) return t.text;
  if (val >= 60) return t.goldLight;
  return t.danger;
}

interface RosterScreenProps {
  teams: Team[];
  players: Player[];
  salaryCap: number;
  userTeamId: string;
  onSignFreeAgent?: (playerId: string) => void;
  onWaivePlayer?: (playerId: string) => void;
  onClaimWaiver?: (playerId: string) => void;
  onUpdateMinutes?: (playerId: string, minutes: number) => void;
  onToggleStarter?: (playerId: string) => void;
  onExtendPlayer?: (
    playerId: string,
    years: number,
    salary: number
  ) => { ok: boolean; error?: string };
  onAutoOptimizeTeam?: () => void;
  onUpdateStrategy?: (patch: Partial<TeamStrategy>) => void;
  onTradeForPlayer?: (player: Player) => void;
  futurePicks?: FutureDraftPick[];
  seasonYear?: number;
  /** Opens the Trade screen with a Trade Finder package's assets selected. */
  onUseTradePackage?: (pkg: TradeFinderPackage) => void;
  /** Starred players for the watchlist scope */
  watchlistIds?: string[];
  onToggleWatchlist?: (playerId: string) => void;
}

export function RosterScreen({
  teams,
  players,
  salaryCap,
  userTeamId,
  onSignFreeAgent,
  onWaivePlayer,
  onClaimWaiver,
  onUpdateMinutes,
  onToggleStarter,
  onExtendPlayer,
  onAutoOptimizeTeam,
  onUpdateStrategy,
  onTradeForPlayer,
  futurePicks = [],
  seasonYear = 2026,
  onUseTradePackage,
  watchlistIds = EMPTY_WATCHLIST,
  onToggleWatchlist,
}: RosterScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [selectedScope, setSelectedScope] = useState<string>(userTeamId || teams[0]?.id || 'FREE_AGENTS');
  const [posFilter, setPosFilter] = useState<Position | 'ALL'>('ALL');
  const [category, setCategory] = useState<RatingCategory>('all');
  const [sortKey, setSortKey] = useState<SortKey>('overall');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [finderPlayerId, setFinderPlayerId] = useState<string | null>(null);
  const [finderPackages, setFinderPackages] = useState<TradeFinderPackage[]>([]);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [teamPickerOpen, setTeamPickerOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [minOvr, setMinOvr] = useState<number | null>(null);
  const [ageFilter, setAgeFilter] = useState<'ANY' | 'U25' | 'P2530' | 'V31'>('ANY');
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const [attrFilter, setAttrFilter] = useState<{ key: SortKey; min: number } | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendYears, setExtendYears] = useState(1);
  const [extendSalary, setExtendSalary] = useState(0);
  const [filterView, setFilterView] = useState<'main' | 'team' | 'attr'>('main');
  const [lineupEditOpen, setLineupEditOpen] = useState(false);
  const [stylePickerAxis, setStylePickerAxis] = useState<'offense' | 'defense' | null>(null);
  const [styleGuideOpen, setStyleGuideOpen] = useState(false);
  // Render window keyed to the current filter/sort — auto-resets on change
  // without an effect (react-hooks/set-state-in-effect).
  const filterKey = `${selectedScope}|${posFilter}|${sortKey}|${sortAsc}|${searchText}|${minOvr}|${ageFilter}|${teamFilter}|${attrFilter ? `${attrFilter.key}:${attrFilter.min}` : ''}`;

  const comparePlayers = useMemo(
    () => compareIds.map((id) => players.find((p) => p.id === id)).filter(Boolean) as Player[],
    [compareIds, players]
  );

  const toggleCompare = (playerId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(playerId)) return prev.filter((id) => id !== playerId);
      if (prev.length >= 2) return [prev[1], playerId];
      return [...prev, playerId];
    });
  };

  const activeFilterCount =
    (searchText.trim() ? 1 : 0) +
    (posFilter !== 'ALL' ? 1 : 0) +
    (minOvr !== null ? 1 : 0) +
    (ageFilter !== 'ANY' ? 1 : 0) +
    (teamFilter ? 1 : 0) +
    (attrFilter ? 1 : 0);

  const inspectedPlayer = useMemo(
    () => players.find((p) => p.id === inspectedPlayerId) ?? null,
    [players, inspectedPlayerId]
  );

  const finderPlayer = useMemo(
    () => players.find((p) => p.id === finderPlayerId) ?? null,
    [players, finderPlayerId]
  );

  const runTradeFinder = (player: Player) => {
    setFinderPackages(
      findTradePackages(
        userTeamId,
        player.id,
        teams,
        players,
        futurePicks,
        seasonYear,
        salaryCap
      )
    );
    setFinderPlayerId(player.id);
    // Hide the player card while the finder window is open (no nested modals).
    setInspectedPlayerId(null);
  };

  const closeTradeFinder = () => {
    setFinderPlayerId(null);
    setFinderPackages([]);
  };

  const finderAssetLabel = (playerIds: string[], pickIds: string[]): string => {
    const playerNames = playerIds.map((id) => {
      const p = players.find((x) => x.id === id);
      return p ? `${p.firstName} ${p.lastName}` : id;
    });
    const pickNames = pickIds.map((id) => {
      const fp = futurePicks.find((x) => x.id === id);
      if (!fp) return 'pick';
      const prot = fp.protection
        ? ` (${fp.protection.lottery ? 'Lottery' : `Top ${fp.protection.topN}`} protected)`
        : '';
      return `${fp.seasonYear} R${fp.round}${prot}`;
    });
    return [...playerNames, ...pickNames].join(', ') || 'nothing';
  };

  const finderSwapLabel = (pkg: TradeFinderPackage): string => {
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

  const waiverRank = useMemo(() => {
    const idx = getWaiverPriorityOrder(teams).findIndex((t) => t.id === userTeamId);
    return idx >= 0 ? idx + 1 : null;
  }, [teams, userTeamId]);

  const selectedTeam = useMemo(
    () => teams.find((t) => t.id === selectedScope) ?? null,
    [teams, selectedScope]
  );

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

  const positionMinutes = useMemo(() => {
    const sums: Record<Position, number> = { PG: 0, SG: 0, SF: 0, PF: 0, C: 0 };
    for (const p of userRosterSorted) sums[p.position] += p.rotationMinutes;
    return sums;
  }, [userRosterSorted]);

  const totalRotationMinutes = useMemo(
    () => userRosterSorted.reduce((sum, p) => sum + p.rotationMinutes, 0),
    [userRosterSorted]
  );

  const suggestedTeamStyle = useMemo(
    () =>
      selectedTeam?.id === userTeamId
        ? suggestedStrategy(profileForRoster(userRosterSorted))
        : null,
    [selectedTeam?.id, userTeamId, userRosterSorted]
  );

  const visibleColumns = useMemo(() => {
    const cols =
      category === 'all'
        ? COLUMNS
        : COLUMNS.filter((c) => c.group === 'overview' || c.group === category);
    // Rotation minutes only matter on the user's own team — hide the column
    // for other franchises, free agents, watchlist, and league-wide views.
    return selectedScope === userTeamId
      ? cols
      : cols.filter((c) => c.key !== 'rotationMinutes');
  }, [category, selectedScope, userTeamId]);

  const filteredPlayers = useMemo(() => {
    const watched = new Set(watchlistIds);
    const base =
      selectedScope === 'FREE_AGENTS'
        ? players.filter(isFreeAgent)
        : selectedScope === 'ALL_PLAYERS'
          ? players
          : selectedScope === 'WATCHLIST'
            ? players.filter((p) => watched.has(p.id))
            : players.filter((p) => p.teamId === selectedScope);

    const byPos =
      posFilter === 'ALL'
        ? base
        : base.filter(
            (p) => p.position === posFilter || p.secondaryPosition === posFilter
          );

    const q = searchText.trim().toLowerCase();
    const bySearch = q
      ? byPos.filter((p) => `${p.firstName} ${p.lastName}`.toLowerCase().includes(q))
      : byPos;
    const byOvr =
      minOvr === null ? bySearch : bySearch.filter((p) => p.ratings.overall >= minOvr);
    const byAge =
      ageFilter === 'ANY'
        ? byOvr
        : byOvr.filter((p) =>
            ageFilter === 'U25'
              ? p.age <= 24
              : ageFilter === 'P2530'
                ? p.age >= 25 && p.age <= 30
                : p.age >= 31
          );
    const byTeam =
      selectedScope === 'ALL_PLAYERS' && teamFilter
        ? byAge.filter((p) => p.teamId === teamFilter)
        : byAge;
    const byAttr =
      attrFilter === null
        ? byTeam
        : byTeam.filter(
            (p) => p.ratings[attrFilter.key as keyof typeof p.ratings] >= attrFilter.min
          );

    const colDef = COLUMNS.find((c) => c.key === sortKey) ?? COLUMNS[0];
    return [...byAttr].sort((a, b) => {
      const diff = colDef.getValue(a) - colDef.getValue(b);
      return sortAsc ? diff : -diff;
    });
  }, [players, selectedScope, posFilter, sortKey, sortAsc, searchText, minOvr, ageFilter, teamFilter, attrFilter, watchlistIds]);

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

  const [renderWindow, setRenderWindow] = useState({ key: '', count: ROW_BATCH });
  const visibleCount = renderWindow.key === filterKey ? renderWindow.count : ROW_BATCH;

  const shownPlayers = useMemo(
    () => filteredPlayers.slice(0, visibleCount),
    [filteredPlayers, visibleCount]
  );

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
      contentSize: { height: number };
    };
  }) => {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    if (
      layoutMeasurement.height + contentOffset.y > contentSize.height - 500 &&
      visibleCount < filteredPlayers.length
    ) {
      setRenderWindow({
        key: filterKey,
        count: Math.min(visibleCount + ROW_BATCH, filteredPlayers.length),
      });
    }
  };

  // Keep the table rows as one memoized block. Opening the player popup only
  // changes inspectedPlayerId; without this, every tap rebuilt all mounted
  // rows (up to 60+ in All Players), which delayed the popup on Android.
  const tableRows = useMemo(
    () =>
      shownPlayers.map((item, index) => {
        const isStarter = selectedTeam?.startingLineupIds?.includes(item.id) ?? false;
        const teamTag =
          selectedScope === 'ALL_PLAYERS'
            ? `${item.teamId ? teams.find((t) => t.id === item.teamId)?.abbreviation ?? '—' : 'FA'} • `
            : '';
        return (
          <View key={item.id} style={[styles.row, index % 2 === 1 && styles.altRow]}>
            <TouchableOpacity
              style={styles.playerCol}
              onPress={() => {
                setInspectedPlayerId(item.id);
                setExtendOpen(false);
              }}
            >
              <Text style={styles.playerName} numberOfLines={1}>
                {isStarter ? '★ ' : ''}
                {watchlistIds.includes(item.id) ? '☆ ' : ''}
                {item.firstName} {item.lastName}
              </Text>
              <Text style={styles.playerMeta}>
                {teamTag}
                {item.position}
                {item.secondaryPosition ? `/${item.secondaryPosition}` : ''} •{' '}
                {formatHeight(item.heightInches)} • #{item.jerseyNumber}
                {item.injury && item.injury.daysRemaining > 0
                  ? item.injury.seasonEnding
                    ? ` • OUT FOR SEASON`
                    : ` • INJ ${item.injury.daysRemaining}d`
                  : ''}
                {item.onWaivers ? ' • ON WAIVERS' : ''}
              </Text>
            </TouchableOpacity>

            {visibleColumns.map((col) => {
              const numVal = col.getValue(item);
              // Attribute ratings display as letter grades for everyone
              const grade =
                col.isRating && col.key !== 'overall' && col.key !== 'potential'
                  ? ratingGrade(numVal)
                  : null;
              const display = grade ?? (col.format ? col.format(item) : String(numVal));
              return (
                <View key={col.key} style={[styles.cell, { width: col.width ?? 44 }]}>
                  <Text
                    style={[
                      styles.cellText,
                      (grade || col.isRating) && {
                        color: grade ? ratingGradeColor(grade) : ratingColor(numVal, theme),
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
    [shownPlayers, selectedTeam, selectedScope, teams, watchlistIds, visibleColumns, styles, theme]
  );

  const cycleTeam = (dir: -1 | 1) => {
    const scopes = [
      ...teams.map((t) => t.id),
      'FREE_AGENTS',
      'ALL_PLAYERS',
      'WATCHLIST',
    ];
    const idx = scopes.indexOf(selectedScope);
    const nextIdx = (idx + dir + scopes.length) % scopes.length;
    setSelectedScope(scopes[nextIdx]);
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  return (
    <View style={styles.wrapper}>
      <View
        style={[
          styles.banner,
          { backgroundColor: selectedTeam ? selectedTeam.logo.primaryColor : theme.border },
        ]}
      >
        <TouchableOpacity style={styles.navArrow} onPress={() => cycleTeam(-1)}>
          <Text style={styles.navArrowText}>◀</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.bannerCenter, { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }]}
          onPress={() => setTeamPickerOpen(true)}
          activeOpacity={0.7}
        >
          {selectedTeam && <TeamLogo logo={selectedTeam.logo} size={32} />}
          <View>
            <Text style={styles.bannerTitle}>
              {selectedTeam
                ? `${selectedTeam.city} ${selectedTeam.name} (${selectedTeam.abbreviation})`
                : selectedScope === 'ALL_PLAYERS'
                  ? 'All League Players'
                  : selectedScope === 'WATCHLIST'
                    ? '⭐ Watchlist'
                    : 'Unsigned Free Agents'}
            </Text>
            <Text style={styles.bannerSub}>
              {selectedTeam
                ? `${filteredPlayers.length}/15 Roster • Payroll: $${(payroll / 1_000_000).toFixed(1)}M / $${(salaryCap / 1_000_000).toFixed(0)}M${deadMoney > 0 ? ` • Dead $${(deadMoney / 1_000_000).toFixed(1)}M` : ''}${apronTierLabel(payroll, salaryCap) ? ` • ${apronTierLabel(payroll, salaryCap)}` : ''}${payroll < getSalaryFloor(salaryCap) ? ` (Floor: $${(getSalaryFloor(salaryCap) / 1_000_000).toFixed(0)}M)` : ''}${selectedTeam.id === userTeamId && selectedTeam.usedMidLevelException ? ' • MLE used' : ''}${selectedTeam.id === userTeamId && (selectedTeam.tradeExceptionAmount ?? 0) > 0 ? ` • TPE $${((selectedTeam.tradeExceptionAmount ?? 0) / 1_000_000).toFixed(1)}M` : ''}${waiverRank ? ` • Waiver priority #${waiverRank}` : ''}`
                : selectedScope === 'ALL_PLAYERS'
                  ? `${filteredPlayers.length} Players League-Wide`
                  : selectedScope === 'WATCHLIST'
                    ? `${filteredPlayers.length} Starred Players`
                    : `${filteredPlayers.length} Available Free Agents`}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.navArrow} onPress={() => cycleTeam(1)}>
          <Text style={styles.navArrowText}>▶</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.quickRow}>
        <TouchableOpacity
          style={[styles.chip, selectedScope === (userTeamId || teams[0]?.id) && styles.chipActive]}
          onPress={() => setSelectedScope(userTeamId || teams[0]?.id || 'FREE_AGENTS')}
        >
          <Text style={styles.chipText}>My Team</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'FREE_AGENTS' && styles.chipActive]}
          onPress={() => setSelectedScope('FREE_AGENTS')}
        >
          <Text style={styles.chipText}>
            Free Agents ({players.filter(isFreeAgent).length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'ALL_PLAYERS' && styles.chipActive]}
          onPress={() => setSelectedScope('ALL_PLAYERS')}
        >
          <Text style={styles.chipText}>All Players ({players.length})</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.chip, selectedScope === 'WATCHLIST' && styles.chipActive]}
          onPress={() => setSelectedScope('WATCHLIST')}
        >
          <Text style={styles.chipText}>⭐ Watchlist ({watchlistIds.length})</Text>
        </TouchableOpacity>
        {selectedScope === userTeamId && (
          <TouchableOpacity
            style={styles.chip}
            onPress={() => setLineupEditOpen(true)}
          >
            <Text style={styles.chipText}>Edit Lineup</Text>
          </TouchableOpacity>
        )}

      </View>

      {selectedTeam && (
        <View style={styles.strategyCard}>
          <View style={styles.strategyHeader}>
            <Text style={styles.strategyTitle}>
              TEAM STYLE{selectedTeam.id === userTeamId ? '' : ' (CPU — read only)'}
            </Text>
            <View style={styles.strategyHeaderActions}>
              <TouchableOpacity
                style={styles.strategyHelpBtn}
                onPress={() => setStyleGuideOpen(true)}
              >
                <Text style={styles.strategyHelpBtnText}>?</Text>
              </TouchableOpacity>
              {selectedTeam.id === userTeamId && onUpdateStrategy && suggestedTeamStyle && (
                <TouchableOpacity
                  style={styles.strategyAutoBtn}
                  onPress={() => onUpdateStrategy(suggestedTeamStyle)}
                >
                  <Text style={styles.strategyAutoBtnText}>AUTO</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
          {(() => {
            const editable = selectedTeam.id === userTeamId && !!onUpdateStrategy;
            const curOff = offStyleOf(selectedTeam.strategy);
            const curDef = defStyleOf(selectedTeam);
            return (
              <View style={styles.strategySingleRow}>
                <View style={styles.strategySlot}>
                  <Text style={styles.strategyLabel}>OFFENSE</Text>
                  <TouchableOpacity
                    style={[styles.strategySelectBtn, editable && styles.strategySelectBtnEditable]}
                    disabled={!editable}
                    onPress={() => editable && setStylePickerAxis('offense')}
                  >
                    <Text style={styles.strategySelectBtnText} numberOfLines={1}>
                      {OFF_STYLE_LABELS[curOff]}
                      {editable ? ' ▾' : ''}
                    </Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.strategySlot}>
                  <Text style={styles.strategyLabel}>DEFENSE</Text>
                  <TouchableOpacity
                    style={[styles.strategySelectBtn, editable && styles.strategySelectBtnEditable]}
                    disabled={!editable}
                    onPress={() => editable && setStylePickerAxis('defense')}
                  >
                    <Text style={styles.strategySelectBtnText} numberOfLines={1}>
                      {DEF_STYLE_LABELS[curDef]}
                      {editable ? ' ▾' : ''}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })()}
        </View>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabBar}
        contentContainerStyle={styles.tabBarContent}
      >
        {(
          [
            { id: 'all', label: 'All Ratings' },
            { id: 'overview', label: 'Contract & Info' },
            { id: 'offense', label: 'Offense' },
            { id: 'defense', label: 'Defense' },
            { id: 'athleticism', label: 'Athleticism' },
          ] as const
        ).map((tab) => (
          <TouchableOpacity
            key={tab.id}
            style={[styles.catTab, category === tab.id && styles.catTabActive]}
            onPress={() => setCategory(tab.id)}
          >
            <Text style={[styles.catTabText, category === tab.id && styles.catTabTextActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <TouchableOpacity
        style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
        onPress={() => {
          setFilterView('main');
          setFilterOpen(true);
        }}
      >
        <Text style={styles.filterBtnText}>
          {activeFilterCount > 0 ? `FILTERS (${activeFilterCount} active)` : 'FILTERS'}
        </Text>
      </TouchableOpacity>

      <View style={styles.tableWrap}>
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
                  style={[styles.cell, { width: col.width ?? 44 }]}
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
            style={styles.tableScroll}
            onScroll={handleTableScroll}
            scrollEventThrottle={100}
          >
            <ScrollView
              ref={bodyHScrollRef}
              horizontal
              showsHorizontalScrollIndicator={true}
              onScroll={handleBodyHScroll}
              scrollEventThrottle={16}
            >
              <View>
            {tableRows}
            {shownPlayers.length < filteredPlayers.length && (
              <Text style={styles.loadMoreText}>
                Showing {shownPlayers.length} of {filteredPlayers.length} — keep scrolling
              </Text>
            )}
              </View>
            </ScrollView>
          </ScrollView>
      </View>

      {/* Team picker — jump straight to any franchise or free agency */}
      <Modal
        visible={teamPickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setTeamPickerOpen(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setTeamPickerOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Choose Team</Text>
              <TouchableOpacity onPress={() => setTeamPickerOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.teamPickerScroll}>
              <View style={styles.teamPickerGrid}>
                <TouchableOpacity
                  style={[
                    styles.teamPickChip,
                    selectedScope === 'ALL_PLAYERS' && styles.teamPickChipActive,
                  ]}
                  onPress={() => {
                    setSelectedScope('ALL_PLAYERS');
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
                    setSelectedScope('FREE_AGENTS');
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
                    setSelectedScope('WATCHLIST');
                    setTeamPickerOpen(false);
                  }}
                >
                  <Text
                    style={[
                      styles.teamPickText,
                      selectedScope === 'WATCHLIST' && styles.teamPickTextActive,
                    ]}
                  >
                    ⭐ Watchlist ({watchlistIds.length})
                  </Text>
                </TouchableOpacity>
                {teams.map((t) => {
                  const active = t.id === selectedScope;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                      onPress={() => {
                        setSelectedScope(t.id);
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
                        {t.id === userTeamId ? ' ★' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Player filters — name search, position, OVR, age, team */}
      <Modal
        visible={filterOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setFilterOpen(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setFilterOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              {filterView !== 'main' ? (
                <TouchableOpacity onPress={() => setFilterView('main')}>
                  <Text style={styles.backText}>‹ Back</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.modalTitle}>
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </Text>
              )}
              <TouchableOpacity onPress={() => setFilterOpen(false)}>
                <Text style={styles.closeText}>Done</Text>
              </TouchableOpacity>
            </View>
            {filterView === 'attr' ? (
              <ScrollView style={styles.filterModalScroll}>
                <Text style={styles.filterLabel}>ATTRIBUTE</Text>
                <View style={styles.teamPickerGrid}>
                  {ATTRIBUTE_FILTERS.map((col) => {
                    const active = attrFilter?.key === col.key;
                    return (
                      <TouchableOpacity
                        key={col.key}
                        style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                        onPress={() =>
                          setAttrFilter((prev) => ({
                            key: col.key,
                            min: prev?.key === col.key ? prev.min : 80,
                          }))
                        }
                      >
                        <Text
                          style={[
                            styles.teamPickText,
                            active && styles.teamPickTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {col.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {attrFilter !== null && (
                  <>
                    <Text style={styles.filterLabel}>MIN RATING</Text>
                    <View style={styles.filterChipWrap}>
                      {ATTRIBUTE_MIN_OPTIONS.map((v) => (
                        <TouchableOpacity
                          key={v}
                          style={[
                            styles.filterChip,
                            attrFilter.min === v && styles.chipActive,
                          ]}
                          onPress={() => setAttrFilter({ key: attrFilter.key, min: v })}
                        >
                          <Text style={styles.chipText}>{v}+</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <TouchableOpacity
                      style={styles.clearAllBtn}
                      onPress={() => setAttrFilter(null)}
                    >
                      <Text style={styles.clearAllBtnText}>Clear Attribute Filter</Text>
                    </TouchableOpacity>
                  </>
                )}
              </ScrollView>
            ) : filterView === 'team' ? (
              <ScrollView style={styles.teamPickerScroll}>
                <View style={styles.teamPickerGrid}>
                  <TouchableOpacity
                    style={[styles.teamPickChip, teamFilter === null && styles.teamPickChipActive]}
                    onPress={() => setTeamFilter(null)}
                  >
                    <Text
                      style={[
                        styles.teamPickText,
                        teamFilter === null && styles.teamPickTextActive,
                      ]}
                    >
                      All Teams
                    </Text>
                  </TouchableOpacity>
                  {teams.map((t) => {
                    const active = t.id === teamFilter;
                    return (
                      <TouchableOpacity
                        key={t.id}
                        style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                        onPress={() => setTeamFilter(t.id)}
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
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            ) : (
              <ScrollView
                style={styles.filterModalScroll}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={styles.filterLabel}>NAME</Text>
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search players by name..."
                  placeholderTextColor={theme.textDim}
                  value={searchText}
                  onChangeText={setSearchText}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={styles.filterLabel}>POSITION</Text>
                <View style={styles.filterChipWrap}>
                  {(['ALL', 'PG', 'SG', 'SF', 'PF', 'C'] as const).map((pos) => (
                    <TouchableOpacity
                      key={pos}
                      style={[styles.filterChip, posFilter === pos && styles.chipActive]}
                      onPress={() => setPosFilter(pos)}
                    >
                      <Text style={styles.chipText}>{pos === 'ALL' ? 'Any' : pos}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.filterLabel}>MIN OVR</Text>
                <View style={styles.filterChipWrap}>
                  {[null, 70, 75, 80, 85].map((v) => (
                    <TouchableOpacity
                      key={String(v)}
                      style={[styles.filterChip, minOvr === v && styles.chipActive]}
                      onPress={() => setMinOvr(v)}
                    >
                      <Text style={styles.chipText}>{v === null ? 'Any' : `${v}+`}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.filterLabel}>AGE</Text>
                <View style={styles.filterChipWrap}>
                  {(
                    [
                      ['ANY', 'Any'],
                      ['U25', '≤24'],
                      ['P2530', '25-30'],
                      ['V31', '31+'],
                    ] as const
                  ).map(([v, label]) => (
                    <TouchableOpacity
                      key={v}
                      style={[styles.filterChip, ageFilter === v && styles.chipActive]}
                      onPress={() => setAgeFilter(v)}
                    >
                      <Text style={styles.chipText}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.filterLabel}>ATTRIBUTE</Text>
                <TouchableOpacity
                  style={[styles.filterRowBtn, attrFilter !== null && styles.filterRowBtnActive]}
                  onPress={() => setFilterView('attr')}
                >
                  <Text style={styles.filterRowBtnText}>
                    {attrFilter
                      ? `${COLUMNS.find((c) => c.key === attrFilter.key)?.label ?? ''} ${attrFilter.min}+`
                      : 'Any Attribute'}
                  </Text>
                  <Text style={styles.filterRowBtnChevron}>›</Text>
                </TouchableOpacity>

                {selectedScope === 'ALL_PLAYERS' && (
                  <>
                    <Text style={styles.filterLabel}>TEAM</Text>
                    <TouchableOpacity
                      style={[styles.filterRowBtn, teamFilter !== null && styles.filterRowBtnActive]}
                      onPress={() => setFilterView('team')}
                    >
                      <Text style={styles.filterRowBtnText}>
                        {teamFilter
                          ? teams.find((t) => t.id === teamFilter)?.abbreviation ?? '—'
                          : 'All Teams'}
                      </Text>
                      <Text style={styles.filterRowBtnChevron}>›</Text>
                    </TouchableOpacity>
                  </>
                )}

                {activeFilterCount > 0 && (
                  <TouchableOpacity
                    style={styles.clearAllBtn}
                    onPress={() => {
                      setSearchText('');
                      setPosFilter('ALL');
                      setMinOvr(null);
                      setAgeFilter('ANY');
                      setTeamFilter(null);
                      setAttrFilter(null);
                    }}
                  >
                    <Text style={styles.clearAllBtnText}>Clear All Filters</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Player Detail & GM Action Modal */}
      <Modal
        visible={Boolean(inspectedPlayer)}
        animationType="slide"
        transparent
        onRequestClose={() => setInspectedPlayerId(null)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setInspectedPlayerId(null)}>
          {inspectedPlayer && (
            <Pressable style={styles.modalCard} onPress={() => {}}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>
                    #{inspectedPlayer.jerseyNumber} {inspectedPlayer.firstName}{' '}
                    {inspectedPlayer.lastName}
                  </Text>
                  <Text style={styles.modalSub}>
                    {inspectedPlayer.position}
                    {inspectedPlayer.secondaryPosition
                      ? `/${inspectedPlayer.secondaryPosition}`
                      : ''}{' '}
                    • {formatHeight(inspectedPlayer.heightInches)} • Age{' '}
                    {inspectedPlayer.age} • OVR {inspectedPlayer.ratings.overall} / POT{' '}
                    {inspectedPlayer.ratings.potential}
                  </Text>
                  <View style={styles.archetypeBadge}>
                    <Text style={styles.archetypeBadgeText}>
                      {getPlayerArchetype(inspectedPlayer)}
                    </Text>
                  </View>
                </View>
                <View style={styles.modalHeaderRight}>
                  {compareIds.length === 2 && (
                    <TouchableOpacity
                      style={styles.compareBtn}
                      onPress={() => setCompareOpen(true)}
                    >
                      <Text style={styles.compareBtnText}>Compare →</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => setInspectedPlayerId(null)}>
                    <Text style={styles.closeText}>Close</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={styles.modalSection}>SEASON AVERAGES</Text>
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
                  ].map((item) => (
                    <View key={item.k} style={styles.statBox}>
                      <Text style={styles.statVal}>{item.v}</Text>
                      <Text style={styles.statLbl}>{item.k}</Text>
                    </View>
                  ));
                })()}
              </View>

              {inspectedPlayer.injury && inspectedPlayer.injury.daysRemaining > 0 && (
                <Text style={[styles.contractText, { color: theme.danger, fontWeight: '700' }]}>
                  INJURED: {inspectedPlayer.injury.description} (
                  {inspectedPlayer.injury.seasonEnding
                    ? 'out for the season'
                    : `${inspectedPlayer.injury.daysRemaining}d left`}
                  )
                </Text>
              )}

              {inspectedPlayer.injuryHistory && inspectedPlayer.injuryHistory.length > 0 && (
                <Text style={styles.contractText}>
                  Injury history: {inspectedPlayer.injuryHistory.length} recorded
                  {inspectedPlayer.injuryHistory.some((h) => h.daysOut >= 400)
                    ? ' (incl. season-ending)'
                    : ''}
                </Text>
              )}

              {(inspectedPlayer.careerStats || inspectedPlayer.awards) && (
                <>
                  <Text style={styles.modalSection}>CAREER & LEGACY</Text>
                  <Text style={styles.contractText}>
                    {inspectedPlayer.careerStats
                      ? `${inspectedPlayer.careerStats.gamesPlayed} GP • ${inspectedPlayer.careerStats.points.toLocaleString()} PTS • ${inspectedPlayer.careerStats.rebounds.toLocaleString()} REB • ${inspectedPlayer.careerStats.assists.toLocaleString()} AST`
                      : 'Rookie / Year 1'}
                    {inspectedPlayer.awards &&
                    (inspectedPlayer.awards.championships > 0 ||
                      inspectedPlayer.awards.mvps > 0 ||
                      inspectedPlayer.awards.finalsMvps > 0 ||
                      (inspectedPlayer.awards.roy ?? 0) > 0 ||
                      (inspectedPlayer.awards.dpoy ?? 0) > 0 ||
                      (inspectedPlayer.awards.allStar ?? 0) > 0 ||
                      (inspectedPlayer.awards.allNba ?? 0) > 0)
                      ? ` | 🏆x${inspectedPlayer.awards.championships} ⭐MVPx${inspectedPlayer.awards.mvps} 🎖️FMVPx${inspectedPlayer.awards.finalsMvps}${(inspectedPlayer.awards.roy ?? 0) > 0 ? ` 🥇ROYx${inspectedPlayer.awards.roy}` : ''}${(inspectedPlayer.awards.dpoy ?? 0) > 0 ? ` 🛡️DPOYx${inspectedPlayer.awards.dpoy}` : ''}${(inspectedPlayer.awards.allNba ?? 0) > 0 ? ` All-NBAx${inspectedPlayer.awards.allNba}` : ''}${(inspectedPlayer.awards.allStar ?? 0) > 0 ? ` ASGx${inspectedPlayer.awards.allStar}` : ''}`
                      : ''}
                  </Text>
                </>
              )}

              <Text style={styles.modalSection}>CONTRACT</Text>
              <Text style={styles.contractText}>
                {inspectedPlayer.teamId
                  ? `$${(inspectedPlayer.contract.annualSalary / 1_000_000).toFixed(1)}M / yr • ${inspectedPlayer.contract.yearsRemaining} yr(s) left`
                  : `Unsigned Free Agent (Est. $${(estimateFreeAgentSalary(inspectedPlayer, capScaleFor(salaryCap)) / 1_000_000).toFixed(1)}M/yr)`}
              </Text>
              {inspectedPlayer.contract.teamOption && (
                <Text style={styles.contractText}>Final season is a team option</Text>
              )}
              {getCareerHorizonYears(inspectedPlayer) <= 1 && (
                <Text style={styles.contractText}>
                  Final season — plans to retire after this one
                </Text>
              )}
              {inspectedPlayer.contract.over36 && (
                <Text style={styles.contractText}>
                  Over-36 deal: ${(inspectedPlayer.contract.over36.capHit / 1_000_000).toFixed(1)}M cap
                  hit this season
                </Text>
              )}

              {inspectedPlayer.teamId === userTeamId && (
                <View style={styles.gmActions}>
                  <View style={styles.minutesRow}>
                    <Text style={styles.minutesLabel}>
                      Rotation Target: {inspectedPlayer.rotationMinutes} min
                    </Text>
                    <View style={styles.minBtns}>
                      <TouchableOpacity
                        style={styles.minBtn}
                        onPress={() =>
                          onUpdateMinutes?.(
                            inspectedPlayer.id,
                            inspectedPlayer.rotationMinutes - 2
                          )
                        }
                      >
                        <Text style={styles.minBtnText}>-2</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.minBtn}
                        onPress={() =>
                          onUpdateMinutes?.(
                            inspectedPlayer.id,
                            inspectedPlayer.rotationMinutes + 2
                          )
                        }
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
                          <Text style={styles.contractText}>
                            Not eligible for an extension: he does not plan to play beyond this contract.
                          </Text>
                        );
                      }
                      const offer = getExtensionOffer(inspectedPlayer, capScale);
                      if (!extendOpen) {
                        return (
                          <TouchableOpacity
                            style={styles.signBtn}
                            onPress={() => {
                              setExtendOpen(true);
                              setExtendYears(offer.yearsToAdd);
                              setExtendSalary(offer.annualSalary);
                            }}
                          >
                            <Text style={styles.signBtnText}>
                              Negotiate Extension (default +{offer.yearsToAdd}y @ ${(offer.annualSalary / 1_000_000).toFixed(1)}M/yr)
                            </Text>
                          </TouchableOpacity>
                        );
                      }
                      const ask = getExtensionAsk(inspectedPlayer, capScale, extendYears);
                      const newTotal = inspectedPlayer.contract.yearsRemaining + extendYears;
                      return (
                        <View style={styles.extBox}>
                          <View style={styles.extRow}>
                            <Text style={styles.extLabel}>Salary</Text>
                            <TouchableOpacity
                              style={styles.extChip}
                              onPress={() =>
                                setExtendSalary((v) => Math.max(MIN_VETERAN_SALARY, v - 500_000))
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
                            {extendSalary !== ask && (
                              <TouchableOpacity
                                style={styles.extChip}
                                onPress={() => setExtendSalary(ask)}
                              >
                                <Text style={styles.extChipText}>
                                  Ask ${(ask / 1_000_000).toFixed(1)}M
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
                                  setExtendSalary(getExtensionAsk(inspectedPlayer, capScale, y));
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
                            He asks ${(ask / 1_000_000).toFixed(1)}M/yr to add {extendYears} year
                            {extendYears === 1 ? '' : 's'} ({newTotal} total)
                          </Text>
                          {extendSalary < ask ? (
                            <Text style={styles.extWarn}>
                              Below his asking price — he will reject this offer.
                            </Text>
                          ) : extendSalary > ask ? (
                            <Text style={styles.extAsk}>Above his asking price — he will sign.</Text>
                          ) : null}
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
                                  extendSalary
                                );
                                if (res.ok) setExtendOpen(false);
                                else Alert.alert('Extension', res.error ?? 'The offer was rejected.');
                              }}
                            >
                              <Text style={styles.extSubmitText}>Submit Offer</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })()
                  )}

                  <View style={styles.gmBtnRow}>
                    <TouchableOpacity
                      style={styles.starterBtn}
                      onPress={() => onToggleStarter?.(inspectedPlayer.id)}
                    >
                      <Text style={styles.gmBtnText}>
                        {teams
                          .find((t) => t.id === userTeamId)
                          ?.startingLineupIds?.includes(inspectedPlayer.id)
                          ? 'Remove Starter'
                          : 'Make Starter'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.waiveBtn}
                      onPress={() => {
                        onWaivePlayer?.(inspectedPlayer.id);
                        setInspectedPlayerId(null);
                      }}
                    >
                      <Text style={styles.gmBtnText}>Waive Player</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {inspectedPlayer.teamId !== null && (
                <View style={styles.finderBox}>
                  <TouchableOpacity
                    style={styles.finderBtn}
                    onPress={() => runTradeFinder(inspectedPlayer)}
                  >
                    <Text style={styles.finderBtnText}>Trade Finder</Text>
                  </TouchableOpacity>
                </View>
              )}

              {inspectedPlayer.teamId &&
                inspectedPlayer.teamId !== userTeamId &&
                onTradeForPlayer && (
                  <TouchableOpacity
                    style={styles.signBtn}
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

              {inspectedPlayer.teamId === null && inspectedPlayer.onWaivers && (
                <>
                  <Text style={styles.contractText}>
                    On waivers (priority #{waiverRank ?? '—'}) — claim before it clears or a
                    CPU team with better priority does.
                  </Text>
                  <TouchableOpacity
                    style={styles.signBtn}
                    onPress={() => {
                      onClaimWaiver?.(inspectedPlayer.id);
                      setInspectedPlayerId(null);
                    }}
                  >
                    <Text style={styles.signBtnText}>Claim off Waivers</Text>
                  </TouchableOpacity>
                </>
              )}
              {inspectedPlayer.teamId === null && !inspectedPlayer.onWaivers && (
                <TouchableOpacity
                  style={styles.signBtn}
                  onPress={() => {
                    onSignFreeAgent?.(inspectedPlayer.id);
                    setInspectedPlayerId(null);
                  }}
                >
                  <Text style={styles.signBtnText}>Sign to Roster</Text>
                </TouchableOpacity>
              )}

              <View style={styles.vsBtnRow}>
                {onToggleWatchlist && (
                  <TouchableOpacity
                    style={[
                      styles.vsBtn,
                      styles.vsBtnHalf,
                      watchlistIds.includes(inspectedPlayer.id) && styles.watchBtnActive,
                    ]}
                    onPress={() => onToggleWatchlist(inspectedPlayer.id)}
                  >
                    <Text
                      style={[
                        styles.vsBtnText,
                        watchlistIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                      ]}
                    >
                      {watchlistIds.includes(inspectedPlayer.id)
                        ? '★ Watchlisted'
                        : '☆ Watchlist'}
                    </Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[
                    styles.vsBtn,
                    styles.vsBtnHalf,
                    compareIds.includes(inspectedPlayer.id) && styles.vsBtnActive,
                  ]}
                  onPress={() => toggleCompare(inspectedPlayer.id)}
                >
                  <Text
                    style={[
                      styles.vsBtnText,
                      compareIds.includes(inspectedPlayer.id) && styles.vsBtnTextActive,
                    ]}
                  >
                    {compareIds.includes(inspectedPlayer.id)
                      ? '✓ Added to Compare'
                      : 'VS — Add to Compare'}
                  </Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          )}
        </Pressable>
      </Modal>

      {/* Trade Finder results Modal */}
      <Modal
        visible={Boolean(finderPlayer)}
        animationType="slide"
        transparent
        onRequestClose={closeTradeFinder}
      >
        <View style={styles.modalOverlay}>
          {/* Backdrop is a sibling behind the card, so it never wraps the
              ScrollView. A Pressable parent can block touch-drag scrolling
              on Android (the wheel still works, dragging does not). */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeTradeFinder}
            accessibilityLabel="Close Trade Finder"
          />
          {finderPlayer && (
            <View style={[styles.modalCard, styles.finderModalCard]}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>Trade Finder</Text>
                  <Text style={styles.modalSub}>
                    {finderPlayer.firstName} {finderPlayer.lastName} • {finderPlayer.position} • OVR{' '}
                    {finderPlayer.ratings.overall}
                  </Text>
                </View>
                <TouchableOpacity onPress={closeTradeFinder}>
                  <Text style={styles.closeText}>Close</Text>
                </TouchableOpacity>
              </View>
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
                            You get: {finderAssetLabel(pkg.partnerPlayerIds, pkg.partnerPickIds)}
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
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>

      {/* Offense / Defense Style Picker Modal */}
      <Modal
        visible={stylePickerAxis !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setStylePickerAxis(null)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setStylePickerAxis(null)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {stylePickerAxis === 'offense' ? 'Select Offense Style' : 'Select Defense Style'}
              </Text>
              <TouchableOpacity onPress={() => setStylePickerAxis(null)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>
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
          </Pressable>
        </Pressable>
      </Modal>

      {/* Team Style Guide (?) Modal */}
      <Modal
        visible={styleGuideOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setStyleGuideOpen(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setStyleGuideOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Team Style Guide</Text>
              <TouchableOpacity onPress={() => setStyleGuideOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>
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
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Side-by-side player comparison */}
      <Modal
        visible={compareOpen && comparePlayers.length === 2}
        animationType="slide"
        transparent
        onRequestClose={() => setCompareOpen(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setCompareOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Player Comparison</Text>
              <TouchableOpacity onPress={() => setCompareOpen(false)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>
            {comparePlayers.length === 2 && (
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
                      </View>
                    ))}
                  </View>
                  {COMPARE_ROWS.map((row) => {
                    const a = row.get(comparePlayers[0]);
                    const b = row.get(comparePlayers[1]);
                    const aWins = a > b;
                    const bWins = b > a;
                    const aGrade = ATTRIBUTE_RATING_KEYS.has(row.key)
                      ? ratingGrade(Number(a))
                      : null;
                    const bGrade = ATTRIBUTE_RATING_KEYS.has(row.key)
                      ? ratingGrade(Number(b))
                      : null;
                    return (
                      <View key={row.key} style={styles.cmpRow}>
                        <Text style={styles.cmpLabel}>{row.label}</Text>
                        <Text
                          style={[
                            styles.cmpVal,
                            aWins && styles.cmpWin,
                            aGrade && { color: ratingGradeColor(aGrade) },
                          ]}
                        >
                          {aGrade ?? a}
                        </Text>
                        <Text
                          style={[
                            styles.cmpVal,
                            bWins && styles.cmpWin,
                            bGrade && { color: ratingGradeColor(bGrade) },
                          ]}
                        >
                          {bGrade ?? b}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            )}
          </Pressable>
        </Pressable>
      </Modal>
      {/* Lineup editor — starters + rotation minutes for the user team */}
      <Modal
        visible={lineupEditOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setLineupEditOpen(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setLineupEditOpen(false)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Edit Lineup</Text>
                <Text style={styles.modalSub}>
                  Starters {userStarterIds.length}/5 •{' '}
                  {userRosterSorted.filter((p) => p.rotationMinutes > 0).length} in rotation
                </Text>
              </View>
              <TouchableOpacity onPress={() => setLineupEditOpen(false)}>
                <Text style={styles.closeText}>Done</Text>
              </TouchableOpacity>
            </View>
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
                totalRotationMinutes === 240 && { color: theme.success },
              ]}
            >
              Rotation minutes by position — {totalRotationMinutes}′ allocated,{' '}
              {240 - totalRotationMinutes}′ remaining of a 240′ game.
            </Text>
            {onAutoOptimizeTeam && (
              <TouchableOpacity
                style={styles.autoLineupBtn}
                onPress={onAutoOptimizeTeam}
              >
                <Text style={styles.autoLineupBtnText}>Auto-Set Lineup</Text>
              </TouchableOpacity>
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
                    >
                      <Text style={styles.lineupStarText}>{isStarter ? '★' : '☆'}</Text>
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
                        {[-5, -1, 1, 5].map((d) => (
                          <TouchableOpacity
                            key={d}
                            style={styles.lineupMinBtn}
                            onPress={() =>
                              onUpdateMinutes?.(p.id, p.rotationMinutes + d)
                            }
                          >
                            <Text style={styles.lineupMinBtnText}>
                              {d > 0 ? `+${d}` : d}
                            </Text>
                          </TouchableOpacity>
                        ))}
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
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const ATTRIBUTE_RATING_KEYS = new Set([
  'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow', 'passing',
  'ballHandling', 'offensiveRebounding', 'offenseIQ', 'perimeterDefense',
  'interiorDefense', 'steals', 'blocks', 'defensiveRebounding', 'defenseIQ',
  'speed', 'strength', 'vertical', 'hustle', 'stamina', 'durability',
]);

const COMPARE_ROWS: { key: string; label: string; get: (p: Player) => number | string }[] = [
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
      p.seasonStats.gamesPlayed > 0
        ? (p.seasonStats.points / p.seasonStats.gamesPlayed).toFixed(1)
        : '—',
  },
  {
    key: 'rpg',
    label: 'RPG',
    get: (p) =>
      p.seasonStats.gamesPlayed > 0
        ? (p.seasonStats.rebounds / p.seasonStats.gamesPlayed).toFixed(1)
        : '—',
  },
  {
    key: 'apg',
    label: 'APG',
    get: (p) =>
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
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginHorizontal: 12,
    marginBottom: 8,
  },
  navArrow: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderRadius: 6,
  },
  navArrowText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  bannerCenter: {
    alignItems: 'center',
    flex: 1,
  },
  bannerTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  bannerSub: {
    color: t.textBody,
    fontSize: 12,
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
  },
  strategyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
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
    borderRadius: 6,
    width: 24,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  strategyHelpBtnText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '800',
  },
  strategyAutoBtn: {
    backgroundColor: t.accent,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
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
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 8,
  },
  filterBtnActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  filterBtnText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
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
  filterModalScroll: {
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
  quickRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  chip: {
    flex: 1,
    backgroundColor: t.card,
    paddingVertical: 7,
    borderRadius: 6,
    alignItems: 'center',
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
  },
  chipText: {
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
  },
  tabBar: {
    maxHeight: 38,
    marginBottom: 6,
  },
  tabBarContent: {
    paddingHorizontal: 12,
    gap: 6,
    alignItems: 'center',
  },
  tableWrap: {
    flex: 1,
  },
  headerScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  tableScroll: {
    flex: 1,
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
  },
  catTabActive: {
    backgroundColor:t.accentSoft,
  },
  catTabText: {
    color: t.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  catTabTextActive: {
    color: t.accentText,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  altRow: {
    backgroundColor:t.inset,
  },
  headerRow: {
    backgroundColor: t.card,
    borderBottomColor: t.border,
  },
  playerCol: {
    width: 148,
    paddingVertical: 7,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  playerName: {
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
  },
  playerMeta: {
    color: t.textMuted,
    fontSize: 11,
    marginTop: 1,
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
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  modalHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 4 },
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
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
  },
  vsBtnRow: { flexDirection: 'row', gap: 8 },
  vsBtnHalf: { flex: 1, marginTop: 8 },
  watchBtnActive: {
    backgroundColor: t.warning,
    borderColor:t.warning,
  },
  vsBtnActive: {
    backgroundColor: t.success,
    borderColor: t.success,
  },
  vsBtnText: { color: t.text, fontWeight: '800', fontSize: 14 },
  vsBtnTextActive: { color: '#0B1120' },
  cmpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  cmpHeader: { borderBottomWidth: 2, borderBottomColor: t.textFaint },
  cmpLabelCell: { width: 52 },
  cmpNameCell: { width: 130, paddingHorizontal: 6 },
  cmpName: { color: t.text, fontSize: 13, fontWeight: '800' },
  cmpMeta: { color: t.textMuted, fontSize: 11 },
  cmpLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', width: 52 },
  cmpVal: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
    width: 130,
    textAlign: 'center',
  },
  cmpWin: { color: t.success },
  modalTitle: { color: t.text, fontSize: 17, fontWeight: '800' },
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
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  modalSection: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginTop: 8,
    marginBottom: 6,
  },
  statGrid: { flexDirection: 'row', gap: 6 },
  statBox: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  statVal: { color: t.text, fontSize: 14, fontWeight: '800' },
  statLbl: { color: t.textMuted, fontSize: 11, marginTop: 2 },
  contractText: { color: t.textBody, fontSize: 14, marginBottom: 12 },
  gmActions: { gap: 10, marginTop: 4 },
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
  gmBtnRow: { flexDirection: 'row', gap: 8 },
  starterBtn: {
    flex: 1,
    backgroundColor: t.accent,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  waiveBtn: {
    flex: 1,
    backgroundColor: t.danger,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  signBtn: {
    backgroundColor: t.successSoft,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 6,
  },
  finderBox: { gap: 8, marginTop: 8 },
  finderBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.accentBorder,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  finderBtnText: { color: t.accentText, fontWeight: '800', fontSize: 14 },
  finderModalCard: { maxHeight: '85%' },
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
  finderLine: { color: t.textBody, fontSize: 12, lineHeight: 15 },
  finderAcceptBtn: {
    backgroundColor: t.successSoft,
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
    marginTop: 4,
  },
  finderAcceptText: { color: t.success, fontSize: 13, fontWeight: '800' },
  gmBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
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
  lineupStarText: {
    color: t.goldLight,
    fontSize: 22,
    fontWeight: '800',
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
  lineupHint: {
    color: t.textDim,
    fontSize: 11,
    marginTop: 10,
    lineHeight: 14,
  },
});