import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { BoxScoreModal } from './BoxScoreModal';
import { Sparkline } from './charts';
import { EmptyState } from './ui';
import { GameSimulationResult } from '../engine/simulateGame';
import {
  PlayoffState,
  Player,
  ScheduledGame,
  Team,
} from '../engine/types';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';
import { hapticSelection } from '../app/haptics';

const PAGE_SIZE = 20;

export interface LogGame {
  gameId: string;
  /** e.g. "Day 12" or "Playoffs · East R1 G3" */
  label: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore?: number;
  awayScore?: number;
  overtimes?: number;
  /** Higher = more recent; playoff games sort after the regular season. */
  sortKey: number;
}

interface PlayerGameLogProps {
  player: Player;
  teams: Team[];
  /** Full league schedule (regular season) */
  schedule?: ScheduledGame[];
  /** Playoff state, when the postseason exists */
  playoffs?: PlayoffState | null;
  /** Player records for the nested box-score quick view */
  players?: Player[];
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
  /**
   * When set, a tapped game hands the box score to the owner (for example a
   * detail modal that must hide itself first) instead of opening a nested
   * native Modal. iOS cannot present two modals at once.
   */
  onOpenBoxScore?: (info: { game: LogGame; box: GameSimulationResult }) => void;
}

function playoffRoundLabel(round: number): string {
  if (round === 0) return 'Play-In';
  if (round === 4) return 'Finals';
  return `R${round}`;
}

/**
 * Per-player game log for the roster detail modal: the player's last N games
 * (result, opponent, MIN/PTS/REB/AST/STL/BLK/FG%) with lazy box-score loads and
 * a tap-through to the full box score. Only covers games played while on the
 * player's current team — traded players show their current stint.
 */
export function PlayerGameLog({
  player,
  teams,
  schedule,
  playoffs,
  players,
  onLoadBoxScore,
  onOpenBoxScore,
}: PlayerGameLogProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const teamId = player.teamId;
  const team = teams.find((t) => t.id === teamId) ?? null;

  const games = useMemo<LogGame[]>(() => {
    if (!teamId) return [];
    const regular: LogGame[] = (schedule ?? [])
      .filter(
        (g) =>
          g.played &&
          g.homeScore !== undefined &&
          g.awayScore !== undefined &&
          (g.homeTeamId === teamId || g.awayTeamId === teamId)
      )
      .map((g) => ({
        gameId: g.id,
        label: `Day ${g.gameDay}`,
        homeTeamId: g.homeTeamId,
        awayTeamId: g.awayTeamId,
        homeScore: g.homeScore,
        awayScore: g.awayScore,
        sortKey: g.gameDay,
      }));
    const po: LogGame[] = (playoffs?.series ?? []).flatMap((s) =>
      s.games
        .filter((g) => g.homeTeamId === teamId || g.awayTeamId === teamId)
        .map((g) => ({
          gameId: g.gameId,
          label: `Playoffs · ${s.conference} ${playoffRoundLabel(s.round)} G${g.gameNumber}`,
          homeTeamId: g.homeTeamId,
          awayTeamId: g.awayTeamId,
          homeScore: g.homeScore,
          awayScore: g.awayScore,
          overtimes: g.overtimes,
          sortKey: g.gameDay + 100000,
        }))
    );
    return [...regular, ...po].sort((a, b) => b.sortKey - a.sortKey);
  }, [schedule, playoffs, teamId]);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const visibleGames = games.slice(0, visibleCount);

  const [boxes, setBoxes] = useState<Record<string, GameSimulationResult | null>>({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const requestedRef = useRef<Set<string>>(new Set());
  const [inspected, setInspected] = useState<{
    game: LogGame;
    box: GameSimulationResult;
  } | null>(null);

  // Lazily fetch box scores for the visible window, a few at a time so the UI
  // stays responsive and earlier rows render while later ones load.
  useEffect(() => {
    if (!onLoadBoxScore) return;
    const pending = visibleGames.filter(
      (g) => !requestedRef.current.has(g.gameId)
    );
    if (pending.length === 0) return;
    let cancelled = false;
    const CHUNK = 4;
    const loadChunk = async (chunk: LogGame[]) => {
      for (const g of chunk) {
        if (cancelled) return;
        requestedRef.current.add(g.gameId);
        setLoadingIds((prev) => new Set(prev).add(g.gameId));
      }
      const results = await Promise.all(
        chunk.map((g) => onLoadBoxScore(g.gameId).catch(() => null))
      );
      if (cancelled) return;
      setBoxes((prev) => {
        const next = { ...prev };
        chunk.forEach((g, i) => {
          next[g.gameId] = results[i] ?? null;
        });
        return next;
      });
      setLoadingIds((prev) => {
        const next = new Set(prev);
        chunk.forEach((g) => next.delete(g.gameId));
        return next;
      });
    };
    void (async () => {
      for (let i = 0; i < pending.length && !cancelled; i += CHUNK) {
        await loadChunk(pending.slice(i, i + CHUNK));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleGames.map((g) => g.gameId).join(','), onLoadBoxScore]);

  const trend = useMemo(() => {
    const points: number[] = [];
    const ratings: number[] = [];
    for (const g of [...visibleGames].reverse()) {
      const line = boxes[g.gameId]?.boxScores[player.id];
      if (!line || line.minutes <= 0) continue;
      points.push(line.points);
      ratings.push(
        Math.round(
          line.points +
            line.rebounds * 1.2 +
            line.assists * 1.5 +
            line.steals * 2 +
            line.blocks * 2 -
            line.turnovers * 0.8
        )
      );
    }
    return { points: points.slice(-12), ratings: ratings.slice(-12) };
  }, [visibleGames, boxes, player.id]);
  const avg = (values: number[]) =>
    values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;

  if (!teamId || !team) {
    return (
      <EmptyState
        icon="info"
        title="No game log"
        hint="This player isn't on a team right now."
      />
    );
  }
  if (!onLoadBoxScore) {
    return (
      <View style={styles.infoBox}>
        <Text style={styles.infoText}>Game logs are unavailable right now.</Text>
      </View>
    );
  }
  if (games.length === 0) {
    return (
      <View style={styles.infoBox}>
        <Text style={styles.infoText}>No completed games yet this season.</Text>
      </View>
    );
  }

  return (
    <View>
      <View style={styles.trendCard}>
        <View style={styles.trendHeader}>
          <Text style={styles.trendTitle}>SEASON TREND</Text>
          <Text style={styles.trendMeta}>
            {player.seasonStats.gamesPlayed} GP · OVR {player.ratings.overall}
          </Text>
        </View>
        <View style={styles.trendRow}>
          <View style={styles.trendTile}>
            <Text style={styles.trendLabel}>SCORING (PTS)</Text>
            {trend.points.length > 1 ? (
              <Sparkline
                values={trend.points}
                width={128}
                height={32}
                color={theme.accent}
                accessibilityLabel="Recent scoring trend"
              />
            ) : (
              <Text style={styles.trendEmpty}>
                {trend.points.length === 1 ? 'Needs 2+ games' : 'Appears as games load'}
              </Text>
            )}
            <Text style={styles.trendValue}>
              {trend.points.length > 0 ? `${avg(trend.points).toFixed(1)} avg` : '—'}
            </Text>
          </View>
          <View style={styles.trendTile}>
            <Text style={styles.trendLabel}>GAME RATING</Text>
            {trend.ratings.length > 1 ? (
              <Sparkline
                values={trend.ratings}
                width={128}
                height={32}
                color={theme.goldLight}
                accessibilityLabel="Recent game rating trend"
              />
            ) : (
              <Text style={styles.trendEmpty}>
                {trend.ratings.length === 1 ? 'Needs 2+ games' : 'Appears as games load'}
              </Text>
            )}
            <Text style={styles.trendValue}>
              {trend.ratings.length > 0 ? `${avg(trend.ratings).toFixed(1)} avg` : '—'}
            </Text>
          </View>
        </View>
      </View>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator
        contentContainerStyle={styles.tableScrollContent}
      >
      <View style={styles.tableInner}>
      <View style={styles.headerRow}>
        <Text style={[styles.headerCell, styles.colDate]}>GAME</Text>
        <Text style={[styles.headerCell, styles.colOpp]}>OPP</Text>
        <Text style={[styles.headerCell, styles.colRes]}>RES</Text>
        <Text style={[styles.headerCell, styles.colStat]}>MIN</Text>
        <Text style={[styles.headerCell, styles.colStat]}>PTS</Text>
        <Text style={[styles.headerCell, styles.colStat]}>REB</Text>
        <Text style={[styles.headerCell, styles.colStat]}>AST</Text>
        <Text style={[styles.headerCell, styles.colStat]}>STL</Text>
        <Text style={[styles.headerCell, styles.colStat]}>BLK</Text>
        <Text style={[styles.headerCell, styles.colStat]}>FG%</Text>
      </View>
      {visibleGames.map((g) => {
        const box = boxes[g.gameId];
        const loading = loadingIds.has(g.gameId) || (box === undefined && onLoadBoxScore !== undefined);
        const isHome = g.homeTeamId === teamId;
        const oppId = isHome ? g.awayTeamId : g.homeTeamId;
        const opp = teams.find((t) => t.id === oppId);
        const teamScore = isHome ? g.homeScore : g.awayScore;
        const oppScore = isHome ? g.awayScore : g.homeScore;
        const won =
          teamScore !== undefined && oppScore !== undefined && teamScore > oppScore;
        const lost =
          teamScore !== undefined && oppScore !== undefined && teamScore < oppScore;
        const line = box?.boxScores[player.id];
        const played = line !== undefined && line.minutes > 0;
        const fgPct =
          played && line && line.fgAttempted > 0
            ? `${Math.round((line.fgMade / line.fgAttempted) * 100)}%`
            : played && line
              ? '—'
              : 'DNP';
        return (
          <TouchableOpacity
            key={g.gameId}
            style={[
              styles.row,
              box && styles.rowClickable,
              { borderLeftColor: won ? theme.success : lost ? theme.danger : theme.border },
            ]}
            activeOpacity={box ? 0.7 : 1}
            disabled={!box}
            onPress={() => {
              if (!box) return;
              hapticSelection();
              if (onOpenBoxScore) onOpenBoxScore({ game: g, box });
              else setInspected({ game: g, box });
            }}
            accessibilityRole={box ? 'button' : undefined}
            accessibilityLabel={`${g.label} vs ${opp?.abbreviation ?? 'opponent'}${won ? ', win' : lost ? ', loss' : ''}`}
          >
            <Text style={[styles.cell, styles.colDate, styles.dim]} numberOfLines={1}>
              {g.label}
            </Text>
            <View style={[styles.colOpp, styles.oppWrap]}>
              {opp && <Text style={styles.oppAbbr}>{opp.abbreviation}</Text>}
              {teamScore !== undefined && oppScore !== undefined && (
                <Text style={[styles.scoreText, won && { color: theme.success }, lost && { color: theme.danger }]}>
                  {teamScore}–{oppScore}
                </Text>
              )}
            </View>
            <Text
              style={[
                styles.cell,
                styles.colRes,
                { color: won ? theme.success : lost ? theme.danger : theme.textMuted },
              ]}
            >
              {won ? 'W' : lost ? 'L' : '—'}
            </Text>
            {loading ? (
              <>
                {Array.from({ length: 7 }).map((_, i) => (
                  <Text key={i} style={[styles.cell, styles.colStat, styles.dim]}>
                    …
                  </Text>
                ))}
              </>
            ) : played && line ? (
              <>
                <Text style={[styles.cell, styles.colStat]}>{line.minutes.toFixed(0)}</Text>
                <Text style={[styles.cell, styles.colStat, styles.pts]}>{line.points}</Text>
                <Text style={[styles.cell, styles.colStat]}>{line.rebounds}</Text>
                <Text style={[styles.cell, styles.colStat]}>{line.assists}</Text>
                <Text style={[styles.cell, styles.colStat]}>{line.steals}</Text>
                <Text style={[styles.cell, styles.colStat]}>{line.blocks}</Text>
                <Text style={[styles.cell, styles.colStat]}>{fgPct}</Text>
              </>
            ) : (
              <>
                {Array.from({ length: 7 }).map((_, i) => (
                  <Text key={i} style={[styles.cell, styles.colStat, styles.dim]}>
                    —
                  </Text>
                ))}
              </>
            )}
          </TouchableOpacity>
        );
      })}
      </View>
      </ScrollView>
      {visibleCount < games.length && (
        <TouchableOpacity
          style={styles.moreBtn}
          onPress={() => {
            hapticSelection();
            setVisibleCount((v) => v + PAGE_SIZE);
          }}
          accessibilityRole="button"
          accessibilityLabel="Show more games"
        >
          <Text style={styles.moreText}>
            Show more ({games.length - visibleCount} remaining)
          </Text>
        </TouchableOpacity>
      )}
      <Text style={styles.footnote}>
        Tap a game for the full box score. Covers games played with{' '}
        {team.city} {team.name} this season.
      </Text>

      {!onOpenBoxScore && (
        <BoxScoreModal
          visible={Boolean(inspected)}
          title={`${inspected?.game.label ?? ''} Box Score`}
          awayTeam={inspected ? teams.find((t) => t.id === inspected.game.awayTeamId) : undefined}
          homeTeam={inspected ? teams.find((t) => t.id === inspected.game.homeTeamId) : undefined}
          awayScore={inspected?.game.awayScore}
          homeScore={inspected?.game.homeScore}
          overtimes={inspected?.game.overtimes ?? inspected?.box.overtimes}
          box={inspected?.box}
          players={players}
          onClose={() => setInspected(null)}
        />
      )}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    trendCard: {
      backgroundColor: withAlpha(t.inset, 0.75),
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.borderSoft,
      padding: 10,
      gap: 8,
      marginBottom: 10,
    },
    trendHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    trendTitle: { ...TYPE.small, color: t.textMuted, fontWeight: '800', letterSpacing: 0.8 },
    trendMeta: {
      ...TYPE.small,
      color: t.textDim,
      fontVariant: ['tabular-nums'],
    },
    trendRow: { flexDirection: 'row', gap: 10 },
    trendTile: { flex: 1, gap: 4 },
    trendLabel: { ...TYPE.small, color: t.textDim, fontSize: 10, fontWeight: '800' },
    trendValue: {
      ...TYPE.meta,
      color: t.text,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    trendEmpty: { ...TYPE.small, color: t.textDim, fontSize: 10 },
    tableScrollContent: { paddingBottom: 2 },
    tableInner: { width: 440 },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: t.border,
      marginBottom: 2,
    },
    headerCell: { ...TYPE.meta, color: t.textMuted, fontWeight: '700' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 7,
      paddingHorizontal: 4,
      borderLeftWidth: 3,
      borderLeftColor: t.border,
    },
    rowClickable: { backgroundColor: withAlpha(t.accent, 0.05) },
    cell: { ...TYPE.small, color: t.text },
    colDate: { width: 86 },
    colOpp: { flex: 1, minWidth: 60 },
    colRes: { width: 26, textAlign: 'center' },
    colStat: { width: 34, textAlign: 'center' },
    dim: { color: t.textMuted },
    pts: { fontWeight: '700' },
    oppWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    oppAbbr: { ...TYPE.meta, fontWeight: '700', color: t.textMuted },
    scoreText: { ...TYPE.meta, color: t.textMuted },
    moreBtn: {
      marginTop: 10,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.border,
      alignItems: 'center',
    },
    moreText: { ...TYPE.small, color: t.accent, fontWeight: '700' },
    footnote: { ...TYPE.meta, color: t.textMuted, marginTop: 10 },
    infoBox: {
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: 12,
      padding: 14,
      backgroundColor: withAlpha(t.inset, 0.6),
    },
    infoText: { ...TYPE.small, color: t.textMuted },
  });
