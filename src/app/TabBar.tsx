import React, { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import type { Theme } from '../theme';

export type TabKey = 'hub' | 'roster' | 'trade' | 'league';

interface TabBarProps {
  activeTab: TabKey;
  /** Offseason phase: the Hub tab is labeled "Offseason". */
  offseason: boolean;
  unreadNews: number;
  onSelectTab: (key: TabKey) => void;
  theme: Theme;
}

/** Custom 4-tab bar (hub | roster | trade | league). */
export function TabBar({ activeTab, offseason, unreadNews, onSelectTab, theme }: TabBarProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'hub', label: offseason ? 'Offseason' : 'Hub' },
    { key: 'roster', label: 'Roster' },
    { key: 'trade', label: 'Trade' },
    { key: 'league', label: 'League' },
  ];

  return (
    <View style={styles.tabBar}>
      {tabs.map((tab) => {
        const active = activeTab === tab.key;
        return (
          <Pressable
            key={tab.key}
            style={styles.tabItem}
            onPress={() => onSelectTab(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={
              tab.key === 'league' && unreadNews > 0
                ? `${tab.label}, ${unreadNews} unread news`
                : tab.label
            }
          >
            <View style={styles.tabLabelWrap}>
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
              {tab.key === 'league' && unreadNews > 0 && (
                <View style={styles.tabBadge}>
                  <Text style={styles.tabBadgeText}>
                    {unreadNews > 9 ? '9+' : unreadNews}
                  </Text>
                </View>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
    backgroundColor: t.bg,
    paddingVertical: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  tabLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tabBadge: {
    backgroundColor: t.danger,
    borderRadius: 8,
    minWidth: 15,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  tabBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  tabLabel: {
    color: t.textDim,
    fontSize: 12,
    fontWeight: '800',
  },
  tabLabelActive: {
    color: t.accentText,
  },
});
