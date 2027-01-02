import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/AppText';
import { TeamLogo } from '../../components/TeamLogo';
import { ModalShell } from '../../components/ui';
import { teamModeOf, TEAM_MODE_INFO, type TeamMode } from '../../engine/scouting';
import type { FutureDraftPick, Player, Team } from '../../engine/types';
import { Theme, useTheme } from '../../theme';
import { MODE_DOT } from './tradeModel';

interface TradePartnerPickerModalProps {
  visible: boolean;
  /** Which partner slot the picker is choosing for. */
  pickerTarget: 'partner' | 'third';
  onClose: () => void;
  teams: Team[];
  activePartnerId: string;
  activeThirdId: string;
  teamModes: Map<string, TeamMode>;
  players: Player[];
  salaryCap: number;
  futurePicks: FutureDraftPick[];
  onSelectTeam: (teamId: string) => void;
}

/** Jump straight to any franchise as trade partner or third team. */
export const TradePartnerPickerModal: React.FC<TradePartnerPickerModalProps> = ({
  visible,
  pickerTarget,
  onClose,
  teams,
  activePartnerId,
  activeThirdId,
  teamModes,
  players,
  salaryCap,
  futurePicks,
  onSelectTeam,
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <ModalShell
      visible={visible}
      title={pickerTarget === 'third' ? 'Choose Third Team' : 'Choose Trade Partner'}
      onClose={onClose}
      closeLabel="Close Trade Partner Picker"
      variant="sheet"
      maxHeight="85%"
    >
      <ScrollView style={styles.teamPickerScroll}>
        <View style={styles.teamPickerGrid}>
          {teams
            .filter((t) => !(pickerTarget === 'third' && t.id === activePartnerId))
            .map((t) => {
              const active =
                pickerTarget === 'third' ? t.id === activeThirdId : t.id === activePartnerId;
              const mode = teamModes.get(t.id) ?? teamModeOf(t, players, { salaryCap, futurePicks });
              return (
                <Pressable
                  key={t.id}
                  style={({ pressed }) => [
                    styles.teamPickChip,
                    active && styles.teamPickChipActive,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => onSelectTeam(t.id)}
                >
                  <TeamLogo logo={t.logo} size={22} />
                  <View style={styles.teamPickInfo}>
                    <Text
                      style={[styles.teamPickText, active && styles.teamPickTextActive]}
                      numberOfLines={1}
                    >
                      {t.city} {t.name}
                    </Text>
                    <Text style={styles.teamPickSub} numberOfLines={1}>
                      <Text style={{ color: MODE_DOT[mode](theme) }}>●</Text>{' '}
                      {t.wins}-{t.losses} · {TEAM_MODE_INFO[mode].label}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
        </View>
      </ScrollView>
    </ModalShell>
  );
};

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    teamPickerScroll: {
      flexShrink: 1,
      maxHeight: 440,
      paddingHorizontal: 12,
    },
    teamPickerGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingTop: 12,
    },
    teamPickChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: t.inset,
      borderWidth: 1,
      borderColor: t.borderSoft,
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 10,
      width: '48%',
    },
    teamPickChipActive: {
      borderColor: t.brand,
      backgroundColor: t.card,
    },
    teamPickInfo: {
      flex: 1,
    },
    teamPickText: {
      color: t.textBody,
      fontSize: 13,
      fontWeight: '800',
    },
    teamPickTextActive: {
      color: t.text,
    },
    teamPickSub: {
      color: t.textDim,
      fontSize: 11,
      marginTop: 2,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    pressed: { opacity: 0.7 },
  });
