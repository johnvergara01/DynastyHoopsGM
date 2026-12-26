import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { RatingBar } from './charts';
import { PlayerRatings } from '../engine/types';
import { ratingGrade, ratingGradeColor, ratingValueColor } from '../utils/grades';
import { Theme, TYPE, useTheme } from '../theme';

const RATING_GROUPS: { title: string; rows: [keyof PlayerRatings, string][] }[] = [
  {
    title: 'OFFENSE',
    rows: [
      ['finishing', 'Finishing'],
      ['closeRange', 'Close Range'],
      ['midRange', 'Mid Range'],
      ['threePoint', '3PT'],
      ['freeThrow', 'FT'],
      ['passing', 'Passing'],
      ['ballHandling', 'Ball Handling'],
      ['offensiveRebounding', 'Off Reb'],
      ['offenseIQ', 'Off IQ'],
    ],
  },
  {
    title: 'DEFENSE',
    rows: [
      ['perimeterDefense', 'Perimeter D'],
      ['interiorDefense', 'Interior D'],
      ['steals', 'Steals'],
      ['blocks', 'Blocks'],
      ['defensiveRebounding', 'Def Reb'],
      ['defenseIQ', 'Def IQ'],
    ],
  },
  {
    title: 'ATHLETICISM',
    rows: [
      ['speed', 'Speed'],
      ['strength', 'Strength'],
      ['vertical', 'Vertical'],
      ['hustle', 'Hustle'],
      ['stamina', 'Stamina'],
      ['durability', 'Durability'],
    ],
  },
];

interface PlayerRatingsBreakdownProps {
  ratings: PlayerRatings;
}

/** Grouped attribute ratings with letter grades and group averages. */
export function PlayerRatingsBreakdown({ ratings }: PlayerRatingsBreakdownProps) {
  const { theme, showExactRatings } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <>
      {RATING_GROUPS.map((g) => {
        const avg = Math.round(
          g.rows.reduce((sum, [key]) => sum + ratings[key], 0) / g.rows.length
        );
        return (
          <View key={g.title} style={styles.qvGroup}>
            <View style={styles.qvGroupHeader}>
              <Text style={styles.qvGroupTitle}>{g.title}</Text>
              <View style={styles.qvGroupAvgWrap}>
                <Text style={styles.qvGroupAvg}>{avg}</Text>
                <RatingBar
                  value={avg}
                  color={ratingValueColor(avg)}
                  height={5}
                  style={styles.qvGroupBar}
                />
              </View>
            </View>
            <View style={styles.qvRatingsGrid}>
              {g.rows.map(([key, label]) => {
                const grade = ratingGrade(ratings[key]);
                return (
                  <View key={key} style={styles.qvRatingCell}>
                    <Text style={styles.qvRatingLabel}>{label}</Text>
                    <Text
                      style={[
                        styles.qvRatingVal,
                        showExactRatings
                          ? { color: ratingValueColor(ratings[key]) }
                          : grade && { color: ratingGradeColor(grade) },
                      ]}
                    >
                      {showExactRatings ? ratings[key] : grade ?? ratings[key]}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        );
      })}
    </>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  qvGroup: {
    marginTop: 6,
  },
  qvGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 6,
  },
  qvGroupTitle: {
    color: t.textMuted,
    ...TYPE.small,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  qvGroupAvgWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  qvGroupAvg: {
    color: t.textBody,
    ...TYPE.small,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    minWidth: 20,
    textAlign: 'right',
  },
  qvGroupBar: {
    flex: 1,
  },
  qvRatingsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  qvRatingCell: {
    width: '31%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: t.inset,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  qvRatingLabel: {
    color: t.textMuted,
    fontSize: 11,
  },
  qvRatingVal: {
    color: t.text,
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
});
