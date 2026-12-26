import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Theme, TYPE } from '../theme';
import { Text } from './AppText';
import { Icon, ModalShell, type IconName } from './ui';

const HELP_SECTIONS: { heading: string; body: string; icon: IconName }[] = [
  {
    heading: 'THE LOOP',
    icon: 'home',
    body: "Sim game days from the Hub to advance the season. Your team's games are simulated automatically — you live in the front office, not on the court. In single player you advance at your own pace. Cloud and multiplayer leagues keep simming every 8 hours on the server clock; single player can turn this on in Settings → Sim while away.",
  },
  {
    heading: 'ROSTER',
    icon: 'roster',
    body: 'Manage minutes and starters in Roster → Edit Lineup. Set a team style that fits your roster (young/fast teams play Fast, shooting teams go Perimeter, etc.) — mismatched styles underperform. Long-press any player for a quick view; star players onto your Watchlist to track trade targets and free agents.',
  },
  {
    heading: 'MOVES',
    icon: 'trade',
    body: 'Trades close at the deadline (~75% through the season). Propose deals with players and future draft picks — salaries must match within 125% + $100K. Watch the News tab for CPU trade offers (red badge = unread). Waived players go on the wire for a few days before you can claim them.',
  },
  {
    heading: 'OFFSEASON',
    icon: 'league',
    body: 'After the playoffs: re-sign expiring players, run the draft (you get a lottery pick if you miss the playoffs), then work free agency. Contracts, aging, and development all happen automatically — check League → History for awards.',
  },
  {
    heading: 'GOALS',
    icon: 'trophy',
    body: 'Win titles, reach the Finals, and develop players into Hall of Famers. Your season goals are on the Hub; league history, records and Hall of Famers are in League → News → History. Keep payroll above the salary floor or the shortfall counts as dead money next season.',
  },
];

interface HowToPlayModalProps {
  visible: boolean;
  onClose: () => void;
  theme: Theme;
  /** Exact trade deadline game day when the league schedule is known. */
  tradeDeadlineDay?: number;
}

/** Full How to Play guide, opened from Settings. */
export function HowToPlayModal({ visible, onClose, theme, tradeDeadlineDay }: HowToPlayModalProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const sections = useMemo(
    () =>
      HELP_SECTIONS.map((s) =>
        tradeDeadlineDay !== undefined
          ? {
              ...s,
              body: s.body.replace(
                '(~75% through the season)',
                `(Game Day ${tradeDeadlineDay})`
              ),
            }
          : s
      ),
    [tradeDeadlineDay]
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
            <Text style={styles.helpBody}>{section.body}</Text>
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
