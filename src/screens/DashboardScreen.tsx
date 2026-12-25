import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { TeamLogo } from '../components/TeamLogo';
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
import { Theme, useTheme } from '../theme';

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
  cloudOffline?: boolean;
  isSyncing: boolean;
  onSimulateDays: (days: number) => void;
  onSimulatePlayoffs: (mode: PlayoffSimMode) => void;
  onBeginOffseason: () => void;
  onOpenOffseason: () => void;
  onSyncServerTime: () => void;
  /** Opens the shared settings hub. */
  onOpenSettings: () => void;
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

export function DashboardScreen({
  snapshot,
  serverTimeSource,
  serverOffsetMs,
  isCloudConfigured,
  cloudOffline = false,
  isSyncing,
  onSimulateDays,
  onSimulatePlayoffs,
  onBeginOffseason,
  onOpenOffseason,
  onSyncServerTime,
  onOpenSettings,
  boxScores = EMPTY_BOX_SCORES,
  onLoadBoxScore,
}: DashboardScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { league, teams, schedule, userTeamId } = snapshot;
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [inspectedRow, setInspectedRow] = useState<RecentRow | null>(null);
  const [inspectedBox, setInspectedBox] = useState<GameSimulationResult | undefined>();
  const [boxLoading, setBoxLoading] = useState(false);
  const [showMoreSimKey, setShowMoreSimKey] = useState<string | null>(null);
  const [showAllTodayKey, setShowAllTodayKey] = useState<string | null>(null);
  const [showAllRecentKey, setShowAllRecentKey] = useState<string | null>(null);
  const inspectSeq = useRef(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [serverOffsetMs]);

  const userTeam = useMemo(
    () => teams.find((t) => t.id === userTeamId) ?? teams[0],
    [teams, userTeamId]
  );

  const teamMap = useMemo(
    () => new Map<string, Team>(teams.map((t) => [t.id, t])),
    [teams]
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

  const nextSimMs = Date.parse(league.nextSimTimestamp);
  const msToNextSim = Number.isNaN(nextSimMs) ? NaN : nextSimMs - nowMs;
  const remainingDays = useMemo(() => {
    const unplayedDays = new Set(
      schedule.filter((g) => !g.played).map((g) => g.gameDay)
    );
    return unplayedDays.size;
  }, [schedule]);

  const phase = getSeasonPhase(snapshot);
  const playoffs = snapshot.playoffs ?? null;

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

  const userTodayCount = todayRows.filter((r) => r.isUser).length;
  const visibleTodayRows = showAllToday
    ? todayRows
    : todayRows.filter((r) => r.isUser);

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
      onPress={() => inspectGame(r)}
      accessibilityRole="button"
      accessibilityLabel={`View box score: ${r.away} at ${r.home}`}
    >
      <Text style={styles.gameCellTeam}>{r.away}</Text>
      <Text style={styles.scoreVal}>{r.awayScore}</Text>
      <Text style={styles.gameCellAt}>-</Text>
      <Text style={styles.scoreVal}>{r.homeScore}</Text>
      <Text style={styles.gameCellTeam}>{r.home}</Text>
      {r.tag !== '' && <Text style={styles.gameStatus}>{r.tag}</Text>}
      <Text style={styles.boxChevron}>›</Text>
    </TouchableOpacity>
  );

  return (
    <>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {/* User Franchise Header */}
      <View style={styles.franchiseCard}>
        <View style={styles.franchiseRow}>
          <TeamLogo logo={userTeam.logo} size={48} />
          <View style={styles.franchiseInfo}>
            <Text style={styles.teamTitle}>
              {userTeam.city} {userTeam.name}
            </Text>
            <Text style={styles.teamMeta}>
              {userTeam.wins}-{userTeam.losses} · {userTeam.conference} #{confRank}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.settingsBtn}
            onPress={onOpenSettings}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
          >
            <Text style={styles.settingsBtnText} importantForAccessibility="no">
              {'\u2699\uFE0E'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Champion banner (season finished) */}
      {phase === 'finished' && playoffs && (
        <View style={styles.championCard}>
          <Text style={styles.championEmoji}>🏆</Text>
          {champion && <TeamLogo logo={champion.logo} size={48} />}
          <Text style={styles.championName}>
            {champion ? `${champion.city} ${champion.name}` : 'League Champions'}
          </Text>
          <Text style={styles.championSub}>{playoffs.seasonYear} Champions</Text>
          {playoffs.finalsMvp && (
            <Text style={styles.championMvp}>
              Finals MVP: {playoffs.finalsMvp.name} ({playoffs.finalsMvp.statsLine})
            </Text>
          )}
        </View>
      )}

      {/* Today card: phase, tonight's game, next sim and the sim controls */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>{phaseTitle}</Text>
          <View style={styles.syncPill}>
            <View style={[styles.syncDot, { backgroundColor: syncColor }]} />
            <Text style={styles.syncText}>{syncLabel}</Text>
          </View>
        </View>

        {gameDayBanner && (
          <Text style={styles.todayLine}>
            {gameDayBanner.isPlayoff ? 'PLAYOFF GAME' : 'TONIGHT'}{' '}
            {gameDayBanner.isHome ? 'vs' : '@'} {gameDayBanner.oppLabel}
          </Text>
        )}

        <View style={styles.statusRow}>
          {isCloudConfigured ? (
            <Text style={styles.clockLine}>
              Next sim {formatCountdown(msToNextSim)} · every {league.simIntervalHours}h
              {serverTimeSource === 'local-clock' ? ' (local clock)' : ''}
            </Text>
          ) : (
            <Text style={styles.clockLine}>Play at your own pace</Text>
          )}
          {isCloudConfigured && (
            <TouchableOpacity
              onPress={onSyncServerTime}
              disabled={isSyncing}
              accessibilityRole="button"
              accessibilityLabel="Sync server time"
              style={isSyncing && styles.disabledBtn}
            >
              <Text style={styles.linkBtn}>{isSyncing ? 'Syncing…' : 'Sync'}</Text>
            </TouchableOpacity>
          )}
        </View>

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
          <TouchableOpacity
            style={[styles.seasonEndBtn, isSyncing && styles.disabledBtn]}
            onPress={onOpenOffseason}
            disabled={isSyncing}
          >
            <Text style={styles.primaryBtnText}>
              Open Offseason ({OFFSEASON_LABELS[snapshot.offseason?.phase ?? 'resign']})
            </Text>
          </TouchableOpacity>
        ) : phase === 'finished' ? (
          <TouchableOpacity
            style={[styles.seasonEndBtn, isSyncing && styles.disabledBtn]}
            onPress={onBeginOffseason}
            disabled={isSyncing}
          >
            <Text style={styles.primaryBtnText}>Begin Offseason</Text>
          </TouchableOpacity>
        ) : phase === 'playoffs' ? (
          <>
            <TouchableOpacity
              style={[styles.primaryBtn, isSyncing && styles.disabledBtn]}
              onPress={() => onSimulatePlayoffs('day')}
              disabled={isSyncing}
            >
              <Text style={styles.primaryBtnText}>Sim Playoff Day</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => setShowMoreSimKey(showMoreSim ? null : dayKey)}
              accessibilityRole="button"
              accessibilityLabel="More sim options"
            >
              <Text style={styles.moreToggleText}>
                {showMoreSim ? 'Hide options ▴' : 'More sims ▾'}
              </Text>
            </TouchableOpacity>
            {showMoreSim && (
              <View style={styles.qolRow}>
                <TouchableOpacity
                  style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                  onPress={() => onSimulatePlayoffs('round')}
                  disabled={isSyncing}
                >
                  <Text style={styles.qolBtnText}>Sim Round</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                  onPress={() => onSimulatePlayoffs('end')}
                  disabled={isSyncing}
                >
                  <Text style={styles.qolBtnText}>Sim to Champion</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.primaryBtn, isSyncing && styles.disabledBtn]}
              onPress={() => onSimulateDays(1)}
              disabled={isSyncing}
            >
              <Text style={styles.primaryBtnText}>
                {isSyncing ? 'Simulating...' : `Sim Day ${league.currentGameDay}`}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => setShowMoreSimKey(showMoreSim ? null : dayKey)}
              accessibilityRole="button"
              accessibilityLabel="More sim options"
            >
              <Text style={styles.moreToggleText}>
                {showMoreSim ? 'Hide options ▴' : 'More sims ▾'}
              </Text>
            </TouchableOpacity>
            {showMoreSim && (
              <View style={styles.qolRow}>
                <TouchableOpacity
                  style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                  onPress={() => onSimulateDays(7)}
                  disabled={isSyncing}
                >
                  <Text style={styles.qolBtnText}>7 days</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                  onPress={() => onSimulateDays(30)}
                  disabled={isSyncing}
                >
                  <Text style={styles.qolBtnText}>30 days</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                  onPress={() => onSimulateDays(Math.max(1, remainingDays))}
                  disabled={isSyncing}
                >
                  <Text style={styles.qolBtnText}>
                    Rest of season ({remainingDays}d)
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </View>

      {/* Season Goals (graded at beginOffseason) */}
      {snapshot.seasonGoals && snapshot.seasonGoals.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>SEASON GOALS</Text>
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
                  <View style={styles.goalTrack}>
                    <View
                      style={[styles.goalFill, { width: `${Math.round(winProgress * 100)}%` }]}
                    />
                  </View>
                )}
                {graded && g.resultText ? (
                  <Text style={styles.goalSub}>{g.resultText}</Text>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      {/* Tonight's slate (collapsed to your game; expand to see all) */}
      {(phase === 'regular' || phase === 'playoffs') && (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>
              {phase === 'playoffs' ? `PLAYOFFS · DAY ${league.currentGameDay}` : 'TONIGHT'}
            </Text>
            {todayRows.length > 0 && (
              <Text style={styles.countText}>
                {todayRows.length} {todayRows.length === 1 ? 'game' : 'games'}
              </Text>
            )}
          </View>
          {todayRows.length === 0 ? (
            <Text style={styles.emptyText}>
              {phase === 'playoffs' ? 'No games today.' : 'Regular season complete!'}
            </Text>
          ) : (
            <>
              {visibleTodayRows.map((r) => (
                <View
                  key={r.key}
                  style={[styles.gameRow, r.isUser && styles.userGameRow]}
                >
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
              ))}
              {userTodayCount === 0 && !showAllToday && (
                <Text style={styles.emptyText}>No game for you today.</Text>
              )}
              {todayRows.length > userTodayCount && (
                <TouchableOpacity
                  style={styles.moreToggle}
                  onPress={() => setShowAllTodayKey(showAllToday ? null : dayKey)}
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
      )}

      {/* Last night's results (your game in full; the rest expand) */}
      {recentRows.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>LAST NIGHT</Text>
          {userRecentRows.map(renderRecentRow)}
          {showAllRecent && otherRecentRows.map(renderRecentRow)}
          {otherRecentRows.length > 0 && (
            <TouchableOpacity
              style={styles.moreToggle}
              onPress={() => setShowAllRecentKey(showAllRecent ? null : dayKey)}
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
      loading={boxLoading}
      onClose={closeInspect}
    />
    </>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 12, gap: 12, paddingBottom: 28 },
  franchiseCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: t.border,
  },
  franchiseRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  franchiseInfo: { flex: 1 },
  teamTitle: { color: t.text, fontSize: 18, fontWeight: '800' },
  teamMeta: { color: t.textBody, fontSize: 13, marginTop: 2 },
  settingsBtn: {
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBtnText: {
    color: t.textBody,
    fontSize: 22,
    lineHeight: 26,
    textAlign: 'center',
  },
  card: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.border,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
    gap: 8,
  },
  cardTitle: {
    color: t.textMuted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  countText: { color: t.textDim, fontSize: 11, fontWeight: '700' },
  syncPill: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  syncDot: { width: 7, height: 7, borderRadius: 4 },
  syncText: { color: t.textMuted, fontSize: 11, fontWeight: '700' },
  todayLine: { color: t.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
    marginBottom: 12,
  },
  clockLine: { color: t.textMuted, fontSize: 12, flex: 1 },
  linkBtn: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  primaryBtn: {
    width: '100%',
    backgroundColor: t.accent,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  primaryBtnText: { color: t.onAccent, fontWeight: '700', fontSize: 15 },
  moreToggle: { paddingVertical: 8, alignItems: 'center' },
  moreToggleText: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  qolRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  qolBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 9,
    borderRadius: 6,
    alignItems: 'center',
  },
  qolBtnText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  disabledBtn: { opacity: 0.5 },
  seasonEndBtn: {
    backgroundColor: t.success,
    paddingVertical: 12,
    borderRadius: 8,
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
  goalResult: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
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
  scoreVal: { color: t.text, fontSize: 14, fontWeight: '800', width: 32, textAlign: 'center' },
  boxChevron: { color: t.textDim, fontSize: 18, fontWeight: '700', marginLeft: 6 },
  emptyText: { color: t.textMuted, fontSize: 13, paddingVertical: 6 },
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
    gap: 4,
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.goldLight,
    padding: 16,
  },
  championEmoji: { fontSize: 26 },
  championName: { color: t.text, fontSize: 18, fontWeight: '800', marginTop: 4 },
  championSub: { color: t.goldLight, fontSize: 13, fontWeight: '700' },
  championMvp: { color: t.textBody, fontSize: 13, marginTop: 6, textAlign: 'center' },
});
