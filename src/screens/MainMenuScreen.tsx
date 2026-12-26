import React, { useMemo } from 'react';
import { Alert, Image, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import { Button, Icon, IconButton } from '../components/ui';
import type { LeagueSnapshot } from '../engine/types';
import { withAlpha, TYPE, type Theme, useTheme } from '../theme';

const MAIN_MENU_BG = require('../../assets/main-menu-bg.jpg');

interface MainMenuScreenProps {
  snapshot: LeagueSnapshot;
  /** True once a league exists (rosters dealt). False on a fresh shell. */
  hasLeague: boolean;
  onContinue: () => void;
  onNewLeague: () => void;
  /** Opens the shared settings hub. */
  onOpenSettings: () => void;
}

/** Title screen shown on app load: continue the season, start over, or open settings. */
export function MainMenuScreen({
  snapshot,
  hasLeague,
  onContinue,
  onNewLeague,
  onOpenSettings,
}: MainMenuScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const userTeam =
    snapshot.teams.find((t) => t.id === snapshot.userTeamId) ?? snapshot.teams[0];
  const heroColor = userTeam && hasLeague ? userTeam.logo.primaryColor : theme.accent;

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

  const content = (
    <>
      <IconButton
        icon="settings"
        onPress={onOpenSettings}
        accessibilityLabel="Open settings"
        color={theme.brand}
        style={styles.settingsBtn}
      />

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
              </View>
            </View>
            <Button
              label="CONTINUE SEASON"
              onPress={onContinue}
              accessibilityLabel="Continue season"
              style={styles.primaryBtn}
              textStyle={styles.primaryBtnText}
            />
            <Button
              label="NEW LEAGUE"
              variant="secondary"
              onPress={requestNewLeague}
              accessibilityLabel="Start new league"
              style={styles.secondaryBtn}
              textStyle={styles.secondaryBtnText}
            />
          </>
        ) : (
          <>
            <Text style={styles.emptyText}>
              No league yet. Pick a franchise and start your first season.
            </Text>
            <Button
              label="START NEW LEAGUE"
              onPress={requestNewLeague}
              accessibilityLabel="Start new league"
              style={styles.primaryBtn}
              textStyle={styles.primaryBtnText}
            />
          </>
        )}
      </View>
    </>
  );

  if (theme.mode === 'dark') {
    return (
      <View style={styles.screen}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image source={MAIN_MENU_BG} resizeMode="cover" style={styles.menuBgImage} />
        </View>
        {content}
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
      {content}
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
  secondaryBtn: {
    borderRadius: 12,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
});
