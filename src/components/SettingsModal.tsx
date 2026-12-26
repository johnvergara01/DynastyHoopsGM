import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ONBOARDING_LINES } from '../app/OnboardingModal';
import { hapticSelection } from '../app/haptics';
import type { LeagueSnapshot } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';
import { Text } from './AppText';
import { BackupRestoreModal } from './BackupRestoreModal';
import { HowToPlayModal } from './HowToPlayModal';
import { TeamLogo } from './TeamLogo';
import { Button, Chip, Icon, type IconName, ModalShell, SectionLabel } from './ui';

interface SettingsModalProps {
  visible: boolean;
  onClose: () => void;
  snapshot: LeagueSnapshot;
  /** True once a league exists (rosters dealt). False on a fresh shell. */
  hasLeague: boolean;
  isCloudConfigured: boolean;
  cloudOffline: boolean;
  isSyncing: boolean;
  onSyncServer: () => void;
  onJoinCloudLeague: (leagueId: string) => void;
  onNewLeague: () => void;
  onSelectUserTeam?: (teamId: string) => void;
  /** This device's multiplayer GM id (claims teams in shared leagues) */
  playerId?: string | null;
  /** Auto-stop long sims on trade offers, deadline, playoffs or injuries */
  stopOnEvents?: boolean;
  onToggleStopOnEvents?: (value: boolean) => void;
  /** Closes settings and replays the Hub walkthrough. */
  onReplayHubTour?: () => void;
  /** Applies a validated backup snapshot to the app. */
  onRestoreSnapshot?: (snapshot: LeagueSnapshot) => void;
}

type Panel = 'settings' | 'help' | 'intro' | 'teams';

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** Formats an ISO sync time in local time, or null when it is missing/bad. */
function formatSyncTime(value: string | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  let hours = date.getHours();
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${MONTH_NAMES[date.getMonth()]} ${date.getDate()}, ${hours}:${minutes} ${suffix}`;
}

/** Shared settings hub, opened from the main menu, the Hub card and the offseason card. */
export function SettingsModal({
  visible,
  onClose,
  snapshot,
  hasLeague,
  isCloudConfigured,
  cloudOffline,
  isSyncing,
  onSyncServer,
  onJoinCloudLeague,
  onNewLeague,
  onSelectUserTeam,
  playerId,
  stopOnEvents = true,
  onToggleStopOnEvents,
  onReplayHubTour,
  onRestoreSnapshot,
}: SettingsModalProps) {
  const {
    theme,
    mode,
    setMode,
    highContrast,
    largeText,
    haptics,
    colorBlind,
    setHighContrast,
    setLargeText,
    setHaptics,
    setColorBlind,
  } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [panel, setPanel] = useState<Panel>('settings');
  const [backupOpen, setBackupOpen] = useState(false);
  const [leagueIdInput, setLeagueIdInput] = useState('');
  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  // Franchise picker lists teams alphabetically by city name (like Roster and Trade).
  const sortedTeams = useMemo(
    () =>
      [...snapshot.teams].sort(
        (a, b) =>
          a.city.toLowerCase().localeCompare(b.city.toLowerCase()) ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      ),
    [snapshot.teams]
  );

  const handleSettingsClose = () => {
    setPanel('settings');
    setBackupOpen(false);
    onClose();
  };

  const requestNewLeague = () => {
    if (!hasLeague) {
      handleSettingsClose();
      onNewLeague();
      return;
    }
    Alert.alert(
      'Start New League',
      'This erases your current league, season history, and saved box scores on this device. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start New League',
          style: 'destructive',
          onPress: () => {
            handleSettingsClose();
            onNewLeague();
          },
        },
      ]
    );
  };

  const syncStatus = isSyncing
    ? 'Syncing with server...'
    : cloudOffline
      ? 'Offline — progress saved on this device'
      : isCloudConfigured
        ? 'Cloud + local save'
        : 'Local save only';

  const syncedTime = formatSyncTime(snapshot.lastSyncedAt);
  const syncTimeLine = isCloudConfigured
    ? syncedTime
      ? `Last synced: ${syncedTime}`
      : 'Last synced: Not synced yet'
    : syncedTime
      ? `Last saved: ${syncedTime} (this device)`
      : 'Last saved: Not saved yet (this device)';
  const showOfflineNote = isCloudConfigured && cloudOffline;

  const trimmedLeagueId = leagueIdInput.trim();

  const sectionHead = (icon: IconName, label: string, first = false) => (
    <View style={[styles.sectionHeader, !first && styles.sectionHeaderSpaced]}>
      <Icon name={icon} size={14} color={theme.goldLight} />
      <SectionLabel style={styles.sectionLabel}>{label}</SectionLabel>
    </View>
  );

  return (
    <>
      <ModalShell
        visible={visible && panel === 'settings'}
        title="Settings"
        onClose={handleSettingsClose}
        closeLabel="Close settings"
        animationType="fade"
        cardStyle={styles.modalGap}
      >
        <ScrollView
          style={styles.settingsScroll}
          keyboardShouldPersistTaps="handled"
        >
          {sectionHead('sun', 'APPEARANCE', true)}
          <View style={styles.appearanceRow}>
            {(['dark', 'light'] as const).map((m) => (
              <Chip
                key={m}
                label={m === 'dark' ? 'Dark' : 'Light'}
                active={mode === m}
                icon={m === 'dark' ? 'moon' : 'sun'}
                onPress={() => {
                  hapticSelection();
                  setMode(m);
                }}
                accessibilityLabel={`${m === 'dark' ? 'Dark' : 'Light'} appearance`}
                style={styles.appearanceChip}
              />
            ))}
          </View>

          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>High contrast</Text>
            <View style={styles.toggleGroup}>
              {[false, true].map((v) => (
                <Chip
                  key={String(v)}
                  label={v ? 'On' : 'Off'}
                  active={highContrast === v}
                  onPress={() => {
                    hapticSelection();
                    setHighContrast(v);
                  }}
                  accessibilityLabel={`High contrast ${v ? 'on' : 'off'}`}
                  style={styles.toggleChip}
                />
              ))}
            </View>
          </View>
          <Text style={styles.hint}>Stronger text and border colors.</Text>

          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Large text</Text>
            <View style={styles.toggleGroup}>
              {[false, true].map((v) => (
                <Chip
                  key={String(v)}
                  label={v ? 'On' : 'Off'}
                  active={largeText === v}
                  onPress={() => {
                    hapticSelection();
                    setLargeText(v);
                  }}
                  accessibilityLabel={`Large text ${v ? 'on' : 'off'}`}
                  style={styles.toggleChip}
                />
              ))}
            </View>
          </View>
          <Text style={styles.hint}>Scales in-game text to 115%.</Text>

          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Color-blind friendly labels</Text>
            <View style={styles.toggleGroup}>
              {[false, true].map((v) => (
                <Chip
                  key={String(v)}
                  label={v ? 'On' : 'Off'}
                  active={colorBlind === v}
                  onPress={() => {
                    hapticSelection();
                    setColorBlind(v);
                  }}
                  accessibilityLabel={`Color-blind friendly labels ${v ? 'on' : 'off'}`}
                  style={styles.toggleChip}
                />
              ))}
            </View>
          </View>
          <Text style={styles.hint}>
            Adds text labels and borders to win/loss and goal results.
          </Text>

          {onToggleStopOnEvents && (
            <>
              {sectionHead('bolt', 'SIMULATION')}
              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>Auto-stop long sims</Text>
                <View style={styles.toggleGroup}>
                  {[false, true].map((v) => (
                    <Chip
                      key={String(v)}
                      label={v ? 'On' : 'Off'}
                      active={stopOnEvents === v}
                      onPress={() => {
                        hapticSelection();
                        onToggleStopOnEvents(v);
                      }}
                      accessibilityLabel={`Auto-stop long sims ${v ? 'on' : 'off'}`}
                      style={styles.toggleChip}
                    />
                  ))}
                </View>
              </View>
              <Text style={styles.hint}>
                Stops long sims on trade offers, trade deadline, playoffs or
                season-ending injuries.
              </Text>
            </>
          )}

          {sectionHead('star', 'FEEDBACK')}
          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Haptics</Text>
            <View style={styles.toggleGroup}>
              {[false, true].map((v) => (
                <Chip
                  key={String(v)}
                  label={v ? 'On' : 'Off'}
                  active={haptics === v}
                  onPress={() => {
                    setHaptics(v);
                    if (v) hapticSelection();
                  }}
                  accessibilityLabel={`Haptics ${v ? 'on' : 'off'}`}
                  style={styles.toggleChip}
                />
              ))}
            </View>
          </View>
          <Text style={styles.hint}>
            Short vibration on tab changes and finished sims. Sound effects
            are not in the game yet.
          </Text>

          {sectionHead('help', 'HELP')}
          {onReplayHubTour && (
            <Button
              label="REPLAY HUB TOUR & TIPS"
              variant="secondary"
              disabled={!hasLeague}
              onPress={() => {
                hapticSelection();
                onReplayHubTour();
              }}
              accessibilityLabel="Replay Hub tour and tips"
              style={styles.blockBtn}
              textStyle={styles.actionBtnText}
            />
          )}
          <View style={styles.actionRow}>
            <Button
              label="How to Play"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                setPanel('help');
              }}
              accessibilityLabel="How to Play"
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
            />
            <Button
              label="Intro Tips"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                setPanel('intro');
              }}
              accessibilityLabel="Replay intro tips"
              style={styles.actionBtn}
              textStyle={styles.actionBtnText}
            />
          </View>

          {sectionHead('league', 'FRANCHISE')}
          {userTeam && (
            <Text style={styles.syncStatus}>
              {userTeam.city} {userTeam.name}
              {playerId ? ` — GM ${playerId.slice(0, 12)}` : ''}
            </Text>
          )}
          {onSelectUserTeam && snapshot.teams.length > 0 && (
            <Button
              label="CHANGE TEAM"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                setPanel('teams');
              }}
              accessibilityLabel="Change team"
              style={styles.blockBtn}
              textStyle={styles.actionBtnText}
            />
          )}

          {sectionHead('info', 'LEAGUE & CLOUD')}
          <Text style={styles.syncStatus}>Sync status: {syncStatus}</Text>
          <Text style={styles.syncTime}>{syncTimeLine}</Text>
          {showOfflineNote && (
            <View
              style={[styles.infoNote, styles.offlineNote]}
              accessible
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              accessibilityLabel="Offline. Changes are saved on this device. Reconnect and tap Sync Server to try again."
            >
              <Icon name="alert" size={14} color={theme.warning} />
              <Text style={styles.infoNoteText}>
                Offline. Changes are saved on this device. Reconnect and tap Sync Server to try
                again.
              </Text>
            </View>
          )}
          {!isCloudConfigured && (
            <View
              style={[styles.infoNote, styles.localNote]}
              accessible
              accessibilityLabel="Cloud sync is not set up in this build. Your league is saved on this device only."
            >
              <Icon name="info" size={14} color={theme.textMuted} />
              <Text style={styles.infoNoteText}>
                Cloud sync is not set up in this build. Your league is saved on this device only.
              </Text>
            </View>
          )}
          <Button
            label={isSyncing ? 'SYNCING...' : 'SYNC SERVER'}
            variant="secondary"
            disabled={!hasLeague || isSyncing}
            onPress={() => {
              hapticSelection();
              handleSettingsClose();
              onSyncServer();
            }}
            accessibilityLabel="Sync server"
            style={styles.blockBtn}
            textStyle={styles.actionBtnText}
          />
          <Button
            label="BACKUP & RESTORE"
            variant="secondary"
            disabled={!hasLeague}
            onPress={() => {
              hapticSelection();
              setBackupOpen(true);
            }}
            accessibilityLabel="Backup and restore league"
            style={styles.blockBtn}
            textStyle={styles.actionBtnText}
          />
          <Text style={styles.hint}>
            Export or restore a league save on this device.
          </Text>
          <Text style={styles.hint}>
            Join a multiplayer league with its League ID.
          </Text>
          <View style={styles.joinRow}>
            <TextInput
              style={styles.input}
              value={leagueIdInput}
              onChangeText={setLeagueIdInput}
              placeholder="league-id"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Button
              label="Pull"
              variant="primary"
              onPress={() => {
                if (!trimmedLeagueId) return;
                handleSettingsClose();
                onJoinCloudLeague(trimmedLeagueId);
              }}
              disabled={!trimmedLeagueId}
              accessibilityLabel="Pull league"
              style={styles.joinBtn}
              textStyle={styles.joinBtnText}
            />
          </View>
          <Button
            label="START NEW LEAGUE"
            variant="secondary"
            onPress={requestNewLeague}
            accessibilityLabel="Start new league"
            style={styles.dangerBtn}
            textStyle={styles.dangerBtnText}
          />
          <Text style={styles.hint}>
            Starting a new league erases this device&apos;s saved league.
          </Text>
        </ScrollView>
      </ModalShell>

      <BackupRestoreModal
        visible={visible && backupOpen}
        onClose={() => setBackupOpen(false)}
        snapshot={snapshot}
        onRestore={onRestoreSnapshot}
      />

      {panel === 'help' && (
        <HowToPlayModal
          visible={visible && panel === 'help'}
          onClose={() => setPanel('settings')}
          theme={theme}
        />
      )}

      {panel === 'intro' && (
        <ModalShell
          visible={visible && panel === 'intro'}
          title="Intro Tips"
          onClose={() => setPanel('settings')}
          closeLabel="Close intro tips"
          animationType="fade"
          cardStyle={styles.modalGap}
        >
          <ScrollView style={styles.settingsScroll}>
            {ONBOARDING_LINES.map((line, i) => (
              <Text key={i} style={styles.tipLine}>
                • {line}
              </Text>
            ))}
          </ScrollView>
        </ModalShell>
      )}

      {panel === 'teams' && (
        <ModalShell
          visible={visible && panel === 'teams'}
          title="Select Your Franchise"
          onClose={() => setPanel('settings')}
          closeLabel="Close team selection"
          animationType="slide"
          variant="sheet"
          cardStyle={styles.modalGap}
        >
          <Text style={styles.hint}>
            Other GMs pull your league ID, then claim an unclaimed team. Each
            device manages its own franchise.
          </Text>
          <ScrollView style={styles.teamList}>
            {sortedTeams.map((t) => {
              const selected = t.id === userTeam?.id;
              const claimedByOther =
                Boolean(t.ownerUserId) && t.ownerUserId !== playerId;
              return (
                <TouchableOpacity
                  key={t.id}
                  activeOpacity={0.7}
                  style={[styles.teamOption, selected && styles.teamOptionSelected]}
                  onPress={() => {
                    hapticSelection();
                    onSelectUserTeam?.(t.id);
                    handleSettingsClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${t.city} ${t.name}`}
                  accessibilityState={{ selected }}
                >
                  <TeamLogo logo={t.logo} size={28} />
                  <Text style={styles.teamOptionText} numberOfLines={1}>
                    {t.city} {t.name} ({t.wins}-{t.losses})
                  </Text>
                  {claimedByOther && <Text style={styles.claimedTag}>OTHER GM</Text>}
                  {selected && <Text style={styles.activeTag}>YOU</Text>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </ModalShell>
      )}
    </>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  modalGap: { gap: 0 },
  settingsScroll: { flexShrink: 1 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  sectionHeaderSpaced: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
  },
  sectionLabel: {
    flexShrink: 1,
  },
  appearanceRow: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    padding: 3,
  },
  appearanceChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 8,
    paddingHorizontal: 10,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  toggleLabel: { ...TYPE.body, color: t.text },
  toggleGroup: {
    flexDirection: 'row',
    gap: 3,
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    padding: 3,
  },
  toggleChip: {
    minHeight: 32,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  hint: {
    ...TYPE.small,
    fontWeight: '600',
    color: t.textMuted,
    lineHeight: 15,
    marginTop: 4,
  },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  actionBtnText: { fontSize: 13, fontWeight: '800', color: t.textBody },
  blockBtn: {
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginTop: 4,
  },
  syncStatus: { ...TYPE.meta, color: t.textBody, marginBottom: 4 },
  syncTime: { ...TYPE.meta, color: t.textMuted, lineHeight: 17, marginBottom: 8 },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  offlineNote: { borderColor: t.warning, backgroundColor: t.warningSoft },
  localNote: { borderColor: t.border, backgroundColor: t.inset },
  infoNoteText: { ...TYPE.meta, color: t.textBody, flex: 1, lineHeight: 17 },
  joinRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  input: {
    flex: 1,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: t.text,
    fontSize: 13,
  },
  joinBtn: {
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
  },
  joinBtnText: { fontSize: 13, fontWeight: '800' },
  dangerBtn: {
    marginTop: 12,
    minHeight: 42,
    paddingVertical: 10,
    borderRadius: 8,
    borderColor: t.danger,
  },
  dangerBtnText: { color: t.danger, fontSize: 13, fontWeight: '800' },
  tipLine: { color: t.textBody, fontSize: 13, lineHeight: 18, marginTop: 6 },
  teamOptionText: { ...TYPE.body, color: t.text, flex: 1 },
  teamList: { flexShrink: 1, maxHeight: 400 },
  teamOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  teamOptionSelected: { backgroundColor: t.accentSoft },
  activeTag: { color: t.success, fontSize: 12, fontWeight: '800' },
  claimedTag: { color: t.danger, fontSize: 11, fontWeight: '800' },
});
