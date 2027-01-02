import React, { useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { Card, Chip, EmptyState, SectionLabel } from '../components/ui';
import { hapticSelection } from '../app/haptics';
import { LeagueNewsItem, LeagueSnapshot, Team } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';
import { newsItemKey } from '../utils/news';
import {
  matchesNewsTopic,
  newsDestination,
  type NewsDestination,
  type NewsTopic,
} from '../utils/newsLinks';

interface NewsScreenProps {
  snapshot: LeagueSnapshot;
  /** Clears the unread news badge (same callback used when News is opened) */
  onMarkAllRead?: () => void;
  /** Opens the screen that fits a tappable news row (trade offers, claims, draft, playoffs). */
  onNavigate?: (destination: NewsDestination) => void;
  /** Pull-to-refresh state owned by the League screen. */
  refreshing?: boolean;
  onRefresh?: () => void | Promise<void>;
}

const TOPICS: { id: NewsTopic; label: string }[] = [
  { id: 'ALL', label: 'All Topics' },
  { id: 'Trades', label: 'Trades' },
  { id: 'Injuries', label: 'Injuries' },
  { id: 'Moves', label: 'Moves' },
  { id: 'Milestones', label: 'Milestones' },
  // "Draft Class" avoids duplicating the League segment chip label "Draft".
  { id: 'Draft', label: 'Draft Class' },
];

const MAX_SHOWN = 300;

interface WeeklyRecap {
  startDay: number;
  endDay: number;
  userAbbr: string | null;
  userRecord: string | null;
  hottest: { abbr: string; wins: number; losses: number } | null;
  blowout: {
    awayAbbr: string;
    homeAbbr: string;
    awayScore: number;
    homeScore: number;
    margin: number;
  } | null;
}

/** Builds the last-7-game-day recap from played games in the schedule. */
function buildWeeklyRecap(
  snapshot: LeagueSnapshot,
  teamMap: Map<string, Team>
): WeeklyRecap | null {
  const played = (snapshot.schedule ?? []).filter(
    (g) =>
      g.played &&
      typeof g.homeScore === 'number' &&
      typeof g.awayScore === 'number'
  );
  if (played.length === 0) return null;

  const endDay = played.reduce((max, g) => Math.max(max, g.gameDay), played[0].gameDay);
  const startDay = Math.max(1, endDay - 6);
  const games = played.filter((g) => g.gameDay >= startDay && g.gameDay <= endDay);
  if (games.length === 0) return null;

  const abbrOf = (id: string) => teamMap.get(id)?.abbreviation ?? id;
  const stats = new Map<string, { w: number; l: number; pf: number; pa: number }>();
  const statFor = (id: string) => {
    let row = stats.get(id);
    if (!row) {
      row = { w: 0, l: 0, pf: 0, pa: 0 };
      stats.set(id, row);
    }
    return row;
  };

  let userWins = 0;
  let userLosses = 0;
  let blowout: WeeklyRecap['blowout'] = null;

  for (const g of games) {
    const homeScore = g.homeScore as number;
    const awayScore = g.awayScore as number;
    const home = statFor(g.homeTeamId);
    const away = statFor(g.awayTeamId);
    home.pf += homeScore;
    home.pa += awayScore;
    away.pf += awayScore;
    away.pa += homeScore;

    if (homeScore > awayScore) {
      home.w += 1;
      away.l += 1;
    } else if (awayScore > homeScore) {
      away.w += 1;
      home.l += 1;
    }

    if (g.homeTeamId === snapshot.userTeamId) {
      if (homeScore > awayScore) userWins += 1;
      else if (awayScore > homeScore) userLosses += 1;
    } else if (g.awayTeamId === snapshot.userTeamId) {
      if (awayScore > homeScore) userWins += 1;
      else if (homeScore > awayScore) userLosses += 1;
    }

    const margin = Math.abs(homeScore - awayScore);
    if (!blowout || margin > blowout.margin) {
      blowout = {
        awayAbbr: abbrOf(g.awayTeamId),
        homeAbbr: abbrOf(g.homeTeamId),
        awayScore,
        homeScore,
        margin,
      };
    }
  }

  let bestTeam: {
    abbr: string;
    wins: number;
    losses: number;
    diff: number;
  } | null = null;
  for (const [teamId, row] of stats) {
    if (row.w + row.l === 0) continue;
    const candidate = {
      abbr: abbrOf(teamId),
      wins: row.w,
      losses: row.l,
      diff: row.pf - row.pa,
    };
    if (
      !bestTeam ||
      candidate.wins > bestTeam.wins ||
      (candidate.wins === bestTeam.wins && candidate.losses < bestTeam.losses) ||
      (candidate.wins === bestTeam.wins &&
        candidate.losses === bestTeam.losses &&
        candidate.diff > bestTeam.diff) ||
      (candidate.wins === bestTeam.wins &&
        candidate.losses === bestTeam.losses &&
        candidate.diff === bestTeam.diff &&
        candidate.abbr < bestTeam.abbr)
    ) {
      bestTeam = candidate;
    }
  }

  return {
    startDay,
    endDay,
    userAbbr: teamMap.get(snapshot.userTeamId)?.abbreviation ?? null,
    userRecord: userWins + userLosses > 0 ? `${userWins}-${userLosses}` : null,
    hottest: bestTeam
      ? { abbr: bestTeam.abbr, wins: bestTeam.wins, losses: bestTeam.losses }
      : null,
    blowout,
  };
}

export function NewsScreen({
  snapshot,
  onMarkAllRead,
  onNavigate,
  refreshing = false,
  onRefresh,
}: NewsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [seasonFilter, setSeasonFilter] = useState<number | 'ALL'>(snapshot.league.seasonYear);
  const [topicFilter, setTopicFilter] = useState<NewsTopic>('ALL');
  // A server-clock season rollover must not leave the feed stuck on last year.
  const [prevSeasonYear, setPrevSeasonYear] = useState(snapshot.league.seasonYear);
  if (prevSeasonYear !== snapshot.league.seasonYear) {
    setPrevSeasonYear(snapshot.league.seasonYear);
    setSeasonFilter(snapshot.league.seasonYear);
  }

  const allNews = useMemo<LeagueNewsItem[]>(() => snapshot.news ?? [], [snapshot.news]);
  const teamMap = useMemo(
    () => new Map<string, Team>(snapshot.teams.map((t) => [t.id, t])),
    [snapshot.teams]
  );
  const recap = useMemo(() => buildWeeklyRecap(snapshot, teamMap), [snapshot, teamMap]);

  const seasons = useMemo(() => {
    const years = new Set<number>();
    for (const n of allNews) years.add(n.seasonYear);
    return [...years].sort((a, b) => b - a);
  }, [allNews]);

  // If the chosen year has no news left (for example its last item aged out of
  // the capped feed, or the only news year is not the current season), fall
  // back to all seasons so the feed is never empty while the season bar hides.
  const activeSeasonFilter =
    seasonFilter === 'ALL' || seasons.includes(seasonFilter) ? seasonFilter : 'ALL';
  const items = useMemo(() => {
    const all = allNews.filter(
      (n) =>
        (activeSeasonFilter === 'ALL' || n.seasonYear === activeSeasonFilter) &&
        matchesNewsTopic(n.text, topicFilter)
    );
    return all.slice(0, MAX_SHOWN);
  }, [allNews, activeSeasonFilter, topicFilter]);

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

  const newest = allNews[0];
  const hasUnread = Boolean(
    newest && newsItemKey(newest) !== snapshot.newsSeenKey && onMarkAllRead
  );

  const recapRange =
    recap && recap.startDay !== recap.endDay
      ? `Game days ${recap.startDay}–${recap.endDay}`
      : recap
        ? `Game day ${recap.endDay}`
        : '';
  const recapLabel = recap
    ? `This week recap. ${recapRange.replace('–', ' to ')}.${
        recap.userRecord ? ` Your team ${recap.userRecord}.` : ''
      }${
        recap.hottest
          ? ` Hottest team ${recap.hottest.abbr} ${recap.hottest.wins}-${recap.hottest.losses}.`
          : ''
      }${
        recap.blowout
          ? ` Biggest blowout ${recap.blowout.awayAbbr} ${recap.blowout.awayScore}, ${recap.blowout.homeAbbr} ${recap.blowout.homeScore}.`
          : ''
      }`
    : '';
  const recapCard = recap ? (
    <View accessible accessibilityLabel={recapLabel} style={styles.listHeader}>
      <Card style={styles.recapCard}>
        <SectionLabel>THIS WEEK</SectionLabel>
        <Text style={styles.recapRange}>{recapRange}</Text>
        {recap.userRecord && (
          <View style={styles.recapRow}>
            <Text style={styles.recapLabel}>YOUR TEAM</Text>
            <Text style={styles.recapValue}>
              {recap.userAbbr ? `${recap.userAbbr} ` : ''}
              {recap.userRecord}
            </Text>
          </View>
        )}
        {recap.hottest && (
          <View style={styles.recapRow}>
            <Text style={styles.recapLabel}>HOTTEST TEAM</Text>
            <Text style={styles.recapValue}>
              {recap.hottest.abbr} {recap.hottest.wins}-{recap.hottest.losses}
            </Text>
          </View>
        )}
        {recap.blowout && (
          <View style={styles.recapRow}>
            <Text style={styles.recapLabel}>BIGGEST BLOWOUT</Text>
            <Text style={styles.recapValue}>
              {recap.blowout.awayAbbr} {recap.blowout.awayScore} –{' '}
              {recap.blowout.homeScore} {recap.blowout.homeAbbr}
            </Text>
          </View>
        )}
      </Card>
    </View>
  ) : null;

  return (
    <View style={styles.screen}>
      {seasons.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filterBar}
          contentContainerStyle={styles.filterContent}
        >
          <Chip
            label="All"
            active={activeSeasonFilter === 'ALL'}
            onPress={() => {
              hapticSelection();
              setSeasonFilter('ALL');
            }}
            style={styles.seasonChip}
          />
          {seasons.map((y) => (
            <Chip
              key={y}
              label={String(y)}
              active={seasonFilter === y}
              onPress={() => {
                hapticSelection();
                setSeasonFilter(y);
              }}
              style={styles.seasonChip}
            />
          ))}
        </ScrollView>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.topicBar}
        contentContainerStyle={styles.filterContent}
      >
        {TOPICS.map((t) => (
          <Chip
            key={t.id}
            label={t.label}
            active={topicFilter === t.id}
            onPress={() => {
              hapticSelection();
              setTopicFilter(t.id);
            }}
            style={styles.topicChip}
          />
        ))}
      </ScrollView>

      {hasUnread && onMarkAllRead && (
        <View style={styles.markRow}>
          <TouchableOpacity
            activeOpacity={0.7}
            style={styles.markBtn}
            onPress={() => {
              hapticSelection();
              onMarkAllRead();
            }}
            accessibilityRole="button"
            accessibilityLabel="Mark all news as read"
          >
            <Text style={styles.markAllText}>Mark all read</Text>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        style={styles.list}
        contentContainerStyle={styles.listContent}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.accent}
              colors={[theme.accent]}
            />
          ) : undefined
        }
        data={items}
        keyExtractor={(_, i) => itemKeys[i] ?? String(i)}
        ListHeaderComponent={recapCard ?? undefined}
        renderItem={({ item: n }) => {
          const dest = onNavigate ? newsDestination(n.text) : null;
          const body = (
            <>
              <Text style={styles.newsMeta}>
                {n.seasonYear}
                {n.gameDay ? ` • G${n.gameDay}` : ''}
              </Text>
              <View style={styles.newsTextRow}>
                <Text style={styles.newsText}>{n.text}</Text>
                {dest && (
                  <Text style={styles.newsLink}>
                    Open {dest === 'roster' ? 'roster' : dest === 'trade' ? 'trade' : dest === 'draft' ? 'draft' : 'playoffs'} ›
                  </Text>
                )}
              </View>
            </>
          );
          return dest ? (
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.newsRow, styles.newsRowLink]}
              onPress={() => {
                hapticSelection();
                onNavigate?.(dest);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Open in ${dest}: ${n.text}`}
            >
              {body}
            </TouchableOpacity>
          ) : (
            <View style={styles.newsRow}>{body}</View>
          );
        }}
        ListEmptyComponent={
          allNews.length > 0 ? (
            <EmptyState icon="info" title="No news matches these filters." />
          ) : (
            <EmptyState
              icon="info"
              title="No news yet — simulate some days to generate the wire."
            />
          )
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
  topicBar: { maxHeight: 42, marginTop: 6 },
  filterContent: { paddingHorizontal: 12, gap: 6 },
  seasonChip: {
    minHeight: 34,
    paddingVertical: 6,
  },
  topicChip: {
    minHeight: 32,
    paddingVertical: 5,
  },
  markRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
    marginTop: 6,
  },
  markBtn: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.card,
  },
  markAllText: {
    ...TYPE.small,
    color: t.accentText,
  },
  list: { flex: 1 },
  listContent: {
    padding: 12,
    gap: 2,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  listHeader: { marginBottom: 2 },
  recapCard: { marginBottom: 10 },
  recapRange: { ...TYPE.small, color: t.textDim, marginBottom: 2 },
  recapRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 3,
  },
  recapLabel: { ...TYPE.small, color: t.textDim, flexShrink: 0, maxWidth: '45%' },
  recapValue: {
    flex: 1,
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'right',
  },
  newsRow: {
    backgroundColor: t.card,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  newsMeta: { ...TYPE.small, color: t.textDim, marginBottom: 2 },
  newsText: { color: t.textBody, fontSize: 13, lineHeight: 17, flex: 1 },
  newsTextRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  newsRowLink: { borderColor: t.accentBorder },
  newsLink: { color: t.accentText, fontSize: 12, fontWeight: '700' },
});
