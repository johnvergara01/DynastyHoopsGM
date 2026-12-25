import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { PlayerPortrait } from './PlayerPortrait';
import { playerTradeValue } from '../engine/gmActions';
import { prospectCeilingRange, scoutedRatings } from '../engine/prospectScouting';
import { Player, PlayerRatings, Team } from '../engine/types';
import { ratingGrade, ratingGradeColor, ratingValueColor } from '../utils/grades';
import { Theme, useTheme } from '../theme';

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
  return (
    <Modal
      visible={player !== null}
      animationType="fade"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        {/* Backdrop is a sibling behind the card, so it never wraps the
            ScrollView. A Pressable parent can block touch-drag scrolling
            on Android (the wheel still works, dragging does not). */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close Player"
        />
        <View style={styles.modalCard}>
          {player && (() => {
            const p = player;
            const isProspect = uncontractedLabel === 'Draft Prospect' && !p.teamId;
            const confidence = scoutingConfidence;
            const ratings = isProspect ? scoutedRatings(p, confidence) : p.ratings;
            const pTeam = teams.find((t) => t.id === p.teamId);
            const gp = p.seasonStats?.gamesPlayed ?? 0;
            const perGame = (n: number) => (gp > 0 ? (n / gp).toFixed(1) : '—');
            return (
              <>
                <View style={styles.modalHeader}>
                  <View style={styles.qvHeaderIdentity}>
                    <PlayerPortrait player={p} team={pTeam ?? null} size={58} />
                    <Text style={styles.modalTitle} numberOfLines={2}>
                      {p.firstName} {p.lastName}
                    </Text>
                  </View>
                  <Pressable onPress={onClose}>
                    <Text style={styles.closeText}>Close</Text>
                  </Pressable>
                </View>
                <ScrollView style={styles.qvScroll}>
                  <Text style={styles.qvSub}>
                    {pTeam ? `${pTeam.city} ${pTeam.name}` : uncontractedLabel} · {p.position}
                    {p.secondaryPosition ? `/${p.secondaryPosition}` : ''} · {p.age}y ·{' '}
                    {fmtHeight(p.heightInches)} · #{p.jerseyNumber}
                  </Text>
                  <View style={styles.qvTopRow}>
                    <View style={styles.qvStatBox}>
                      <Text
                        style={[
                          styles.qvStatNum,
                          { color: ratingValueColor(ratings.overall) },
                        ]}
                      >
                        {ratings.overall}
                      </Text>
                      <Text style={styles.qvStatLabel}>OVR</Text>
                    </View>
                    <View style={styles.qvStatBox}>
                      <Text
                        style={[
                          styles.qvStatNum,
                          { color: ratingValueColor(ratings.potential) },
                        ]}
                      >
                        {isProspect ? prospectCeilingRange(p, confidence) : p.ratings.potential}
                      </Text>
                      <Text style={styles.qvStatLabel}>POT</Text>
                    </View>
                    <View style={styles.qvStatBox}>
                      <Text style={styles.qvStatNum}>~{Math.round(playerTradeValue(isProspect ? { ...p, ratings } : p))}</Text>
                      <Text style={styles.qvStatLabel}>VALUE</Text>
                    </View>
                  </View>
                  {isProspect && (
                    <Pressable disabled={!canScout || !onScout} onPress={() => onScout?.(p.id)}>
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
                  {RATING_GROUPS.map((g) => (
                    <View key={g.title} style={styles.qvGroup}>
                      <Text style={styles.qvGroupTitle}>{g.title}</Text>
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
                  ))}
                </ScrollView>
              </>
            );
          })()}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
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
    marginBottom: 8,
  },
  qvHeaderIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 10,
  },
  modalTitle: {
    color: t.text,
    fontSize: 17,
    fontWeight: '800',
    flex: 1,
  },
  closeText: {
    color: t.accentText,
    fontSize: 14,
    fontWeight: '700',
  },
  qvScroll: {
    flexShrink: 1,
    paddingHorizontal: 2,
  },
  qvSub: {
    color: t.textMuted,
    fontSize: 12,
    marginBottom: 10,
  },
  qvTopRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  qvStatBox: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  qvStatNum: {
    color: t.text,
    fontSize: 18,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  qvStatLabel: {
    color: t.textDim,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 2,
  },
  qvContract: {
    color: t.textBody,
    fontSize: 12,
    marginBottom: 4,
  },
  qvMorale: {
    color: t.textMuted,
    fontSize: 12,
    marginBottom: 6,
  },
  qvStatsLine: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 10,
    fontVariant: ['tabular-nums'],
  },
  qvGroup: {
    marginTop: 4,
  },
  qvGroupTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 6,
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
