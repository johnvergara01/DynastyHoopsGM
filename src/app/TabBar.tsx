import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { Icon, PressableScale, type IconName } from '../components/ui';
import { hapticSelection } from './haptics';
import type { Theme } from '../theme';
import { useReducedMotion } from '../components/menuBackgroundShared';

export type TabKey = 'hub' | 'roster' | 'trade' | 'league';

interface TabBarProps {
  activeTab: TabKey;
  /** Offseason phase: the Hub tab is labeled "Offseason". */
  offseason: boolean;
  unreadNews: number;
  onSelectTab: (key: TabKey) => void;
  theme: Theme;
  /** Opens global quick search from a button at the right edge. */
  onOpenSearch?: () => void;
  /** Tighter tab bar for compact layout. */
  compact?: boolean;
}

const TAB_GAP = 4;

/** Custom 4-tab bar (hub | roster | trade | league). */
export function TabBar({
  activeTab,
  offseason,
  unreadNews,
  onSelectTab,
  theme,
  onOpenSearch,
  compact = false,
}: TabBarProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const reduced = useReducedMotion();
  const tabs: { key: TabKey; label: string; icon: IconName }[] = [
    { key: 'hub', label: offseason ? 'Offseason' : 'Hub', icon: 'home' },
    { key: 'roster', label: 'Roster', icon: 'roster' },
    { key: 'trade', label: 'Trade', icon: 'trade' },
    { key: 'league', label: 'League', icon: 'league' },
  ];
  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.key === activeTab));
  const [trackWidth, setTrackWidth] = useState(0);
  const [indicatorX] = useState(() => new Animated.Value(0));
  const [iconAnims] = useState(() => tabs.map(() => new Animated.Value(0)));
  const [badgeScale] = useState(() => new Animated.Value(1));
  const previousUnread = useRef(unreadNews);

  const itemWidth = trackWidth > 0 ? (trackWidth - TAB_GAP * 3) / 4 : 0;
  const indicatorWidth = itemWidth > 0 ? Math.max(0, itemWidth - 12) : 0;
  const targetX = itemWidth > 0 ? activeIndex * (itemWidth + TAB_GAP) + 6 : 0;

  useEffect(() => {
    if (itemWidth <= 0) return;
    if (reduced) {
      indicatorX.setValue(targetX);
      return;
    }
    Animated.timing(indicatorX, {
      toValue: targetX,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [targetX, itemWidth, reduced, indicatorX]);

  useEffect(() => {
    iconAnims.forEach((value, index) => {
      const toValue = index === activeIndex ? 1 : 0;
      if (reduced) {
        value.setValue(toValue);
      } else {
        Animated.spring(value, {
          toValue,
          friction: 7,
          tension: 90,
          useNativeDriver: true,
        }).start();
      }
    });
  }, [activeIndex, iconAnims, reduced]);

  useEffect(() => {
    const previous = previousUnread.current;
    previousUnread.current = unreadNews;
    if (reduced || unreadNews <= previous || unreadNews <= 0) return;
    badgeScale.setValue(0.85);
    Animated.sequence([
      Animated.timing(badgeScale, {
        toValue: 1.28,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(badgeScale, {
        toValue: 1,
        friction: 5,
        tension: 100,
        useNativeDriver: true,
      }),
    ]).start();
  }, [unreadNews, reduced, badgeScale]);

  return (
    <View style={[styles.tabBar, compact && styles.tabBarCompact]}>
      <View
        style={styles.tabTrack}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.width;
          if (Math.abs(next - trackWidth) > 0.5) setTrackWidth(next);
        }}
      >
        {indicatorWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.indicator,
              {
                width: indicatorWidth,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />
        )}
        {tabs.map((tab, index) => {
          const active = activeTab === tab.key;
          const tint = active ? theme.accentText : theme.textMuted;
          const iconAnim = iconAnims[index];
          const iconTranslateY = iconAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [0, compact ? -1 : -1.5],
          });
          const iconScale = iconAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [1, 1.12],
          });
          return (
            <PressableScale
              key={tab.key}
              style={[styles.tabItem, compact && styles.tabItemCompact]}
              pressedStyle={styles.tabPressed}
              onPress={() => {
                hapticSelection();
                onSelectTab(tab.key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={
                tab.key === 'league' && unreadNews > 0
                  ? `${tab.label}, ${unreadNews} unread news`
                  : tab.label
              }
            >
              <View style={[styles.tabContent, compact && styles.tabContentCompact]}>
                <Animated.View
                  style={[
                    styles.iconWrap,
                    { transform: [{ translateY: iconTranslateY }, { scale: iconScale }] },
                  ]}
                >
                  <Icon name={tab.icon} size={compact ? 19 : 21} color={tint} />
                  {tab.key === 'league' && unreadNews > 0 && (
                    <Animated.View style={[styles.tabBadge, { transform: [{ scale: badgeScale }] }]}>
                      <Text style={styles.tabBadgeText}>
                        {unreadNews > 9 ? '9+' : unreadNews}
                      </Text>
                    </Animated.View>
                  )}
                </Animated.View>
                <Text
                  style={[
                    styles.tabLabel,
                    compact && styles.tabLabelCompact,
                    active && styles.tabLabelActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </View>
            </PressableScale>
          );
        })}
      </View>
      {onOpenSearch && (
        <PressableScale
          style={[styles.searchBtn, compact && styles.searchBtnCompact]}
          pressedStyle={styles.tabPressed}
          onPress={() => {
            hapticSelection();
            onOpenSearch();
          }}
          accessibilityRole="button"
          accessibilityLabel="Search players, teams, and screens"
        >
          <Icon name="search" size={compact ? 19 : 21} color={theme.textMuted} />
        </PressableScale>
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  tabBar: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'stretch',
    borderTopWidth: 1,
    borderTopColor: t.border,
    backgroundColor: t.card,
    paddingVertical: 4,
    paddingHorizontal: 4,
    gap: TAB_GAP,
  },
  tabBarCompact: { paddingVertical: 2 },
  tabTrack: {
    flex: 1,
    position: 'relative',
    flexDirection: 'row',
    gap: TAB_GAP,
  },
  indicator: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 0,
    borderRadius: 12,
    backgroundColor: t.accentSoft,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
    paddingVertical: 4,
  },
  tabItemCompact: { minHeight: 46, paddingVertical: 2 },
  tabPressed: {
    opacity: 0.85,
  },
  tabContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    minWidth: 64,
  },
  tabContentCompact: { paddingVertical: 3, minWidth: 54 },
  searchBtn: {
    width: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  searchBtnCompact: { width: 40 },
  tabLabelCompact: { fontSize: 10 },
  iconWrap: { position: 'relative' },
  tabBadge: {
    position: 'absolute',
    top: -5,
    right: -11,
    backgroundColor: t.danger,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  tabBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  tabLabel: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  tabLabelActive: {
    color: t.accentText,
  },
});
