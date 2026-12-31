import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { hapticSelection, hapticSuccess } from '../app/haptics';
import { DisplayText, Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { HubChecklists } from '../components/HubChecklists';
import type { StarterChecklistId } from '../app/checklistState';
import { Sparkline } from '../components/charts';
import { SeasonRecapModal } from '../components/SeasonRecapModal';
import { TeamLogo } from '../components/TeamLogo';
import {
  Button,
  Collapsible,
  EmptyState,
  GradientOverlay,
  Icon,
  IconButton,
  PulseView,
  Reveal,
  SectionLabel,
  SoftGlow,
} from '../components/ui';
import { useReducedMotion } from '../components/menuBackgroundShared';
import { GameSimulationResult } from '../engine/simulateGame';
import {
  getPlayoffGamesOnDay,
  getPlayoffSlate,
  getSeasonPhase,
  getTeamPlayoffStatus,
  PlayoffSimMode,
  roundName,
  sortStandings,
} from '../engine/playoffs';
import { LeagueSnapshot, OffseasonPhase, Team } from '../engine/types';
import { tradeDeadlineDay } from '../engine/schedule';
import { buildWeeklyTeamReport } from '../utils/teamReport';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';

const OFFSEASON_LABELS: Record<OffseasonPhase, string> = {
  resign: 'Re-sign',
  lottery: 'Lottery',
  draft: 'Draft',
  freeAgency: 'Free Agency',
};

interface DashboardScreenProps {
  snapshot: LeagueSnapshot;
  serverTimeSource: 'supabase-server' | 'local-clock';
  serverOffsetMs: number;
  isCloudConfigured: boolean;
  /** True when missed game days auto-sim on the clock (cloud or local setting on). */
  autoSimEnabled?: boolean;
  cloudOffline?: boolean;
  isSyncing: boolean;
  onSimulateDays: (days: number) => void;
  onSimulatePlayoffs: (mode: PlayoffSimMode) => void;
  /** False in shared leagues for non-commissioner GMs: hide manual sim controls. */
  canAdvanceTime?: boolean;
  onBeginOffseason: () => void;
  onOpenOffseason: () => void;
  onSyncServerTime: () => void | Promise<void>;
  onResumeControl?: () => void;
  /** Opens the shared settings hub. */
  onOpenSettings: () => void;
  /** Opens the Trade tab (Hub trade-offer banner). */
  onOpenTrade?: () => void;
  /** Opens the Roster tab (Getting started checklist). */
  onOpenRoster?: () => void;
  /** Opens the League tab (Getting started checklist). */
  onOpenLeague?: () => void;
  /** Shows the first-week Getting started checklist on the Hub. */
  showStarterChecklist?: boolean;
  /** Starter step ids already completed on this device for this league. */
  starterChecklistDone?: string[];
  onStarterChecklistStep?: (id: StarterChecklistId) => void;
  onDismissStarterChecklist?: () => void;
  /** Shows the Multiplayer league-start checklist on the Hub. */
  showMultiplayerChecklist?: boolean;
  onDismissMultiplayerChecklist?: () => void;
  /** This device's GM id; team claims must match it to count as yours. */
  playerId?: string | null;
  /** Session cache of box scores (full history loads on demand) */
  boxScores?: Record<string, GameSimulationResult>;
  /** Ids of all stored box scores, for "has box" checks */
  boxScoreIds?: ReadonlySet<string>;
  /** Fetches a single game's box score from storage */
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
}

interface RecentRow {
  key: string;
  gameId: string;
  title: string;
  awayTeamId: string;
  homeTeamId: string;
  away: string;
  home: string;
  awayScore?: number;
  homeScore?: number;
  isUser: boolean;
  tag: string;
  seriesLabel: string;
}

interface TodayRow {
  key: string;
  away?: Team;
  home?: Team;
  awayLabel: string;
  homeLabel: string;
  isUser: boolean;
  status: string;
}

const EMPTY_BOX_SCORES: Record<string, GameSimulationResult> = {};

function formatCountdown(msRemaining: number): string {
  if (!Number.isFinite(msRemaining)) return '—';
  if (msRemaining <= 0) return 'DUE NOW';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

/** Soft fade-and-lift on a changing number, used for the countdown seconds. */
function TickingText({
  children,
  tickKey,
  style,
}: {
  children: React.ReactNode;
  tickKey: number | string;
  style?: StyleProp<TextStyle>;
}) {
  const reduced = useReducedMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  const [translateY] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    opacity.setValue(0.45);
    translateY.setValue(2);
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 150,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [tickKey, reduced, opacity, translateY]);
  return (
    <Animated.Text style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.Text>
  );
}

/** Season-goal progress bar that eases to its new width. */
function GoalProgress({
  progress,
  trackStyle,
  fillStyle,
}: {
  progress: number;
  trackStyle: StyleProp<ViewStyle>;
  fillStyle: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(reduced ? progress : 0));
  useEffect(() => {
    if (reduced) {
      value.setValue(progress);
      return;
    }
    const anim = Animated.timing(value, {
      toValue: progress,
      duration: 420,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    anim.start();
    return () => anim.stop();
  }, [progress, reduced, value]);
  const width = value.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
    extrapolate: 'clamp',
  });
  return (
    <View style={trackStyle}>
      <Animated.View style={[fillStyle, { width }]} />
    </View>
  );
}

/** Sync / clock status dot with a pulsing halo while work is active. */
function SyncDot({ color, pulsing }: { color: string; pulsing: boolean }) {
  const reduced = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!pulsing || reduced) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulsing, reduced, pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] });
  return (
    <View style={stylesLocal.dotWrap}>
      {pulsing && !reduced && (
        <Animated.View
          pointerEvents="none"
          style={[
            stylesLocal.dot,
            {
              backgroundColor: color,
              position: 'absolute',
              opacity,
              transform: [{ scale }],
            },
          ]}
        />
      )}
      <View style={[stylesLocal.dot, { backgroundColor: color }]} />
    </View>
  );
}

const stylesLocal = StyleSheet.create({
  dotWrap: { width: 14, height: 14, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4 },
});

function formatUpdatedTime(ms: number): string {
  const date = new Date(ms);
  let hours = date.getHours();
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${hours}:${String(date.getMinutes()).padStart(2, '0')} ${suffix}`;
}

export function DashboardScreen({
  snapshot,
  serverTimeSource,
  serverOffsetMs,
  isCloudConfigured,
  autoSimEnabled = false,
  cloudOffline = false,
  isSyncing,
  onSimulateDays,
  onSimulatePlayoffs,
  canAdvanceTime = true,
  onBeginOffseason,
  onOpenOffseason,
  onSyncServerTime,
  onResumeControl,
  onOpenSettings,
  onOpenTrade,
  onOpenRoster,
  onOpenLeague,
  showStarterChecklist = false,
  starterChecklistDone,
  onStarterChecklistStep,
  onDismissStarterChecklist,
  showMultiplayerChecklist = false,
  onDismissMultiplayerChecklist,
  playerId,
  boxScores = EMPTY_BOX_SCORES,
  onLoadBoxScore,
}: DashboardScreenProps) {
  const themeContext = useTheme() as ReturnType<typeof useTheme> & { colorBlind?: boolean };
  const { theme } = themeContext;
  const colorBlind = themeContext.colorBlind === true;
  const showSimDetails = themeContext.showSimDetails === true;
  const compact = themeContext.compact === true;
  const styles = useMemo(() => makeStyles(theme, compact), [theme, compact]);
  const { league, teams, schedule, userTeamId } = snapshot;
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(() => Date.now());
  const [inspectedRow, setInspectedRow] = useState<RecentRow | null>(null);
  const [inspectedBox, setInspectedBox] = useState<GameSimulationResult | undefined>();
  const [boxLoading, setBoxLoading] = useState(false);
  const [showMoreSimKey, setShowMoreSimKey] = useState<string | null>(null);
  const [showAllTodayKey, setShowAllTodayKey] = useState<string | null>(null);
  const [showAllRecentKey, setShowAllRecentKey] = useState<string | null>(null);
  const [recapOpen, setRecapOpen] = useState(false);
  const inspectSeq = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.resolve(onSyncServerTime());
      setLastUpdatedAt(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  const userTeam = useMemo(
    () => teams.find((t) => t.id === userTeamId) ?? teams[0],
    [teams, userTeamId]
  );

  const teamMap = useMemo(
    () => new Map<string, Team>(teams.map((t) => [t.id, t])),
    [teams]
  );

  const weeklyReport = useMemo(() => buildWeeklyTeamReport(snapshot), [snapshot]);

  // Unanswered CPU trade offers for the user (legacy single slot + list, by id).
  const incomingCpuOffers = useMemo(() => {
    const raw = [
      ...(snapshot.pendingTradeOffers ?? []),
      ...(snapshot.pendingTradeOffer ? [snapshot.pendingTradeOffer] : []),
    ];
    const seen = new Set<string>();
    return raw.filter((o) => {
      if (o.toTeamId !== userTeamId || seen.has(o.id)) return false;
      seen.add(o.id);
      return true;
    });
  }, [snapshot.pendingTradeOffers, snapshot.pendingTradeOffer, userTeamId]);
  const offerTeamNames = useMemo(
    () =>
      incomingCpuOffers.map((o) => {
        const t = teamMap.get(o.fromTeamId);
        return t ? `${t.city} ${t.name}` : o.fromTeamId;
      }),
    [incomingCpuOffers, teamMap]
  );

  const confRank = useMemo(() => {
    const confTeams = sortStandings(
      teams.filter((t) => t.conference === userTeam.conference),
      schedule
    );
    return confTeams.findIndex((t) => t.id === userTeam.id) + 1;
  }, [teams, userTeam, schedule]);

  const todayGames = useMemo(
    () => schedule.filter((g) => g.gameDay === league.currentGameDay),
    [schedule, league.currentGameDay]
  );

  const recentGames = useMemo(() => {
    const prevDay = Math.max(1, league.currentGameDay - 1);
    return schedule.filter((g) => g.gameDay === prevDay && g.played);
  }, [schedule, league.currentGameDay]);

  // Last 10 results for the team header: W/L pills and a scoring-margin trend.
  const lastTen = useMemo(() => {
    const played = schedule
      .filter(
        (g) => g.played && (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
      )
      .sort((a, b) => a.gameDay - b.gameDay)
      .slice(-10);
    return played.map((g) => {
      const isHome = g.homeTeamId === userTeamId;
      const userScore = isHome ? (g.homeScore ?? 0) : (g.awayScore ?? 0);
      const oppScore = isHome ? (g.awayScore ?? 0) : (g.homeScore ?? 0);
      return { id: g.id, won: userScore > oppScore, margin: userScore - oppScore };
    });
  }, [schedule, userTeamId]);

  const nextSimMs = Date.parse(league.nextSimTimestamp);
  const msToNextSim = Number.isNaN(nextSimMs) ? NaN : nextSimMs - nowMs;
  const countdownParts = useMemo(() => {
    if (!Number.isFinite(msToNextSim) || msToNextSim <= 0) return null;
    const totalSec = Math.floor(msToNextSim / 1000);
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return {
      prefix: `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m `,
      seconds: `${String(secs).padStart(2, '0')}s`,
      tick: secs,
    };
  }, [msToNextSim]);
  const remainingDays = useMemo(() => {
    const unplayedDays = new Set(
      schedule.filter((g) => !g.played).map((g) => g.gameDay)
    );
    return unplayedDays.size;
  }, [schedule]);

  const phase = getSeasonPhase(snapshot);
  const playoffs = snapshot.playoffs ?? null;
  // Trade deadline is a fixed ~75% point in the schedule — surface the day up
  // front so GMs aren't surprised when the Trade tab banner appears.
  const deadlineDay = useMemo(
    () => (phase === 'regular' && schedule.length ? tradeDeadlineDay(schedule) : undefined),
    [phase, schedule]
  );
  const deadlineDaysLeft =
    deadlineDay !== undefined ? deadlineDay - league.currentGameDay : undefined;

  // Expanded lists collapse again when the day or phase changes: the stored
  // key only matches the current day.
  const dayKey = `${phase}:${league.currentGameDay}`;
  const showMoreSim = showMoreSimKey === dayKey;
  const showAllToday = showAllTodayKey === dayKey;
  const showAllRecent = showAllRecentKey === dayKey;

  // Game-day banner: your team plays today. Regular season uses unplayed
  // schedule games; playoffs use the live slate for the current round (playoff
  // games are only stored after they are simulated, so series.games has no
  // upcoming game to look for).
  const gameDayBanner = useMemo(() => {
    const today = league.currentGameDay;
    const userId = snapshot.userTeamId;
    const regGame = schedule.find(
      (g) =>
        g.gameDay === today &&
        !g.played &&
        (g.homeTeamId === userId || g.awayTeamId === userId)
    );
    if (regGame) {
      const oppId = regGame.homeTeamId === userId ? regGame.awayTeamId : regGame.homeTeamId;
      const opp = teamMap.get(oppId);
      return {
        isPlayoff: false,
        isHome: regGame.homeTeamId === userId,
        oppLabel: opp ? `${opp.city} ${opp.name}` : 'TBD',
      };
    }
    if (!playoffs || playoffs.championId) return null;
    const nextGame = getPlayoffSlate(playoffs, teams).find(
      (g) => g.homeTeamId === userId || g.awayTeamId === userId
    );
    if (!nextGame) return null;
    const oppId = nextGame.homeTeamId === userId ? nextGame.awayTeamId : nextGame.homeTeamId;
    const opp = teamMap.get(oppId);
    return {
      isPlayoff: true,
      isHome: nextGame.homeTeamId === userId,
      oppLabel: opp ? `${opp.city} ${opp.name}` : 'TBD',
    };
  }, [schedule, playoffs, teams, league.currentGameDay, snapshot.userTeamId, teamMap]);

  const userPlayoffStatus = useMemo(
    () => getTeamPlayoffStatus(playoffs, userTeam.id, teams),
    [playoffs, userTeam.id, teams]
  );

  const playoffSlate = useMemo(
    () => (phase === 'playoffs' && playoffs ? getPlayoffSlate(playoffs, teams) : []),
    [phase, playoffs, teams]
  );

  const champion =
    (phase === 'finished' || phase === 'offseason') && playoffs?.championId
      ? teamMap.get(playoffs.championId)
      : undefined;
  const finalsSeries = playoffs?.series.find((s) => s.round === 4);
  const finalsScoreLine =
    finalsSeries && finalsSeries.highWins + finalsSeries.lowWins > 0
      ? `Finals: ${finalsSeries.highWins}-${finalsSeries.lowWins}`
      : null;

  const todayRows = useMemo<TodayRow[]>(() => {
    if (phase === 'playoffs') {
      return playoffSlate.map((g) => {
        const away = teamMap.get(g.awayTeamId);
        const home = teamMap.get(g.homeTeamId);
        return {
          key: g.seriesId,
          away,
          home,
          awayLabel: away?.abbreviation ?? '',
          homeLabel: home?.abbreviation ?? '',
          isUser: g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id,
          status: `G${g.gameNumber} · ${g.seriesText}`,
        };
      });
    }
    return todayGames.map((g) => {
      const away = teamMap.get(g.awayTeamId);
      const home = teamMap.get(g.homeTeamId);
      return {
        key: g.id,
        away,
        home,
        awayLabel: away ? `${away.abbreviation} (${away.wins}-${away.losses})` : '',
        homeLabel: home ? `${home.abbreviation} (${home.wins}-${home.losses})` : '',
        isUser: g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id,
        status: g.played ? `${g.awayScore}-${g.homeScore}` : 'UPCOMING',
      };
    });
  }, [phase, playoffSlate, todayGames, teamMap, userTeam.id]);

  const userTodayRows = todayRows.filter((r) => r.isUser);
  const otherTodayRows = todayRows.filter((r) => !r.isUser);
  const userTodayCount = userTodayRows.length;

  // Last day's final scores: playoff games once the bracket exists, with a
  // fallback to the final regular-season slate on the day the playoffs open.
  const recentRows = useMemo<RecentRow[]>(() => {
    if (playoffs) {
      const playoffRows = getPlayoffGamesOnDay(playoffs, league.currentGameDay - 1).map(
        ({ series, game }): RecentRow => {
          const label = series.conference === 'Finals' ? 'Finals' : series.conference;
          return {
            key: game.gameId,
            gameId: game.gameId,
            title: `${label} • Game ${game.gameNumber}`,
            awayTeamId: game.awayTeamId,
            homeTeamId: game.homeTeamId,
            away: teamMap.get(game.awayTeamId)?.abbreviation ?? '',
            home: teamMap.get(game.homeTeamId)?.abbreviation ?? '',
            awayScore: game.awayScore,
            homeScore: game.homeScore,
            isUser: game.awayTeamId === userTeam.id || game.homeTeamId === userTeam.id,
            tag: `G${game.gameNumber}${game.overtimes ? ' OT' : ''}`,
            seriesLabel: label,
          };
        }
      );
      if (playoffRows.length > 0) return playoffRows;
    }
    return recentGames.map((g): RecentRow => ({
      key: g.id,
      gameId: g.id,
      title: `Day ${g.gameDay} Box Score`,
      awayTeamId: g.awayTeamId,
      homeTeamId: g.homeTeamId,
      away: teamMap.get(g.awayTeamId)?.abbreviation ?? '',
      home: teamMap.get(g.homeTeamId)?.abbreviation ?? '',
      awayScore: g.awayScore,
      homeScore: g.homeScore,
      isUser: g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id,
      tag: '',
      seriesLabel: '',
    }));
  }, [playoffs, recentGames, teamMap, league.currentGameDay, userTeam.id]);

  const userRecentRows = recentRows.filter((r) => r.isUser);
  const otherRecentRows = recentRows.filter((r) => !r.isUser);

  // Fetch the tapped game's box score on demand (history isn't in memory).
  const inspectGame = (row: RecentRow) => {
    setInspectedRow(row);
    const cached = boxScores[row.gameId];
    if (cached) {
      setInspectedBox(cached);
      setBoxLoading(false);
      return;
    }
    setInspectedBox(undefined);
    if (!onLoadBoxScore) {
      setBoxLoading(false);
      return;
    }
    setBoxLoading(true);
    const seq = ++inspectSeq.current;
    void onLoadBoxScore(row.gameId)
      .then((box) => {
        if (inspectSeq.current !== seq) return;
        setInspectedBox(box ?? undefined);
        setBoxLoading(false);
      })
      .catch(() => {
        if (inspectSeq.current === seq) setBoxLoading(false);
      });
  };

  const closeInspect = () => {
    inspectSeq.current++;
    setInspectedRow(null);
    setInspectedBox(undefined);
    setBoxLoading(false);
  };

  const phaseTitle =
    phase === 'regular'
      ? `SEASON ${league.seasonYear} · DAY ${league.currentGameDay}`
      : phase === 'playoffs' && playoffs
        ? `${league.seasonYear} PLAYOFFS · ${roundName(playoffs.round).toUpperCase()}`
        : phase === 'offseason'
          ? `${league.seasonYear} OFFSEASON · ${OFFSEASON_LABELS[snapshot.offseason?.phase ?? 'resign'].toUpperCase()}`
          : `${league.seasonYear} PLAYOFFS COMPLETE`;

  const syncLabel = cloudOffline ? 'Offline' : isCloudConfigured ? 'Cloud' : 'Local';
  const syncColor = cloudOffline
    ? theme.warning
    : isCloudConfigured
      ? theme.success
      : theme.textDim;

  const renderRecentRow = (r: RecentRow) => (
    <TouchableOpacity
      key={r.key}
      style={[styles.gameRow, r.isUser && styles.userGameRow]}
      onPress={() => {
        hapticSelection();
        inspectGame(r);
      }}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`View box score: ${r.away} at ${r.home}`}
    >
      <Text style={styles.gameCellTeam}>{r.away}</Text>
      <Text style={styles.scoreVal}>{r.awayScore}</Text>
      <Text style={styles.gameCellAt}>-</Text>
      <Text style={styles.scoreVal}>{r.homeScore}</Text>
      <Text style={styles.gameCellTeam}>{r.home}</Text>
      {r.tag !== '' && <Text style={styles.gameStatus}>{r.tag}</Text>}
      <View style={styles.boxChevron}>
        <Icon name="chevron-right" size={17} color={theme.textDim} />
      </View>
    </TouchableOpacity>
  );

  const renderTodayRow = (r: TodayRow) => (
    <View key={r.key} style={[styles.gameRow, r.isUser && styles.userGameRow]}>
      <View style={styles.gameTeamCell}>
        {r.away && <TeamLogo logo={r.away.logo} size={18} />}
        <Text style={styles.gameCellTeam} numberOfLines={1}>
          {r.awayLabel}
        </Text>
      </View>
      <Text style={styles.gameCellAt}>@</Text>
      <View style={styles.gameTeamCell}>
        {r.home && <TeamLogo logo={r.home.logo} size={18} />}
        <Text style={styles.gameCellTeam} numberOfLines={1}>
          {r.homeLabel}
        </Text>
      </View>
      <Text style={styles.gameStatus}>{r.status}</Text>
    </View>
  );

  return (
    <>
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void handleRefresh();
          }}
          tintColor={theme.accent}
          colors={[theme.accent]}
        />
      }
    >
      {/* User Franchise Header */}
      <Reveal fromY={8} delay={0}>
      <View style={styles.franchiseCard}>
        <GradientOverlay
          colors={[
            withAlpha(theme.accent, theme.mode === 'dark' ? 0.3 : 0.2),
            'rgba(0,0,0,0)',
            withAlpha(theme.accent, 0.05),
          ]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
        />
        <View
          pointerEvents="none"
          style={[styles.franchiseStripe, { backgroundColor: theme.accent }]}
        />
        <View pointerEvents="none" style={styles.franchiseWatermark}>
          <TeamLogo logo={userTeam.logo} size={132} />
        </View>
        <View style={styles.franchiseRow}>
          <View style={styles.franchiseLogoWrap}>
            <SoftGlow
              color={theme.accent}
              size={96}
              opacity={theme.mode === 'dark' ? 0.45 : 0.24}
              style={styles.franchiseLogoGlow}
            />
            <TeamLogo logo={userTeam.logo} size={50} />
          </View>
          <View style={styles.franchiseInfo}>
            <DisplayText style={styles.teamTitle}>
              {userTeam.city} {userTeam.name}
            </DisplayText>
            {userTeam.cpuAutopilot && (
              <>
                <Text style={styles.teamMeta}>CPU auto-pilot is active.</Text>
                {onResumeControl && <Button label="Resume GM Control" variant="secondary" onPress={onResumeControl} />}
              </>
            )}
            <Reveal key={`meta:${dayKey}`}>
              <Text style={styles.teamMeta}>
                {userTeam.wins}-{userTeam.losses} · {userTeam.conference} #{confRank}
              </Text>
            </Reveal>
          </View>
        </View>
        {lastTen.length > 0 && (
          <View
            style={styles.formRow}
            accessible
            accessibilityLabel={
              colorBlind
                ? `Last ${lastTen.length} games, oldest to newest: ${lastTen
                    .map((g) => (g.won ? 'win' : 'loss'))
                    .join(', ')}. Scoring margin trend shown.`
                : `Last ${lastTen.length} games: ${lastTen.filter((g) => g.won).length} wins, ${lastTen.filter((g) => !g.won).length} losses. Scoring margin trend shown.`
            }
          >
            <Text style={styles.formLabel}>LAST {lastTen.length}</Text>
            <View style={styles.formDots}>
              {lastTen.map((g) => (
                <View
                  key={g.id}
                  style={[
                    styles.formDot,
                    colorBlind && styles.formDotColorBlind,
                    colorBlind
                      ? {
                          backgroundColor: g.won ? theme.success : 'transparent',
                          borderColor: g.won ? theme.success : theme.danger,
                        }
                      : {
                          backgroundColor: withAlpha(g.won ? theme.success : theme.danger, 0.16),
                          borderColor: withAlpha(g.won ? theme.success : theme.danger, 0.55),
                        },
                  ]}
                >
                  <Text
                    style={[
                      styles.formDotText,
                      {
                        color: colorBlind
                          ? g.won
                            ? theme.mode === 'dark'
                              ? theme.bg
                              : '#FFFFFF'
                            : theme.danger
                          : g.won
                            ? theme.success
                            : theme.danger,
                      },
                    ]}
                  >
                    {g.won ? 'W' : 'L'}
                  </Text>
                </View>
              ))}
            </View>
            <Sparkline
              values={lastTen.map((g) => g.margin)}
              baseline={0}
              width={56}
              height={22}
              color={theme.accent}
              accessibilityLabel="Scoring margin trend"
            />
          </View>
        )}
      </View>
      </Reveal>

      {weeklyReport && (
        <Reveal fromY={8} delay={20}>
          <View style={styles.reportCard}>
            <View style={styles.reportHeader}>
              <SectionLabel>WEEKLY TEAM REPORT</SectionLabel>
              <Text style={styles.reportForm}>
                {weeklyReport.record} · {weeklyReport.streak}
              </Text>
            </View>
            <View style={styles.reportGrid}>
              <View style={styles.reportStat}>
                <Text style={styles.reportLabel}>BEST PLAYER</Text>
                <Text style={styles.reportValue} numberOfLines={1}>
                  {weeklyReport.bestPlayer.name}
                </Text>
                <Text style={styles.reportSub} numberOfLines={2}>
                  {weeklyReport.bestPlayer.line}
                </Text>
              </View>
              <View style={styles.reportStat}>
                <Text style={styles.reportLabel}>CAP SPACE</Text>
                <Text
                  style={[
                    styles.reportValue,
                    weeklyReport.capSpace < 0 && styles.reportValueOver,
                  ]}
                  numberOfLines={1}
                >
                  {weeklyReport.capLabel}
                </Text>
                <Text style={styles.reportSub}>{weeklyReport.lastTen}</Text>
              </View>
            </View>
            <View style={styles.reportNext}>
              <View style={styles.reportNextText}>
                <Text style={styles.reportLabel}>NEXT STEP</Text>
                <Text style={styles.reportNextTitle}>{weeklyReport.nextStep.title}</Text>
                <Text style={styles.reportSub}>{weeklyReport.nextStep.detail}</Text>
              </View>
              {(weeklyReport.nextStep.tab === 'trade'
                ? onOpenTrade
                : weeklyReport.nextStep.tab === 'league'
                  ? onOpenLeague
                  : onOpenRoster) && (
                <Button
                  label={
                    weeklyReport.nextStep.tab === 'trade'
                      ? 'Open Trade'
                      : weeklyReport.nextStep.tab === 'league'
                        ? 'Open League'
                        : 'Open Roster'
                  }
                  variant="secondary"
                  onPress={() => {
                    hapticSelection();
                    if (weeklyReport.nextStep.tab === 'trade') onOpenTrade?.();
                    else if (weeklyReport.nextStep.tab === 'league') onOpenLeague?.();
                    else onOpenRoster?.();
                  }}
                  style={styles.reportBtn}
                />
              )}
            </View>
          </View>
        </Reveal>
      )}

      {/* Champion banner (season finished) */}
      {phase === 'finished' && playoffs && (
        <Reveal fromY={8} delay={40}>
        <View style={styles.championCard}>
          <SoftGlow
            color={theme.goldLight}
            size={180}
            opacity={0.35}
            style={styles.championGlow}
          />
          <PulseView
            active
            minScale={1}
            maxScale={1.08}
            duration={1200}
            style={styles.championBadge}
          >
            <Icon name="trophy" size={34} color={theme.goldLight} />
          </PulseView>
          {champion && <TeamLogo logo={champion.logo} size={52} />}
          <Text style={styles.championName}>
            {champion ? `${champion.city} ${champion.name}` : 'League Champions'}
          </Text>
          <Text style={styles.championSub}>{playoffs.seasonYear} Champions</Text>
          {finalsScoreLine && <Text style={styles.championScore}>{finalsScoreLine}</Text>}
          {playoffs.finalsMvp && (
            <Text style={styles.championMvp}>
              Finals MVP: {playoffs.finalsMvp.name} ({playoffs.finalsMvp.statsLine})
            </Text>
          )}
          <Button
            variant="secondary"
            label="View Season Recap"
            icon="trophy"
            onPress={() => {
              hapticSelection();
              setRecapOpen(true);
            }}
            style={styles.championRecapBtn}
            accessibilityLabel="View Season Recap"
          />
        </View>
        </Reveal>
      )}

      {/* Today card: phase, tonight's game, next sim and the sim controls */}
      <Reveal fromY={8} delay={40}>
      <View style={[styles.card, styles.todayCard]}>
        <View style={styles.cardHeader}>
          <SectionLabel>{phaseTitle}</SectionLabel>
          <View style={styles.cardHeaderRight}>
            <View style={styles.syncPill}>
              <SyncDot
                color={syncColor}
                pulsing={
                  isSyncing || (Boolean(league.serverManagedClock) && !league.clockPausedAt)
                }
              />
              <Text style={styles.syncText}>{syncLabel}</Text>
            </View>
            <IconButton
              icon="settings"
              size={17}
              onPress={onOpenSettings}
              accessibilityLabel="Open settings"
              style={styles.headerSettingsBtn}
            />
          </View>
        </View>

        {gameDayBanner && (
          <Reveal key={`today:${dayKey}`}>
            <Text style={styles.todayLine}>
              {gameDayBanner.isPlayoff ? 'PLAYOFF GAME' : 'TONIGHT'}{' '}
              {gameDayBanner.isHome ? 'vs' : '@'} {gameDayBanner.oppLabel}
            </Text>
          </Reveal>
        )}

        <View style={styles.statusRow}>
          {autoSimEnabled ? (
            <Text
              style={styles.clockLine}
              accessibilityLabel={`Next sim ${formatCountdown(msToNextSim)} · every ${league.simIntervalHours}h${
                serverTimeSource === 'local-clock' ? ' (local clock)' : ''
              }`}
            >
              Next sim{' '}
              {countdownParts ? (
                <>
                  {countdownParts.prefix}
                  <TickingText tickKey={countdownParts.tick} style={styles.clockTick}>
                    {countdownParts.seconds}
                  </TickingText>
                </>
              ) : (
                formatCountdown(msToNextSim)
              )}{' '}
              · every {league.simIntervalHours}h
              {serverTimeSource === 'local-clock' ? ' (local clock)' : ''}
            </Text>
          ) : (
            <Text style={styles.clockLine}>Play at your own pace</Text>
          )}
          {isCloudConfigured && (
            <TouchableOpacity
              onPress={() => {
                hapticSelection();
                onSyncServerTime();
              }}
              disabled={isSyncing}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Sync server time"
              hitSlop={8}
              style={isSyncing && styles.disabledBtn}
            >
              <View style={styles.syncActionRow}>
                {isSyncing && <ActivityIndicator size="small" color={theme.accentText} />}
                <Text style={styles.linkBtn}>{isSyncing ? 'Syncing…' : 'Sync'}</Text>
              </View>
            </TouchableOpacity>
          )}
        </View>
        <Text style={styles.updatedText}>
          {refreshing ? 'Refreshing…' : `Updated ${formatUpdatedTime(lastUpdatedAt)}`}
        </Text>

        {deadlineDay !== undefined &&
          deadlineDaysLeft !== undefined &&
          deadlineDaysLeft >= 0 && (
          <Text style={styles.deadlineLine}>
            {deadlineDaysLeft > 0
              ? `Trade deadline: Game Day ${deadlineDay} · in ${deadlineDaysLeft} day${deadlineDaysLeft === 1 ? '' : 's'}`
              : `Trade deadline is today (Game Day ${deadlineDay})`}
          </Text>
        )}

        {phase !== 'regular' && userPlayoffStatus.label !== '' && (
          <View
            style={[
              styles.statusPill,
              userPlayoffStatus.state === 'champion'
                ? styles.statusChamp
                : userPlayoffStatus.state === 'eliminated' ||
                    userPlayoffStatus.state === 'missed'
                  ? styles.statusOut
                  : styles.statusAlive,
            ]}
          >
            <Text style={styles.statusText}>
              {userTeam.abbreviation}: {userPlayoffStatus.label}
            </Text>
          </View>
        )}

        {phase === 'offseason' ? (
          <Button
            variant="success"
            label={`Open Offseason (${OFFSEASON_LABELS[snapshot.offseason?.phase ?? 'resign']})`}
            onPress={() => {
              hapticSuccess();
              onOpenOffseason();
            }}
            disabled={isSyncing}
          />
        ) : league.serverManagedClock ? (
          <Text style={styles.statusText}>
            {league.clockPausedAt
              ? 'League clock is paused. The commissioner can resume it in Settings.'
              : 'League clock is running. Sync to refresh the league.'}
          </Text>
        ) : !canAdvanceTime ? (
          <Text style={styles.statusText}>
            Only the league commissioner can advance the schedule. Sync to
            refresh the league.
          </Text>
        ) : phase === 'finished' ? (
          <Button
            variant="success"
            label="Begin Offseason"
            onPress={() => {
              hapticSuccess();
              onBeginOffseason();
            }}
            disabled={isSyncing}
          />
        ) : phase === 'playoffs' ? (
          <>
            <Button
              label="Sim Playoff Day"
              onPress={() => {
                hapticSelection();
                onSimulatePlayoffs('day');
              }}
              disabled={isSyncing}
            />
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => {
                hapticSelection();
                setShowMoreSimKey(showMoreSim ? null : dayKey);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="More sim options"
            >
              <Text style={styles.moreToggleText}>
                {showMoreSim ? 'Hide options ▴' : 'More sims ▾'}
              </Text>
            </TouchableOpacity>
            <Collapsible open={showMoreSim} contentStyle={styles.qolRow}>
              <Button
                variant="secondary"
                label="Sim Round"
                onPress={() => {
                  hapticSelection();
                  onSimulatePlayoffs('round');
                }}
                disabled={isSyncing}
                style={styles.qolBtn}
                textStyle={styles.qolBtnText}
              />
              <Button
                variant="secondary"
                label="Sim to Champion"
                onPress={() => {
                  hapticSelection();
                  onSimulatePlayoffs('end');
                }}
                disabled={isSyncing}
                style={styles.qolBtn}
                textStyle={styles.qolBtnText}
              />
            </Collapsible>
          </>
        ) : (
          <>
            <Button
              label={isSyncing ? 'Simulating...' : `Sim Day ${league.currentGameDay}`}
              loading={isSyncing}
              onPress={() => {
                hapticSelection();
                onSimulateDays(1);
              }}
              disabled={isSyncing}
            />
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => {
                hapticSelection();
                setShowMoreSimKey(showMoreSim ? null : dayKey);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="More sim options"
            >
              <Text style={styles.moreToggleText}>
                {showMoreSim ? 'Hide options ▴' : 'More sims ▾'}
              </Text>
            </TouchableOpacity>
            <Collapsible open={showMoreSim} contentStyle={styles.qolRow}>
              <Button
                variant="secondary"
                label="7 days"
                onPress={() => {
                  hapticSelection();
                  onSimulateDays(7);
                }}
                disabled={isSyncing}
                style={styles.qolBtn}
                textStyle={styles.qolBtnText}
              />
              <Button
                variant="secondary"
                label="30 days"
                onPress={() => {
                  hapticSelection();
                  onSimulateDays(30);
                }}
                disabled={isSyncing}
                style={styles.qolBtn}
                textStyle={styles.qolBtnText}
              />
              <Button
                variant="secondary"
                label={`Rest of season (${Math.max(1, remainingDays)}d)`}
                onPress={() => {
                  hapticSelection();
                  onSimulateDays(Math.max(1, remainingDays));
                }}
                disabled={isSyncing}
                style={styles.qolBtn}
                textStyle={styles.qolBtnText}
              />
            </Collapsible>
          </>
        )}
      </View>
      </Reveal>

      {/* Incoming CPU trade offers surfaced on the Hub instead of only the Trade tab */}
      {incomingCpuOffers.length > 0 && onOpenTrade && (
        <Reveal fromY={8} delay={70}>
        <TouchableOpacity
          activeOpacity={0.8}
          style={[styles.card, styles.offerCard]}
          onPress={() => {
            hapticSelection();
            onOpenTrade();
          }}
          accessibilityRole="button"
          accessibilityLabel={
            incomingCpuOffers.length === 1
              ? 'Review the new trade offer'
              : `Review ${incomingCpuOffers.length} new trade offers`
          }
        >
          <View style={styles.offerRow}>
            <View style={styles.offerTextCol}>
              <SectionLabel>
                TRADE OFFER{incomingCpuOffers.length > 1 ? 'S' : ''}
              </SectionLabel>
              <Text style={styles.offerText}>
                {incomingCpuOffers.length === 1
                  ? `${offerTeamNames[0]} wants to trade with you.`
                  : `${incomingCpuOffers.length} teams want to trade with you.`}
              </Text>
            </View>
            <View style={styles.offerAction}>
              <Text style={styles.offerActionText}>Review</Text>
              <Icon name="chevron-right" size={16} color={theme.accentText} />
            </View>
          </View>
        </TouchableOpacity>
        </Reveal>
      )}

      <HubChecklists
        snapshot={snapshot}
        showStarter={showStarterChecklist}
        showMultiplayer={showMultiplayerChecklist}
        playerId={playerId}
        starterDone={starterChecklistDone}
        onStarterStep={onStarterChecklistStep}
        onDismissStarter={onDismissStarterChecklist}
        onDismissMultiplayer={onDismissMultiplayerChecklist}
        onOpenRoster={onOpenRoster}
        onOpenLeague={onOpenLeague}
        onOpenSettings={onOpenSettings}
        onSyncServerTime={onSyncServerTime}
        isSyncing={isSyncing}
        nextSimLabel={
          autoSimEnabled && !league.clockPausedAt && !Number.isNaN(msToNextSim)
            ? formatCountdown(msToNextSim)
            : undefined
        }
      />

      {showSimDetails && (
        <View style={styles.card}>
          <SectionLabel>SIM DEBUG</SectionLabel>
          <Text style={styles.simDebug}>
            Phase: {phase} · Season {league.seasonYear} · Day {league.currentGameDay}
          </Text>
          <Text style={styles.simDebug}>
            Remaining game days: {remainingDays} · Played games:{' '}
            {schedule.filter((g) => g.played).length}/{schedule.length}
          </Text>
          <Text style={styles.simDebug}>
            Playoffs:{' '}
            {playoffs
              ? `round ${playoffs.round}${playoffs.championId ? `, champion ${playoffs.championId}` : ''}`
              : 'none'}
          </Text>
          <Text style={styles.simDebug}>
            Engine RNG: Math.random (unseeded) · League ID: {snapshot.league.id}
          </Text>
          <Text style={styles.simDebug}>
            Box scores loaded: {Object.keys(boxScores).length}
          </Text>
        </View>
      )}

      {/* Season Goals (graded at beginOffseason) */}
      {snapshot.seasonGoals && snapshot.seasonGoals.length > 0 && (
        <Reveal fromY={8} delay={90}>
        <View style={styles.card}>
          <SectionLabel>SEASON GOALS</SectionLabel>
          {snapshot.seasonGoals.map((g) => {
            const graded = g.met !== undefined;
            const winTarget =
              !graded && g.kind === 'wins' && g.target && g.target > 0
                ? g.target
                : null;
            const winProgress =
              winTarget !== null ? Math.min(1, userTeam.wins / winTarget) : null;
            return (
              <View key={g.id} style={styles.goalItem}>
                <View style={styles.goalRow}>
                  <Text
                    style={[
                      styles.goalMark,
                      { color: graded ? (g.met ? theme.success : theme.danger) : theme.textMuted },
                    ]}
                  >
                    {graded ? (g.met ? '✓' : '✗') : '•'}
                  </Text>
                  <Text style={styles.goalText} numberOfLines={2}>
                    {g.text}
                  </Text>
                  {winTarget !== null ? (
                    <Text style={styles.goalProgress}>
                      {userTeam.wins}/{winTarget}
                    </Text>
                  ) : graded ? (
                    <Text
                      style={[
                        styles.goalResult,
                        { color: g.met ? theme.success : theme.danger },
                      ]}
                    >
                      {g.met ? 'MET' : 'MISSED'}
                    </Text>
                  ) : null}
                </View>
                {winProgress !== null && (
                  <GoalProgress
                    progress={winProgress}
                    trackStyle={styles.goalTrack}
                    fillStyle={styles.goalFill}
                  />
                )}
                {graded && g.resultText ? (
                  <Text style={styles.goalSub}>{g.resultText}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
        </Reveal>
      )}

      {/* Tonight's slate (collapsed to your game; expand to see all) */}
      {(phase === 'regular' || phase === 'playoffs') && (
        <Reveal fromY={8} delay={110}>
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <SectionLabel>
              {phase === 'playoffs' ? `PLAYOFFS · DAY ${league.currentGameDay}` : 'AROUND THE LEAGUE'}
            </SectionLabel>
            {todayRows.length > 0 && (
              <Text style={styles.countText}>
                {todayRows.length} {todayRows.length === 1 ? 'game' : 'games'}
              </Text>
            )}
          </View>
          {todayRows.length === 0 ? (
            <EmptyState
              icon={phase === 'playoffs' ? 'info' : 'check'}
              title={phase === 'playoffs' ? 'No games today.' : 'Regular season complete!'}
              style={styles.emptyBlock}
            />
          ) : (
            <>
              {userTodayRows.map(renderTodayRow)}
              <Collapsible open={showAllToday}>
                {otherTodayRows.map(renderTodayRow)}
              </Collapsible>
              {userTodayCount === 0 && !showAllToday && (
                <EmptyState
                  icon="info"
                  title="No game for you today."
                  style={styles.emptyBlock}
                />
              )}
              {todayRows.length > userTodayCount && (
                <TouchableOpacity
                  style={styles.moreToggle}
                  onPress={() => {
                    hapticSelection();
                    setShowAllTodayKey(showAllToday ? null : dayKey);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={showAllToday ? 'Show fewer games' : 'Show all games'}
                >
                  <Text style={styles.moreToggleText}>
                    {showAllToday ? 'Show less ▴' : `Show all ${todayRows.length} ▾`}
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>
        </Reveal>
      )}

      {/* Last night's results (your game in full; the rest expand) */}
      {recentRows.length > 0 && (
        <Reveal fromY={8} delay={130}>
        <View style={styles.card}>
          <SectionLabel>LAST NIGHT</SectionLabel>
          <Reveal key={`recent:${dayKey}`}>{userRecentRows.map(renderRecentRow)}</Reveal>
          <Collapsible open={showAllRecent}>
            {otherRecentRows.map(renderRecentRow)}
          </Collapsible>
          {otherRecentRows.length > 0 && (
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => {
                hapticSelection();
                setShowAllRecentKey(showAllRecent ? null : dayKey);
              }}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={showAllRecent ? 'Show fewer results' : 'Show other results'}
            >
              <Text style={styles.moreToggleText}>
                {showAllRecent
                  ? 'Show less ▴'
                  : `Other ${otherRecentRows.length} ${
                      otherRecentRows.length === 1 ? 'game' : 'games'
                    } ▾`}
              </Text>
            </TouchableOpacity>
          )}
        </View>
        </Reveal>
      )}

    </ScrollView>
    <BoxScoreModal
      visible={Boolean(inspectedRow)}
      title={inspectedRow?.title ?? 'Box Score'}
      awayTeam={inspectedRow ? teamMap.get(inspectedRow.awayTeamId) : undefined}
      homeTeam={inspectedRow ? teamMap.get(inspectedRow.homeTeamId) : undefined}
      awayScore={inspectedRow?.awayScore}
      homeScore={inspectedRow?.homeScore}
      overtimes={inspectedBox?.overtimes}
      box={inspectedBox}
      players={snapshot.players}
      loading={boxLoading}
      onClose={closeInspect}
    />
    <SeasonRecapModal
      visible={recapOpen}
      onClose={() => setRecapOpen(false)}
      snapshot={snapshot}
    />
    </>
  );
}

const makeStyles = (t: Theme, compact = false) => StyleSheet.create({
  simDebug: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  screen: { flex: 1, backgroundColor: t.bg },
  content: {
    padding: compact ? 8 : 12,
    gap: compact ? 8 : 12,
    paddingBottom: compact ? 20 : 28,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  franchiseCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    paddingVertical: compact ? 10 : 14,
    paddingLeft: compact ? 14 : 18,
    paddingRight: compact ? 10 : 14,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.16) : t.border,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  franchiseStripe: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  franchiseWatermark: {
    position: 'absolute',
    right: -18,
    top: -30,
    opacity: 0.08,
  },
  franchiseRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  franchiseLogoWrap: {
    width: 50,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  franchiseLogoGlow: { top: -23, left: -23 },
  franchiseInfo: { flex: 1 },
  teamTitle: {
    color: t.text,
    fontSize: 26,
    lineHeight: 28,
    letterSpacing: 0.6,
  },
  teamMeta: { color: t.textBody, ...TYPE.meta, marginTop: 2 },
  formRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
  },
  formLabel: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  formDots: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  formDot: {
    width: 17,
    height: 17,
    borderRadius: 5,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formDotColorBlind: {
    width: 19,
    height: 19,
    borderWidth: 2,
  },
  formDotText: { fontSize: 11, fontWeight: '900' },
  card: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: compact ? 9 : 12,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  todayCard: {
    borderTopWidth: 3,
    borderTopColor: t.accent,
  },
  reportCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    borderTopWidth: 3,
    borderTopColor: t.goldLight,
    padding: compact ? 10 : 12,
    gap: 8,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  reportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reportForm: {
    color: t.goldLight,
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  reportGrid: { flexDirection: 'row', gap: 8 },
  reportStat: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.borderSoft,
    padding: 8,
    gap: 2,
  },
  reportLabel: {
    color: t.textDim,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  reportValue: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  reportValueOver: { color: t.warning },
  reportSub: { color: t.textMuted, fontSize: 10, fontWeight: '600', lineHeight: 14 },
  reportNext: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: withAlpha(t.accent, 0.08),
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.accentBorder,
    padding: 8,
  },
  reportNextText: { flex: 1, gap: 2 },
  reportNextTitle: { color: t.text, fontSize: 13, fontWeight: '800' },
  reportBtn: { minHeight: 34, paddingVertical: 6, paddingHorizontal: 10 },
  offerCard: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  offerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  offerTextCol: { flex: 1, gap: 2 },
  offerText: { color: t.text, fontSize: 13, fontWeight: '700' },
  offerAction: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  offerActionText: { color: t.accentText, fontSize: 12, fontWeight: '800' },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    gap: 8,
  },
  cardHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerSettingsBtn: {
    width: 32,
    height: 32,
    minWidth: 32,
    minHeight: 32,
    borderRadius: 8,
  },
  cardTitle: {
    color: t.textMuted,
    ...TYPE.cardTitle,
  },
  countText: { color: t.textDim, ...TYPE.small },
  syncPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  syncDot: { width: 7, height: 7, borderRadius: 4 },
  syncText: { color: t.textMuted, fontSize: 11, fontWeight: '700' },
  updatedText: {
    color: t.textDim,
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'right',
    marginTop: -8,
    marginBottom: 8,
    fontVariant: ['tabular-nums'],
  },
  syncActionRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  todayLine: { color: t.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
    marginBottom: 12,
  },
  clockLine: { color: t.textMuted, ...TYPE.meta, flex: 1, fontVariant: ['tabular-nums'] },
  clockTick: { fontVariant: ['tabular-nums'] },
  deadlineLine: { color: t.textDim, ...TYPE.meta, marginTop: 2 },
  linkBtn: { color: t.accentText, ...TYPE.meta, fontWeight: '700' },
  primaryBtn: {
    width: '100%',
    backgroundColor: t.accent,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryBtnText: { color: t.onAccent, fontWeight: '700', fontSize: 15 },
  moreToggle: { paddingVertical: 10, alignItems: 'center' },
  moreToggleText: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  qolRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  qolBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 11,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  qolBtnText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  disabledBtn: { opacity: 0.5 },
  seasonEndBtn: {
    backgroundColor: t.success,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  goalItem: { marginTop: 8 },
  goalRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  goalMark: { width: 14, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  goalText: { color: t.text, fontSize: 13, fontWeight: '600', flex: 1 },
  goalProgress: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  goalResult: { fontSize: 11, fontWeight: '800', letterSpacing: 0.4 },
  goalSub: { color: t.textMuted, fontSize: 12, marginTop: 2, marginLeft: 20 },
  goalTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: t.inset,
    marginTop: 4,
    marginLeft: 20,
    overflow: 'hidden',
  },
  goalFill: { height: '100%', backgroundColor: t.accent, borderRadius: 2 },
  gameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
    backgroundColor: t.inset,
  },
  userGameRow: {
    backgroundColor: t.accentSoft,
  },
  gameTeamCell: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  gameCellTeam: { color: t.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  gameCellAt: { color: t.textDim, fontSize: 12, marginHorizontal: 6 },
  gameStatus: { color: t.textMuted, fontSize: 12, fontWeight: '600' },
  scoreVal: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    width: 32,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  boxChevron: { marginLeft: 6 },
  emptyBlock: { paddingVertical: 14, paddingHorizontal: 8 },
  statusPill: {
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  statusAlive: { backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accentBorder },
  statusOut: { backgroundColor: t.inset, borderWidth: 1, borderColor: t.textFaint },
  statusChamp: { backgroundColor: t.warningSoft, borderWidth: 1, borderColor: t.goldLight },
  statusText: { color: t.text, fontSize: 13, fontWeight: '700' },
  championCard: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: withAlpha(t.goldLight, 0.12),
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: t.goldLight,
    padding: 18,
    shadowColor: t.goldLight,
    shadowOpacity: 0.3,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 6,
  },
  championGlow: { top: -54, left: '50%', marginLeft: -90 },
  championBadge: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: withAlpha(t.goldLight, 0.2),
    borderWidth: 1,
    borderColor: withAlpha(t.goldLight, 0.55),
    marginBottom: 2,
  },
  championName: { color: t.text, ...TYPE.title, marginTop: 4 },
  championSub: { color: t.goldLight, fontSize: 13, fontWeight: '800' },
  championScore: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  championMvp: { color: t.textBody, fontSize: 13, marginTop: 4, textAlign: 'center' },
  championRecapBtn: { alignSelf: 'stretch', marginTop: 8 },
});
