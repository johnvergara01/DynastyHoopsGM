import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity } from 'react-native';
import { Text } from '../../components/AppText';
import { ModalShell } from '../../components/ui';
import {
  DEF_PRESETS,
  DEF_STYLE_DETAILS,
  defStyleOf,
  OFF_PRESETS,
  OFF_STYLE_DETAILS,
  offStyleOf,
  type OffStyle,
} from '../../engine/teamStyle';
import type { DefensiveSchemeStyle, Team, TeamStrategy } from '../../engine/types';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface StylePickerModalProps {
  axis: 'offense' | 'defense' | null;
  selectedTeam: Team | null;
  onUpdateStrategy?: (patch: Partial<TeamStrategy>) => void;
  onClose: () => void;
}

/** Offense or defense scheme picker sheet for the selected team. */
export function StylePickerModal({
  axis,
  selectedTeam,
  onUpdateStrategy,
  onClose,
}: StylePickerModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  if (!axis) return null;
  return (
    <ModalShell
      visible
      onClose={onClose}
      closeLabel="Close style picker"
      title={axis === 'offense' ? 'Select Offense Style' : 'Select Defense Style'}
      variant="sheet"
    >
      <ScrollView style={styles.teamPickerScroll}>
        {axis === 'offense' &&
          (Object.keys(OFF_STYLE_DETAILS) as OffStyle[]).map((key) => {
            const info = OFF_STYLE_DETAILS[key];
            const active = selectedTeam && offStyleOf(selectedTeam.strategy) === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.styleOptionCard, active && styles.styleOptionCardActive]}
                onPress={() => {
                  const p = OFF_PRESETS[key];
                  onUpdateStrategy?.({
                    pace: p.pace,
                    threePointRate: p.threePointRate,
                    offStyle: key,
                  });
                  onClose();
                }}
              >
                <Text style={styles.styleOptionTitle}>
                  {info.label} {active ? '✓' : ''}
                </Text>
                <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
              </TouchableOpacity>
            );
          })}
        {axis === 'defense' &&
          (Object.keys(DEF_STYLE_DETAILS) as DefensiveSchemeStyle[]).map((key) => {
            const info = DEF_STYLE_DETAILS[key];
            const active = selectedTeam && defStyleOf(selectedTeam) === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.styleOptionCard, active && styles.styleOptionCardActive]}
                onPress={() => {
                  onUpdateStrategy?.({
                    defensiveScheme: DEF_PRESETS[key].scheme,
                    defStyle: key,
                  });
                  onClose();
                }}
              >
                <Text style={styles.styleOptionTitle}>
                  {info.label} {active ? '✓' : ''}
                </Text>
                <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
                <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
                <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
              </TouchableOpacity>
            );
          })}
      </ScrollView>
    </ModalShell>
  );
}
