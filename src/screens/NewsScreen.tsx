import React, { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../components/AppText';
import { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';
import { newsItemKey } from '../utils/news';

interface NewsScreenProps {
  snapshot: LeagueSnapshot;
}

const MAX_SHOWN = 300;

export function NewsScreen({ snapshot }: NewsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [seasonFilter, setSeasonFilter] = useState<number | 'ALL'>(snapshot.league.seasonYear);

  const seasons = useMemo(() => {
    const years = new Set<number>();
    for (const n of snapshot.news ?? []) years.add(n.seasonYear);
    return [...years].sort((a, b) => b - a);
  }, [snapshot.news]);

  const items = useMemo(() => {
    const all = (snapshot.news ?? []).filter(
      (n) => seasonFilter === 'ALL' || n.seasonYear === seasonFilter
    );
    return all.slice(0, MAX_SHOWN);
  }, [snapshot.news, seasonFilter]);
  // Content-based keys stay stable when new items are prepended to the wire
  // (an index key shifted every row and remounted the visible list).
  const itemKeys = useMemo(() => {
    const seen = new Map<string, number>();
    return items.map((n) => {
      const base = newsItemKey(n);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count === 0 ? base : `${base}#${count}`;
    });
  }, [items]);

  return (
    <View style={styles.screen}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterBar}
        contentContainerStyle={styles.filterContent}
      >
        <TouchableOpacity
          style={[styles.chip, seasonFilter === 'ALL' && styles.chipActive]}
          onPress={() => setSeasonFilter('ALL')}
        >
          <Text style={[styles.chipText, seasonFilter === 'ALL' && styles.chipTextActive]}>All</Text>
        </TouchableOpacity>
        {seasons.map((y) => (
          <TouchableOpacity
            key={y}
            style={[styles.chip, seasonFilter === y && styles.chipActive]}
            onPress={() => setSeasonFilter(y)}
          >
            <Text style={[styles.chipText, seasonFilter === y && styles.chipTextActive]}>{y}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <FlatList
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={items}
        keyExtractor={(_, i) => itemKeys[i] ?? String(i)}
        renderItem={({ item: n }) => (
          <View style={styles.newsRow}>
            <Text style={styles.newsMeta}>
              {n.seasonYear}
              {n.gameDay ? ` • G${n.gameDay}` : ''}
            </Text>
            <Text style={styles.newsText}>{n.text}</Text>
          </View>
        )}
        ListEmptyComponent={
          <Text style={styles.empty}>No news yet — simulate some days to generate the wire.</Text>
        }
        initialNumToRender={20}
        maxToRenderPerBatch={20}
        windowSize={9}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  filterBar: { maxHeight: 44, marginTop: 8 },
  filterContent: { paddingHorizontal: 12, gap: 6 },
  chip: {
    backgroundColor: t.card,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: t.border,
  },
  chipActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  chipText: { color: t.textBody, fontSize: 13, fontWeight: '700' },
  chipTextActive: { color: t.accentText },
  list: { flex: 1 },
  listContent: { padding: 12, gap: 2 },
  newsRow: {
    backgroundColor: t.card,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  newsMeta: { color: t.textDim, fontSize: 11, fontWeight: '700', marginBottom: 2 },
  newsText: { color: t.textBody, fontSize: 13, lineHeight: 17 },
  empty: { color: t.textMuted, textAlign: 'center', padding: 20, fontSize: 13 },
});
