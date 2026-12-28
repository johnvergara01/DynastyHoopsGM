import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Chip } from '../components/ui';
import { hapticSelection } from '../app/haptics';
import { GameSimulationResult } from '../engine/simulateGame';
import { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';
import type { NewsDestination } from '../utils/newsLinks';
import { AchievementsScreen } from './AchievementsScreen';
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
  /** Bump to jump to the Draft segment (draft-push notification tap). */
  draftSignal?: number;
  /** News rows with a matching screen (trade offer, waiver claim, draft, playoffs). */
  onNavigateNews?: (destination: NewsDestination) => void;
  /** Opens a specific League segment (e.g. from a news row); nonce triggers it. */
  jump?: { seg: 'news' | 'draft' | 'standings' | 'playoffs' | 'schedule'; nonce: number };
}

type Seg = 'news' | 'draft' | 'standings' | 'playoffs' | 'schedule' | 'achievements';
type NewsTab = 'news' | 'history';

const SEGMENTS: { id: Seg; label: string }[] = [
  { id: 'news', label: 'News' },
  { id: 'draft', label: 'Draft' },
  { id: 'standings', label: 'Standings' },
  { id: 'playoffs', label: 'Playoffs' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'achievements', label: 'Achievements' },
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
  draftSignal,
  onNavigateNews,
  jump,
}: LeagueScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [seg, setSeg] = useState<Seg>('news');
  const [newsTab, setNewsTab] = useState<NewsTab>('news');

  // A draft-push tap lands here: switch to the Draft board (render-time
  // adjustment, same pattern as the settings team-picker signal).
  const [prevDraftSignal, setPrevDraftSignal] = useState(0);
  if ((draftSignal ?? 0) !== prevDraftSignal) {
    setPrevDraftSignal(draftSignal ?? 0);
    if (draftSignal) setSeg('draft');
  }
  // A news-row link lands here: jump to the requested segment.
  const [prevJumpNonce, setPrevJumpNonce] = useState(0);
  if (jump && jump.nonce !== prevJumpNonce) {
    setPrevJumpNonce(jump.nonce);
    setSeg(jump.seg);
  }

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
          <Chip
            key={s.id}
            label={s.label}
            active={seg === s.id}
            onPress={() => {
              hapticSelection();
              setSeg(s.id);
            }}
            badge={
              s.id === 'news' && unreadNews > 0
                ? unreadNews > 9
                  ? '9+'
                  : unreadNews
                : undefined
            }
            style={styles.segChip}
          />
        ))}
      </ScrollView>
      <View style={styles.body}>
        {seg === 'news' && (
          <View style={styles.newsWrap}>
            <View style={styles.subRow}>
              {(['news', 'history'] as const).map((t) => (
                <Chip
                  key={t}
                  label={t === 'news' ? 'News' : 'History'}
                  active={newsTab === t}
                  onPress={() => {
                    hapticSelection();
                    setNewsTab(t);
                  }}
                  style={styles.subChip}
                />
              ))}
            </View>
            {newsTab === 'news' ? (
              <NewsScreen
                snapshot={snapshot}
                onMarkAllRead={onNewsViewed}
                onNavigate={onNavigateNews}
              />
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
            players={snapshot.players}
            schedule={snapshot.schedule}
            currentGameDay={snapshot.league.currentGameDay}
            userTeamId={snapshot.userTeamId}
            boxScores={boxScores}
            boxScoreIds={boxScoreIds}
            onLoadBoxScore={onLoadBoxScore}
          />
        )}
        {seg === 'achievements' && <AchievementsScreen snapshot={snapshot} />}
      </View>
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  wrap: { flex: 1, backgroundColor: t.bg },
  segScroll: { flexGrow: 0 },
  segRow: {
    flexDirection: 'row',
    flexGrow: 1,
    justifyContent: 'center',
    marginHorizontal: 12,
    marginTop: 8,
    gap: 6,
  },
  segChip: {
    borderRadius: 10,
    minHeight: 40,
    paddingHorizontal: 14,
  },
  newsWrap: { flex: 1 },
  subRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginHorizontal: 12,
    marginTop: 8,
    gap: 6,
  },
  subChip: {
    minHeight: 34,
    paddingVertical: 6,
  },
  body: { flex: 1 },
});
