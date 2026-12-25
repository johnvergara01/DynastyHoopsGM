import React, { useMemo } from 'react';
import { Alert, ImageBackground, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import type { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';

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
      <TouchableOpacity
        style={styles.settingsBtn}
        onPress={onOpenSettings}
        accessibilityRole="button"
        accessibilityLabel="Open settings"
      >
        <Text style={styles.settingsBtnText} importantForAccessibility="no">
          {'\u2699\uFE0E'}
        </Text>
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
    </>
  );

  if (theme.mode === 'dark') {
    return (
      <ImageBackground
        source={MAIN_MENU_BG}
        resizeMode="cover"
        style={styles.screen}
      >
        {content}
      </ImageBackground>
    );
  }

  return <View style={styles.screen}>{content}</View>;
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
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBtnText: {
    color: t.textBody,
    fontSize: 22,
    lineHeight: 26,
    textAlign: 'center',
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
});
