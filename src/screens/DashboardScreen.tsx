import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { TeamLogo } from '../components/TeamLogo';
import { apronTierLabel, getTeamPayroll } from '../engine/gmActions';
import { computeMilestones } from '../engine/milestones';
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
  onSelectUserTeam: (teamId: string) => void;
  /** This device's multiplayer GM id (claims teams in shared leagues) */
  playerId?: string | null;
  onJoinCloudLeague: (leagueId: string) => void;
  onResetLeague: () => void;
}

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
  onSelectUserTeam,
  playerId,
  onJoinCloudLeague,
  onResetLeague,
}: DashboardScreenProps) {
  const { theme, mode, setMode } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { league, teams, players, schedule, userTeamId } = snapshot;
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);
  const [teamPickerVisible, setTeamPickerVisible] = useState(false);
  const [helpVisible, setHelpVisible] = useState(false);
  const [leagueIdInput, setLeagueIdInput] = useState(league.id);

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

  const payroll = useMemo(
    () => getTeamPayroll(userTeam.id, players, teams),
    [userTeam.id, players, teams]
  );

  const deadMoney = useMemo(
    () => (userTeam.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0),
    [userTeam]
  );

  const milestones = useMemo(() => computeMilestones(snapshot), [snapshot]);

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
  const capSpace = league.salaryCap - payroll;
  const remainingDays = useMemo(() => {
    const unplayedDays = new Set(
      schedule.filter((g) => !g.played).map((g) => g.gameDay)
    );
    return unplayedDays.size;
  }, [schedule]);

  const phase = getSeasonPhase(snapshot);
  const playoffs = snapshot.playoffs ?? null;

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

  // Last day's final scores: playoff games once the bracket exists, with a
  // fallback to the final regular-season slate on the day the playoffs open.
  const recentRows = useMemo(() => {
    if (playoffs) {
      const playoffRows = getPlayoffGamesOnDay(playoffs, league.currentGameDay - 1).map(
        ({ series, game }) => ({
          key: game.gameId,
          away: teamMap.get(game.awayTeamId)?.abbreviation,
          home: teamMap.get(game.homeTeamId)?.abbreviation,
          awayScore: game.awayScore,
          homeScore: game.homeScore,
          isUser: game.awayTeamId === userTeam.id || game.homeTeamId === userTeam.id,
          tag: `G${game.gameNumber}${game.overtimes ? ' OT' : ''}`,
          seriesLabel: series.conference === 'Finals' ? 'Finals' : series.conference,
        })
      );
      if (playoffRows.length > 0) return playoffRows;
    }
    return recentGames.map((g) => ({
      key: g.id,
      away: teamMap.get(g.awayTeamId)?.abbreviation,
      home: teamMap.get(g.homeTeamId)?.abbreviation,
      awayScore: g.awayScore,
      homeScore: g.homeScore,
      isUser: g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id,
      tag: '',
      seriesLabel: '',
    }));
  }, [playoffs, recentGames, teamMap, league.currentGameDay, userTeam.id]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {/* User Franchise Header */}
      <View style={styles.franchiseCard}>
        <View style={styles.franchiseRow}>
          <TeamLogo logo={userTeam.logo} size={54} />
          <View style={styles.franchiseInfo}>
            <Text style={styles.teamTitle}>
              {userTeam.city} {userTeam.name}
            </Text>
            <Text style={styles.teamMeta}>
              {userTeam.conference} #{confRank} • {userTeam.wins}-{userTeam.losses} • Cap:{' '}
              {capSpace >= 0 ? `$${(capSpace / 1e6).toFixed(1)}M space` : `-$${(Math.abs(capSpace) / 1e6).toFixed(1)}M over`}
              {deadMoney > 0 ? ` • Dead $${(deadMoney / 1e6).toFixed(1)}M` : ''}
              {apronTierLabel(payroll, league.salaryCap)
                ? ` • ${apronTierLabel(payroll, league.salaryCap)}`
                : ''}
            </Text>
            {userTeam.retiredNumbers && userTeam.retiredNumbers.length > 0 && (
              <Text style={styles.teamMeta}>
                Retired: {userTeam.retiredNumbers.map((n) => `#${n}`).join(', ')}
              </Text>
            )}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              style={styles.helpBtn}
              onPress={() => setHelpVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="Open How to Play guide"
            >
              <Text style={styles.helpBtnText}>?</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.switchBtn}
              onPress={() => setTeamPickerVisible(true)}
            >
              <Text style={styles.switchBtnText}>GM Setup</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Game-day banner: your team plays today */}
      {gameDayBanner && (
        <View style={styles.gameDayBanner}>
          <Text style={styles.gameDayText}>
            {gameDayBanner.isPlayoff ? 'PLAYOFF GAME DAY' : 'GAME DAY'} —{' '}
            {gameDayBanner.isHome ? 'vs' : '@'} {gameDayBanner.oppLabel}
          </Text>
          <Text style={styles.gameDaySub}>
            Sim the day to play this game
          </Text>
        </View>
      )}

      {/* Server Time & Multiplayer Sync Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>
            {phase === 'regular'
              ? `SEASON ${league.seasonYear} • GAME DAY ${league.currentGameDay}`
              : phase === 'playoffs' && playoffs
                ? `${league.seasonYear} PLAYOFFS • ${roundName(playoffs.round).toUpperCase()}`
                : phase === 'offseason'
                  ? `${league.seasonYear} OFFSEASON • ${OFFSEASON_LABELS[snapshot.offseason?.phase ?? 'resign'].toUpperCase()}`
                  : `${league.seasonYear} PLAYOFFS COMPLETE`}
          </Text>
          <View
            style={[
              styles.badge,
              cloudOffline
                ? styles.badgeOffline
                : isCloudConfigured
                  ? styles.badgeCloud
                  : styles.badgeLocal,
            ]}
          >
            <Text style={styles.badgeText}>
              {cloudOffline
                ? 'OFFLINE — SAVED LOCALLY'
                : isCloudConfigured
                  ? 'CLOUD + LOCAL'
                  : 'LOCAL MODE'}
            </Text>
          </View>
        </View>

        <View style={styles.clockRow}>
          <View>
            <Text style={styles.clockLabel}>NEXT SERVER SIM</Text>
            <Text style={styles.clockValue}>{formatCountdown(msToNextSim)}</Text>
            <Text style={styles.clockSub}>
              Clock: {serverTimeSource === 'supabase-server' ? 'Authoritative Server' : 'Local Fallback'} • Interval: {league.simIntervalHours}h
            </Text>
          </View>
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
            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.primaryBtn, isSyncing && styles.disabledBtn]}
                onPress={() => onSimulatePlayoffs('day')}
                disabled={isSyncing}
              >
                <Text style={styles.primaryBtnText}>Sim Playoff Day</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryBtn, isSyncing && styles.disabledBtn]}
                onPress={onSyncServerTime}
                disabled={isSyncing}
              >
                <Text style={styles.secondaryBtnText}>
                  {isSyncing ? 'Syncing...' : 'Sync Server'}
                </Text>
              </TouchableOpacity>
            </View>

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
          </>
        ) : (
          <>
            <View style={styles.actionRow}>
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
                style={[styles.secondaryBtn, isSyncing && styles.disabledBtn]}
                onPress={onSyncServerTime}
                disabled={isSyncing}
              >
                <Text style={styles.secondaryBtnText}>
                  {isSyncing ? 'Syncing...' : 'Sync Server'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.qolRow}>
              <TouchableOpacity
                style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                onPress={() => onSimulateDays(7)}
                disabled={isSyncing}
              >
                <Text style={styles.qolBtnText}>Sim Week (7d)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                onPress={() => onSimulateDays(30)}
                disabled={isSyncing}
              >
                <Text style={styles.qolBtnText}>Sim Month (30d)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.qolBtn, isSyncing && styles.disabledBtn]}
                onPress={() => onSimulateDays(Math.max(1, remainingDays))}
                disabled={isSyncing}
              >
                <Text style={styles.qolBtnText}>
                  Sim Season ({remainingDays}d)
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>

      {/* Season Goals (graded at beginOffseason) */}
      {snapshot.seasonGoals && snapshot.seasonGoals.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>SEASON GOALS</Text>
          {snapshot.seasonGoals.map((g) => {
            const graded = g.met !== undefined;
            return (
              <View key={g.id} style={styles.goalRow}>
                <Text
                  style={[
                    styles.goalMark,
                    { color: graded ? (g.met ? theme.success : theme.danger) : theme.textMuted },
                  ]}
                >
                  {graded ? (g.met ? '✓' : '✗') : '•'}
                </Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.goalText}>{g.text}</Text>
                  {graded ? (
                    g.resultText ? <Text style={styles.goalSub}>{g.resultText}</Text> : null
                  ) : g.kind === 'wins' && g.target !== undefined ? (
                    <Text style={styles.goalSub}>
                      {userTeam.wins} wins so far (need {g.target})
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Franchise Milestones */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>FRANCHISE MILESTONES</Text>
        {milestones.length === 0 ? (
          <Text style={styles.historySub}>
            Win a title, reach the Finals, or develop a Hall of Famer to start
            your legacy.
          </Text>
        ) : (
          milestones.slice(0, 10).map((m, i) => (
            <View key={i} style={styles.historyRow}>
              <Text style={styles.historyYear}>{m.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyChamp}>{m.title}</Text>
                {m.detail ? (
                  <Text style={styles.historySub}>{m.detail}</Text>
                ) : null}
              </View>
            </View>
          ))
        )}
        {milestones.length > 10 && (
          <Text style={styles.historySub}>
            +{milestones.length - 10} more in franchise history
          </Text>
        )}
      </View>

      {/* Franchise History */}
      {snapshot.history && snapshot.history.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>CHAMPIONS & MVP HISTORY</Text>
          {snapshot.history.slice(0, 5).map((h) => (
            <View key={h.seasonYear} style={styles.historyRow}>
              <Text style={styles.historyYear}>{h.seasonYear}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyChamp}>
                  🏆 {h.championName} ({h.finalsScore} vs {h.runnerUpName})
                </Text>
                <Text style={styles.historySub}>
                  {h.finalsMvpName ? `Finals MVP: ${h.finalsMvpName} • ` : ''}
                  MVP: {h.mvpName} ({h.mvpStatsLine}) • You: {h.userRecord}
                  {h.userPlayoffResult ? ` (${h.userPlayoffResult})` : ''}
                </Text>
                {(h.royName || h.dpoyName) && (
                  <Text style={styles.historySub}>
                    {h.royName ? `ROY: ${h.royName}${h.royStatsLine ? ` (${h.royStatsLine})` : ''} • ` : ''}
                    {h.dpoyName ? `DPOY: ${h.dpoyName}${h.dpoyStatsLine ? ` (${h.dpoyStatsLine})` : ''}` : ''}
                  </Text>
                )}
              </View>
            </View>
          ))}
        </View>
      )}

      {/* League News Ticker */}
      {snapshot.news && snapshot.news.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>LEAGUE NEWS</Text>
          {snapshot.news.slice(0, 8).map((item, i) => (
            <Text key={i} style={styles.newsLine} numberOfLines={2}>
              {item.seasonYear}
              {item.gameDay ? ` R${item.gameDay}` : ''} — {item.text}
            </Text>
          ))}
        </View>
      )}

      {/* Champion banner */}
      {(phase === 'finished' || phase === 'offseason') && playoffs && (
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

      {/* Today's Slate */}
      {(phase === 'regular' || phase === 'playoffs') && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {phase === 'playoffs'
              ? `DAY ${league.currentGameDay} PLAYOFF GAMES (${playoffSlate.length})`
              : `DAY ${league.currentGameDay} MATCHUPS (${todayGames.length})`}
          </Text>
          {phase === 'playoffs' ? (
            playoffSlate.length === 0 ? (
              <Text style={styles.emptyText}>No games scheduled.</Text>
            ) : (
              playoffSlate.map((g) => {
                const away = teamMap.get(g.awayTeamId);
                const home = teamMap.get(g.homeTeamId);
                const isUserGame =
                  g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id;
                return (
                  <View
                    key={g.seriesId}
                    style={[styles.gameRow, isUserGame && styles.userGameRow]}
                  >
                    <Text style={styles.gameCellTeam}>{away?.abbreviation}</Text>
                    <Text style={styles.gameCellAt}>@</Text>
                    <Text style={styles.gameCellTeam}>{home?.abbreviation}</Text>
                    <Text style={styles.gameStatus}>
                      G{g.gameNumber} • {g.seriesText}
                    </Text>
                  </View>
                );
              })
            )
          ) : todayGames.length === 0 ? (
            <Text style={styles.emptyText}>Regular season complete!</Text>
          ) : (
            todayGames.map((g) => {
              const away = teamMap.get(g.awayTeamId);
              const home = teamMap.get(g.homeTeamId);
              const isUserGame =
                g.awayTeamId === userTeam.id || g.homeTeamId === userTeam.id;
              return (
                <View
                  key={g.id}
                  style={[styles.gameRow, isUserGame && styles.userGameRow]}
                >
                  <Text style={styles.gameCellTeam}>
                    {away?.abbreviation} ({away?.wins}-{away?.losses})
                  </Text>
                  <Text style={styles.gameCellAt}>@</Text>
                  <Text style={styles.gameCellTeam}>
                    {home?.abbreviation} ({home?.wins}-{home?.losses})
                  </Text>
                  <Text style={styles.gameStatus}>
                    {g.played ? `${g.awayScore}-${g.homeScore}` : 'UPCOMING'}
                  </Text>
                </View>
              );
            })
          )}
        </View>
      )}

      {/* Previous Day Results */}
      {recentRows.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            DAY {league.currentGameDay - 1} FINAL SCORES
          </Text>
          {recentRows.map((r) => (
            <View
              key={r.key}
              style={[styles.gameRow, r.isUser && styles.userGameRow]}
            >
              <Text style={styles.gameCellTeam}>{r.away}</Text>
              <Text style={styles.scoreVal}>{r.awayScore}</Text>
              <Text style={styles.gameCellAt}>-</Text>
              <Text style={styles.scoreVal}>{r.homeScore}</Text>
              <Text style={styles.gameCellTeam}>{r.home}</Text>
              {r.tag !== '' && <Text style={styles.gameStatus}>{r.tag}</Text>}
            </View>
          ))}
        </View>
      )}

      {/* GM / Multiplayer Setup Modal */}
      <Modal
        visible={teamPickerVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setTeamPickerVisible(false)}
      >
        <View style={styles.modalOverlay}>
          {/* Backdrop is a sibling behind the card, so it never wraps the
              ScrollView. A Pressable parent can block touch-drag scrolling
              on Android (the wheel still works, dragging does not). */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setTeamPickerVisible(false)}
            accessibilityLabel="Close GM Setup"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>GM & Multiplayer Setup</Text>
              <TouchableOpacity onPress={() => setTeamPickerVisible(false)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.modalLabel}>Multiplayer League ID</Text>
            <Text style={styles.modalHint}>
              Share your league ID — other GMs pull it here, then claim an
              unclaimed team below. Each device manages its own franchise.
            </Text>
            <View style={styles.joinRow}>
              <TextInput
                style={styles.input}
                value={leagueIdInput}
                onChangeText={setLeagueIdInput}
                placeholder="league-id"
                placeholderTextColor={theme.textDim}
              />
              <TouchableOpacity
                style={styles.joinBtn}
                onPress={() => {
                  onJoinCloudLeague(leagueIdInput.trim());
                  setTeamPickerVisible(false);
                }}
              >
                <Text style={styles.joinBtnText}>Pull</Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.modalLabel}>
              Select Your Franchise{playerId ? ` — GM ${playerId.slice(0, 12)}` : ''}
            </Text>
            <ScrollView style={styles.teamList}>
              {teams.map((t) => {
                const selected = t.id === userTeam.id;
                const claimedByOther =
                  Boolean(t.ownerUserId) && t.ownerUserId !== playerId;
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.teamOption, selected && styles.teamOptionSelected]}
                    onPress={() => {
                      onSelectUserTeam(t.id);
                      setTeamPickerVisible(false);
                    }}
                  >
                    <TeamLogo logo={t.logo} size={28} />
                    <Text style={styles.teamOptionText}>
                      {t.city} {t.name} ({t.wins}-{t.losses})
                    </Text>
                    {claimedByOther && <Text style={styles.claimedTag}>OTHER GM</Text>}
                    {selected && <Text style={styles.activeTag}>YOU</Text>}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <Text style={styles.modalLabel}>Appearance</Text>
            <View style={styles.appearanceRow}>
              {(['dark', 'light'] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[styles.appearanceBtn, mode === m && styles.appearanceBtnActive]}
                  onPress={() => setMode(m)}
                >
                  <Text
                    style={[
                      styles.appearanceBtnText,
                      mode === m && styles.appearanceBtnTextActive,
                    ]}
                  >
                    {m === 'dark' ? 'Dark' : 'Light'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={styles.resetBtn}
              onPress={() => {
                Alert.alert(
                  'Start New League',
                  'This erases your current league, season history, and saved box scores on this device. This cannot be undone.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Start New League',
                      style: 'destructive',
                      onPress: () => {
                        setTeamPickerVisible(false);
                        onResetLeague();
                      },
                    },
                  ]
                );
              }}
            >
              <Text style={styles.resetBtnText}>Start New Fresh League</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* How to Play Modal */}
      <Modal
        visible={helpVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setHelpVisible(false)}
      >
        <View style={styles.modalOverlay}>
          {/* Backdrop is a sibling behind the card, so it never wraps the
              ScrollView. A Pressable parent can block touch-drag scrolling
              on Android (the wheel still works, dragging does not). */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setHelpVisible(false)}
            accessibilityLabel="Close How to Play"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>How to Play</Text>
              <TouchableOpacity onPress={() => setHelpVisible(false)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.helpScroll}>
              <Text style={styles.helpHeading}>THE LOOP</Text>
              <Text style={styles.helpBody}>
                Sim game days from the Dashboard to advance the season. Your
                team&apos;s games are simulated automatically — you live in the
                front office, not on the court.
              </Text>
              <Text style={styles.helpHeading}>ROSTER</Text>
              <Text style={styles.helpBody}>
                Manage minutes and starters in Roster → Edit Lineup. Set a team
                style that fits your roster (young/fast teams play Fast, shooting
                teams go Perimeter, etc.) — mismatched styles underperform.
                Long-press any player for a quick view; star players onto your
                Watchlist to track trade targets and free agents.
              </Text>
              <Text style={styles.helpHeading}>MOVES</Text>
              <Text style={styles.helpBody}>
                Trades close at the deadline (~75% through the season). Propose
                deals with players and future draft picks — salaries must match
                within 125% + $100K. Watch the News tab for CPU trade offers
                (red badge = unread). Waived players go on the wire for a few
                days before you can claim them.
              </Text>
              <Text style={styles.helpHeading}>OFFSEASON</Text>
              <Text style={styles.helpBody}>
                After the playoffs: re-sign expiring players, run the draft
                (you get a lottery pick if you miss the playoffs), then work
                free agency. Contracts, aging, and development all happen
                automatically — check the Season Recap for awards.
              </Text>
              <Text style={styles.helpHeading}>GOALS</Text>
              <Text style={styles.helpBody}>
                Win titles, reach the Finals, and develop players into Hall of
                Famers. Your franchise milestones are tracked on the Dashboard.
                Keep payroll above the salary floor or the shortfall counts as dead money next season.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  goalRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 8 },
  goalMark: { width: 18, fontSize: 14, fontWeight: '700', marginTop: 1 },
  goalText: { color: t.text, fontSize: 14, fontWeight: '600' },
  goalSub: { color: t.textMuted, fontSize: 12, marginTop: 1 },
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
  teamTitle: { color: t.text, fontSize: 18, fontWeight: '800', marginTop: 2 },
  teamMeta: { color: t.textBody, fontSize: 13, marginTop: 2 },
  switchBtn: {
    backgroundColor: t.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 6,
  },
  switchBtnText: { color: t.text, fontSize: 12, fontWeight: '700' },
  helpBtn: {
    backgroundColor: t.border,
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  helpBtnText: { color: t.text, fontSize: 15, fontWeight: '800' },
  helpScroll: { flexShrink: 1, maxHeight: 420 },
  helpHeading: {
    color: t.goldLight,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 14,
    letterSpacing: 1,
  },
  helpBody: { color: t.textBody, fontSize: 13, lineHeight: 18, marginTop: 4 },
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
    marginBottom: 8,
  },
  cardTitle: {
    color: t.textMuted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
  badgeCloud: { backgroundColor: t.successSoft },
  badgeOffline: { backgroundColor: t.warning },
  badgeLocal: { backgroundColor: t.border },
  badgeText: { color: t.text, fontSize: 11, fontWeight: '700' },
  gameDayBanner: {
    backgroundColor: t.accentSoft,
    borderRadius: 10,
    marginHorizontal: 12,
    marginBottom: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.accentBorder,
  },
  gameDayText: { color: t.text, fontSize: 15, fontWeight: '800' },
  gameDaySub: { color: t.accentText, fontSize: 12, marginTop: 2 },
  newsLine: {
    color: t.textBody,
    fontSize: 13,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  clockRow: { marginBottom: 12 },
  clockLabel: { color: t.textMuted, fontSize: 11, fontWeight: '700' },
  clockValue: { color: t.success, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 2 },
  clockSub: { color: t.textMuted, fontSize: 12, marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 8 },
  primaryBtn: {
    flex: 2,
    backgroundColor: t.accent,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  primaryBtnText: { color: t.onAccent, fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    flex: 1,
    backgroundColor: t.border,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  secondaryBtnText: { color: t.textBody, fontWeight: '700', fontSize: 14 },
  qolRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  qolBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 8,
    borderRadius: 6,
    alignItems: 'center',
  },
  qolBtnText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  seasonEndBtn: {
    backgroundColor: t.success,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  historyYear: { color: t.goldLight, fontSize: 14, fontWeight: '800', width: 42 },
  historyChamp: { color: t.text, fontSize: 13, fontWeight: '700' },
  historySub: { color: t.textMuted, fontSize: 12, marginTop: 1 },
  disabledBtn: { opacity: 0.5 },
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
  gameCellTeam: { color: t.text, fontSize: 13, fontWeight: '700', flex: 1 },
  gameCellAt: { color: t.textDim, fontSize: 12, marginHorizontal: 6 },
  gameStatus: { color: t.textMuted, fontSize: 12, fontWeight: '600' },
  scoreVal: { color: t.text, fontSize: 14, fontWeight: '800', width: 32, textAlign: 'center' },
  emptyText: { color: t.textMuted, fontSize: 13, paddingVertical: 8 },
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
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { color: t.text, fontSize: 16, fontWeight: '800' },
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  modalLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  modalHint: { color: t.textDim, fontSize: 12, lineHeight: 16, marginBottom: 6 },
  joinRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  input: {
    flex: 1,
    backgroundColor: t.inset,
    color: t.text,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.border,
    fontSize: 13,
  },
  joinBtn: {
    backgroundColor: t.accent,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 6,
  },
  joinBtnText: { color: t.onAccent, fontWeight: '700', fontSize: 13 },
  teamList: { flexShrink: 1, maxHeight: 300, marginBottom: 12 },
  teamOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  teamOptionSelected: { backgroundColor: t.accentSoft },
  teamOptionText: { color: t.text, fontSize: 14, fontWeight: '600', flex: 1 },
  activeTag: { color: t.success, fontSize: 12, fontWeight: '800' },
  claimedTag: { color: t.danger, fontSize: 11, fontWeight: '800' },
  appearanceRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  appearanceBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    alignItems: 'center',
  },
  appearanceBtnActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  appearanceBtnText: { color: t.textMuted, fontSize: 13, fontWeight: '800' },
  appearanceBtnTextActive: { color: t.accentText },
  resetBtn: {
    backgroundColor: t.dangerSoft,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  resetBtnText: { color: t.danger, fontWeight: '700', fontSize: 13 },
  statusPill: {
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  statusAlive: { backgroundColor: t.accentSoft, borderWidth: 1, borderColor:t.accentBorder },
  statusOut: { backgroundColor: t.inset, borderWidth: 1, borderColor:t.textFaint },
  statusChamp: { backgroundColor: t.warningSoft, borderWidth: 1, borderColor:t.goldLight },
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
