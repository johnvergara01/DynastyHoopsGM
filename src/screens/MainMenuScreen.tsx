import React, { useMemo, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import { Button, Icon, IconButton, SectionLabel } from '../components/ui';
import { HowToPlayModal } from '../components/HowToPlayModal';
import { MODE_COPY } from '../app/helpCopy';
import { hapticSelection } from '../app/haptics';
import { tradeDeadlineDay } from '../engine/schedule';
import type { LeagueSnapshot } from '../engine/types';
import type { LeagueSlotInfo } from '../storage/leagueSlots';
import { withAlpha, TYPE, type Theme, useTheme } from '../theme';
import { extractLeagueId } from '../utils/leagueId';

const MAIN_MENU_BG = require('../../assets/main-menu-bg.jpg');

/** 'single' = local-only league (never touches cloud); 'multi' = shared league. */
export type NewLeagueMode = 'single' | 'multi';

interface MainMenuScreenProps {
  snapshot: LeagueSnapshot;
  /** True once a league exists (rosters dealt). False on a fresh shell. */
  hasLeague: boolean;
  /** Supabase env vars present — multiplayer needs cloud sync. */
  cloudConfigured: boolean;
  /** Saved-league slots for the picker (empty on first run). */
  leagues: LeagueSlotInfo[];
  /** Slot id of the currently loaded league. */
  activeSlotId: string;
  onContinue: () => void;
  onNewLeague: (mode: NewLeagueMode) => void;
  /** Loads another saved league slot. */
  onSelectLeague: (slotId: string) => void;
  /** Deletes a saved league slot (asks for confirmation). */
  onDeleteLeague: (slotId: string) => void;
  /** Joins a shared league by id (or pasted invite text). */
  onJoinLeague: (leagueId: string) => void;
  /** Opens the shared settings hub. */
  onOpenSettings: () => void;
}

const PHASE_LABELS: Record<string, string> = {
  regular: 'Regular Season',
  playoffs: 'Playoffs',
  finished: 'Season Complete',
  offseason: 'Offseason',
};

function slotSubtitle(info: LeagueSlotInfo): string {
  if (!info.dealt) return info.leagueName ?? 'New league — pick a team';
  const parts: string[] = [];
  if (info.seasonYear) parts.push(`Season ${info.seasonYear}`);
  if (info.wins !== undefined && info.losses !== undefined) {
    parts.push(`${info.wins}-${info.losses}`);
  }
  if (info.phase) parts.push(PHASE_LABELS[info.phase] ?? info.phase);
  return parts.join(' • ');
}

/** Title screen shown on app load: continue the season, pick a mode, or open settings. */
export function MainMenuScreen({
  snapshot,
  hasLeague,
  cloudConfigured,
  leagues,
  activeSlotId,
  onContinue,
  onNewLeague,
  onSelectLeague,
  onDeleteLeague,
  onJoinLeague,
  onOpenSettings,
}: MainMenuScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [mpOpen, setMpOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  const heroColor = userTeam && hasLeague ? userTeam.logo.primaryColor : theme.accent;
  const isMultiplayer = snapshot.league.multiplayer !== false;
  const trimmedJoinId = extractLeagueId(joinInput);
  const deadlineDay = hasLeague && snapshot.schedule.length > 0
    ? tradeDeadlineDay(snapshot.schedule)
    : undefined;
  const leagueIsMultiplayer =
    cloudConfigured && snapshot.league.multiplayer !== false && hasLeague;

  // Active league first, then most recently saved.
  const sortedLeagues = useMemo(() => {
    return [...leagues].sort((a, b) => {
      if (a.slotId === activeSlotId) return -1;
      if (b.slotId === activeSlotId) return 1;
      return (b.lastSavedAt ?? '').localeCompare(a.lastSavedAt ?? '');
    });
  }, [leagues, activeSlotId]);

  const requestNewLeague = (mode: NewLeagueMode) => {
    // Slot allocation and overwrite confirmations live in the App handler —
    // a free slot preserves the current league, so no blanket warning here.
    onNewLeague(mode);
  };

  const submitJoin = () => {
    if (!trimmedJoinId) return;
    hapticSelection();
    onJoinLeague(trimmedJoinId);
  };

  const settingsButton = (
    <IconButton
      icon="settings"
      onPress={onOpenSettings}
      accessibilityLabel="Open settings"
      color={theme.brand}
      style={styles.settingsBtn}
    />
  );

  const content = (
    <>
      <View style={styles.hero}>
        <View style={styles.heroBadge}>
          <Icon name="trophy" size={36} color={theme.goldLight} />
        </View>
        <DisplayText style={styles.title}>DYNASTY HOOPS GM</DisplayText>
        <View style={styles.heroRule} />
        <Text style={styles.subtitle}>
          Build your dynasty one game day at a time.
        </Text>
      </View>

      <View style={styles.card}>
        <View style={[styles.cardStripe, { backgroundColor: heroColor }]} />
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
                {isMultiplayer && (
                  <Text style={styles.mpBadge}>MULTIPLAYER LEAGUE</Text>
                )}
              </View>
            </View>
            <Button
              label="CONTINUE SEASON"
              onPress={onContinue}
              accessibilityLabel="Continue season"
              style={styles.primaryBtn}
              textStyle={styles.primaryBtnText}
            />
          </>
        ) : (
          <Text style={styles.emptyText}>
            {cloudConfigured
              ? 'No league yet. Pick Single Player or Multiplayer, then choose your franchise.'
              : 'No league yet. Start a Single Player league and choose your franchise.'}
          </Text>
        )}

        <View style={styles.modeRow}>
          <Button
            label="SINGLE PLAYER"
            variant="secondary"
            onPress={() => {
              hapticSelection();
              requestNewLeague('single');
            }}
            accessibilityLabel="Start single player league"
            style={[styles.modeBtn, !hasLeague && styles.modeBtnPrimary, !cloudConfigured && styles.modeBtnFull]}
            textStyle={styles.modeBtnText}
          />
          {cloudConfigured && (
            <Button
              label="MULTIPLAYER"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                setMpOpen((prev) => !prev);
                setJoinOpen(false);
              }}
              accessibilityLabel="Multiplayer options"
              style={[styles.modeBtn, !hasLeague && styles.modeBtnPrimary]}
              textStyle={styles.modeBtnText}
            />
          )}
        </View>
        <Text style={styles.hint}>
          {cloudConfigured
            ? `${MODE_COPY.singleHint}\n${MODE_COPY.multiplayerHint}`
            : MODE_COPY.singleHint}
        </Text>
        <Button
          label="HOW TO PLAY"
          variant="secondary"
          onPress={() => {
            hapticSelection();
            setHelpOpen(true);
          }}
          accessibilityLabel="Open How to Play guide"
          style={styles.blockBtn}
          textStyle={styles.actionBtnText}
        />

        {mpOpen && (
          <View style={styles.mpPanel}>
            <Button
              label="CREATE LEAGUE"
              variant="secondary"
              onPress={() => {
                hapticSelection();
                requestNewLeague('multi');
              }}
              accessibilityLabel="Create multiplayer league"
              style={styles.blockBtn}
              textStyle={styles.actionBtnText}
            />
            <Text style={styles.hint}>
              {MODE_COPY.createLeagueHint}
            </Text>
            <Button
              label={joinOpen ? 'HIDE JOIN' : 'JOIN LEAGUE'}
              variant="secondary"
              onPress={() => {
                hapticSelection();
                setJoinOpen((prev) => !prev);
              }}
              accessibilityLabel="Join multiplayer league"
              style={styles.blockBtn}
              textStyle={styles.actionBtnText}
            />
            {joinOpen && (
              <View style={styles.joinBox}>
                <TextInput
                  style={styles.joinInput}
                  value={joinInput}
                  onChangeText={setJoinInput}
                  placeholder="Paste league code or ID"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onSubmitEditing={submitJoin}
                />
                <Button
                  label="JOIN"
                  variant="primary"
                  onPress={submitJoin}
                  disabled={!trimmedJoinId}
                  accessibilityLabel="Join league"
                  style={styles.joinBtn}
                  textStyle={styles.joinBtnText}
                />
              </View>
            )}
            {joinOpen && (
              <Text style={styles.hint}>
                {MODE_COPY.joinLeagueHint}
              </Text>
            )}
          </View>
        )}
      </View>

      {sortedLeagues.length > 0 && (
        <View style={styles.leaguesCard}>
          <SectionLabel>SAVED LEAGUES</SectionLabel>
          {sortedLeagues.map((info) => {
            const isActive = info.slotId === activeSlotId;
            const accent = info.logo?.primaryColor ?? theme.accent;
            return (
              <View key={info.slotId} style={styles.leagueRow}>
                <View
                  style={[styles.leagueBadge, { backgroundColor: withAlpha(accent, 0.18), borderColor: withAlpha(accent, 0.55) }]}
                >
                  {info.logo ? (
                    <TeamLogo logo={info.logo} size={34} />
                  ) : (
                    <Icon name="trophy" size={16} color={accent} />
                  )}
                </View>
                <View style={styles.leagueInfo}>
                  <View style={styles.leagueTitleRow}>
                    <Text style={styles.leagueName} numberOfLines={1}>
                      {info.teamName ?? info.leagueName ?? 'Saved league'}
                    </Text>
                    {info.kind === 'multiplayer' && (
                      <Text style={styles.leagueMp}>MP</Text>
                    )}
                    {isActive && <Text style={styles.leagueCurrent}>CURRENT</Text>}
                  </View>
                  <Text style={styles.leagueMeta} numberOfLines={1}>
                    {slotSubtitle(info)}
                  </Text>
                </View>
                {!isActive && (
                  <IconButton
                    icon="chevron-right"
                    onPress={() => {
                      hapticSelection();
                      onSelectLeague(info.slotId);
                    }}
                    accessibilityLabel={`Open ${info.teamName ?? info.leagueName ?? 'league'}`}
                    color={theme.textMuted}
                  />
                )}
                <IconButton
                  icon="trash"
                  onPress={() => onDeleteLeague(info.slotId)}
                  accessibilityLabel={`Delete ${info.teamName ?? info.leagueName ?? 'league'}`}
                  color={theme.danger}
                />
              </View>
            );
          })}
        </View>
      )}
    </>
  );

  // Scrollable + keyboard-aware body: small phones and the open keyboard
  // must not clip the menu (join field sits near the bottom).
  const body = (
    <KeyboardAvoidingView
      style={styles.body}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {content}
      </ScrollView>
    </KeyboardAvoidingView>
  );

  const helpModal = (
    <HowToPlayModal
      visible={helpOpen}
      onClose={() => setHelpOpen(false)}
      theme={theme}
      tradeDeadlineDay={deadlineDay}
      cloudConfigured={cloudConfigured}
      multiplayer={leagueIsMultiplayer}
      bothModes={!hasLeague && cloudConfigured}
    />
  );

  if (theme.mode === 'dark') {
    return (
      <View style={styles.screen}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image source={MAIN_MENU_BG} resizeMode="cover" style={styles.menuBgImage} />
        </View>
        {body}
        {settingsButton}
        {helpModal}
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Image
          source={MAIN_MENU_BG}
          resizeMode="cover"
          style={[styles.menuBgImage, styles.lightBgImage]}
        />
      </View>
      <View style={styles.lightOverlay} pointerEvents="none" />
      <View
        style={[styles.lightOrb, styles.lightOrbTop, { backgroundColor: withAlpha(heroColor, 0.14) }]}
        pointerEvents="none"
      />
      <View
        style={[
          styles.lightOrb,
          styles.lightOrbBottom,
          { backgroundColor: withAlpha(theme.goldLight, 0.16) },
        ]}
        pointerEvents="none"
      />
      {body}
      {settingsButton}
      {helpModal}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { flex: 1 },
  bodyScroll: { flex: 1 },
  bodyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: 20,
    paddingVertical: 12,
  },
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
    zIndex: 2,
  },
  hero: {
    alignItems: 'center',
    gap: 6,
  },
  heroBadge: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: withAlpha(t.goldLight, 0.16),
    borderWidth: 1.5,
    borderColor: withAlpha(t.goldLight, 0.5),
    marginBottom: 6,
    shadowColor: t.goldLight,
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  title: {
    color: t.brand,
    fontSize: 42,
    lineHeight: 46,
    letterSpacing: 2.2,
    textAlign: 'center',
  },
  menuBgImage: { width: '100%', height: '100%' },
  lightBgImage: { opacity: 0.16 },
  lightOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: withAlpha(t.bg, 0.55),
  },
  lightOrb: {
    position: 'absolute',
    borderRadius: 999,
  },
  lightOrbTop: {
    width: 260,
    height: 260,
    top: -90,
    right: -80,
  },
  lightOrbBottom: {
    width: 320,
    height: 320,
    bottom: -120,
    left: -110,
  },
  heroRule: {
    width: 48,
    height: 3,
    borderRadius: 2,
    backgroundColor: t.accent,
    marginVertical: 2,
  },
  subtitle: {
    color: t.textMuted,
    fontSize: 14,
    textAlign: 'center',
  },
  card: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: t.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    paddingTop: 22,
    paddingBottom: 16,
    paddingHorizontal: 16,
    gap: 10,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  cardStripe: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
  },
  teamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  teamInfo: { flex: 1 },
  teamName: { color: t.text, ...TYPE.title, fontSize: 20 },
  teamMeta: { color: t.textMuted, fontSize: 13, marginTop: 3 },
  mpBadge: {
    color: t.goldLight,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.2,
    marginTop: 4,
  },
  modeRow: { flexDirection: 'row', gap: 8 },
  modeBtn: { flex: 1, borderRadius: 12 },
  modeBtnFull: { flex: 1 },
  modeBtnPrimary: { borderWidth: 1.5, borderColor: t.accent },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  mpPanel: { gap: 8 },
  blockBtn: { borderRadius: 12, minHeight: 44, justifyContent: 'center' },
  actionBtnText: { fontSize: 13, fontWeight: '800', color: t.textBody },
  hint: {
    color: t.textMuted,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
  },
  joinBox: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  joinInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.inset,
    color: t.text,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  joinBtn: { borderRadius: 10, minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  joinBtnText: { fontSize: 13, fontWeight: '900', color: t.textBody },
  emptyText: {
    color: t.textBody,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: 2,
  },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 14,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  leaguesCard: {
    backgroundColor: t.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    padding: 14,
    gap: 8,
  },
  leagueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  leagueBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  leagueInfo: { flex: 1 },
  leagueTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  leagueName: { color: t.text, fontSize: 14, fontWeight: '800', flexShrink: 1 },
  leagueMp: {
    color: t.goldLight,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  leagueCurrent: {
    color: t.accent,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  leagueMeta: { color: t.textMuted, fontSize: 11, marginTop: 2 },
});
