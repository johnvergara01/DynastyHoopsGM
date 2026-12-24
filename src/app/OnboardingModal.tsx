import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import type { Team } from '../engine/types';
import type { Theme } from '../theme';

export type TeamQuality = 'random' | 'contender' | 'average' | 'rebuilding';

export const ONBOARDING_LINES = [
  'Hub — sim game days (1, 7, 30, or the rest of the season) and watch the countdown to the next sim.',
  'Roster — set rotation minutes and starters (Edit Lineup), set a style that fits your roster, star trade targets on your Watchlist.',
  'Trade — deals close at the deadline (~75% through the season). Salaries must match within 125% + $100K.',
  'League — standings, schedule, playoff bracket, news (watch for CPU trade offers), and the Hall of Fame.',
  'Offseason — re-sign expiring contracts, survive the draft lottery, and work the free-agent market.',
  'Tap ? up top anytime for the full How to Play guide.',
];

interface OnboardingModalProps {
  visible: boolean;
  teams: Team[];
  userTeamId: string;
  teamQuality: TeamQuality;
  onSelectQuality: (quality: TeamQuality) => void;
  onPickTeam: (teamId: string) => void;
  onDismiss: () => void;
  theme: Theme;
}

/** First-run franchise picker (team quality + franchise choice). */
export function OnboardingModal({
  visible,
  teams,
  userTeamId,
  teamQuality,
  onSelectQuality,
  onPickTeam,
  onDismiss,
  theme,
}: OnboardingModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={onDismiss}
    >
      <Pressable style={styles.onboardingOverlay} onPress={onDismiss}>
        <Pressable style={styles.onboardingCard} onPress={() => {}}>
          <Text style={styles.onboardingTitle}>Welcome to Dynasty Hoops GM</Text>
          <Text style={styles.onboardingSub}>
            You are the GM of a 30-team league. Build your dynasty one game day at a time.
          </Text>
          {ONBOARDING_LINES.map((line, i) => (
            <Text key={i} style={styles.onboardingLine}>
              • {line}
            </Text>
          ))}
          <Text style={styles.pickerLabel}>TEAM QUALITY</Text>
          <View style={styles.qualityRow}>
            {(
              [
                ['random', 'Random'],
                ['contender', 'Contender'],
                ['average', 'Average'],
                ['rebuilding', 'Rebuilding'],
              ] as const
            ).map(([value, label]) => (
              <Pressable
                key={value}
                style={[
                  styles.qualityChip,
                  teamQuality === value && styles.qualityChipActive,
                ]}
                onPress={() => onSelectQuality(value)}
              >
                <Text
                  style={[
                    styles.qualityChipText,
                    teamQuality === value && styles.qualityChipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.pickerLabel}>CHOOSE YOUR FRANCHISE</Text>
          <ScrollView style={styles.teamPicker} nestedScrollEnabled>
            <View style={styles.teamGrid}>
              {teams.map((t) => {
                const selected = t.id === userTeamId;
                return (
                  <Pressable
                    key={t.id}
                    style={[styles.teamChip, selected && styles.teamChipActive]}
                    onPress={() => onPickTeam(t.id)}
                  >
                    <Text
                      style={[styles.teamChipText, selected && styles.teamChipTextActive]}
                      numberOfLines={1}
                    >
                      {t.city} {t.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
          <Pressable style={styles.onboardingBtn} onPress={onDismiss}>
            <Text style={styles.onboardingBtnText}>Start Managing</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  onboardingOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 20,
  },
  onboardingCard: {
    backgroundColor: t.card,
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
    borderColor: t.border,
  },
  onboardingTitle: {
    color: t.text,
    fontSize: 20,
    fontWeight: '900',
    marginBottom: 6,
  },
  onboardingSub: {
    color: t.textMuted,
    fontSize: 14,
    marginBottom: 12,
  },
  onboardingLine: {
    color: t.textBody,
    fontSize: 14,
    lineHeight: 19,
    marginBottom: 8,
  },
  onboardingBtn: {
    backgroundColor: t.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 6,
  },
  onboardingBtnText: {
    color: t.onAccent,
    fontSize: 14,
    fontWeight: '900',
  },
  pickerLabel: {
    color: t.brand,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 10,
    marginBottom: 8,
  },
  qualityRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 4,
  },
  qualityChip: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 7,
  },
  qualityChipActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  qualityChipText: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  qualityChipTextActive: {
    color: t.accentText,
  },
  teamPicker: {
    maxHeight: 180,
    marginBottom: 8,
  },
  teamGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  teamChip: {
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 9,
    paddingVertical: 7,
    maxWidth: '48%',
  },
  teamChipActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  teamChipText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
  },
  teamChipTextActive: {
    color: t.accentText,
  },
});
