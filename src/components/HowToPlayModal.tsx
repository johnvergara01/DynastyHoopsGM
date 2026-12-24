import React, { useMemo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Theme } from '../theme';
import { Text } from './AppText';

const HELP_SECTIONS: { heading: string; body: string }[] = [
  {
    heading: 'THE LOOP',
    body: "Sim game days from the Dashboard to advance the season. Your team's games are simulated automatically — you live in the front office, not on the court.",
  },
  {
    heading: 'ROSTER',
    body: 'Manage minutes and starters in Roster → Edit Lineup. Set a team style that fits your roster (young/fast teams play Fast, shooting teams go Perimeter, etc.) — mismatched styles underperform. Long-press any player for a quick view; star players onto your Watchlist to track trade targets and free agents.',
  },
  {
    heading: 'MOVES',
    body: 'Trades close at the deadline (~75% through the season). Propose deals with players and future draft picks — salaries must match within 125% + $100K. Watch the News tab for CPU trade offers (red badge = unread). Waived players go on the wire for a few days before you can claim them.',
  },
  {
    heading: 'OFFSEASON',
    body: 'After the playoffs: re-sign expiring players, run the draft (you get a lottery pick if you miss the playoffs), then work free agency. Contracts, aging, and development all happen automatically — check the Season Recap for awards.',
  },
  {
    heading: 'GOALS',
    body: 'Win titles, reach the Finals, and develop players into Hall of Famers. Your franchise milestones are tracked on the Dashboard. Keep payroll above the salary floor or the shortfall counts as dead money next season.',
  },
];

interface HowToPlayModalProps {
  visible: boolean;
  onClose: () => void;
  theme: Theme;
}

/** Full How to Play guide; shared by the Dashboard ? button and Settings. */
export function HowToPlayModal({ visible, onClose, theme }: HowToPlayModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Close How to Play"
        />
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>How to Play</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close How to Play">
              <Text style={styles.closeText}>Close</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.helpScroll}>
            {HELP_SECTIONS.map((section) => (
              <View key={section.heading}>
                <Text style={styles.helpHeading}>{section.heading}</Text>
                <Text style={styles.helpBody}>{section.body}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: 16,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { color: t.text, fontSize: 16, fontWeight: '800' },
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  helpScroll: { flexShrink: 1, maxHeight: 440 },
  helpHeading: {
    color: t.goldLight,
    fontSize: 12,
    fontWeight: '800',
    marginTop: 14,
    letterSpacing: 1,
  },
  helpBody: { color: t.textBody, fontSize: 13, lineHeight: 18, marginTop: 4 },
});
