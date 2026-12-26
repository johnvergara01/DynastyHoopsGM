import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from './AppText';
import { RatingBar } from './charts';
import { ModalShell } from './ui';
import { PlayerPortrait } from './PlayerPortrait';
import { playerTradeValue } from '../engine/gmActions';
import { prospectCeilingRange, scoutedRatings } from '../engine/prospectScouting';
import { Player, PlayerRatings, Team } from '../engine/types';
import {
  ratingGrade,
  ratingGradeColor,
  ratingValueColor,
  type RatingGrade,
} from '../utils/grades';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';
import { hapticSelection } from '../app/haptics';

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

const GRADE_LEGEND: { grade: RatingGrade; range: string }[] = [
  { grade: 'S', range: '97+' },
  { grade: 'A', range: '87–96' },
  { grade: 'B', range: '78–86' },
  { grade: 'C', range: '69–77' },
  { grade: 'D', range: '55–68' },
  { grade: 'F', range: 'Below 55' },
];

const fmtHeight = (inches: number) => `${Math.floor(inches / 12)}'${inches % 12}"`;
const fmtMoney = (amount: number) => `$${(amount / 1_000_000).toFixed(1)}M`;

interface PlayerQuickViewProps {
  player: Player | null;
  teams?: Team[];
  /** Shown instead of "Free Agent" when the player has no team (e.g. draft prospect) */
  uncontractedLabel?: string;
  onClose: () => void;
  scoutingConfidence?: number;
  canScout?: boolean;
  onScout?: (id: string) => void;
}

/** Long-press player detail card — shared by trade, draft, and free agency. */
export function PlayerQuickView({
  player,
  teams = [],
  uncontractedLabel = 'Free Agent',
  onClose,
  scoutingConfidence = 0.4,
  canScout = false,
  onScout,
}: PlayerQuickViewProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const headerTeam = player ? teams.find((t) => t.id === player.teamId) ?? null : null;
  const headerColor = headerTeam?.logo.primaryColor ?? theme.accent;
  return (
    <ModalShell
      visible={player !== null}
      animationType="fade"
      onClose={onClose}
      closeLabel="Close Player"
      maxHeight="85%"
      title={
        player ? (
          <View style={styles.qvHeaderIdentity}>
            <PlayerPortrait player={player} team={headerTeam} size={58} />
            <View style={styles.qvNameRow}>
              <Text style={styles.modalTitle} numberOfLines={2}>
                {player.firstName} {player.lastName}
              </Text>
              <View
                style={[
                  styles.jerseyBadge,
                  {
                    backgroundColor: withAlpha(headerColor, 0.16),
                    borderColor: headerColor,
                  },
                ]}
              >
                <DisplayText style={styles.jerseyBadgeText}>#{player.jerseyNumber}</DisplayText>
              </View>
            </View>
          </View>
        ) : (
          ''
        )
      }
    >
      {player && (() => {
            const p = player;
            const isProspect = uncontractedLabel === 'Draft Prospect' && !p.teamId;
            const confidence = scoutingConfidence;
            const ratings = isProspect ? scoutedRatings(p, confidence) : p.ratings;
            const pTeam = teams.find((t) => t.id === p.teamId);
            const teamColor = pTeam?.logo.primaryColor ?? theme.accent;
            const gp = p.seasonStats?.gamesPlayed ?? 0;
            const perGame = (n: number) => (gp > 0 ? (n / gp).toFixed(1) : '—');
            return (
              <>
                <View style={[styles.teamBand, { backgroundColor: teamColor }]} />
                <ScrollView style={styles.qvScroll}>
                  <Text style={styles.qvSub}>
                    {pTeam ? `${pTeam.city} ${pTeam.name}` : uncontractedLabel} · {p.position}
                    {p.secondaryPosition ? `/${p.secondaryPosition}` : ''} · {p.age}y ·{' '}
                    {fmtHeight(p.heightInches)} · #{p.jerseyNumber}
                  </Text>
                  <View style={styles.qvTopRow}>
                    <View style={[styles.qvStatBox, { borderTopColor: teamColor }]}>
                      <DisplayText
                        style={[
                          styles.qvStatNum,
                          { color: ratingValueColor(ratings.overall) },
                        ]}
                      >
                        {ratings.overall}
                      </DisplayText>
                      <Text style={styles.qvStatLabel}>OVR</Text>
                    </View>
                    <View style={[styles.qvStatBox, { borderTopColor: teamColor }]}>
                      <DisplayText
                        style={[
                          styles.qvStatNum,
                          { color: ratingValueColor(ratings.potential) },
                        ]}
                      >
                        {isProspect ? prospectCeilingRange(p, confidence) : p.ratings.potential}
                      </DisplayText>
                      <Text style={styles.qvStatLabel}>POT</Text>
                    </View>
                    <View style={[styles.qvStatBox, { borderTopColor: teamColor }]}>
                      <DisplayText style={styles.qvStatNum}>~{Math.round(playerTradeValue(isProspect ? { ...p, ratings } : p))}</DisplayText>
                      <Text style={styles.qvStatLabel}>VALUE</Text>
                    </View>
                  </View>
                  {isProspect && (
                    <Pressable
                      disabled={!canScout || !onScout}
                      onPress={() => {
                        hapticSelection();
                        onScout?.(p.id);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={
                        canScout && onScout
                          ? `Scout ${p.firstName} ${p.lastName}`
                          : `Scouting status for ${p.firstName} ${p.lastName}`
                      }
                      style={({ pressed }) => [pressed && { opacity: 0.7 }]}
                    >
                      <Text style={styles.qvStatLabel}>
                        {confidence >= 0.9 ? 'Scouting complete' : `${canScout && onScout ? 'Scout prospect' : 'Next scouting window'} · ${Math.round(confidence * 100)}% confidence`}
                      </Text>
                    </Pressable>
                  )}
                  <Text style={styles.qvContract}>
                    {p.teamId
                      ? `${fmtMoney(p.contract.annualSalary)}/yr · ${p.contract.yearsRemaining}y`
                      : 'Unsigned'}
                    {p.contract.playerOption ? ' · player option' : ''}
                    {p.contract.teamOption ? ' · team option' : ''}
                    {p.contract.twoWay ? ' · two-way' : ''}
                    {p.injury ? ` · INJURED: ${p.injury.description} (${p.injury.daysRemaining}d)` : ''}
                  </Text>
                  {p.teamId && (
                    <Text style={styles.qvMorale}>
                      Morale {Math.max(0, Math.min(100, Math.round(p.morale ?? 70)))}/100
                    </Text>
                  )}
                  {gp > 0 && (
                    <Text style={styles.qvStatsLine}>
                      {gp}GP · {perGame(p.seasonStats.points)} PTS ·{' '}
                      {perGame(p.seasonStats.rebounds)} REB · {perGame(p.seasonStats.assists)} AST
                    </Text>
                  )}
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
                                  grade && { color: ratingGradeColor(grade) },
                                ]}
                              >
                                {grade ?? ratings[key]}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                    );
                  })}
                  <View
                    style={styles.qvLegend}
                    accessible
                    accessibilityRole="text"
                    accessibilityLabel="Grade scale: S is 97 and above, A is 87 to 96, B is 78 to 86, C is 69 to 77, D is 55 to 68, F is below 55"
                  >
                    <Text style={styles.qvLegendTitle}>GRADE SCALE</Text>
                    <View style={styles.qvLegendRow}>
                      {GRADE_LEGEND.map(({ grade, range }) => (
                        <View key={grade} style={styles.qvLegendItem}>
                          <View
                            style={[
                              styles.qvLegendDot,
                              { backgroundColor: ratingGradeColor(grade) },
                            ]}
                          />
                          <Text style={styles.qvLegendText}>
                            <Text style={[styles.qvLegendGrade, { color: ratingGradeColor(grade) }]}>
                              {grade}
                            </Text>{' '}
                            {range}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                </ScrollView>
              </>
            );
          })()}
    </ModalShell>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  qvHeaderIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  qvNameRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalTitle: {
    color: t.text,
    fontSize: 17,
    fontWeight: '800',
    flexShrink: 1,
  },
  jerseyBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  jerseyBadgeText: {
    color: t.text,
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 20,
  },
  teamBand: {
    height: 4,
    borderRadius: 2,
    marginBottom: 10,
  },
  qvScroll: {
    flexShrink: 1,
    paddingHorizontal: 2,
  },
  qvSub: {
    color: t.textMuted,
    ...TYPE.meta,
    marginBottom: 10,
  },
  qvTopRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  qvStatBox: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderTopWidth: 3,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity > 0 ? 0.12 : 0,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  qvStatNum: {
    color: t.text,
    fontSize: 26,
    fontWeight: '400',
    lineHeight: 30,
    fontVariant: ['tabular-nums'],
  },
  qvStatLabel: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 2,
  },
  qvContract: {
    color: t.textBody,
    ...TYPE.meta,
    marginBottom: 4,
  },
  qvMorale: {
    color: t.textMuted,
    ...TYPE.meta,
    marginBottom: 6,
  },
  qvStatsLine: {
    color: t.accentText,
    ...TYPE.meta,
    fontWeight: '700',
    marginBottom: 10,
    fontVariant: ['tabular-nums'],
  },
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
  qvLegend: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
  },
  qvLegendTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  qvLegendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 10,
    rowGap: 4,
  },
  qvLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  qvLegendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  qvLegendText: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  qvLegendGrade: {
    fontWeight: '800',
  },
});
