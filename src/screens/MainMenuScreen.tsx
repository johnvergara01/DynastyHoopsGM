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
import { Text } from '../components/AppText';
import { HowToPlayModal } from '../components/HowToPlayModal';
import { TeamLogo } from '../components/TeamLogo';
import type { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';

interface MainMenuScreenProps {
  snapshot: LeagueSnapshot;
  /** True once a league exists (rosters dealt). False on a fresh shell. */
  hasLeague: boolean;
  isCloudConfigured: boolean;
  cloudOffline: boolean;
  isSyncing: boolean;
  onContinue: () => void;
  onNewLeague: () => void;
  onSyncServer: () => void;
  onJoinCloudLeague: (leagueId: string) => void;
}

type MenuModal = 'settings' | 'help' | 'intro' | null;

/** Title screen shown on app load: continue the season, start over, or open settings. */
export function MainMenuScreen({
  snapshot,
  hasLeague,
  isCloudConfigured,
  cloudOffline,
  isSyncing,
  onContinue,
  onNewLeague,
  onSyncServer,
  onJoinCloudLeague,
}: MainMenuScreenProps) {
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
  const [modal, setModal] = useState<MenuModal>(null);
  const [leagueIdInput, setLeagueIdInput] = useState('');
  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];

  const requestNewLeague = () => {
    if (!hasLeague) {
      onNewLeague();
      return;
    }
    Alert.alert(
      'Start New League',
      'This erases your current league, season history, and saved box scores on this device. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start New League', style: 'destructive', onPress: onNewLeague },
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
    <View style={styles.screen}>
      <TouchableOpacity
        style={styles.settingsBtn}
        onPress={() => setModal('settings')}
        accessibilityRole="button"
        accessibilityLabel="Open settings"
      >
        <Text style={styles.settingsBtnText}>SETTINGS</Text>
      </TouchableOpacity>

      <View style={styles.hero}>
        <Text style={styles.title}>DYNASTY HOOPS GM</Text>
        <Text style={styles.subtitle}>
          Build your dynasty one game day at a time.
        </Text>
      </View>

      <View style={styles.card}>
        {hasLeague && userTeam ? (
          <>
            <View style={styles.teamRow}>
              <TeamLogo logo={userTeam.logo} size={48} />
              <View style={styles.teamInfo}>
                <Text style={styles.teamName}>
                  {userTeam.city} {userTeam.name}
                </Text>
                <Text style={styles.teamMeta}>
                  Season {snapshot.league.seasonYear} • {userTeam.wins}-{userTeam.losses}
                  {' • '}Game Day {snapshot.league.currentGameDay}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={onContinue}
              accessibilityRole="button"
              accessibilityLabel="Continue season"
            >
              <Text style={styles.primaryBtnText}>CONTINUE SEASON</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={requestNewLeague}
              accessibilityRole="button"
              accessibilityLabel="Start new league"
            >
              <Text style={styles.secondaryBtnText}>NEW LEAGUE</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={styles.emptyText}>
              No league yet. Pick a franchise and start your first season.
            </Text>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={requestNewLeague}
              accessibilityRole="button"
              accessibilityLabel="Start new league"
            >
              <Text style={styles.primaryBtnText}>START NEW LEAGUE</Text>
            </TouchableOpacity>
          </>
        )}
      </View>

      {/* Settings hub */}
      <Modal
        visible={modal === 'settings'}
        animationType="fade"
        transparent
        onRequestClose={() => setModal(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModal(null)}
            accessibilityLabel="Close settings"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Settings</Text>
              <TouchableOpacity
                onPress={() => setModal(null)}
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
                  onPress={() => setModal('help')}
                  accessibilityRole="button"
                  accessibilityLabel="How to Play"
                >
                  <Text style={styles.actionBtnText}>How to Play</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setModal('intro')}
                  accessibilityRole="button"
                  accessibilityLabel="Replay intro tips"
                >
                  <Text style={styles.actionBtnText}>Intro Tips</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.sectionLabel}>LEAGUE & CLOUD</Text>
              <Text style={styles.syncStatus}>Sync status: {syncStatus}</Text>
              <TouchableOpacity
                style={[styles.actionBtn, (!hasLeague || isSyncing) && styles.actionBtnDisabled]}
                onPress={() => {
                  setModal(null);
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
                    setModal(null);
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
                onPress={() => {
                  setModal(null);
                  requestNewLeague();
                }}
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

      {/* Intro tips replay */}
      <Modal
        visible={modal === 'intro'}
        animationType="fade"
        transparent
        onRequestClose={() => setModal(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setModal(null)}
            accessibilityLabel="Close intro tips"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Intro Tips</Text>
              <TouchableOpacity
                onPress={() => setModal(null)}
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

      <HowToPlayModal
        visible={modal === 'help'}
        onClose={() => setModal(null)}
        theme={theme}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: t.bgDeep,
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 20,
  },
  settingsBtn: {
    position: 'absolute',
    top: 12,
    right: 16,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  settingsBtnText: {
    color: t.textBody,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  hero: {
    alignItems: 'center',
    gap: 4,
  },
  title: {
    color: t.brand,
    fontSize: 28,
    fontWeight: '900',
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  subtitle: {
    color: t.textMuted,
    fontSize: 14,
    textAlign: 'center',
  },
  card: {
    backgroundColor: t.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.border,
    padding: 16,
    gap: 10,
  },
  teamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  teamInfo: { flex: 1 },
  teamName: { color: t.text, fontSize: 18, fontWeight: '800' },
  teamMeta: { color: t.textMuted, fontSize: 13, marginTop: 2 },
  emptyText: {
    color: t.textBody,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  primaryBtn: {
    backgroundColor: t.accent,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: t.onAccent,
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  secondaryBtn: {
    backgroundColor: t.inset,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: t.textBody,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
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
  appearanceRow: {
    flexDirection: 'row',
    gap: 8,
  },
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
  appearanceBtnTextActive: {
    color: t.accentText,
  },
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
  actionBtnText: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '800',
  },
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
});
