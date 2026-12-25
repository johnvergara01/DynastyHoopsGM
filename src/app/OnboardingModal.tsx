import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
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

const CONFERENCES = [
  ['East', 'EASTERN CONFERENCE'],
  ['West', 'WESTERN CONFERENCE'],
] as const;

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
      <View style={styles.onboardingOverlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onDismiss}
          accessibilityLabel="Close team selection"
        />
        <View style={styles.onboardingCard}>
          <Text style={styles.onboardingTitle}>Welcome to Dynasty Hoops GM</Text>
          <Text style={styles.onboardingSub}>
            Pick a team quality, then choose your franchise.
          </Text>
          <View style={styles.qualityHeader}>
            <Text style={styles.pickerLabel}>TEAM QUALITY</Text>
          </View>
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
                accessibilityRole="button"
                accessibilityLabel={`${label} team quality`}
                accessibilityState={{ selected: teamQuality === value }}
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
          <ScrollView
            style={styles.teamPicker}
            contentContainerStyle={styles.teamPickerContent}
            nestedScrollEnabled
          >
            {CONFERENCES.map(([conf, label]) => {
              // Same order as the other team lists: city, then name.
              const confTeams = teams
                .filter((t) => t.conference === conf)
                .sort(
                  (a, b) =>
                    a.city.toLowerCase().localeCompare(b.city.toLowerCase()) ||
                    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
                );
              if (confTeams.length === 0) return null;
              return (
                <View key={conf} style={styles.conferenceGroup}>
                  <Text style={styles.conferenceLabel}>{label}</Text>
                  <View style={styles.teamGrid}>
                    {confTeams.map((t) => {
                      const selected = t.id === userTeamId;
                      return (
                        <Pressable
                          key={t.id}
                          style={[styles.teamCard, selected && styles.teamCardActive]}
                          onPress={() => onPickTeam(t.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`${t.city} ${t.name}`}
                          accessibilityState={{ selected }}
                        >
                          <TeamLogo logo={t.logo} size={28} />
                          <Text
                            style={[
                              styles.teamCardText,
                              selected && styles.teamCardTextActive,
                            ]}
                            numberOfLines={2}
                          >
                            {t.city} {t.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <Pressable style={styles.onboardingBtn} onPress={onDismiss}>
            <Text style={styles.onboardingBtnText}>Start Managing</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  onboardingOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 14,
  },
  onboardingCard: {
    backgroundColor: t.card,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: t.border,
    maxHeight: '94%',
  },
  onboardingTitle: {
    color: t.text,
    fontSize: 19,
    fontWeight: '900',
  },
  onboardingSub: {
    color: t.textMuted,
    fontSize: 13,
    marginTop: 2,
    marginBottom: 4,
  },
  qualityHeader: {
    marginTop: 6,
  },
  onboardingBtn: {
    backgroundColor: t.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  onboardingBtnText: {
    color: t.onAccent,
    fontSize: 14,
    fontWeight: '900',
  },
  pickerLabel: {
    color: t.brand,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 8,
    marginBottom: 6,
  },
  qualityRow: {
    flexDirection: 'row',
    gap: 6,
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
    flexShrink: 1,
  },
  teamPickerContent: {
    paddingBottom: 4,
  },
  conferenceGroup: {
    marginBottom: 4,
  },
  conferenceLabel: {
    color: t.goldLight,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 4,
    marginBottom: 6,
  },
  teamGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  teamCard: {
    flexBasis: '45%',
    flexGrow: 1,
    maxWidth: '48.5%',
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  teamCardActive: {
    borderColor: t.accentBorder,
    backgroundColor: t.accentSoft,
  },
  teamCardText: {
    flex: 1,
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
  },
  teamCardTextActive: {
    color: t.accentText,
  },
});
