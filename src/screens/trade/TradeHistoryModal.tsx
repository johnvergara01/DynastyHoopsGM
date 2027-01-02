import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/AppText';
import { EmptyState, ModalShell } from '../../components/ui';
import type { TradeHistoryEntry } from '../../engine/types';
import { Theme, useTheme } from '../../theme';

interface TradeHistoryModalProps {
  visible: boolean;
  onClose: () => void;
  entries: TradeHistoryEntry[];
}

/** Completed trades involving the user's team, newest first. */
export const TradeHistoryModal: React.FC<TradeHistoryModalProps> = ({
  visible,
  onClose,
  entries,
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);

  return (
    <ModalShell
      visible={visible}
      title="Trade History"
      onClose={onClose}
      closeLabel="Close trade history"
      variant="sheet"
      maxHeight="85%"
    >
      {entries.length === 0 ? (
        <EmptyState
          icon="trade"
          title="No trades yet."
          hint="Completed trades with your team will appear here."
        />
      ) : (
        <ScrollView style={styles.historyScroll} showsVerticalScrollIndicator={false}>
          {entries.map((entry) => (
            <View
              key={entry.id}
              style={styles.historyRow}
              accessible
              accessibilityLabel={
                `${entry.seasonYear}, day ${entry.gameDay}. ` +
                `${entry.kind === 'three-team' ? 'Three-team trade' : 'Two-team trade'}. ` +
                entry.summary
              }
            >
              <View style={styles.historyRowTop}>
                <Text style={styles.historyDate}>
                  {entry.seasonYear} · Day {entry.gameDay}
                </Text>
                <View style={styles.historyKind}>
                  <Text style={styles.historyKindText}>
                    {entry.kind === 'three-team' ? 'Three-team' : 'Two-team'}
                  </Text>
                </View>
              </View>
              <Text style={styles.historySummary}>{entry.summary}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </ModalShell>
  );
};

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    historyScroll: { flexShrink: 1, maxHeight: 520 },
    historyRow: {
      backgroundColor: t.inset,
      borderWidth: 1,
      borderColor: t.borderSoft,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    historyRowTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginBottom: 6,
    },
    historyDate: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
    historyKind: {
      backgroundColor: t.accentSoft,
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    historyKindText: {
      color: t.accentText,
      fontSize: 11,
      fontWeight: '700',
    },
    historySummary: {
      color: t.text,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
    },
  });
