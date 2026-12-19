import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';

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

      <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
        {items.length === 0 ? (
          <Text style={styles.empty}>No news yet — simulate some days to generate the wire.</Text>
        ) : (
          items.map((n, i) => (
            <View key={`${n.seasonYear}-${n.gameDay}-${i}`} style={styles.newsRow}>
              <Text style={styles.newsMeta}>
                {n.seasonYear}
                {n.gameDay ? ` • G${n.gameDay}` : ''}
              </Text>
              <Text style={styles.newsText}>{n.text}</Text>
            </View>
          ))
        )}
      </ScrollView>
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
  chipText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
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
  newsMeta: { color: t.textDim, fontSize: 10, fontWeight: '700', marginBottom: 2 },
  newsText: { color: t.textBody, fontSize: 12, lineHeight: 17 },
  empty: { color: t.textMuted, textAlign: 'center', padding: 20, fontSize: 12 },
});
