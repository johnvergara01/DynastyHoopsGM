import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Theme, TYPE } from '../theme';
import { helpSections } from '../app/helpCopy';
import { Text } from './AppText';
import { Icon, ModalShell } from './ui';

interface HowToPlayModalProps {
  visible: boolean;
  onClose: () => void;
  theme: Theme;
  /** Exact trade deadline game day when the league schedule is known. */
  tradeDeadlineDay?: number;
  /** False when this build has no Supabase config and hides Multiplayer. */
  cloudConfigured?: boolean;
  /** True for a Multiplayer (shared) league; false for Single Player. */
  multiplayer?: boolean;
  /** Fresh install with no league yet: show both Single Player and Multiplayer guidance. */
  bothModes?: boolean;
}

/** Full How to Play guide, opened from Settings or the main menu. */
export function HowToPlayModal({
  visible,
  onClose,
  theme,
  tradeDeadlineDay,
  cloudConfigured = true,
  multiplayer = true,
  bothModes = false,
}: HowToPlayModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const sections = useMemo(
    () => helpSections({ cloudConfigured, multiplayer, bothModes, tradeDeadlineDay }),
    [cloudConfigured, multiplayer, bothModes, tradeDeadlineDay]
  );

  return (
    <ModalShell
      visible={visible}
      title="How to Play"
      onClose={onClose}
      closeLabel="Close How to Play"
      maxHeight="85%"
    >
      <ScrollView style={styles.helpScroll}>
        {sections.map((section) => (
          <View key={section.heading}>
            <View style={styles.headingRow}>
              <Icon name={section.icon} size={15} color={theme.goldLight} />
              <Text style={styles.helpHeading}>{section.heading}</Text>
            </View>
            {section.body.map((paragraph) => (
              <Text key={paragraph} style={styles.helpBody}>
                {paragraph}
              </Text>
            ))}
          </View>
        ))}
      </ScrollView>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  helpScroll: { flexShrink: 1, maxHeight: 440 },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
  },
  helpHeading: {
    color: t.goldLight,
    ...TYPE.cardTitle,
    letterSpacing: 1,
  },
  helpBody: { color: t.textBody, ...TYPE.meta, lineHeight: 18, marginTop: 4 },
});
