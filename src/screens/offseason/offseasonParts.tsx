/**
 * Offseason screen parts: live-draft pick timer and the progression line used
 * by the offseason report. Split from OffseasonScreen.tsx.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Animated,
  Easing,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { Text } from '../../components/AppText';
import { EmptyState, type IconName } from '../../components/ui';
import { useReducedMotion } from '../../components/menuBackgroundShared';
import { ChangeBar } from '../../components/charts';
import { useTheme } from '../../theme';
import { ratingValueColor } from '../../utils/grades';
import type { OffseasonProgressionEntry } from '../../engine/types';
import { makeStyles } from './offseasonStyles';

/** Live-draft pick timer; pulses and turns urgent in the last 10 seconds. */
export function PickTimer({
  secondsLeft,
  style,
  urgentStyle,
}: {
  secondsLeft: number;
  style: StyleProp<TextStyle>;
  urgentStyle?: StyleProp<TextStyle>;
}) {
  const reduced = useReducedMotion();
  const [pulse] = useState(() => new Animated.Value(0));
  const urgent = secondsLeft <= 10;
  useEffect(() => {
    if (!urgent || reduced) {
      pulse.setValue(0);
      return;
    }
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [urgent, reduced, pulse]);
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Text style={[style, urgent && urgentStyle]}>
        Pick timer {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
      </Text>
    </Animated.View>
  );
}

/** Compact empty-state row used inside offseason cards. */
export function EmptyRow({ icon, text }: { icon: IconName; text: string }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return <EmptyState icon={icon} title={text} style={styles.emptyCompact} />;
}

/** Two-button confirm dialog shared by the offseason phases. */
export function confirmAction(
  title: string,
  message: string,
  action: () => void,
  okLabel = 'Continue'
) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: okLabel, onPress: action },
  ]);
}

export function ProgressionLine({ e, maxAbs }: { e: OffseasonProgressionEntry; maxAbs?: number }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const d = e.after - e.before;
  return (
    <View style={styles.progRow}>
      <Text style={styles.progName} numberOfLines={1}>
        {e.name} <Text style={styles.progAge}>({e.age})</Text>
      </Text>
      <Text style={styles.progVals}>
        {e.before} → <Text style={{ color: ratingValueColor(e.after) }}>{e.after}</Text>
      </Text>
      <ChangeBar
        value={d}
        maxAbs={maxAbs}
        style={styles.progBar}
        accessibilityLabel={
          d > 0
            ? `${e.name} improved by ${d} overall`
            : d < 0
              ? `${e.name} dropped by ${Math.abs(d)} overall`
              : `${e.name} unchanged`
        }
      />
      <Text style={[styles.progDelta, d > 0 ? styles.up : d < 0 ? styles.down : styles.flat]}>
        {d > 0 ? `+${d}` : d === 0 ? '0' : `${d}`}
      </Text>
    </View>
  );
}
