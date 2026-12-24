import React, { useMemo } from 'react';
import { ActivityIndicator, Modal, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import type { Theme } from '../theme';

interface BusyOverlayProps {
  visible: boolean;
  label: string | null;
  theme: Theme;
}

/** Full-screen busy overlay shown while CPU-heavy work runs. */
export function BusyOverlay({ visible, label, theme }: BusyOverlayProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.busyOverlay}>
        <ActivityIndicator size="large" color={theme.brand} />
        <Text style={styles.busyText}>{label}</Text>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  busyOverlay: {
    flex: 1,
    backgroundColor: t.overlay,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
  },
  busyText: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
  },
});
