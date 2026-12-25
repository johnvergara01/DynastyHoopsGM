import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../components/AppText';
import { GameSimulationResult } from '../engine/simulateGame';
import { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';
import { DraftScreen } from './DraftScreen';
import { HistoryScreen } from './HistoryScreen';
import { NewsScreen } from './NewsScreen';
import { PlayoffsScreen } from './PlayoffsScreen';
import { ScheduleScreen } from './ScheduleScreen';
import { StandingsScreen } from './StandingsScreen';

interface LeagueScreenProps {
  snapshot: LeagueSnapshot;
  onScout?: (id: string) => void;
  /** Session cache of fetched/simulated box scores (history loads on demand) */
  boxScores: Record<string, GameSimulationResult>;
  /** Ids of all box scores in local storage (for "has box" checks) */
  boxScoreIds?: ReadonlySet<string>;
  /** Fetches a single game's box score from storage on demand */
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
  /** Unread news items (badge count on the News segment) */
  unreadNews?: number;
  /** Called when the user views the News segment (clears the badge) */
  onNewsViewed?: () => void;
}

type Seg = 'news' | 'draft' | 'standings' | 'playoffs' | 'schedule';
type NewsTab = 'news' | 'history';

const SEGMENTS: { id: Seg; label: string }[] = [
  { id: 'news', label: 'News' },
  { id: 'draft', label: 'Draft' },
  { id: 'standings', label: 'Standings' },
  { id: 'playoffs', label: 'Playoffs' },
  { id: 'schedule', label: 'Schedule' },
];

/** League tab: news wire (with history/HoF), draft scouting, standings, playoffs, and schedule. */
export function LeagueScreen({
  snapshot,
  onScout,
  boxScores,
  boxScoreIds,
  onLoadBoxScore,
  unreadNews = 0,
  onNewsViewed,
}: LeagueScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [seg, setSeg] = useState<Seg>('news');
  const [newsTab, setNewsTab] = useState<NewsTab>('news');

  // Viewing the News feed marks the wire as read
  useEffect(() => {
    if (seg === 'news' && newsTab === 'news') onNewsViewed?.();
  }, [seg, newsTab, onNewsViewed]);

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.segScroll}
        contentContainerStyle={styles.segRow}
      >
        {SEGMENTS.map((s) => (
          <TouchableOpacity
            key={s.id}
            style={[styles.segBtn, seg === s.id && styles.segBtnActive]}
            onPress={() => setSeg(s.id)}
          >
            <View style={styles.segLabelRow}>
              <Text style={[styles.segText, seg === s.id && styles.segTextActive]}>
                {s.label}
              </Text>
              {s.id === 'news' && unreadNews > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadNews > 9 ? '9+' : unreadNews}</Text>
                </View>
              )}
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>
      <View style={styles.body}>
        {seg === 'news' && (
          <View style={styles.newsWrap}>
            <View style={styles.subRow}>
              {(['news', 'history'] as const).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.subChip, newsTab === t && styles.subChipActive]}
                  onPress={() => setNewsTab(t)}
                >
                  <Text style={[styles.subChipText, newsTab === t && styles.subChipTextActive]}>
                    {t === 'news' ? 'News' : 'History'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {newsTab === 'news' ? (
              <NewsScreen snapshot={snapshot} />
            ) : (
              <HistoryScreen snapshot={snapshot} />
            )}
          </View>
        )}
        {seg === 'draft' && <DraftScreen snapshot={snapshot} onScout={onScout} />}
        {seg === 'standings' && (
          <StandingsScreen
            teams={snapshot.teams}
            players={snapshot.players}
            userTeamId={snapshot.userTeamId}
            hallOfFame={snapshot.hallOfFame}
            schedule={snapshot.schedule}
          />
        )}
        {seg === 'playoffs' && (
          <PlayoffsScreen
            snapshot={snapshot}
            boxScores={boxScores}
            boxScoreIds={boxScoreIds}
            onLoadBoxScore={onLoadBoxScore}
          />
        )}
        {seg === 'schedule' && (
          <ScheduleScreen
            teams={snapshot.teams}
            schedule={snapshot.schedule}
            currentGameDay={snapshot.league.currentGameDay}
            userTeamId={snapshot.userTeamId}
            boxScores={boxScores}
            boxScoreIds={boxScoreIds}
            onLoadBoxScore={onLoadBoxScore}
          />
        )}
      </View>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  wrap: { flex: 1, backgroundColor: t.bg },
  segScroll: { flexGrow: 0 },
  segRow: {
    flexDirection: 'row',
    marginHorizontal: 12,
    marginTop: 8,
    gap: 6,
  },
  segBtn: {
    backgroundColor: t.card,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: t.border,
  },
  segBtnActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  segLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: {
    backgroundColor: t.danger,
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  segText: { color: t.textMuted, fontSize: 13, fontWeight: '700' },
  segTextActive: { color: t.accentText },
  newsWrap: { flex: 1 },
  subRow: {
    flexDirection: 'row',
    marginHorizontal: 12,
    marginTop: 8,
    gap: 6,
  },
  subChip: {
    backgroundColor: t.card,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  subChipActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  subChipText: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
  subChipTextActive: { color: t.accentText },
  body: { flex: 1 },
});
