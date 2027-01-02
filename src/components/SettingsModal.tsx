import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MODE_COPY, onboardingLines, SETTINGS_COPY, shareLeagueMessage } from '../app/helpCopy';
import { hapticSelection } from '../app/haptics';
import { extractLeagueId } from '../utils/leagueId';
import { isLeagueCommissioner } from '../engine/clockControl';
import { IDLE_LEAGUE_DELETE_DAYS } from '../engine/teamControl';
import type { LeagueClockCommand, LeagueSnapshot } from '../engine/types';
import type { LeagueMemberInfo } from '../storage/cloudSync';
import { LeagueAccessPanel } from './LeagueAccessPanel';
import { tradeDeadlineDay } from '../engine/schedule';
import { Theme, TYPE, useTheme } from '../theme';
import { Text } from './AppText';
import { DraftPushSetup } from './DraftPushSetup';
import { BackupRestoreModal } from './BackupRestoreModal';
import { HowToPlayModal } from './HowToPlayModal';
import { LeagueInviteModal } from './LeagueInviteModal';
import { TeamLogo } from './TeamLogo';
import { Button, Chip, Icon, type IconName, ModalShell, SectionLabel } from './ui';

const CLOCK_ACTION_LABELS: Record<LeagueClockCommand['action'], string> = {
  pause: 'Clock pause',
  resume: 'Clock resume',
  advance: 'Advance',
  fastForward: 'Fast-forward',
};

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
  onJoinCloudLeague: (leagueId: string, password?: string) => void;
  /** New multiplayer league still waiting on its server row. */
  pendingCloudCreation?: boolean;
  /** Commissioner: set or clear the optional league password. */
  onSetLeaguePassword?: (password: string | null) => Promise<{ ok: boolean; error?: string }>;
  onListLeagueMembers?: () => Promise<{ ok: boolean; members?: LeagueMemberInfo[]; error?: string }>;
  onRemoveLeagueMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onUnbanLeagueMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onReleaseLeagueTeam?: (teamId: string) => Promise<{ ok: boolean; error?: string }>;
  onPromoteLeagueMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onSelectUserTeam?: (teamId: string) => void;
  /** Increment to open the franchise picker (e.g. right after joining a league). */
  teamPickerSignal?: number;
  /** This device's multiplayer GM id (claims teams in shared leagues) */
  playerId?: string | null;
  /** Registers (token) or clears (null) this franchise's league alerts push token. */
  onDraftPushToken?: (token: string | null) => void;
  /** Queues a commissioner clock command for the shared league clock; resolves true once queued. */
  onClockCommand?: (action: LeagueClockCommand['action']) => Promise<boolean> | void;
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
  /** Local phone alerts for trade offers, injuries, sim results and next game. */
  smartNotifications?: boolean;
  onToggleSmartNotifications?: (value: boolean) => void;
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
  /** Opened from the title screen: show app preferences and help only, no in-game controls. */
  fromMainMenu?: boolean;
}

type Panel = 'settings' | 'help' | 'intro' | 'teams' | 'invite';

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
  pendingCloudCreation = false,
  onSetLeaguePassword,
  onListLeagueMembers,
  onRemoveLeagueMember,
  onUnbanLeagueMember,
  onReleaseLeagueTeam,
  onPromoteLeagueMember,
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
  smartNotifications = false,
  onToggleSmartNotifications,
  onSimIntervalHours,
  onReplayHubTour,
  onRestoreSnapshot,
  onDebugAdvanceDays,
  onDebugSkipToOffseason,
  lastLocalSaveAt,
  debugLog = [],
  onBackToMainMenu,
  fromMainMenu = false,
}: SettingsModalProps) {
  const showGameSettings = !fromMainMenu;
  const {
    theme,
    mode,
    setMode,
    highContrast,
    largeText,
    compact,
    teamAccent,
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
    setCompact,
    setTeamAccent,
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
  const [leaguePasswordInput, setLeaguePasswordInput] = useState('');
  const [clockSending, setClockSending] = useState(false);
  const [clockNotice, setClockNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!clockNotice) return;
    const timer = setTimeout(() => setClockNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [clockNotice]);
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
    setClockNotice(null);
    onClose();
  };

  // Clock commands apply on the runner's next tick (~1 min); confirm the queue.
  const sendClockCommand = (action: LeagueClockCommand['action']) => {
    if (clockSending || !onClockCommand) return;
    hapticSelection();
    setClockSending(true);
    setClockNotice(null);
    void (async () => {
      try {
        const ok = await onClockCommand(action);
        if (ok) {
          setClockNotice(
            `${CLOCK_ACTION_LABELS[action]} queued — applies on the next clock tick (about a minute).`
          );
        }
      } catch {
        // Failures are alerted by the command handler.
      } finally {
        setClockSending(false);
      }
    })();
  };

  // This league syncs to the cloud only when it isn't single-player
  // (`league.multiplayer === false`); joining other leagues stays available
  // whenever Supabase is configured.
  const leagueCloud = isCloudConfigured && snapshot.league.multiplayer !== false;

  // League-wide controls (clock commands, draft timer, CPU auto-pilot window,
  // sharing the league code) belong to the commissioner — the GM who created
  // the league. Before one is chosen, any claimed GM may manage them.
  const canManageLeague = hasLeague && isLeagueCommissioner(snapshot, playerId);

  const syncStatus = pendingCloudCreation && leagueCloud
    ? 'Not synced yet — waiting to create league'
    : isSyncing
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
  // Idle-paused leagues show when the inactivity delete timer expires.
  const idlePausedMs = snapshot.league.idlePausedAt
    ? Date.parse(snapshot.league.idlePausedAt)
    : NaN;
  const idleDeleteAt = Number.isFinite(idlePausedMs)
    ? formatSyncTime(
        new Date(idlePausedMs + IDLE_LEAGUE_DELETE_DAYS * 24 * 60 * 60 * 1000).toISOString()
      )
    : null;

  const trimmedLeagueId = extractLeagueId(leagueIdInput);

  const handleShareLeague = () => {
    hapticSelection();
    const message = shareLeagueMessage(snapshot.league.id);
    // The web build has no reliable share sheet (some browsers expose
    // navigator.share but show nothing in embedded/preview browsers). Show
    // the invite text so it can always be copied.
    if (Platform.OS === 'web') {
      const g = globalThis as unknown as {
        prompt?: (text: string, value?: string) => string | null;
      };
      if (typeof g.prompt === 'function') {
        g.prompt('Copy your league invite', message);
        return;
      }
    }
    void Share.share({ message }).catch(() => {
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
    hint?: string
  ) => (
    <>
      <View style={styles.toggleRow}>
        <Text style={styles.toggleLabel}>{label}</Text>
        <View style={styles.toggleGroup}>
          {[false, true].map((v) => (
            <Chip
              key={String(v)}
              label={v ? 'On' : 'Off'}
              active={value === v}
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

  // Compact settings-list row used inside actionGroup cards — replaces the
  // heavy full-width buttons so actions match the chip/toggle rows above.
  const actionItem = (
    icon: IconName,
    label: string,
    onPress: () => void,
    opts: { disabled?: boolean; a11yLabel?: string; first?: boolean; loading?: boolean } = {}
  ) => (
    <TouchableOpacity
      style={[
        styles.actionItem,
        !opts.first && styles.actionItemDivider,
        opts.disabled && styles.actionItemDisabled,
      ]}
      activeOpacity={0.7}
      disabled={opts.disabled}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={opts.a11yLabel ?? label}
      accessibilityState={{ disabled: Boolean(opts.disabled), busy: Boolean(opts.loading) }}
    >
      {opts.loading ? (
        <ActivityIndicator size="small" color={theme.textMuted} />
      ) : (
        <Icon name={icon} size={16} color={theme.textMuted} />
      )}
      <Text style={styles.actionItemLabel} numberOfLines={1}>
        {label}
      </Text>
      <Icon name="chevron-right" size={14} color={theme.textDim} />
    </TouchableOpacity>
  );

  const saveBytes = useMemo(
    () => (showStorageInfo ? JSON.stringify(snapshot).length : 0),
    [snapshot, showStorageInfo]
  );

  return (
    <>
      <ModalShell
        visible={visible && panel === 'settings' && !backupOpen}
        title="Settings"
        onClose={handleSettingsClose}
        closeLabel="Close settings"
        cardStyle={styles.modalGap}
      >
        <ScrollView
          style={styles.settingsScroll}
          keyboardShouldPersistTaps="handled"
        >
          {sectionHead('sun', 'APPEARANCE', true)}
          <View style={styles.appearanceRow}>
            {(['system', 'dark', 'light'] as const).map((m) => (
              <Chip
                key={m}
                label={m === 'system' ? 'System' : m === 'dark' ? 'Dark' : 'Light'}
                active={mode === m}
                icon={m === 'system' ? 'contrast' : m === 'dark' ? 'moon' : 'sun'}
                onPress={() => {
                  hapticSelection();
                  setMode(m);
                }}
                accessibilityLabel={`${m === 'system' ? 'System' : m === 'dark' ? 'Dark' : 'Light'} appearance`}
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
            'Team accent colors',
            teamAccent,
            setTeamAccent,
            'Uses your franchise colors for highlights. Turn off for gold.'
          )}
          {settingToggle(
            'Compact layout',
            compact,
            setCompact,
            'Tighter cards, buttons, chips, and tabs.'
          )}
          {settingToggle(
            'Color-blind friendly labels',
            colorBlind,
            setColorBlind,
            'Adds text labels and borders to win/loss results.'
          )}

          {showGameSettings &&
            !leagueCloud &&
            (onToggleStopOnEvents || onToggleAutoSimAway || onSimIntervalHours) &&
            sectionHead('bolt', 'SIMULATION')}
          {showGameSettings && !leagueCloud && onToggleAutoSimAway &&
            settingToggle(
              'Sim while away',
              autoSimAway,
              onToggleAutoSimAway,
              'Simulates game days that pass while you are away, when you open the app again. Off by default: advance at your own pace.'
            )}
          {showGameSettings && !leagueCloud && onToggleAutoSimAway && !autoSimAway && (
            <Text style={styles.hint}>
              Saved interval: every {snapshot.league.simIntervalHours ?? 8}h. Turn Sim while away on to change it.
            </Text>
          )}
          {showGameSettings && !leagueCloud && onSimIntervalHours && autoSimAway && (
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
          {showGameSettings &&
            !leagueCloud &&
            onToggleStopOnEvents &&
            settingToggle(
              'Auto-stop long sims',
              stopOnEvents,
              onToggleStopOnEvents,
              'Stops long sims on trade offers, trade deadline, playoffs or season-ending injuries.'
            )}
          {showGameSettings &&
            !leagueCloud &&
            onToggleSmartNotifications &&
            settingToggle(
              'Smart notifications',
              smartNotifications,
              onToggleSmartNotifications,
              'Phone alerts for trade offers, injuries, sim results and your next game.'
            )}

          {sectionHead('star', 'FEEDBACK')}
          {settingToggle(
            'Haptics',
            haptics,
            (v) => {
              setHaptics(v);
              if (v) hapticSelection();
            },
                          SETTINGS_COPY.hapticsHint
          )}

          {showGameSettings && (
            <>
          {sectionHead('league', 'FRANCHISE')}
          {userTeam && (
            <Text style={styles.syncStatus}>
              {userTeam.city} {userTeam.name}
              {playerId ? ` — GM ${playerId.slice(0, 12)}` : ''}
            </Text>
          )}
          {onSelectUserTeam && snapshot.teams.length > 0 && (
            <View style={styles.actionGroup}>
              {actionItem('roster', 'Change team', () => setPanel('teams'), {
                a11yLabel: 'Change team',
                first: true,
              })}
            </View>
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
          <View style={styles.actionGroup}>
            {leagueCloud &&
              actionItem('sync', isSyncing ? 'Syncing…' : 'Sync server', () => {
                handleSettingsClose();
                onSyncServer();
              }, {
                disabled: !hasLeague || isSyncing,
                a11yLabel: 'Sync server',
                first: true,
                loading: isSyncing,
              })}
            {!leagueCloud &&
              actionItem('download', 'Backup & restore', () => setBackupOpen(true), {
                disabled: !hasLeague,
                a11yLabel: 'Backup and restore league',
                first: true,
              })}
          </View>
          {!leagueCloud && (
            <Text style={styles.hint}>
              Export or restore a league save on this device.
            </Text>
          )}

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
              {snapshot.league.idlePausedAt && (
                <View
                  style={[styles.infoNote, styles.offlineNote]}
                  accessible
                  accessibilityRole="alert"
                  accessibilityLabel="League paused for inactivity. Any GM action or a commissioner resume turns the clock back on."
                >
                  <Icon name="alert" size={14} color={theme.warning} />
                  <Text style={styles.infoNoteText}>
                    Paused for inactivity — no GM action for a full season. Any GM action or a
                    commissioner resume turns the clock back on.
                    {idleDeleteAt
                      ? ` This league is deleted on ${idleDeleteAt} unless a GM acts.`
                      : ''}
                  </Text>
                </View>
              )}
              {hasLeague && onClockCommand && (
                <>
                  <Text style={styles.syncStatus}>
                    {snapshot.league.serverManagedClock
                      ? `Commissioner clock${snapshot.league.clockPausedAt ? ' (paused)' : ''}`
                      : 'League clock'}
                  </Text>
                  {snapshot.league.serverManagedClock && canManageLeague ? (
                    <>
                      <View style={styles.actionRow}>
                        <Button
                          label={snapshot.league.clockPausedAt ? 'RESUME CLOCK' : 'PAUSE CLOCK'}
                          variant="secondary"
                          disabled={clockSending}
                          onPress={() =>
                            sendClockCommand(snapshot.league.clockPausedAt ? 'resume' : 'pause')
                          }
                          accessibilityLabel={snapshot.league.clockPausedAt ? 'Resume league clock' : 'Pause league clock'}
                          style={styles.actionBtn}
                          textStyle={styles.actionBtnText}
                        />
                        <Button
                          label="ADVANCE ONE DAY"
                          variant="secondary"
                          disabled={clockSending || Boolean(snapshot.league.clockPausedAt)}
                          onPress={() => sendClockCommand('advance')}
                          accessibilityLabel="Advance league clock one day"
                          style={styles.actionBtn}
                          textStyle={styles.actionBtnText}
                        />
                        <Button
                          label="FAST FORWARD"
                          variant="secondary"
                          disabled={clockSending || Boolean(snapshot.league.clockPausedAt)}
                          onPress={() => sendClockCommand('fastForward')}
                          accessibilityLabel="Fast forward offseason to the draft or new season"
                          style={styles.actionBtn}
                          textStyle={styles.actionBtnText}
                        />
                      </View>
                      {clockNotice && (
                        <View style={[styles.infoNote, styles.successNote]}>
                          <Icon name="check" size={14} color={theme.success} />
                          <Text style={styles.infoNoteText}>{clockNotice}</Text>
                        </View>
                      )}
                      <Text style={styles.hint}>
                        {SETTINGS_COPY.clockHint}
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.hint}>
                      {!snapshot.league.serverManagedClock
                        ? SETTINGS_COPY.clockInactive
                        : SETTINGS_COPY.clockNotCommissioner}
                    </Text>
                  )}
                </>
              )}
              {onDraftTimerMinutes && canManageLeague && (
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
                    {SETTINGS_COPY.draftTimerHint}
                  </Text>
                </>
              )}
              {onInactivitySeasons && canManageLeague && (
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
                    {SETTINGS_COPY.autoPilotHint}
                  </Text>
                </>
              )}
              {hasLeague && (
                <>
                  <Text style={styles.syncStatus}>
                    League ID: {pendingCloudCreation ? 'creating…' : snapshot.league.id}
                  </Text>
                  {canManageLeague && !pendingCloudCreation && (
                    <>
                      <View style={styles.actionGroup}>
                        {actionItem('share', 'Share league code', handleShareLeague, {
                          a11yLabel: 'Share league code',
                          first: true,
                        })}
                        {actionItem('qr', 'Show invite QR', () => setPanel('invite'), {
                          a11yLabel: 'Show invite QR code',
                        })}
                      </View>
                      <Text style={styles.hint}>{MODE_COPY.shareHint}</Text>
                    </>
                  )}
                  {leagueCloud && (
                    <LeagueAccessPanel
                      leagueId={snapshot.league.id}
                      isCommissioner={Boolean(canManageLeague)}
                      pendingCreation={pendingCloudCreation}
                      onSetPassword={onSetLeaguePassword}
                      onListMembers={onListLeagueMembers}
                      onRemoveMember={onRemoveLeagueMember}
                      onUnbanMember={onUnbanLeagueMember}
                      onReleaseLeagueTeam={onReleaseLeagueTeam}
                      onPromoteMember={onPromoteLeagueMember}
                      teams={snapshot.teams}
                    />
                  )}
                </>
              )}
            </>
          )}
          {isCloudConfigured && !hasLeague && (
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
                <TextInput
                  style={styles.input}
                  value={leaguePasswordInput}
                  onChangeText={setLeaguePasswordInput}
                  placeholder="Password (if set)"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                />
                <Button
                  label="JOIN"
                  variant="primary"
                  onPress={() => {
                    if (!trimmedLeagueId) return;
                    const password = leaguePasswordInput.trim();
                    handleSettingsClose();
                    if (password) onJoinCloudLeague(trimmedLeagueId, password);
                    else onJoinCloudLeague(trimmedLeagueId);
                  }}
                  disabled={!trimmedLeagueId}
                  accessibilityLabel="Join league"
                  style={styles.joinBtn}
                  textStyle={styles.joinBtnText}
                />
              </View>
            </>
          )}
            </>
          )}
          {onBackToMainMenu && (
            <View style={styles.actionGroup}>
              {actionItem('home', 'Back to main menu', () => {
                handleSettingsClose();
                onBackToMainMenu();
              }, {
                a11yLabel: 'Back to main menu',
                first: true,
              })}
            </View>
          )}

          {sectionHead('help', 'HELP')}
          <View style={styles.actionGroup}>
            {onReplayHubTour &&
              showGameSettings &&
              actionItem('star', 'Replay hub tour', onReplayHubTour, {
                disabled: !hasLeague,
                a11yLabel: 'Replay Hub tour',
                first: true,
              })}
            {actionItem('help', 'How to Play', () => setPanel('help'), {
              a11yLabel: 'How to Play',
              first: !onReplayHubTour || !showGameSettings,
            })}
            {actionItem('info', 'Intro tips', () => setPanel('intro'), {
              a11yLabel: 'Replay intro tips',
            })}
          </View>

          {showGameSettings && (
            <>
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

              {((!leagueCloud && onDebugAdvanceDays) || onDebugSkipToOffseason) && (
                <>
                  <View style={styles.actionRow}>
                    {!leagueCloud && onDebugAdvanceDays && (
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
                  {leagueCloud && onDebugSkipToOffseason && (
                    <Text style={styles.hint}>
                      On a shared-clock league this sims the rest of the season
                      on this device and syncs it — other GMs pick it up on
                      their next sync.
                    </Text>
                  )}
                </>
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
            </>
          )}
        </ScrollView>
      </ModalShell>

      <BackupRestoreModal
        visible={visible && backupOpen && !leagueCloud}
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
          cloudConfigured={isCloudConfigured}
          multiplayer={leagueCloud}
          bothModes={!hasLeague && isCloudConfigured}
        />
      )}

      {panel === 'invite' && visible && (
        <LeagueInviteModal
          visible={visible && panel === 'invite'}
          leagueId={snapshot.league.id}
          onClose={() => setPanel('settings')}
          onShare={handleShareLeague}
        />
      )}

      {panel === 'intro' && (
        <ModalShell
          visible={visible && panel === 'intro'}
          title="Intro Tips"
          onClose={() => setPanel('settings')}
          closeLabel="Close intro tips"
          cardStyle={styles.modalGap}
        >
          <ScrollView style={styles.settingsScroll}>
            {onboardingLines(isCloudConfigured, leagueCloud, !hasLeague).map((line, i) => (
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
          variant="sheet"
          cardStyle={styles.modalGap}
        >
          <Text style={styles.hint}>
            {leagueCloud
              ? 'Choose your franchise. Teams marked OTHER GM are managed by another player. Each device manages its own franchise.'
              : 'Choose the franchise you want to manage. Your league stays on this device.'}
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
  settingsScroll: { flexShrink: 1, maxHeight: 560 },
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
  actionGroup: {
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    overflow: 'hidden',
    marginTop: 8,
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  actionItemDivider: { borderTopWidth: 1, borderTopColor: t.borderSoft },
  actionItemDisabled: { opacity: 0.45 },
  actionItemLabel: { ...TYPE.body, color: t.text, flex: 1 },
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
  successNote: { borderColor: t.success, backgroundColor: t.successSoft },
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
