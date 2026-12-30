import React, { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { ModalShell } from '../../components/ui';
import {
  DEF_STYLE_DETAILS,
  OFF_STYLE_DETAILS,
  type OffStyle,
} from '../../engine/teamStyle';
import type { DefensiveSchemeStyle } from '../../engine/types';
import { TRAINING_FOCUSES, TRAINING_INTENSITIES } from '../../engine/training';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface StyleGuideModalProps {
  visible: boolean;
  onClose: () => void;
}

/** Reference sheet for team styles, training focus and training intensity. */
export function StyleGuideModal({ visible, onClose }: StyleGuideModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close style guide"
      title="Team Style & Training Guide"
    >
      <ScrollView style={styles.teamPickerScroll}>
        <Text style={styles.modalSection}>OFFENSE</Text>
        {(Object.keys(OFF_STYLE_DETAILS) as OffStyle[]).map((key) => {
          const info = OFF_STYLE_DETAILS[key];
          return (
            <View key={key} style={styles.styleOptionCard}>
              <Text style={styles.styleOptionTitle}>{info.label}</Text>
              <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
              <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
              <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
            </View>
          );
        })}
        <Text style={[styles.modalSection, { marginTop: 10 }]}>DEFENSE</Text>
        {(Object.keys(DEF_STYLE_DETAILS) as DefensiveSchemeStyle[]).map((key) => {
          const info = DEF_STYLE_DETAILS[key];
          return (
            <View key={key} style={styles.styleOptionCard}>
              <Text style={styles.styleOptionTitle}>{info.label}</Text>
              <Text style={styles.styleOptionMeta}>+ {info.pros}</Text>
              <Text style={styles.styleOptionMeta}>- {info.cons}</Text>
              <Text style={styles.styleOptionIdeal}>Ideal: {info.idealFor}</Text>
            </View>
          );
        })}
        <Text style={[styles.modalSection, { marginTop: 12 }]}>TRAINING</Text>
        <View style={styles.styleOptionCard}>
          <Text style={styles.styleOptionTitle}>How training works</Text>
          <Text style={styles.styleOptionMeta}>
            Runs every 10th game day. Every rostered player takes the fatigue cost, even with
            no gain. Only players below their potential improve, and gains slow as they near
            their ceiling. Tired players play worse and have a slightly higher injury risk.
          </Text>
          <Text style={styles.styleOptionIdeal}>
            AUTO picks the best team style and training for your current roster.
          </Text>
        </View>
        <Text style={styles.modalSection}>TRAINING FOCUS</Text>
        {TRAINING_FOCUSES.map((f) => (
          <View key={f.value} style={styles.styleOptionCard}>
            <Text style={styles.styleOptionTitle}>{f.label}</Text>
            <Text style={styles.styleOptionMeta}>{f.description}</Text>
          </View>
        ))}
        <Text style={styles.modalSection}>TRAINING INTENSITY</Text>
        {TRAINING_INTENSITIES.map((it) => (
          <View key={it.value} style={styles.styleOptionCard}>
            <Text style={styles.styleOptionTitle}>{it.label}</Text>
            <Text style={styles.styleOptionMeta}>{it.description}</Text>
          </View>
        ))}
      </ScrollView>
    </ModalShell>
  );
}
