import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { Icon } from '../components/ui';
import type { Theme } from '../theme';

interface BusyOverlayProps {
  visible: boolean;
  label: string | null;
  theme: Theme;
}

/** Full-screen busy overlay shown while CPU-heavy work runs. */
export function BusyOverlay({ visible, label, theme }: BusyOverlayProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!visible) return;
    let stopped = false;
    let loop: Animated.CompositeAnimation | null = null;
    progress.setValue(0);
    const run = () => {
      loop = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: 1200,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        })
      );
      loop.start();
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (stopped) return;
        if (reduced) progress.setValue(0.42);
        else run();
      })
      .catch(() => {
        if (!stopped) run();
      });
    return () => {
      stopped = true;
      loop?.stop();
    };
  }, [visible, progress]);

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-64, 200],
  });

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.busyOverlay}>
        <View style={styles.busyCard}>
          <View style={styles.busyIconWrap}>
            <Icon name="bolt" size={24} color={theme.brand} />
          </View>
          <Text style={styles.busyText}>{label}</Text>
          <View style={styles.busyTrack}>
            <Animated.View
              style={[styles.busyBar, { transform: [{ translateX }] }]}
            />
          </View>
        </View>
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
    padding: 24,
  },
  busyCard: {
    alignItems: 'center',
    gap: 12,
    minWidth: 230,
    maxWidth: 320,
    backgroundColor: t.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 20,
    paddingHorizontal: 20,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  busyIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
  },
  busyText: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  busyTrack: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: t.inset,
    overflow: 'hidden',
  },
  busyBar: {
    width: 64,
    height: 4,
    borderRadius: 2,
    backgroundColor: t.brand,
  },
});
