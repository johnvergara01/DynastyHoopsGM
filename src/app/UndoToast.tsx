import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { Icon } from '../components/ui';
import { textOn, withAlpha, type Theme } from '../theme';

interface UndoToastProps {
  /** Action label (e.g. "Player waived"). Null hides the toast. */
  label: string | null;
  onUndo: () => void;
  onDismiss: () => void;
  theme: Theme;
}

/** Bottom toast shown after a roster move, with one tap to undo it. */
export function UndoToast({ label, onUndo, onDismiss, theme }: UndoToastProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!label) return;
    let stopped = false;
    opacity.setValue(0);
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (stopped) return;
        if (reduced) {
          opacity.setValue(1);
        } else {
          Animated.timing(opacity, {
            toValue: 1,
            duration: 160,
            useNativeDriver: true,
          }).start();
        }
      })
      .catch(() => {
        if (!stopped) opacity.setValue(1);
      });
    const timer = setTimeout(() => {
      if (!stopped) onDismiss();
    }, 6000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [label, opacity, onDismiss]);

  if (!label) return null;

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <Animated.View
        style={[styles.card, { opacity }]}
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${label}. Undo available.`}
      >
        <View style={styles.iconWrap}>
          <Icon name="check" size={16} color={theme.success} />
        </View>
        <Text style={styles.label} numberOfLines={2}>
          {label}
        </Text>
        <Pressable
          onPress={onUndo}
          accessibilityRole="button"
          accessibilityLabel={`Undo: ${label}`}
          style={({ pressed }) => [styles.undoBtn, pressed && styles.pressed]}
        >
          <Text style={[styles.undoText, { color: textOn(theme.accent) }]}>Undo</Text>
        </Pressable>
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss undo"
          hitSlop={10}
          style={styles.closeBtn}
        >
          <Icon name="close" size={16} color={theme.textMuted} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 88,
      alignItems: 'center',
      paddingHorizontal: 16,
      zIndex: 20,
      elevation: 12,
    },
    card: {
      width: '100%',
      maxWidth: 520,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: t.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.accentBorder,
      paddingVertical: 10,
      paddingLeft: 12,
      paddingRight: 8,
      shadowColor: '#000000',
      shadowOpacity: 0.25,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    iconWrap: {
      width: 28,
      height: 28,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: withAlpha(t.success, 0.16),
    },
    label: {
      flex: 1,
      color: t.text,
      fontSize: 13,
      fontWeight: '700',
    },
    undoBtn: {
      minHeight: 36,
      justifyContent: 'center',
      borderRadius: 999,
      paddingHorizontal: 14,
      backgroundColor: t.accent,
    },
    undoText: {
      fontSize: 13,
      fontWeight: '800',
    },
    closeBtn: {
      width: 32,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 999,
    },
    pressed: {
      opacity: 0.8,
    },
  });
