import React, { useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ONBOARDING_LINES } from '../app/OnboardingModal';
import { hapticSelection } from '../app/haptics';
import type { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';
import { Text } from './AppText';
import { HowToPlayModal } from './HowToPlayModal';
import { TeamLogo } from './TeamLogo';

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
}

type Panel = 'settings' | 'help' | 'intro' | 'teams';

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
}: SettingsModalProps) {
  const {
    theme,
    mode,
    setMode,
    highContrast,
    largeText,
    haptics,
    setHighContrast,
    setLargeText,
    setHaptics,
  } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [panel, setPanel] = useState<Panel>('settings');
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

  const trimmedLeagueId = leagueIdInput.trim();

  return (
    <>
      <Modal
        visible={visible && panel === 'settings'}
        animationType="fade"
        transparent
        onRequestClose={handleSettingsClose}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={handleSettingsClose}
            accessibilityLabel="Close settings"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Settings</Text>
              <TouchableOpacity
                onPress={handleSettingsClose}
                accessibilityRole="button"
                accessibilityLabel="Close settings"
              >
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.settingsScroll}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.sectionLabel}>APPEARANCE</Text>
              <View style={styles.appearanceRow}>
                {(['dark', 'light'] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.appearanceBtn, mode === m && styles.appearanceBtnActive]}
                    onPress={() => setMode(m)}
                    accessibilityRole="button"
                    accessibilityLabel={`${m === 'dark' ? 'Dark' : 'Light'} appearance`}
                    accessibilityState={{ selected: mode === m }}
                  >
                    <Text
                      style={[
                        styles.appearanceBtnText,
                        mode === m && styles.appearanceBtnTextActive,
                      ]}
                    >
                      {m === 'dark' ? 'Dark' : 'Light'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>High contrast</Text>
                <View style={styles.toggleGroup}>
                  {[false, true].map((v) => (
                    <TouchableOpacity
                      key={String(v)}
                      style={[styles.toggleBtn, highContrast === v && styles.toggleBtnActive]}
                      onPress={() => setHighContrast(v)}
                      accessibilityRole="button"
                      accessibilityLabel={`High contrast ${v ? 'on' : 'off'}`}
                      accessibilityState={{ selected: highContrast === v }}
                    >
                      <Text
                        style={[
                          styles.toggleBtnText,
                          highContrast === v && styles.toggleBtnTextActive,
                        ]}
                      >
                        {v ? 'On' : 'Off'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <Text style={styles.hint}>Stronger text and border colors.</Text>

              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>Large text</Text>
                <View style={styles.toggleGroup}>
                  {[false, true].map((v) => (
                    <TouchableOpacity
                      key={String(v)}
                      style={[styles.toggleBtn, largeText === v && styles.toggleBtnActive]}
                      onPress={() => setLargeText(v)}
                      accessibilityRole="button"
                      accessibilityLabel={`Large text ${v ? 'on' : 'off'}`}
                      accessibilityState={{ selected: largeText === v }}
                    >
                      <Text
                        style={[
                          styles.toggleBtnText,
                          largeText === v && styles.toggleBtnTextActive,
                        ]}
                      >
                        {v ? 'On' : 'Off'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <Text style={styles.hint}>Scales in-game text to 115%.</Text>

              {onToggleStopOnEvents && (
                <>
                  <Text style={styles.sectionLabel}>SIMULATION</Text>
                  <View style={styles.toggleRow}>
                    <Text style={styles.toggleLabel}>Auto-stop long sims</Text>
                    <View style={styles.toggleGroup}>
                      {[false, true].map((v) => (
                        <TouchableOpacity
                          key={String(v)}
                          style={[styles.toggleBtn, stopOnEvents === v && styles.toggleBtnActive]}
                          onPress={() => onToggleStopOnEvents(v)}
                          accessibilityRole="button"
                          accessibilityLabel={`Auto-stop long sims ${v ? 'on' : 'off'}`}
                          accessibilityState={{ selected: stopOnEvents === v }}
                        >
                          <Text
                            style={[
                              styles.toggleBtnText,
                              stopOnEvents === v && styles.toggleBtnTextActive,
                            ]}
                          >
                            {v ? 'On' : 'Off'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                  <Text style={styles.hint}>
                    Stops long sims on trade offers, trade deadline, playoffs or
                    season-ending injuries.
                  </Text>
                </>
              )}

              <Text style={styles.sectionLabel}>FEEDBACK</Text>
              <View style={styles.toggleRow}>
                <Text style={styles.toggleLabel}>Haptics</Text>
                <View style={styles.toggleGroup}>
                  {[false, true].map((v) => (
                    <TouchableOpacity
                      key={String(v)}
                      style={[styles.toggleBtn, haptics === v && styles.toggleBtnActive]}
                      onPress={() => {
                        setHaptics(v);
                        if (v) hapticSelection();
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Haptics ${v ? 'on' : 'off'}`}
                      accessibilityState={{ selected: haptics === v }}
                    >
                      <Text
                        style={[
                          styles.toggleBtnText,
                          haptics === v && styles.toggleBtnTextActive,
                        ]}
                      >
                        {v ? 'On' : 'Off'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <Text style={styles.hint}>
                Short vibration on tab changes and finished sims. Sound effects
                are not in the game yet.
              </Text>

              <Text style={styles.sectionLabel}>HELP</Text>
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setPanel('help')}
                  accessibilityRole="button"
                  accessibilityLabel="How to Play"
                >
                  <Text style={styles.actionBtnText}>How to Play</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setPanel('intro')}
                  accessibilityRole="button"
                  accessibilityLabel="Replay intro tips"
                >
                  <Text style={styles.actionBtnText}>Intro Tips</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.sectionLabel}>FRANCHISE</Text>
              {userTeam && (
                <Text style={styles.syncStatus}>
                  {userTeam.city} {userTeam.name}
                  {playerId ? ` — GM ${playerId.slice(0, 12)}` : ''}
                </Text>
              )}
              {onSelectUserTeam && snapshot.teams.length > 0 && (
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setPanel('teams')}
                  accessibilityRole="button"
                  accessibilityLabel="Change team"
                >
                  <Text style={styles.actionBtnText}>CHANGE TEAM</Text>
                </TouchableOpacity>
              )}

              <Text style={styles.sectionLabel}>LEAGUE & CLOUD</Text>
              <Text style={styles.syncStatus}>Sync status: {syncStatus}</Text>
              <TouchableOpacity
                style={[styles.actionBtn, (!hasLeague || isSyncing) && styles.actionBtnDisabled]}
                onPress={() => {
                  handleSettingsClose();
                  onSyncServer();
                }}
                disabled={!hasLeague || isSyncing}
                accessibilityRole="button"
                accessibilityLabel="Sync server"
                accessibilityState={{ disabled: !hasLeague || isSyncing }}
              >
                <Text style={styles.actionBtnText}>
                  {isSyncing ? 'SYNCING...' : 'SYNC SERVER'}
                </Text>
              </TouchableOpacity>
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
                <TouchableOpacity
                  style={[styles.joinBtn, !trimmedLeagueId && styles.actionBtnDisabled]}
                  onPress={() => {
                    if (!trimmedLeagueId) return;
                    handleSettingsClose();
                    onJoinCloudLeague(trimmedLeagueId);
                  }}
                  disabled={!trimmedLeagueId}
                  accessibilityRole="button"
                  accessibilityLabel="Pull league"
                  accessibilityState={{ disabled: !trimmedLeagueId }}
                >
                  <Text style={styles.joinBtnText}>Pull</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={styles.dangerBtn}
                onPress={requestNewLeague}
                accessibilityRole="button"
                accessibilityLabel="Start new league"
              >
                <Text style={styles.dangerBtnText}>START NEW LEAGUE</Text>
              </TouchableOpacity>
              <Text style={styles.hint}>
                Starting a new league erases this device&apos;s saved league.
              </Text>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {panel === 'help' && (
        <HowToPlayModal
          visible={visible && panel === 'help'}
          onClose={() => setPanel('settings')}
          theme={theme}
        />
      )}

      {panel === 'intro' && (
        <Modal
          visible={visible && panel === 'intro'}
          animationType="fade"
          transparent
          onRequestClose={() => setPanel('settings')}
        >
          <View style={styles.modalOverlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setPanel('settings')}
              accessibilityLabel="Close intro tips"
            />
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Intro Tips</Text>
                <TouchableOpacity
                  onPress={() => setPanel('settings')}
                  accessibilityRole="button"
                  accessibilityLabel="Close intro tips"
                >
                  <Text style={styles.closeText}>Close</Text>
                </TouchableOpacity>
              </View>
              <ScrollView style={styles.settingsScroll}>
                {ONBOARDING_LINES.map((line, i) => (
                  <Text key={i} style={styles.tipLine}>
                    • {line}
                  </Text>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {panel === 'teams' && (
        <Modal
          visible={visible && panel === 'teams'}
          animationType="fade"
          transparent
          onRequestClose={() => setPanel('settings')}
        >
          <View style={styles.modalOverlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setPanel('settings')}
              accessibilityLabel="Close team selection"
            />
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Select Your Franchise</Text>
                <TouchableOpacity
                  onPress={() => setPanel('settings')}
                  accessibilityRole="button"
                  accessibilityLabel="Close team selection"
                >
                  <Text style={styles.closeText}>Close</Text>
                </TouchableOpacity>
              </View>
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
                      style={[styles.teamOption, selected && styles.teamOptionSelected]}
                      onPress={() => {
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
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.border,
    padding: 16,
    gap: 12,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalTitle: { color: t.text, fontSize: 16, fontWeight: '800' },
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  settingsScroll: { flexShrink: 1 },
  sectionLabel: {
    color: t.goldLight,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 12,
    marginBottom: 6,
  },
  appearanceRow: { flexDirection: 'row', gap: 8 },
  appearanceBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    alignItems: 'center',
  },
  appearanceBtnActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  appearanceBtnText: {
    color: t.textMuted,
    fontSize: 13,
    fontWeight: '800',
  },
  appearanceBtnTextActive: { color: t.accentText },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  toggleLabel: { color: t.text, fontSize: 13, fontWeight: '700' },
  toggleGroup: { flexDirection: 'row', gap: 6 },
  toggleBtn: {
    backgroundColor: t.inset,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  toggleBtnActive: {
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
  },
  toggleBtnText: { color: t.textMuted, fontSize: 12, fontWeight: '800' },
  toggleBtnTextActive: { color: t.accentText },
  hint: { color: t.textMuted, fontSize: 11, lineHeight: 15, marginTop: 4 },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 10,
    alignItems: 'center',
  },
  actionBtnDisabled: { opacity: 0.45 },
  actionBtnText: { color: t.textBody, fontSize: 13, fontWeight: '800' },
  syncStatus: { color: t.textBody, fontSize: 13, marginBottom: 8 },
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
    backgroundColor: t.accent,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  joinBtnText: { color: t.onAccent, fontSize: 13, fontWeight: '800' },
  dangerBtn: {
    marginTop: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.danger,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dangerBtnText: { color: t.danger, fontSize: 13, fontWeight: '800' },
  tipLine: { color: t.textBody, fontSize: 13, lineHeight: 18, marginTop: 6 },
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
  teamOptionText: { color: t.text, fontSize: 14, fontWeight: '600', flex: 1 },
  activeTag: { color: t.success, fontSize: 12, fontWeight: '800' },
  claimedTag: { color: t.danger, fontSize: 11, fontWeight: '800' },
});
