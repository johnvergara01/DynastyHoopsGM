import React, { useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { isLeagueCommissioner } from '../engine/clockControl';
import type { LeagueSnapshot } from '../engine/types';
import { normalizeStarterDone, type StarterChecklistId } from '../app/checklistState';
import { TYPE, useTheme, type Theme } from '../theme';
import { Text } from './AppText';
import { Button, Icon, SectionLabel } from './ui';

interface HubChecklistsProps {
  snapshot: LeagueSnapshot;
  showStarter: boolean;
  showMultiplayer: boolean;
  /** This device's GM id; team claims must match it to count as yours. */
  playerId?: string | null;
  starterDone?: string[];
  onStarterStep?: (id: StarterChecklistId) => void;
  onDismissStarter?: () => void;
  onDismissMultiplayer?: () => void;
  onOpenRoster?: () => void;
  onOpenLeague?: () => void;
  onOpenSettings?: () => void;
  onSyncServerTime?: () => void;
  isSyncing?: boolean;
  /** Countdown label for the next server-clock tick, when the clock is running. */
  nextSimLabel?: string;
}

interface ChecklistStep {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  actionLabel?: string;
  onPress?: () => void;
  disabled?: boolean;
}

/** First-week getting-started card and Multiplayer league-start card on the Hub. */
export function HubChecklists({
  snapshot,
  showStarter,
  showMultiplayer,
  playerId,
  starterDone = [],
  onStarterStep,
  onDismissStarter,
  onDismissMultiplayer,
  onOpenRoster,
  onOpenLeague,
  onOpenSettings,
  onSyncServerTime,
  isSyncing = false,
  nextSimLabel,
}: HubChecklistsProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  if (!showStarter && !showMultiplayer) return null;

  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  const gmId = playerId ?? null;
  const isCommissioner = gmId ? isLeagueCommissioner(snapshot, gmId) : false;
  const claimed = Boolean(gmId && userTeam?.ownerUserId && userTeam.ownerUserId === gmId);
  const claimedByOther = Boolean(
    gmId && userTeam?.ownerUserId && userTeam.ownerUserId !== gmId
  );
  // Alerts count only for the GM who owns the team (a released claim clears the token too).
  const alertsOn = claimed && Boolean(userTeam?.draftPushToken);
  const clockOn = Boolean(snapshot.league.serverManagedClock);
  const intervalHours = snapshot.league.simIntervalHours ?? 8;

  const multiplayerSteps: ChecklistStep[] = [
    {
      id: 'claim',
      title: 'Claim your franchise',
      detail: claimed
        ? `You manage ${userTeam?.city ?? ''} ${userTeam?.name ?? ''}.`.trim()
        : claimedByOther
          ? 'This team belongs to another GM. Open Settings → Franchise → Change team and pick an open team.'
          : 'Open Settings → Franchise → Change team and pick an open team.',
      done: claimed,
      actionLabel: claimed ? undefined : 'Open Settings',
      onPress: onOpenSettings,
    },
    {
      id: 'alerts',
      title: 'Turn on League Alerts',
      detail: alertsOn
        ? 'League Alerts are on for your team.'
        : 'Get push notices for draft picks, trade offers and the deadline.',
      done: alertsOn,
      actionLabel: alertsOn ? undefined : 'Open Settings',
      onPress: onOpenSettings,
    },
    {
      id: 'clock',
      title: 'Know the server clock',
      detail: clockOn
        ? `Game days tick every ${intervalHours}h; offseason steps tick hourly.${
            nextSimLabel ? ` Next sim: ${nextSimLabel}.` : ''
          }`
        : 'The clock starts after the league syncs. Tap Sync to refresh.',
      done: clockOn,
      actionLabel: clockOn ? undefined : isSyncing ? 'Syncing…' : 'Sync',
      onPress: onSyncServerTime,
      disabled: isSyncing,
    },
  ];
  const multiplayerDone = multiplayerSteps.filter((step) => step.done).length;

  const doneIds = normalizeStarterDone(starterDone);
  const starterSteps: ChecklistStep[] = [
    {
      id: 'lineup',
      title: 'Set your lineup',
      detail: 'Choose starters and minutes in Roster → Edit Lineup.',
      done: doneIds.includes('lineup'),
      actionLabel: doneIds.includes('lineup') ? undefined : 'Open Roster',
      onPress: onOpenRoster,
    },
    {
      id: 'goals',
      title: 'Check your season goals',
      detail: 'Your goals are listed below on the Hub.',
      done: doneIds.includes('goals'),
      actionLabel: doneIds.includes('goals') ? undefined : 'Got it',
      onPress: () => onStarterStep?.('goals'),
    },
    {
      id: 'player',
      title: 'Open a player card',
      detail: 'Tap a player in Roster or Draft for ratings and actions.',
      done: doneIds.includes('player'),
      actionLabel: doneIds.includes('player') ? undefined : 'Open Roster',
      onPress: onOpenRoster,
    },
    {
      id: 'league',
      title: 'Explore the League tab',
      detail: 'News, Draft, Standings, Playoffs, Schedule and Achievements.',
      done: doneIds.includes('league'),
      actionLabel: doneIds.includes('league') ? undefined : 'Open League',
      onPress: () => {
        onOpenLeague?.();
        onStarterStep?.('league');
      },
    },
  ];
  const starterCompleted = starterSteps.filter((step) => step.done).length;

  const renderStep = (step: ChecklistStep) => (
    <View key={step.id} style={styles.stepRow}>
      <View style={[styles.checkBox, step.done && styles.checkBoxDone]}>
        {step.done && <Icon name="check" size={11} color={theme.bgDeep} />}
      </View>
      <View style={styles.stepTextCol}>
        <Text style={[styles.stepTitle, step.done && styles.stepTitleDone]}>
          {step.title}
        </Text>
        <Text style={styles.stepDetail}>{step.detail}</Text>
      </View>
      {step.actionLabel && step.onPress && (
        <Button
          label={step.actionLabel}
          variant="secondary"
          disabled={step.disabled}
          loading={isSyncing && step.id === 'clock'}
          onPress={step.onPress}
          accessibilityLabel={`${step.actionLabel}: ${step.title}`}
          style={styles.stepBtn}
          textStyle={styles.stepBtnText}
        />
      )}
    </View>
  );

  return (
    <>
      {showMultiplayer && userTeam && (
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerTextCol}>
              <SectionLabel>MULTIPLAYER START</SectionLabel>
              <Text style={styles.progress}>
                {multiplayerDone} of {multiplayerSteps.length} done
              </Text>
            </View>
            <TouchableOpacity
              onPress={onDismissMultiplayer}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Hide multiplayer checklist"
              hitSlop={8}
            >
              <Text style={styles.hideBtn}>Hide</Text>
            </TouchableOpacity>
          </View>
          {multiplayerSteps.map(renderStep)}
          <View style={styles.noteBox}>
            <Icon name="info" size={13} color={theme.textMuted} />
            <View style={styles.noteTextCol}>
              <Text style={styles.noteText}>
                {isCommissioner
                  ? 'You are the commissioner. You control the league clock, draft timer and CPU auto-pilot in Settings → League & Cloud.'
                  : 'The commissioner controls the league clock in Settings → League & Cloud. You can tap Sync on the Today card at any time.'}
              </Text>
              {isCommissioner && onOpenSettings && (
                <TouchableOpacity
                  onPress={onOpenSettings}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel="Open clock settings"
                  hitSlop={8}
                >
                  <Text style={styles.linkBtn}>Clock settings</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      )}

      {showStarter && (
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerTextCol}>
              <SectionLabel>GETTING STARTED</SectionLabel>
              <Text style={styles.progress}>
                {starterCompleted} of {starterSteps.length} done
              </Text>
            </View>
            <TouchableOpacity
              onPress={onDismissStarter}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Hide getting started checklist"
              hitSlop={8}
            >
              <Text style={styles.hideBtn}>Hide</Text>
            </TouchableOpacity>
          </View>
          {starterSteps.map(renderStep)}
        </View>
      )}
    </>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    card: {
      backgroundColor: t.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.border,
      padding: 14,
      gap: 10,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    headerTextCol: { flex: 1, gap: 2 },
    progress: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '700',
    },
    hideBtn: {
      color: t.accentText,
      fontSize: 12,
      fontWeight: '800',
    },
    stepRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 9,
    },
    checkBox: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 1.5,
      borderColor: t.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkBoxDone: {
      backgroundColor: t.success,
      borderColor: t.success,
    },
    stepTextCol: { flex: 1, gap: 1 },
    stepTitle: {
      color: t.text,
      ...TYPE.meta,
      fontWeight: '800',
    },
    stepTitleDone: {
      color: t.textMuted,
      textDecorationLine: 'line-through',
    },
    stepDetail: {
      color: t.textMuted,
      fontSize: 11,
      lineHeight: 15,
    },
    stepBtn: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      minHeight: 0,
      borderRadius: 8,
    },
    stepBtnText: {
      fontSize: 11,
      fontWeight: '800',
    },
    noteBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 7,
      backgroundColor: t.inset,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noteTextCol: { flex: 1, gap: 4 },
    noteText: {
      color: t.textMuted,
      fontSize: 11,
      lineHeight: 15,
    },
    linkBtn: {
      color: t.accentText,
      fontSize: 11,
      fontWeight: '800',
    },
  });
