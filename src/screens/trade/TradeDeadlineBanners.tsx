import React from 'react';
import { View } from 'react-native';
import { Text } from '../../components/AppText';
import { Icon } from '../../components/ui';
import type { TradeState } from './useTradeState';

export const TradeDeadlineBanners: React.FC<{ ts: TradeState }> = ({ ts }) => {
  const {
    theme, styles, deadlineDaysLeft, deadlineSoon, deadlineCountdownVisible, tradeDeadlinePassed,
    tradeDeadlineDay,
  } = ts;

  // The countdown only renders when `deadlineCountdownVisible` is true.
  const daysLeft = deadlineDaysLeft ?? 0;

  return (
    <>
        {tradeDeadlinePassed && (
          <View style={[styles.deadlineBanner, styles.deadlineRow]}>
            <Icon name="lock" size={16} color={theme.danger} />
            <Text style={styles.deadlineBannerText}>
              Deadline passed — roster moves locked until next season.
            </Text>
          </View>
        )}
        {deadlineCountdownVisible && (
          <View
            style={[
              styles.deadlineBanner,
              styles.deadlineCountdown,
              deadlineSoon && styles.deadlineCountdownSoon,
            ]}
            accessibilityRole="text"
            accessibilityLabel={
              daysLeft <= 0
                ? `Trade deadline is today, Day ${tradeDeadlineDay}. Last day to make trades.`
                : daysLeft === 1
                  ? `1 game day until the trade deadline on Day ${tradeDeadlineDay}.`
                  : `${daysLeft} game days until the trade deadline on Day ${tradeDeadlineDay}.`
            }
          >
            <Icon
              name={deadlineSoon ? 'alert' : 'info'}
              size={16}
              color={deadlineSoon ? theme.warning : theme.accentText}
            />
            <View style={styles.deadlineCountdownBody}>
              <Text style={styles.deadlineCountdownText}>
                {daysLeft <= 0
                  ? 'Trade deadline is today'
                  : daysLeft === 1
                    ? '1 game day until the trade deadline'
                    : `${daysLeft} game days until the trade deadline`}
              </Text>
              <Text style={styles.deadlineCountdownSub}>
                {daysLeft <= 0
                  ? 'Today is the last day to make trades.'
                  : `Deadline: Day ${tradeDeadlineDay}`}
              </Text>
            </View>
          </View>
        )}
    </>
  );
};
