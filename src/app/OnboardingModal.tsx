import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import { Button, Chip, Icon, ModalShell } from '../components/ui';
import type { Team } from '../engine/types';
import { TYPE } from '../theme';
import type { Theme } from '../theme';
import { hapticSelection, hapticSuccess } from './haptics';

export type TeamQuality = 'random' | 'contender' | 'average' | 'rebuilding';

export const ONBOARDING_LINES = [
  'Hub — sim game days with Sim Day, or open More sims for 7 days, 30 days or the rest of the season.',
  'Roster — set rotation minutes and starters (Edit Lineup), set a style that fits your roster, star trade targets on your Watchlist.',
  'Trade — deals close at the deadline (~75% through the season). Salaries must match within 125% + $100K.',
  'League — standings, schedule, playoff bracket, news (watch for CPU trade offers), history and the Hall of Fame.',
  'Offseason — re-sign expiring contracts, survive the draft lottery, and work the free-agent market.',
  'Open Settings → How to Play anytime for the full guide.',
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
  draftTimerMinutes?: number;
  onSelectDraftTimer?: (minutes: number) => void;
  inactivitySeasons?: number;
  onSelectInactivity?: (seasons: number) => void;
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
  draftTimerMinutes,
  onSelectDraftTimer,
  inactivitySeasons,
  onSelectInactivity,
  onSelectQuality,
  onPickTeam,
  onDismiss,
  theme,
}: OnboardingModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <ModalShell
      visible={visible}
      title={
        <View style={styles.heroRow}>
          <View style={styles.heroBadge}>
            <Icon name="league" size={24} color={theme.goldLight} />
          </View>
          <DisplayText style={styles.onboardingTitle}>Welcome to Dynasty Hoops GM</DisplayText>
        </View>
      }
      onClose={onDismiss}
      closeLabel="Close team selection"
      animationType="fade"
      maxHeight="94%"
      showClose={false}
    >
      <Text style={styles.onboardingSub}>
        Pick a team quality, then choose your franchise.
      </Text>
      <View style={styles.brandRule} />
      <Text style={[styles.pickerLabel, styles.qualityHeader]}>TEAM QUALITY</Text>
      <View style={styles.qualityRow}>
        {(
          [
            ['random', 'Random'],
            ['contender', 'Contender'],
            ['average', 'Average'],
            ['rebuilding', 'Rebuilding'],
          ] as const
        ).map(([value, label]) => (
          <Chip
            key={value}
            label={label}
            active={teamQuality === value}
            onPress={() => {
              hapticSuccess();
              onSelectQuality(value);
            }}
            accessibilityLabel={`${label} team quality`}
            style={styles.qualityChip}
            textStyle={styles.qualityChipText}
          />
        ))}
      </View>
      {onSelectDraftTimer && (
        <>
          <Text style={styles.pickerLabel}>DRAFT PICK TIMER</Text>
          <Text style={styles.onboardingSub}>Time each GM has to make a live draft pick.</Text>
          <View style={styles.qualityRow}>
            {[1, 3, 5, 10, 15].map((minutes) => (
              <Chip
                key={minutes}
                label={`${minutes} min`}
                active={(draftTimerMinutes ?? 5) === minutes}
                accessibilityLabel={`${minutes} minute draft timer`}
                style={styles.qualityChip}
                textStyle={styles.qualityChipText}
                onPress={() => {
                  hapticSelection();
                  onSelectDraftTimer(minutes);
                }}
              />
            ))}
          </View>
        </>
      )}
      {onSelectInactivity && (
        <>
          <Text style={styles.pickerLabel}>CPU AUTO-PILOT AFTER</Text>
          <View style={styles.qualityRow}>
            {[1, 2, 3].map((seasons) => (
              <Chip key={seasons} label={`${seasons} ${seasons === 1 ? 'season' : 'seasons'}`}
                active={(inactivitySeasons ?? 1) === seasons}
                onPress={() => onSelectInactivity(seasons)} style={styles.qualityChip} />
            ))}
          </View>
          <Text style={styles.onboardingSub}>The CPU manages inactive teams until their GM returns.</Text>
        </>
      )}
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
                      style={({ pressed }) => [
                        styles.teamCard,
                        selected && styles.teamCardActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => {
                        hapticSelection();
                        onPickTeam(t.id);
                      }}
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
      <Button
        label="Start Managing"
        onPress={onDismiss}
        style={styles.onboardingBtn}
        textStyle={styles.onboardingBtnText}
      />
    </ModalShell>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  heroBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.warningSoft,
    borderWidth: 1,
    borderColor: t.goldLight,
  },
  onboardingTitle: {
    flex: 1,
    color: t.text,
    fontSize: 25,
    lineHeight: 28,
    letterSpacing: 0.8,
  },
  brandRule: {
    alignSelf: 'flex-start',
    width: 44,
    height: 3,
    borderRadius: 2,
    backgroundColor: t.brand,
    marginTop: -2,
    marginBottom: 8,
  },
  onboardingSub: {
    color: t.textMuted,
    ...TYPE.meta,
    marginTop: -6,
    marginBottom: 4,
  },
  onboardingBtn: {
    marginTop: 6,
  },
  onboardingBtnText: {
    fontWeight: '900',
  },
  pickerLabel: {
    color: t.brand,
    ...TYPE.small,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginTop: 8,
    marginBottom: 6,
  },
  qualityHeader: {
    marginTop: 6,
  },
  qualityRow: {
    flexDirection: 'row',
    gap: 6,
  },
  qualityChip: {
    flex: 1,
    paddingHorizontal: 4,
    borderRadius: 8,
  },
  qualityChipText: {
    fontSize: 11,
    letterSpacing: 0.4,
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
    ...TYPE.small,
    fontSize: 11,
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
    ...TYPE.meta,
    fontWeight: '700',
    lineHeight: 15,
  },
  teamCardTextActive: {
    color: t.accentText,
  },
  pressed: { opacity: 0.7 },
});
