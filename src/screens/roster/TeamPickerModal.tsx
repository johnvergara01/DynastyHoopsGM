import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { TeamLogo } from '../../components/TeamLogo';
import { Icon, ModalShell } from '../../components/ui';
import type { Team } from '../../engine/types';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface TeamPickerModalProps {
  visible: boolean;
  onClose: () => void;
  playersCount: number;
  watchlistCount: number;
  sortedTeams: Team[];
  userTeamId: string;
  selectedScope: string;
  onSelectScope: (scope: string) => void;
  /** Offseason free agency is open. Hidden during re-sign, lottery and draft. */
  showFreeAgents?: boolean;
}

/** Jump straight to any franchise, free agency, all players or the watchlist. */
export function TeamPickerModal({
  visible,
  onClose,
  playersCount,
  watchlistCount,
  sortedTeams,
  userTeamId,
  selectedScope,
  onSelectScope,
  showFreeAgents = true,
}: TeamPickerModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close team picker"
      title="Choose Team"
      variant="sheet"
    >
      <ScrollView style={styles.teamPickerScroll}>
        <View style={styles.teamPickerGrid}>
          <TouchableOpacity
            style={[
              styles.teamPickChip,
              selectedScope === 'ALL_PLAYERS' && styles.teamPickChipActive,
            ]}
            onPress={() => {
              onSelectScope('ALL_PLAYERS');
              onClose();
            }}
          >
            <Text
              style={[
                styles.teamPickText,
                selectedScope === 'ALL_PLAYERS' && styles.teamPickTextActive,
              ]}
            >
              All Players ({playersCount})
            </Text>
          </TouchableOpacity>
          {showFreeAgents && (
            <TouchableOpacity
              style={[
                styles.teamPickChip,
                selectedScope === 'FREE_AGENTS' && styles.teamPickChipActive,
              ]}
              onPress={() => {
                onSelectScope('FREE_AGENTS');
                onClose();
              }}
            >
              <Text
                style={[
                  styles.teamPickText,
                  selectedScope === 'FREE_AGENTS' && styles.teamPickTextActive,
                ]}
              >
                Free Agents
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[
              styles.teamPickChip,
              selectedScope === 'WATCHLIST' && styles.teamPickChipActive,
            ]}
            onPress={() => {
              onSelectScope('WATCHLIST');
              onClose();
            }}
          >
            <Text
              style={[
                styles.teamPickText,
                selectedScope === 'WATCHLIST' && styles.teamPickTextActive,
              ]}
            >
              Watchlist ({watchlistCount})
            </Text>
          </TouchableOpacity>
          {sortedTeams.map((t) => {
            const active = t.id === selectedScope;
            return (
              <TouchableOpacity
                key={t.id}
                style={[styles.teamPickChip, active && styles.teamPickChipActive]}
                onPress={() => {
                  onSelectScope(t.id);
                  onClose();
                }}
              >
                <TeamLogo logo={t.logo} size={18} />
                <Text
                  style={[styles.teamPickText, active && styles.teamPickTextActive]}
                  numberOfLines={1}
                >
                  {t.city} {t.name}
                </Text>
                {t.id === userTeamId && (
                  <Icon name="star-filled" size={11} color={theme.goldLight} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
    </ModalShell>
  );
}
