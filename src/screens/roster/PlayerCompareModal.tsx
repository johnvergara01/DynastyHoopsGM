import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { RatingBar } from '../../components/charts';
import { ModalShell } from '../../components/ui';
import type { Player } from '../../engine/types';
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
}

/** Side-by-side comparison for 2 or 3 players; the best value per row is highlighted. */
export function PlayerCompareModal({ visible, players, onClose, onClear }: PlayerCompareModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeCompareStyles(theme), [theme]);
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
              </View>
            </ScrollView>
      </ModalShell>
  );
}
