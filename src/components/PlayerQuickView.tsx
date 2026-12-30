import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from './AppText';
import { PlayerRatingsBreakdown } from './PlayerRatingsBreakdown';
import { ModalShell } from './ui';
import { PlayerPortrait } from './PlayerPortrait';
import { playerTradeValue } from '../engine/gmActions';
import {
  getMotivation,
  MOTIVATION_DESCRIPTIONS,
  MOTIVATION_LABELS,
} from '../engine/motivation';
import { prospectCeilingRange, scoutedRatings } from '../engine/prospectScouting';
import { Player, Team } from '../engine/types';
import { ratingValueColor } from '../utils/grades';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';
import { hapticSelection } from '../app/haptics';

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
  const { theme, showValuations, revealHiddenInfo, showIds } = useTheme();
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
            const confidence = revealHiddenInfo ? 1 : scoutingConfidence;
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
                  {showIds && (
                    <Text style={styles.qvSub}>
                      Player ID: {p.id}
                      {p.teamId ? ` · Team ID: ${p.teamId}` : ''}
                    </Text>
                  )}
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
                        {isProspect && !revealHiddenInfo
                          ? prospectCeilingRange(p, confidence)
                          : p.ratings.potential}
                      </DisplayText>
                      <Text style={styles.qvStatLabel}>POT</Text>
                    </View>
                    {showValuations && (
                      <View style={[styles.qvStatBox, { borderTopColor: teamColor }]}>
                        <DisplayText style={styles.qvStatNum}>
                          ~{Math.round(playerTradeValue(isProspect ? { ...p, ratings } : p))}
                        </DisplayText>
                        <Text style={styles.qvStatLabel}>VALUE</Text>
                      </View>
                    )}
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
                    {p.injury
                      ? ` · INJURED: ${p.injury.description}${p.injury.seasonEnding ? ' (out for season)' : ` (${p.injury.daysRemaining}d)`}`
                      : ''}
                  </Text>
                  {p.teamId && (
                    <Text style={styles.qvMorale}>
                      Morale {Math.max(0, Math.min(100, Math.round(p.morale ?? 70)))}/100
                    </Text>
                  )}
                  {getMotivation(p) && (
                    <Text style={styles.qvMorale}>
                      Motivation: {MOTIVATION_LABELS[getMotivation(p)!]} —{' '}
                      {MOTIVATION_DESCRIPTIONS[getMotivation(p)!]}
                    </Text>
                  )}
                  {gp > 0 && (
                    <Text style={styles.qvStatsLine}>
                      {gp}GP · {perGame(p.seasonStats.points)} PTS ·{' '}
                      {perGame(p.seasonStats.rebounds)} REB · {perGame(p.seasonStats.assists)} AST
                    </Text>
                  )}
                  <PlayerRatingsBreakdown ratings={ratings} />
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
    maxHeight: 520,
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
});
