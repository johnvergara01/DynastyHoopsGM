import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { Icon } from '../components/ui';
import { hubTourSteps } from './helpCopy';
import { textOn, withAlpha, type Theme } from '../theme';

interface HubTourModalProps {
  onFinish: () => void;
  theme: Theme;
  /** True for a Multiplayer league; false for Single Player. */
  multiplayer?: boolean;
}

/** Short first-run walkthrough of the Hub. Mounted only while it is shown. */
export function HubTourModal({ onFinish, theme, multiplayer = false }: HubTourModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const steps = useMemo(() => hubTourSteps(multiplayer), [multiplayer]);
  const [step, setStep] = useState(0);
  const current = steps[step];
  const isLast = step === steps.length - 1;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onFinish}>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onFinish}
          accessibilityRole="button"
          accessibilityLabel="Skip Hub tour"
        />
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.headerRow}>
            <Text style={styles.eyebrow}>HUB TOUR</Text>
            <Text style={styles.stepCount}>
              {step + 1} of {steps.length}
            </Text>
          </View>
          <View style={styles.dots} accessible={false}>
            {steps.map((s, index) => (
              <View
                key={s.title}
                style={[styles.dot, index === step ? styles.dotActive : styles.dotIdle]}
              />
            ))}
          </View>
          <View style={styles.badge}>
            <Icon name={current.icon} size={24} color={theme.accentText} />
          </View>
          <DisplayText style={styles.title}>{current.title}</DisplayText>
          <Text style={styles.body}>{current.body}</Text>
          <View style={styles.footer}>
            <Pressable
              onPress={onFinish}
              accessibilityRole="button"
              accessibilityLabel="Skip Hub tour"
              style={({ pressed }) => [styles.skipBtn, pressed && styles.pressed]}
            >
              <Text style={styles.skipText}>Skip</Text>
            </Pressable>
            <View style={styles.navRow}>
              {step > 0 && (
                <Pressable
                  onPress={() => setStep((s) => Math.max(0, s - 1))}
                  accessibilityRole="button"
                  accessibilityLabel="Previous tour step"
                  style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.backText}>Back</Text>
                </Pressable>
              )}
              <Pressable
                onPress={() => {
                  if (isLast) onFinish();
                  else setStep((s) => Math.min(steps.length - 1, s + 1));
                }}
                accessibilityRole="button"
                accessibilityLabel={isLast ? 'Finish Hub tour' : 'Next tour step'}
                style={({ pressed }) => [styles.nextBtn, pressed && styles.pressed]}
              >
                <Text style={[styles.nextText, { color: textOn(theme.accent) }]}>
                  {isLast ? 'Done' : 'Next'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: t.overlayHeavy,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    card: {
      width: '100%',
      maxWidth: 380,
      backgroundColor: t.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.border,
      padding: 20,
      gap: 8,
      shadowColor: '#000000',
      shadowOpacity: 0.3,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: 10,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    eyebrow: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.4,
    },
    stepCount: {
      color: t.textMuted,
      fontSize: 12,
      fontWeight: '700',
    },
    dots: {
      flexDirection: 'row',
      gap: 6,
    },
    dot: {
      height: 5,
      borderRadius: 999,
      flex: 1,
    },
    dotActive: {
      backgroundColor: t.accent,
    },
    dotIdle: {
      backgroundColor: t.border,
    },
    badge: {
      width: 48,
      height: 48,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: withAlpha(t.accent, t.mode === 'dark' ? 0.22 : 0.14),
      marginTop: 6,
    },
    title: {
      color: t.text,
      fontSize: 28,
      lineHeight: 32,
    },
    body: {
      color: t.textBody,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '500',
    },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 10,
      gap: 8,
    },
    navRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    skipBtn: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 6,
    },
    skipText: {
      color: t.textMuted,
      fontSize: 13,
      fontWeight: '700',
    },
    backBtn: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.inset,
    },
    backText: {
      color: t.textBody,
      fontSize: 13,
      fontWeight: '800',
    },
    nextBtn: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 18,
      borderRadius: 999,
      backgroundColor: t.accent,
    },
    nextText: {
      fontSize: 13,
      fontWeight: '800',
    },
    pressed: {
      opacity: 0.8,
    },
  });
