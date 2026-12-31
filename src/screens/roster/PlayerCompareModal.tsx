import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { RatingBar, Sparkline } from '../../components/charts';
import { ModalShell } from '../../components/ui';
import type { GameSimulationResult } from '../../engine/simulateGame';
import type { Player, ScheduledGame } from '../../engine/types';
import { ratingGrade, ratingGradeColor, ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { formatHeight } from './rosterTable';
import { makeCompareStyles } from './compareStyles';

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

interface PlayerCompareModalProps {
  visible: boolean;
  players: Player[];
  onClose: () => void;
  onClear: () => void;
  schedule?: ScheduledGame[];
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
}

/** Side-by-side comparison for 2 or 3 players; the best value per row is highlighted. */
export function PlayerCompareModal({
  visible,
  players,
  onClose,
  onClear,
  schedule,
  onLoadBoxScore,
}: PlayerCompareModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeCompareStyles(theme), [theme]);
  const [boxes, setBoxes] = useState<Record<string, GameSimulationResult>>({});
  const loadedKeyRef = useRef('');

  const gameIds = useMemo(() => {
    if (!schedule || players.length === 0) return [] as string[];
    const ids = new Set<string>();
    for (const p of players) {
      if (!p.teamId) continue;
      schedule
        .filter(
          (g) =>
            g.played && (g.homeTeamId === p.teamId || g.awayTeamId === p.teamId)
        )
        .sort((a, b) => b.gameDay - a.gameDay || b.id.localeCompare(a.id))
        .slice(0, 12)
        .forEach((g) => ids.add(g.id));
    }
    return [...ids].sort();
  }, [schedule, players]);
  const gameIdsKey = gameIds.join(',');

  // Lazily load each compared player's recent box scores for trend charts.
  useEffect(() => {
    if (!visible || !onLoadBoxScore || !gameIdsKey || loadedKeyRef.current === gameIdsKey) {
      return;
    }
    let cancelled = false;
    let completed = false;
    loadedKeyRef.current = gameIdsKey;
    void (async () => {
      const results = await Promise.all(
        gameIds.map((id) => onLoadBoxScore(id).catch(() => null))
      );
      if (cancelled) return;
      completed = true;
      if (!results.some((result) => result !== null)) {
        // Allow a retry on the next open after a transient load failure.
        loadedKeyRef.current = '';
        return;
      }
      setBoxes((prev) => {
        // Drop boxes that are no longer in the current game set so a league
        // switch cannot leak game ids that repeat across saves.
        const next: Record<string, GameSimulationResult> = {};
        gameIds.forEach((id, index) => {
          const result = results[index] ?? prev[id];
          if (result) next[id] = result;
        });
        return next;
      });
    })();
    return () => {
      cancelled = true;
      if (!completed && loadedKeyRef.current === gameIdsKey) loadedKeyRef.current = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, gameIdsKey, onLoadBoxScore]);

  const trends = useMemo(() => {
    return players.map((p) => {
      const points: number[] = [];
      const ratings: number[] = [];
      if (schedule && p.teamId) {
        const recent = schedule
          .filter(
            (g) =>
              g.played && (g.homeTeamId === p.teamId || g.awayTeamId === p.teamId)
          )
          .sort((a, b) => a.gameDay - b.gameDay || a.id.localeCompare(b.id))
          .slice(-12);
        for (const g of recent) {
          const line = boxes[g.id]?.boxScores[p.id];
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
      }
      return { points: points.slice(-12), ratings: ratings.slice(-12) };
    });
  }, [players, schedule, boxes]);
  const avg = (values: number[]) =>
    values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
  const trendColors = [theme.accent, theme.goldLight, theme.success];

  if (players.length < 2) return null;
  return (
      <ModalShell
        visible={visible}
        onClose={onClose}
        closeLabel="Close player comparison"
        title="Player Comparison"
      >
            <View style={styles.cmpTopRow}>
              <Text style={styles.cmpCount}>
                {players.length} players selected
              </Text>
              <TouchableOpacity
                style={styles.cmpClearBtn}
                onPress={onClear}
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
                  {players.map((p) => (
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
                  const values = players.map((p) => row.get(p));
                  const best = Math.max(...values);
                  const hasWinner = values.some((v) => v !== best);
                  const isOverall = row.key === 'overall' || row.key === 'potential';
                  return (
                    <View key={row.key} style={styles.cmpRow}>
                      <Text style={styles.cmpLabel}>{row.label}</Text>
                      {players.map((p, i) => {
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
                <View style={[styles.cmpRow, styles.cmpTrendHeader]}>
                  <Text style={styles.cmpLabel}>TREND</Text>
                  {players.map((p) => (
                    <Text key={p.id} style={styles.cmpTrendHeadCell}>
                      LAST 12
                    </Text>
                  ))}
                </View>
                {(['points', 'ratings'] as const).map((metricKey) => (
                  <View key={metricKey} style={styles.cmpRow}>
                    <Text style={styles.cmpLabel}>
                      {metricKey === 'points' ? 'PTS' : 'RATING'}
                    </Text>
                    {players.map((p, i) => {
                      const values = trends[i]?.[metricKey] ?? [];
                      const color = trendColors[i % trendColors.length];
                      return (
                        <View key={p.id} style={styles.cmpTrendCell}>
                          {values.length > 1 ? (
                            <Sparkline
                              values={values}
                              width={114}
                              height={26}
                              color={color}
                              accessibilityLabel={`${p.firstName} ${p.lastName} ${
                                metricKey === 'points' ? 'scoring' : 'game rating'
                              } trend`}
                            />
                          ) : (
                            <Text style={styles.cmpTrendEmpty}>—</Text>
                          )}
                          {values.length > 0 && (
                            <Text style={styles.cmpTrendAvg}>
                              {avg(values).toFixed(1)} avg
                            </Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </View>
            </ScrollView>
      </ModalShell>
  );
}
