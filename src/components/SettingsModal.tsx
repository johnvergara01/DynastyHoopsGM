import React, { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ONBOARDING_LINES } from '../app/OnboardingModal';
import { hapticSelection } from '../app/haptics';
import { extractLeagueId } from '../utils/leagueId';
import type { LeagueClockCommand, LeagueSnapshot } from '../engine/types';
import { tradeDeadlineDay } from '../engine/schedule';
import { Theme, TYPE, useTheme } from '../theme';
import { Text } from './AppText';
import { DraftPushSetup } from './DraftPushSetup';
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
  /** Increment to open the franchise picker (e.g. right after joining a league). */
  teamPickerSignal?: number;
  /** This device's multiplayer GM id (claims teams in shared leagues) */
  playerId?: string | null;
  /** Registers (token) or clears (null) this franchise's league alerts push token. */
  onDraftPushToken?: (token: string | null) => void;
  /** Queues a commissioner clock command for the shared league clock. */
  onClockCommand?: (action: LeagueClockCommand['action']) => void;
  /** Sets the live-draft pick timer (minutes) on the shared league. */
  onDraftTimerMinutes?: (minutes: number) => void;
  /** Sets how many idle seasons before a GM's team goes to CPU auto-pilot. */
  onInactivitySeasons?: (seasons: number) => void;
  /** Auto-stop long sims on trade offers, deadline, playoffs or injuries */
  stopOnEvents?: boolean;
  onToggleStopOnEvents?: (value: boolean) => void;
  /** Local mode: sim missed game days while away (always on for cloud leagues) */
  autoSimAway?: boolean;
  onToggleAutoSimAway?: (value: boolean) => void;
  /** Local leagues: hours between automatic sim days when Sim while away is on. */
  onSimIntervalHours?: (hours: number) => void;
  /** Closes settings and replays the Hub walkthrough. */
  onReplayHubTour?: () => void;
  /** Applies a validated backup snapshot to the app. */
  onRestoreSnapshot?: (snapshot: LeagueSnapshot) => void;
  /** Debug: sim 10 game days. */
  onDebugAdvanceDays?: () => void;
  /** Debug: sim until the offseason starts. */
  onDebugSkipToOffseason?: () => void;
  /** ISO time of the last local save request. */
  lastLocalSaveAt?: string | null;
  /** Recent debug log lines (newest first). */
  debugLog?: string[];
  /** Returns to the title screen (hidden when settings opens from the menu). */
  onBackToMainMenu?: () => void;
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
  teamPickerSignal,
  playerId,
  onDraftPushToken,
  onClockCommand,
  onDraftTimerMinutes,
  onInactivitySeasons,
  stopOnEvents = true,
  onToggleStopOnEvents,
  autoSimAway = false,
  onToggleAutoSimAway,
  onSimIntervalHours,
  onReplayHubTour,
  onRestoreSnapshot,
  onDebugAdvanceDays,
  onDebugSkipToOffseason,
  lastLocalSaveAt,
  debugLog = [],
  onBackToMainMenu,
}: SettingsModalProps) {
  const {
    theme,
    mode,
    setMode,
    highContrast,
    largeText,
    haptics,
    colorBlind,
    showValuations,
    showExactRatings,
    revealHiddenInfo,
    showTradeDetails,
    showIds,
    showSimDetails,
    showPlayerNumbers,
    showStorageInfo,
    debugActionLog,
    setHighContrast,
    setLargeText,
    setHaptics,
    setColorBlind,
    setShowValuations,
    setShowExactRatings,
    setRevealHiddenInfo,
    setShowTradeDetails,
    setShowIds,
    setShowSimDetails,
    setShowPlayerNumbers,
    setShowStorageInfo,
    setDebugActionLog,
  } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [panel, setPanel] = useState<Panel>('settings');
  const [backupOpen, setBackupOpen] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [leagueIdInput, setLeagueIdInput] = useState('');
  // Adjust-state-during-render: a new picker signal opens the franchise sheet.
  const [prevPickerSignal, setPrevPickerSignal] = useState(0);
  if ((teamPickerSignal ?? 0) !== prevPickerSignal) {
    setPrevPickerSignal(teamPickerSignal ?? 0);
    if (teamPickerSignal) setPanel('teams');
  }
  // No teams[0] fallback: an unmatched userTeamId should show nothing rather
  // than attribute another franchise's name/record to the GM.
  const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  // Exact trade deadline day for the intro tips (schedule is empty pre-deal).
  const deadlineDay = snapshot.schedule.length
    ? tradeDeadlineDay(snapshot.schedule)
    : undefined;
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

  // This league syncs to the cloud only when it isn't single-player
  // (`league.multiplayer === false`); joining other leagues stays available
  // whenever Supabase is configured.
  const leagueCloud = isCloudConfigured && snapshot.league.multiplayer !== false;

  const syncStatus = isSyncing
    ? 'Syncing with server...'
    : cloudOffline
      ? 'Offline — progress saved on this device'
      : leagueCloud
        ? 'Cloud + local save'
        : 'Local save only';

  const syncedTime = formatSyncTime(snapshot.lastSyncedAt);
  const syncTimeLine = leagueCloud
    ? syncedTime
      ? `Last synced: ${syncedTime}`
      : 'Last synced: Not synced yet'
    : syncedTime
      ? `Last saved: ${syncedTime} (this device)`
      : 'Last saved: Not saved yet (this device)';
  const showOfflineNote = leagueCloud && cloudOffline;

  const trimmedLeagueId = extractLeagueId(leagueIdInput);

  const handleShareLeague = () => {
    hapticSelection();
    void Share.share({
      message:
        `Join my Dynasty Hoops GM league!\n\n` +
        `League ID: ${snapshot.league.id}\n\n` +
        `Open Dynasty Hoops GM, go to Settings, and paste this League ID into "Join league".`,
    }).catch(() => {
      Alert.alert('Share failed', 'Could not open the share sheet.');
    });
  };

  const sectionHead = (icon: IconName, label: string, first = false) => (
    <View style={[styles.sectionHeader, !first && styles.sectionHeaderSpaced]}>
      <Icon name={icon} size={14} color={theme.goldLight} />
      <SectionLabel style={styles.sectionLabel}>{label}</SectionLabel>
    </View>
  );

  const settingToggle = (
    label: string,
    value: boolean,
    onChange: (v: boolean) => void,
    hint?: string,
    forceOn = false
  ) => (
    <>
      <View style={styles.toggleRow}>
        <Text style={styles.toggleLabel}>{label}</Text>
        <View style={styles.toggleGroup}>
          {[false, true].map((v) => (
            <Chip
              key={String(v)}
              label={v ? 'On' : 'Off'}
              active={forceOn || value === v}
              disabled={forceOn}
              onPress={() => {
                hapticSelection();
                onChange(v);
              }}
              accessibilityLabel={`${label} ${v ? 'on' : 'off'}`}
              style={styles.toggleChip}
            />
          ))}
        </View>
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </>
  );

  const saveBytes = useMemo(
    () => (showStorageInfo ? JSON.stringify(snapshot).length : 0),
    [snapshot, showStorageInfo]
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

          {settingToggle(
            'High contrast',
            highContrast,
            setHighContrast,
            'Stronger text and border colors.'
          )}
          {settingToggle(
            'Large text',
            largeText,
            setLargeText,
            'Scales in-game text to 115%.'
          )}
          {settingToggle(
            'Color-blind friendly labels',
            colorBlind,
            setColorBlind,
            'Adds text labels and borders to win/loss and goal results.'
          )}

          {(onToggleStopOnEvents || onToggleAutoSimAway || onSimIntervalHours) &&
            sectionHead('bolt', 'SIMULATION')}
          {onToggleAutoSimAway &&
            settingToggle(
              'Sim while away',
              autoSimAway,
              onToggleAutoSimAway,
              leagueCloud
                ? 'Always on for cloud and multiplayer leagues so every device sims the same days.'
                : 'Simulates game days that pass while you are away, when you open the app again. Off by default: advance at your own pace.',
              leagueCloud
            )}
          {onSimIntervalHours && (
            <>
              <Text style={styles.groupLabel}>Sim interval (real time)</Text>
              <View style={styles.appearanceRow}>
                {[4, 8, 12, 24].map((hours) => (
                  <Chip
                    key={hours}
                    label={`${hours}h`}
                    active={(snapshot.league.simIntervalHours ?? 8) === hours}
                    onPress={() => {
                      hapticSelection();
                      onSimIntervalHours(hours);
                    }}
                    accessibilityLabel={`${hours} hour sim interval`}
                    style={styles.appearanceChip}
                  />
                ))}
              </View>
              <Text style={styles.hint}>
                Hours between automatic sim days when Sim while away is on.
              </Text>
            </>
          )}
          {onToggleStopOnEvents &&
            settingToggle(
              'Auto-stop long sims',
              stopOnEvents,
              onToggleStopOnEvents,
              'Stops long sims on trade offers, trade deadline, playoffs or season-ending injuries.'
            )}

          {sectionHead('star', 'FEEDBACK')}
          {settingToggle(
            'Haptics',
            haptics,
            (v) => {
              setHaptics(v);
              if (v) hapticSelection();
            },
            'Short vibration on tab changes and finished sims. Sound effects are not in the game yet.'
          )}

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
          {!leagueCloud && (
            <View
              style={[styles.infoNote, styles.localNote]}
              accessible
              accessibilityLabel={
                isCloudConfigured
                  ? 'This is a single-player league. Progress stays on this device and never syncs to the cloud.'
                  : 'Cloud sync is not set up in this build. Your league is saved on this device only.'
              }
            >
              <Icon name="info" size={14} color={theme.textMuted} />
              <Text style={styles.infoNoteText}>
                {isCloudConfigured
                  ? 'Single-player league — progress stays on this device and never syncs to the cloud.'
                  : 'Cloud sync is not set up in this build. Your league is saved on this device only.'}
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

          {leagueCloud && (
            <>
              <Text style={styles.groupLabel}>MULTIPLAYER</Text>
              {hasLeague && userTeam?.ownerUserId && onDraftPushToken && (
                <DraftPushSetup
                  registered={Boolean(userTeam.draftPushToken)}
                  token={userTeam.draftPushToken}
                  onRegister={(token) => onDraftPushToken(token)}
                  onUnregister={() => onDraftPushToken(null)}
                />
              )}
              {hasLeague &&
                snapshot.league.serverManagedClock &&
                onClockCommand &&
                playerId &&
                (snapshot.league.commissionerUserId
                  ? snapshot.league.commissionerUserId === playerId
                  : snapshot.teams.some((t) => t.ownerUserId === playerId)) && (
                  <>
                    <Text style={styles.syncStatus}>
                      Commissioner clock{snapshot.league.clockPausedAt ? ' (paused)' : ''}
                    </Text>
                    <View style={styles.actionRow}>
                      <Button
                        label={snapshot.league.clockPausedAt ? 'RESUME CLOCK' : 'PAUSE CLOCK'}
                        variant="secondary"
                        onPress={() => {
                          hapticSelection();
                          onClockCommand(snapshot.league.clockPausedAt ? 'resume' : 'pause');
                        }}
                        accessibilityLabel={snapshot.league.clockPausedAt ? 'Resume league clock' : 'Pause league clock'}
                        style={styles.actionBtn}
                        textStyle={styles.actionBtnText}
                      />
                      <Button
                        label="ADVANCE ONE DAY"
                        variant="secondary"
                        disabled={Boolean(snapshot.league.clockPausedAt)}
                        onPress={() => {
                          hapticSelection();
                          onClockCommand('advance');
                        }}
                        accessibilityLabel="Advance league clock one day"
                        style={styles.actionBtn}
                        textStyle={styles.actionBtnText}
                      />
                    </View>
                    <Text style={styles.hint}>
                      Pause or resume the shared simulation clock, or force one
                      game day. Commands apply on the next clock tick (about a
                      minute). The first GM to use these controls becomes the
                      league commissioner.
                    </Text>
                  </>
                )}
              {onDraftTimerMinutes && (
                <>
                  <Text style={styles.groupLabel}>Draft pick timer</Text>
                  <View style={styles.appearanceRow}>
                    {[1, 3, 5, 10, 15].map((minutes) => (
                      <Chip
                        key={minutes}
                        label={`${minutes} min`}
                        active={(snapshot.league.draftTimerMinutes ?? 5) === minutes}
                        onPress={() => {
                          hapticSelection();
                          onDraftTimerMinutes(minutes);
                        }}
                        accessibilityLabel={`${minutes} minute draft timer`}
                        style={styles.appearanceChip}
                      />
                    ))}
                  </View>
                  <Text style={styles.hint}>
                    Time each GM has to make a live draft pick.
                  </Text>
                </>
              )}
              {onInactivitySeasons && (
                <>
                  <Text style={styles.groupLabel}>CPU auto-pilot after</Text>
                  <View style={styles.appearanceRow}>
                    {[1, 2, 3].map((seasons) => (
                      <Chip
                        key={seasons}
                        label={`${seasons} ${seasons === 1 ? 'season' : 'seasons'}`}
                        active={(snapshot.league.inactivitySeasons ?? 1) === seasons}
                        onPress={() => {
                          hapticSelection();
                          onInactivitySeasons(seasons);
                        }}
                        accessibilityLabel={`CPU auto-pilot after ${seasons} ${seasons === 1 ? 'season' : 'seasons'}`}
                        style={styles.appearanceChip}
                      />
                    ))}
                  </View>
                  <Text style={styles.hint}>
                    The CPU manages a GM&apos;s team after they go inactive.
                  </Text>
                </>
              )}
              {hasLeague && (
                <>
                  <Text style={styles.syncStatus}>League ID: {snapshot.league.id}</Text>
                  <Button
                    label="SHARE LEAGUE CODE"
                    variant="secondary"
                    onPress={handleShareLeague}
                    accessibilityLabel="Share league code"
                    style={styles.blockBtn}
                    textStyle={styles.actionBtnText}
                  />
                  <Text style={styles.hint}>
                    Send this code to friends — they paste it into Join league on
                    their device to play in your league.
                  </Text>
                </>
              )}
            </>
          )}
          {isCloudConfigured && (
            <>
              <Text style={styles.hint}>
                Join a multiplayer league with its League ID or a shared invite.
              </Text>
              <View style={styles.joinRow}>
                <TextInput
                  style={styles.input}
                  value={leagueIdInput}
                  onChangeText={setLeagueIdInput}
                  placeholder="Paste league code or ID"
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
            </>
          )}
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
          {onBackToMainMenu && (
            <Button
              label="BACK TO MAIN MENU"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                handleSettingsClose();
                onBackToMainMenu();
              }}
              accessibilityLabel="Back to main menu"
              style={styles.blockBtn}
              textStyle={styles.actionBtnText}
            />
          )}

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

          {/* Debug tools stay collapsed at the bottom so they are out of the way. */}
          <TouchableOpacity
            style={styles.debugHeader}
            activeOpacity={0.7}
            onPress={() => setDebugOpen((prev) => !prev)}
            accessibilityRole="button"
            accessibilityLabel={debugOpen ? 'Hide debug options' : 'Show debug options'}
            accessibilityState={{ expanded: debugOpen }}
          >
            <Text style={styles.debugHeaderText}>DEBUG</Text>
            <Icon
              name={debugOpen ? 'chevron-down' : 'chevron-right'}
              size={14}
              color={theme.textDim}
            />
          </TouchableOpacity>
          {debugOpen && (
            <View style={styles.debugPanel}>
              {settingToggle(
                'Show trade valuations',
                showValuations,
                setShowValuations,
                'Shows player and pick value numbers on trade screens and player cards.'
              )}
              {settingToggle(
                'Show exact ratings',
                showExactRatings,
                setShowExactRatings,
                'Shows numeric ratings instead of letter grades.'
              )}
              {settingToggle(
                'Reveal hidden info',
                revealHiddenInfo,
                setRevealHiddenInfo,
                'Shows true prospect ratings and potential, not the scouted view.'
              )}
              {settingToggle(
                'Show trade details',
                showTradeDetails,
                setShowTradeDetails,
                'Shows acceptance reasons and the value gap on the Trade screen.'
              )}
              {settingToggle(
                'Show player and team IDs',
                showIds,
                setShowIds,
                'Shows internal IDs on player and team details.'
              )}
              {settingToggle(
                'Show sim details',
                showSimDetails,
                setShowSimDetails,
                'Shows engine and schedule details on the Hub.'
              )}
              {settingToggle(
                'Show player numbers',
                showPlayerNumbers,
                setShowPlayerNumbers,
                'Shows raw morale, rotation and injury numbers in player details.'
              )}
              {settingToggle(
                'Show storage info',
                showStorageInfo,
                setShowStorageInfo,
                'Shows save size, save time and cloud revision.'
              )}
              {settingToggle(
                'Log actions',
                debugActionLog,
                setDebugActionLog,
                'Records recent actions below and in the console.'
              )}

              {!leagueCloud && (onDebugAdvanceDays || onDebugSkipToOffseason) && (
                <View style={styles.actionRow}>
                  {onDebugAdvanceDays && (
                    <Button
                      label="ADVANCE 10 DAYS"
                      variant="secondary"
                      disabled={!hasLeague}
                      onPress={() => {
                        hapticSelection();
                        handleSettingsClose();
                        onDebugAdvanceDays();
                      }}
                      accessibilityLabel="Debug advance 10 days"
                      style={styles.actionBtn}
                      textStyle={styles.actionBtnText}
                    />
                  )}
                  {onDebugSkipToOffseason && (
                    <Button
                      label="SKIP TO OFFSEASON"
                      variant="secondary"
                      disabled={!hasLeague}
                      onPress={() => {
                        hapticSelection();
                        handleSettingsClose();
                        onDebugSkipToOffseason();
                      }}
                      accessibilityLabel="Debug skip to offseason"
                      style={styles.actionBtn}
                      textStyle={styles.actionBtnText}
                    />
                  )}
                </View>
              )}

              {showStorageInfo && (
                <View style={styles.debugBox}>
                  <Text style={styles.debugLine}>League ID: {snapshot.league.id}</Text>
                  <Text style={styles.debugLine}>
                    Schema v{snapshot.schemaVersion ?? 0} · {snapshot.league.seasonYear} season,
                    day {snapshot.league.currentGameDay} · {snapshot.players.length} players
                  </Text>
                  <Text style={styles.debugLine}>
                    Save size (estimated): {(saveBytes / 1024).toFixed(1)} KB
                  </Text>
                  <Text style={styles.debugLine}>
                    Last local save:{' '}
                    {lastLocalSaveAt ? formatSyncTime(lastLocalSaveAt) ?? lastLocalSaveAt : 'Not saved yet'}
                  </Text>
                  <Text style={styles.debugLine}>
                    Cloud rev: {snapshot.cloudRev ?? '—'} · GM ID: {playerId ?? '—'}
                  </Text>
                </View>
              )}

              {debugActionLog && (
                <View style={styles.debugBox}>
                  {debugLog.length === 0 ? (
                    <Text style={styles.debugLine}>No actions logged yet.</Text>
                  ) : (
                    debugLog.map((line, i) => (
                      <Text key={i} style={styles.debugLine}>
                        {line}
                      </Text>
                    ))
                  )}
                </View>
              )}
            </View>
          )}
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
          tradeDeadlineDay={deadlineDay}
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
                •{' '}
                {deadlineDay !== undefined
                  ? line.replace('(~75% through the season)', `(Game Day ${deadlineDay})`)
                  : line}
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
                  activeOpacity={claimedByOther ? 1 : 0.7}
                  disabled={claimedByOther}
                  style={[
                    styles.teamOption,
                    selected && styles.teamOptionSelected,
                    claimedByOther && styles.teamOptionClaimed,
                  ]}
                  onPress={() => {
                    hapticSelection();
                    onSelectUserTeam?.(t.id);
                    handleSettingsClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${t.city} ${t.name}`}
                  accessibilityState={{ selected, disabled: claimedByOther }}
                >
                  <TeamLogo logo={t.logo} size={28} />
                  <Text
                    style={[styles.teamOptionText, claimedByOther && styles.teamOptionTextClaimed]}
                    numberOfLines={1}
                  >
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
  groupLabel: {
    ...TYPE.small,
    fontWeight: '800',
    letterSpacing: 0.6,
    color: t.goldLight,
    marginTop: 14,
    marginBottom: 6,
  },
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
  teamOptionClaimed: { opacity: 0.55 },
  teamOptionTextClaimed: { color: t.textMuted },
  activeTag: { color: t.success, fontSize: 12, fontWeight: '800' },
  claimedTag: { color: t.danger, fontSize: 11, fontWeight: '800' },
  debugHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
    opacity: 0.65,
  },
  debugHeaderText: {
    color: t.textDim,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  debugPanel: { marginTop: 2 },
  debugBox: {
    marginTop: 8,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 3,
  },
  debugLine: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 15,
    fontVariant: ['tabular-nums'],
  },
});
