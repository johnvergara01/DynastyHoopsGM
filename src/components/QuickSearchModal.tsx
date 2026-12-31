import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { hapticSelection } from '../app/haptics';
import type { Player, Team } from '../engine/types';
import { TYPE, useTheme, withAlpha, type Theme } from '../theme';
import { Text } from './AppText';
import { TeamLogo } from './TeamLogo';
import { EmptyState, Icon, ModalShell, PressableScale, SectionLabel, type IconName } from './ui';

export type QuickSearchScreen =
  | 'hub'
  | 'roster'
  | 'trade'
  | 'league'
  | 'standings'
  | 'schedule'
  | 'draft'
  | 'playoffs'
  | 'settings'
  | 'sync';

interface QuickSearchModalProps {
  visible: boolean;
  players: Player[];
  teams: Team[];
  userTeamId: string;
  onClose: () => void;
  onSelectPlayer: (player: Player) => void;
  onSelectTeam: (team: Team) => void;
  onSelectScreen: (screen: QuickSearchScreen) => void;
}

interface ScreenResult {
  id: QuickSearchScreen;
  label: string;
  hint: string;
  icon: IconName;
  keys: string;
}

const SCREENS: ScreenResult[] = [
  { id: 'hub', label: 'Hub', hint: 'Dashboard, sim controls and goals', icon: 'home', keys: 'home dashboard sim' },
  { id: 'roster', label: 'Roster', hint: 'Lineups, contracts and player cards', icon: 'roster', keys: 'team players lineup' },
  { id: 'trade', label: 'Trade', hint: 'Build trades and review offers', icon: 'trade', keys: 'trades offers picks' },
  { id: 'standings', label: 'Standings', hint: 'League standings and leaders', icon: 'star', keys: 'league table ranks leaders' },
  { id: 'schedule', label: 'Schedule', hint: 'Calendar, scores and box scores', icon: 'info', keys: 'league calendar games' },
  { id: 'draft', label: 'Draft', hint: 'Prospects, board and mock draft', icon: 'bolt', keys: 'league prospects scouting' },
  { id: 'playoffs', label: 'Playoffs', hint: 'Bracket and playoff results', icon: 'trophy', keys: 'league bracket finals' },
  { id: 'league', label: 'League News', hint: 'News wire, history and awards', icon: 'league', keys: 'league news history' },
  { id: 'settings', label: 'Settings', hint: 'Appearance, feedback and league', icon: 'settings', keys: 'prefs options appearance' },
  { id: 'sync', label: 'Sync server', hint: 'Refresh league data and server time', icon: 'sync', keys: 'cloud refresh' },
];

function matches(haystack: string, tokens: string[]): boolean {
  return tokens.every((token) => haystack.includes(token));
}

/** Global quick search for players, teams, and screens. */
export function QuickSearchModal({
  visible,
  players,
  teams,
  userTeamId,
  onClose,
  onSelectPlayer,
  onSelectTeam,
  onSelectScreen,
}: QuickSearchModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [query, setQuery] = useState('');
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hasQuery = tokens.length > 0;

  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const screenResults = useMemo(() => {
    if (!hasQuery) return SCREENS;
    return SCREENS.filter((screen) =>
      matches(`${screen.label} ${screen.hint} ${screen.keys}`.toLowerCase(), tokens)
    );
  }, [hasQuery, tokens]);

  const playerResults = useMemo(() => {
    if (!hasQuery) return [];
    const found = players.filter((player) => {
      const team = player.teamId ? teamMap.get(player.teamId) : undefined;
      const haystack = [
        player.firstName,
        player.lastName,
        player.position,
        player.secondaryPosition ?? '',
        team?.abbreviation ?? 'free agent',
        team?.city ?? '',
        team?.name ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return matches(haystack, tokens);
    });
    return [...found]
      .sort(
        (a, b) =>
          (b.teamId === userTeamId ? 1 : 0) - (a.teamId === userTeamId ? 1 : 0) ||
          b.ratings.overall - a.ratings.overall
      )
      .slice(0, 12);
  }, [hasQuery, players, teamMap, tokens, userTeamId]);

  const teamResults = useMemo(() => {
    if (!hasQuery) return [];
    const found = teams.filter((team) =>
      matches(`${team.city} ${team.name} ${team.abbreviation}`.toLowerCase(), tokens)
    );
    return [...found]
      .sort(
        (a, b) =>
          (b.id === userTeamId ? 1 : 0) - (a.id === userTeamId ? 1 : 0) ||
          a.city.localeCompare(b.city) ||
          a.name.localeCompare(b.name)
      )
      .slice(0, 10);
  }, [hasQuery, teams, tokens, userTeamId]);

  const noResults =
    hasQuery &&
    screenResults.length === 0 &&
    playerResults.length === 0 &&
    teamResults.length === 0;

  const choosePlayer = (player: Player) => {
    hapticSelection();
    onSelectPlayer(player);
    onClose();
  };
  const chooseTeam = (team: Team) => {
    hapticSelection();
    onSelectTeam(team);
    onClose();
  };
  const chooseScreen = (screen: QuickSearchScreen) => {
    hapticSelection();
    onSelectScreen(screen);
    onClose();
  };

  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close quick search"
      title="Quick Search"
      maxHeight="88%"
      variant="sheet"
    >
      <View style={styles.inputWrap}>
        <Icon name="search" size={18} color={theme.textMuted} />
        <TextInput
          style={styles.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search players, teams, or screens"
          placeholderTextColor={theme.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="search"
          accessibilityLabel="Search players, teams, and screens"
        />
        {query.length > 0 && (
          <PressableScale
            style={styles.clearBtn}
            pressedStyle={styles.pressed}
            onPress={() => {
              hapticSelection();
              setQuery('');
            }}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <Icon name="close" size={14} color={theme.textMuted} />
          </PressableScale>
        )}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {noResults ? (
          <EmptyState
            icon="search"
            title="No players, teams, or screens match that search."
            hint="Try a player name, team city, or screen name."
          />
        ) : null}

        {playerResults.length > 0 && (
          <View style={styles.section}>
            <SectionLabel>PLAYERS</SectionLabel>
            {playerResults.map((player) => {
              const team = player.teamId ? teamMap.get(player.teamId) : undefined;
              return (
                <PressableScale
                  key={player.id}
                  style={styles.row}
                  pressedStyle={styles.pressed}
                  onPress={() => choosePlayer(player)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${player.firstName} ${player.lastName}, ${player.position}, ${
                    team ? `${team.city} ${team.name}` : 'free agent'
                  }`}
                >
                  <View style={styles.rowLogo}>
                    {team ? (
                      <TeamLogo logo={team.logo} size={26} />
                    ) : (
                      <Icon name="user" size={20} color={theme.textMuted} />
                    )}
                  </View>
                  <View style={styles.rowBody}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {player.firstName} {player.lastName}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {player.position}
                      {player.secondaryPosition ? `/${player.secondaryPosition}` : ''} ·{' '}
                      {team?.abbreviation ?? 'FA'} · OVR {player.ratings.overall}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={14} color={theme.textDim} />
                </PressableScale>
              );
            })}
          </View>
        )}

        {teamResults.length > 0 && (
          <View style={styles.section}>
            <SectionLabel>TEAMS</SectionLabel>
            {teamResults.map((team) => (
              <PressableScale
                key={team.id}
                style={styles.row}
                pressedStyle={styles.pressed}
                onPress={() => chooseTeam(team)}
                accessibilityRole="button"
                accessibilityLabel={`Open ${team.city} ${team.name} roster`}
              >
                <View style={styles.rowLogo}>
                  <TeamLogo logo={team.logo} size={26} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {team.city} {team.name}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {team.abbreviation} · {team.conference} · {team.wins}-{team.losses}
                  </Text>
                </View>
                <Icon name="chevron-right" size={14} color={theme.textDim} />
              </PressableScale>
            ))}
          </View>
        )}

        {screenResults.length > 0 && (
          <View style={styles.section}>
            <SectionLabel>{hasQuery ? 'SCREENS' : 'JUMP TO'}</SectionLabel>
            {screenResults.map((screen) => (
              <PressableScale
                key={screen.id}
                style={styles.row}
                pressedStyle={styles.pressed}
                onPress={() => chooseScreen(screen.id)}
                accessibilityRole="button"
                accessibilityLabel={`${screen.label}: ${screen.hint}`}
              >
                <View style={styles.screenIcon}>
                  <Icon name={screen.icon} size={18} color={theme.accentText} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {screen.label}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {screen.hint}
                  </Text>
                </View>
                <Icon name="chevron-right" size={14} color={theme.textDim} />
              </PressableScale>
            ))}
          </View>
        )}
      </ScrollView>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: t.inset,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.border,
      paddingHorizontal: 12,
      marginBottom: 8,
    },
    input: {
      flex: 1,
      minHeight: 44,
      color: t.text,
      fontSize: 15,
      fontWeight: '600',
      paddingVertical: 8,
    },
    clearBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: withAlpha(t.text, 0.08),
    },
    scroll: { flexGrow: 0 },
    scrollContent: { paddingBottom: 12, gap: 12 },
    section: { gap: 6 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: t.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.borderSoft,
      paddingVertical: 8,
      paddingHorizontal: 10,
      minHeight: 52,
    },
    rowLogo: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.inset,
    },
    screenIcon: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.accentSoft,
      borderWidth: 1,
      borderColor: t.accentBorder,
    },
    rowBody: { flex: 1, gap: 2 },
    rowTitle: { ...TYPE.body, color: t.text, fontWeight: '700' },
    rowSub: { ...TYPE.small, color: t.textMuted },
    pressed: { opacity: 0.82 },
  });
