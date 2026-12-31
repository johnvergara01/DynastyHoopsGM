import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { HowToPlayModal } from '../components/HowToPlayModal';
import { MenuBackground } from '../components/MenuBackgrounds';
import { TeamLogo } from '../components/TeamLogo';
import {
  Button,
  GradientOverlay,
  Icon,
  IconButton,
  SectionLabel,
  SoftGlow,
} from '../components/ui';
import { MODE_COPY } from '../app/helpCopy';
import { hapticSelection } from '../app/haptics';
import type { LeagueSnapshot } from '../engine/types';
import { validateLeaguePassword } from '../storage/cloudAccess';
import type { LeagueSlotInfo } from '../storage/leagueSlots';
import { withAlpha, TYPE, type Theme, useTheme } from '../theme';
import { extractLeagueId } from '../utils/leagueId';

/** 'single' = local-only league (never touches cloud); 'multi' = shared league. */
export type NewLeagueMode = 'single' | 'multi';

interface MainMenuScreenProps {
  snapshot: LeagueSnapshot;
  /** True once a league exists (rosters dealt). False on a fresh shell. */
  hasLeague: boolean;
  /** True only before the user has ever created a league (fresh install). */
  showHowToPlay: boolean;
  /** Supabase env vars present — multiplayer needs cloud sync. */
  cloudConfigured: boolean;
  /** Saved-league slots for the picker (empty on first run). */
  leagues: LeagueSlotInfo[];
  /** Slot id of the currently loaded league. */
  activeSlotId: string;
  onContinue: () => void;
  onNewLeague: (mode: NewLeagueMode, password?: string) => void;
  /** Loads another saved league slot. */
  onSelectLeague: (slotId: string) => void;
  /** Deletes a saved league slot (asks for confirmation). */
  onDeleteLeague: (slotId: string) => void;
  /** Joins a shared league by invite code (or pasted invite text) + optional password. */
  onJoinLeague: (leagueId: string, password?: string) => void;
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
  showHowToPlay,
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
  const { height: screenHeight } = useWindowDimensions();
  const [mpOpen, setMpOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  const heroColor = userTeam && hasLeague ? userTeam.logo.primaryColor : theme.accent;
  const isMultiplayer = snapshot.league.multiplayer !== false;
  const trimmedJoinId = extractLeagueId(joinInput);

  // Active league first, then most recently saved. Undealt shells are never
  // saved leagues, so ignore anything still marked as not dealt.
  const sortedLeagues = useMemo(() => {
    return [...leagues].filter((info) => info.dealt).sort((a, b) => {
      if (a.slotId === activeSlotId) return -1;
      if (b.slotId === activeSlotId) return 1;
      return (b.lastSavedAt ?? '').localeCompare(a.lastSavedAt ?? '');
    });
  }, [leagues, activeSlotId]);

  const requestNewLeague = (mode: NewLeagueMode) => {
    // Slot allocation and overwrite confirmations live in the App handler —
    // a free slot preserves the current league, so no blanket warning here.
    if (mode === 'multi') {
      const password = createPassword.trim();
      const passwordError = validateLeaguePassword(password || null);
      if (passwordError) {
        setCreateError(passwordError);
        return;
      }
      setCreateError(null);
      if (password) onNewLeague(mode, password);
      else onNewLeague(mode);
      return;
    }
    setCreateError(null);
    onNewLeague(mode);
  };

  const submitJoin = () => {
    if (!trimmedJoinId) return;
    hapticSelection();
    const password = joinPassword.trim();
    if (password) onJoinLeague(trimmedJoinId, password);
    else onJoinLeague(trimmedJoinId);
  };

  const content = (
    <>
      <View style={styles.heroZone}>
        <SoftGlow
          color={heroColor}
          size={260}
          opacity={theme.mode === 'dark' ? 0.3 : 0.16}
          style={styles.heroGlow}
        />
        <DisplayText style={styles.title}>DYNASTY HOOPS GM</DisplayText>
      </View>

      <View style={styles.cardShadow}>
        <View style={styles.card}>
          <GradientOverlay
            colors={[
              withAlpha(heroColor, theme.mode === 'dark' ? 0.24 : 0.12),
              'rgba(0,0,0,0)',
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          />
          <View style={[styles.cardStripe, { backgroundColor: heroColor }]} />
        {hasLeague && userTeam && (
          <>
            <View style={styles.teamRow}>
              <View style={styles.cardLogoWrap}>
                <SoftGlow
                  color={heroColor}
                  size={92}
                  opacity={theme.mode === 'dark' ? 0.42 : 0.22}
                  style={styles.cardLogoGlow}
                />
                <TeamLogo logo={userTeam.logo} size={48} />
              </View>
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
        )}

        <View style={styles.modeRow}>
          <Button
            label="SINGLE PLAYER"
            icon="user"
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
              icon="users"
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
        {showHowToPlay && (
          <Button
            label="HOW TO PLAY"
            icon="help"
            variant="secondary"
            onPress={() => {
              hapticSelection();
              setHelpOpen(true);
            }}
            accessibilityLabel="Open How to Play guide"
            style={styles.blockBtn}
            textStyle={styles.actionBtnText}
          />
        )}
        <Button
          label="SETTINGS"
          icon="settings"
          variant="ghost"
          onPress={onOpenSettings}
          accessibilityLabel="Open settings"
          style={styles.settingsMiniBtn}
          textStyle={styles.settingsMiniText}
        />

        {mpOpen && (
          <View style={styles.mpPanel}>
            <TextInput
              style={styles.joinInput}
              value={createPassword}
              onChangeText={(text) => {
                setCreatePassword(text);
                if (createError) setCreateError(null);
              }}
              placeholder="New league password (optional)"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            {createError && (
              <Text style={styles.error} accessibilityLiveRegion="polite">
                {createError}
              </Text>
            )}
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
              </View>
            )}
            {joinOpen && (
              <TextInput
                style={styles.joinInput}
                value={joinPassword}
                onChangeText={setJoinPassword}
                placeholder="League password (if set)"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                onSubmitEditing={submitJoin}
              />
            )}
            {joinOpen && (
              <Button
                label="JOIN"
                variant="primary"
                onPress={submitJoin}
                disabled={!trimmedJoinId}
                accessibilityLabel="Join league"
                style={styles.joinBtnFull}
                textStyle={styles.joinBtnText}
              />
            )}
            {joinOpen && (
              <Text style={styles.hint}>
                {MODE_COPY.joinLeagueHint}
              </Text>
            )}
          </View>
        )}
        </View>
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
                  color={theme.textMuted}
                  pressedColor={theme.danger}
                />
              </View>
            );
          })}
        </View>
      )}
      <View style={styles.tailZone} />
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
        contentContainerStyle={[styles.bodyContent, { paddingTop: screenHeight * 0.26 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {content}
      </ScrollView>
    </KeyboardAvoidingView>
  );

  return (
    <View style={styles.screen}>
      <MenuBackground
        theme={theme}
        accent={heroColor}
        secondary={hasLeague && userTeam ? userTeam.logo.secondaryColor : undefined}
      />
      {body}
      {showHowToPlay && (
        <HowToPlayModal
          visible={helpOpen}
          onClose={() => setHelpOpen(false)}
          theme={theme}
          cloudConfigured={cloudConfigured}
          bothModes={cloudConfigured}
        />
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  body: { flex: 1 },
  bodyScroll: { flex: 1 },
  bodyContent: {
    flexGrow: 1,
    gap: 16,
    paddingBottom: 12,
  },
  screen: {
    flex: 1,
    backgroundColor: t.bgDeep,
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 20,
  },
  heroZone: {
    flex: 1,
    minHeight: 140,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  heroGlow: {
    top: '50%',
    left: '50%',
    marginLeft: -130,
    marginTop: -130,
  },
  tailZone: {
    flex: 1,
    minHeight: 0,
  },
  settingsMiniBtn: {
    alignSelf: 'center',
    minHeight: 32,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  settingsMiniText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  title: {
    color: t.brand,
    fontSize: 42,
    lineHeight: 46,
    letterSpacing: 2.2,
    textAlign: 'center',
  },
  cardShadow: {
    borderRadius: 16,
    backgroundColor: t.card,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  card: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: t.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.16) : t.border,
    paddingTop: 22,
    paddingBottom: 16,
    paddingHorizontal: 16,
    gap: 10,
  },
  cardStripe: {
    position: 'absolute',
    top: 1,
    left: 1,
    right: 1,
    height: 4,
    borderTopLeftRadius: 15,
    borderTopRightRadius: 15,
  },
  teamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  cardLogoWrap: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cardLogoGlow: { top: -22, left: -22 },
  teamInfo: { flex: 1 },
  teamName: { color: t.text, ...TYPE.title, fontSize: 20 },
  teamMeta: { color: t.textMuted, fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'] },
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
  error: {
    color: t.danger,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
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
  joinBtnFull: { borderRadius: 10, minHeight: 44, justifyContent: 'center' },
  joinBtnText: { fontSize: 13, fontWeight: '900', color: t.textBody },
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
