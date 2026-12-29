import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import { Button, Chip, Icon, ModalShell } from '../components/ui';
import type { Team } from '../engine/types';
import { TYPE } from '../theme';
import type { Theme } from '../theme';
import { MODE_COPY } from './helpCopy';
import { hapticSelection, hapticSuccess } from './haptics';

export type TeamQuality = 'random' | 'contender' | 'average' | 'rebuilding';

const CONFERENCES = [
  ['East', 'EASTERN CONFERENCE'],
  ['West', 'WESTERN CONFERENCE'],
] as const;

interface OnboardingModalProps {
  visible: boolean;
  teams: Team[];
  userTeamId: string;
  teamQuality: TeamQuality;
  /** Multiplayer leagues deal every franchise at random — no quality pick. */
  multiplayer?: boolean;
  /** This device's GM id; teams owned by another GM show as OTHER GM. */
  playerId?: string | null;
  /** True once a team is picked (rosters dealt). Start is locked until then. */
  picked?: boolean;
  onSelectQuality: (quality: TeamQuality) => void;
  onPickTeam: (teamId: string) => void;
  onDismiss: () => void;
  /** Cancel, backdrop and Android back: return to the menu without dealing a team. */
  onCancel?: () => void;
  theme: Theme;
}

/** First-run franchise picker (team quality + franchise choice). */
export function OnboardingModal({
  visible,
  teams,
  userTeamId,
  teamQuality,
  multiplayer = false,
  playerId,
  picked = true,
  onSelectQuality,
  onPickTeam,
  onDismiss,
  onCancel,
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
      onClose={onCancel ?? onDismiss}
      closeLabel="Close team selection"
      animationType="fade"
      maxHeight="94%"
      showClose={false}
    >
      <Text style={styles.onboardingSub}>
        {multiplayer
          ? MODE_COPY.teamPickerShared
          : `${MODE_COPY.teamPickerLocal} Pick a team quality first; you can change teams later in Settings.`}
      </Text>
      <View style={styles.brandRule} />
      {!multiplayer && (
        <>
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
          <Text style={styles.qualityHint}>
            Team quality sets how strong your starting roster is.
          </Text>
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
                  const selected = picked && t.id === userTeamId;
                  const claimedByOther =
                    multiplayer && Boolean(playerId) && Boolean(t.ownerUserId) && t.ownerUserId !== playerId;
                  return (
                    <Pressable
                      key={t.id}
                      disabled={claimedByOther}
                      style={({ pressed }) => [
                        styles.teamCard,
                        selected && styles.teamCardActive,
                        claimedByOther && styles.teamCardClaimed,
                        pressed && !claimedByOther && styles.pressed,
                      ]}
                      onPress={() => {
                        if (claimedByOther) return;
                        hapticSelection();
                        onPickTeam(t.id);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${t.city} ${t.name}${
                        claimedByOther ? ', managed by another GM' : ''
                      }`}
                      accessibilityState={{ selected, disabled: claimedByOther }}
                    >
                      <TeamLogo logo={t.logo} size={28} />
                      <View style={styles.teamCardTextCol}>
                        <Text
                          style={[
                            styles.teamCardText,
                            selected && styles.teamCardTextActive,
                          ]}
                          numberOfLines={2}
                        >
                          {t.city} {t.name}
                        </Text>
                        {claimedByOther && (
                          <Text style={styles.claimedTag}>OTHER GM</Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>
      <Text style={styles.helpHint}>
        Open How to Play on the main menu or in Settings anytime for the full guide.
      </Text>
      <View style={styles.footerRow}>
        {onCancel && (
          <Button
            label="Cancel"
            variant="secondary"
            onPress={onCancel}
            accessibilityLabel="Cancel team selection"
            style={[styles.onboardingBtn, styles.footerBtn]}
            textStyle={styles.onboardingBtnText}
          />
        )}
        <Button
          label={picked ? 'Start Managing' : 'Pick a Team to Start'}
          onPress={onDismiss}
          disabled={!picked}
          accessibilityLabel={picked ? 'Start Managing' : 'Pick a Team to Start'}
          style={[styles.onboardingBtn, styles.footerBtn]}
          textStyle={styles.onboardingBtnText}
        />
      </View>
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
  footerRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'stretch',
  },
  footerBtn: {
    flex: 1,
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
  qualityHint: {
    color: t.textMuted,
    ...TYPE.small,
    lineHeight: 15,
    marginTop: 6,
  },
  helpHint: {
    color: t.textMuted,
    ...TYPE.small,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 2,
  },
  teamPicker: {
    flexShrink: 1,
    maxHeight: 420,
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
  teamCardClaimed: {
    opacity: 0.55,
    backgroundColor: t.inset,
    borderColor: t.border,
  },
  teamCardTextCol: {
    flex: 1,
    gap: 1,
  },
  teamCardText: {
    flexShrink: 1,
    color: t.textBody,
    ...TYPE.meta,
    fontWeight: '700',
    lineHeight: 15,
  },
  teamCardTextActive: {
    color: t.accentText,
  },
  claimedTag: {
    color: t.danger,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  pressed: { opacity: 0.7 },
});
