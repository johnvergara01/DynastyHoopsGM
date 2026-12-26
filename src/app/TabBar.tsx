import React, { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { Icon, type IconName } from '../components/ui';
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
  const tabs: { key: TabKey; label: string; icon: IconName }[] = [
    { key: 'hub', label: offseason ? 'Offseason' : 'Hub', icon: 'home' },
    { key: 'roster', label: 'Roster', icon: 'roster' },
    { key: 'trade', label: 'Trade', icon: 'trade' },
    { key: 'league', label: 'League', icon: 'league' },
  ];

  return (
    <View style={styles.tabBar}>
      {tabs.map((tab) => {
        const active = activeTab === tab.key;
        const tint = active ? theme.accentText : theme.textMuted;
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
            <View style={[styles.tabContent, active && styles.tabContentActive]}>
              <View style={styles.iconWrap}>
                <Icon name={tab.icon} size={21} color={tint} />
                {tab.key === 'league' && unreadNews > 0 && (
                  <View style={styles.tabBadge}>
                    <Text style={styles.tabBadgeText}>
                      {unreadNews > 9 ? '9+' : unreadNews}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                {tab.label}
              </Text>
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
    borderTopColor: t.border,
    backgroundColor: t.card,
    paddingVertical: 4,
    paddingHorizontal: 6,
    gap: 4,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
    paddingVertical: 4,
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
  tabContentActive: { backgroundColor: t.accentSoft },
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
