import React, { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { TeamLogo } from '../components/TeamLogo';
import { Chip, EmptyState, IconButton, SectionLabel } from '../components/ui';
import { hapticSelection } from '../app/haptics';
import { GameSimulationResult } from '../engine/simulateGame';
import { Player, ScheduledGame, Team } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';

interface ScheduleScreenProps {
  currentGameDay: number;
  schedule: ScheduledGame[];
  teams: Team[];
  userTeamId: string;
  /** Session cache of box scores (full history loads on demand) */
  boxScores: Record<string, GameSimulationResult>;
  /** Ids of all stored box scores, for "has box" checks */
  boxScoreIds?: ReadonlySet<string>;
  /** Fetches a single game's box score from storage */
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
  /** Player records, forwarded to the box score for player Quick View */
  players?: Player[];
  /** Pull-to-refresh state owned by the League screen. */
  refreshing?: boolean;
  onRefresh?: () => void | Promise<void>;
}

export function ScheduleScreen({
  currentGameDay,
  schedule,
  teams,
  userTeamId,
  boxScores,
  boxScoreIds,
  onLoadBoxScore,
  players,
  refreshing = false,
  onRefresh,
}: ScheduleScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [selectedDay, setSelectedDay] = useState(currentGameDay);
  const [myTeamOnly, setMyTeamOnly] = useState(false);
  const [inspectedGame, setInspectedGame] = useState<ScheduledGame | null>(null);
  const [inspectedBox, setInspectedBox] = useState<GameSimulationResult | undefined>();
  const [boxLoading, setBoxLoading] = useState(false);
  const inspectSeq = useRef(0);

  // Fetch the tapped game's box score on demand (history isn't in memory)
  const inspectGame = (g: ScheduledGame) => {
    hapticSelection();
    setInspectedGame(g);
    const cached = boxScores[g.id];
    if (cached) {
      setInspectedBox(cached);
      setBoxLoading(false);
      return;
    }
    setInspectedBox(undefined);
    if (!onLoadBoxScore) {
      setBoxLoading(false);
      return;
    }
    setBoxLoading(true);
    const seq = ++inspectSeq.current;
    void onLoadBoxScore(g.id)
      .then((box) => {
        if (inspectSeq.current !== seq) return;
        setInspectedBox(box ?? undefined);
        setBoxLoading(false);
      })
      .catch(() => {
        if (inspectSeq.current === seq) setBoxLoading(false);
      });
  };

  const closeInspect = () => {
    inspectSeq.current++;
    setInspectedGame(null);
    setInspectedBox(undefined);
    setBoxLoading(false);
  };

  const teamMap = useMemo(
    () => new Map<string, Team>(teams.map((t) => [t.id, t])),
    [teams]
  );

  const maxDay = useMemo(
    () => schedule.reduce((m, g) => Math.max(m, g.gameDay), 1),
    [schedule]
  );
  // A new season (or shorter schedule) can leave the selected day past the end.
  if (selectedDay > maxDay) setSelectedDay(maxDay);

  // The user's next unplayed game (pinned card at the top of the screen).
  const nextUserGame = useMemo(() => {
    let earliest: ScheduledGame | null = null;
    for (const g of schedule) {
      if (g.played) continue;
      if (g.homeTeamId !== userTeamId && g.awayTeamId !== userTeamId) continue;
      if (!earliest || g.gameDay < earliest.gameDay) earliest = g;
    }
    return earliest;
  }, [schedule, userTeamId]);

  const nextUserGameDay = nextUserGame ? nextUserGame.gameDay : null;

  const jumpToNextGame = () => {
    if (!nextUserGame) return;
    hapticSelection();
    setMyTeamOnly(false);
    setSelectedDay(nextUserGame.gameDay);
  };

  const lastPlayedDay = useMemo(() => {
    const days = schedule.filter((g) => g.played).map((g) => g.gameDay);
    return days.length > 0 ? Math.max(...days) : null;
  }, [schedule]);

  const games = useMemo(() => {
    if (myTeamOnly) {
      return schedule.filter(
        (g) => g.homeTeamId === userTeamId || g.awayTeamId === userTeamId
      );
    }
    return schedule.filter((g) => g.gameDay === selectedDay);
  }, [schedule, selectedDay, myTeamOnly, userTeamId]);

  const hasStoredBox = (id: string) =>
    boxScoreIds ? boxScoreIds.has(id) : Boolean(boxScores[id]);

  return (
    <View style={styles.screen}>
      <View style={styles.content}>
      {/* Pinned next game: tap to jump to that game day */}
      {nextUserGame &&
        (() => {
          const isHome = nextUserGame.homeTeamId === userTeamId;
          const opp = teamMap.get(isHome ? nextUserGame.awayTeamId : nextUserGame.homeTeamId);
          const oppLabel = opp ? `${opp.city} ${opp.name}` : 'TBD';
          const isToday = nextUserGame.gameDay === currentGameDay;
          return (
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.nextGameCard}
              onPress={jumpToNextGame}
              accessibilityRole="button"
              accessibilityLabel={`Next game: Day ${nextUserGame.gameDay}, ${isHome ? 'vs' : 'at'} ${oppLabel}. Tap to view that day`}
            >
              <View style={styles.nextGameTop}>
                <SectionLabel>NEXT GAME</SectionLabel>
                <Text style={styles.nextGameDay}>
                  Day {nextUserGame.gameDay}
                  {isToday ? ' · Today' : ''}
                </Text>
              </View>
              <View style={styles.nextGameRow}>
                {opp && <TeamLogo logo={opp.logo} size={34} />}
                <View style={styles.nextGameInfo}>
                  <Text style={styles.nextGameOpp} numberOfLines={1}>
                    {isHome ? 'vs' : '@'} {oppLabel}
                  </Text>
                  <Text style={styles.nextGameMeta}>
                    {opp?.abbreviation ?? 'TBD'} ({opp?.wins ?? 0}-{opp?.losses ?? 0}) ·{' '}
                    {isHome ? 'Home' : 'Away'}
                  </Text>
                </View>
                <Text style={styles.nextGameCta}>View day ›</Text>
              </View>
            </TouchableOpacity>
          );
        })()}

      {/* Controls */}
      <View style={styles.controls}>
        <Chip
          label={myTeamOnly ? 'My Team Schedule' : 'League Calendar'}
          active={myTeamOnly}
          onPress={() => {
            hapticSelection();
            setMyTeamOnly((v) => !v);
          }}
        />

        {!myTeamOnly && (
          <View style={styles.dayNav}>
            <IconButton
              icon="chevron-left"
              size={16}
              onPress={() => {
                hapticSelection();
                setSelectedDay((d) => Math.max(1, d - 1));
              }}
              accessibilityLabel="Previous day"
            />
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => {
                hapticSelection();
                setSelectedDay(currentGameDay);
              }}
              hitSlop={8}
              style={styles.dayLabelBtn}
              accessibilityRole="button"
              accessibilityLabel={`Day ${selectedDay}${selectedDay === currentGameDay ? ', today' : ''}. Jump to today`}
            >
              <Text style={styles.dayLabel}>
                Day {selectedDay} {selectedDay === currentGameDay ? '(Today)' : ''}
              </Text>
            </TouchableOpacity>
            <IconButton
              icon="chevron-right"
              size={16}
              onPress={() => {
                hapticSelection();
                setSelectedDay((d) => Math.min(maxDay, d + 1));
              }}
              accessibilityLabel="Next day"
            />
          </View>
        )}
      </View>

      {!myTeamOnly && (nextUserGameDay !== null || (lastPlayedDay !== null && lastPlayedDay !== selectedDay)) && (
        <View style={styles.jumpRow}>
          <Text style={styles.jumpLabel}>Jump to:</Text>
          {nextUserGameDay !== null && (
            <TouchableOpacity
              style={styles.jumpBtn}
              activeOpacity={0.7}
              onPress={jumpToNextGame}
              accessibilityRole="button"
            >
              <Text style={styles.jumpBtnText}>My Next Game</Text>
            </TouchableOpacity>
          )}
          {lastPlayedDay !== null && lastPlayedDay !== selectedDay && (
            <TouchableOpacity
              style={styles.jumpBtn}
              activeOpacity={0.7}
              onPress={() => {
                hapticSelection();
                setSelectedDay(lastPlayedDay);
              }}
              accessibilityRole="button"
            >
              <Text style={styles.jumpBtnText}>Latest Results</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <FlatList
        data={games}
        keyExtractor={(g) => g.id}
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
        ListEmptyComponent={
          <EmptyState icon="info" title="No games on this day." />
        }
        renderItem={({ item }) => {
          const away = teamMap.get(item.awayTeamId);
          const home = teamMap.get(item.homeTeamId);
          const isUser =
            item.awayTeamId === userTeamId || item.homeTeamId === userTeamId;
          const hasBox = hasStoredBox(item.id);

          return (
            <TouchableOpacity
              style={[styles.gameCard, isUser && styles.userGameCard]}
              activeOpacity={0.7}
              disabled={!item.played}
              onPress={() => inspectGame(item)}
              accessibilityRole="button"
              accessibilityLabel={`Day ${item.gameDay}: ${away?.abbreviation ?? 'TBD'} at ${home?.abbreviation ?? 'TBD'}. ${item.played ? 'Final, tap for box score' : 'Scheduled'}`}
            >
              <View style={styles.teamBarRow}>
                <View
                  style={[
                    styles.teamBarHalf,
                    { backgroundColor: away?.logo.primaryColor ?? theme.border },
                  ]}
                />
                <View
                  style={[
                    styles.teamBarHalf,
                    { backgroundColor: home?.logo.primaryColor ?? theme.border },
                  ]}
                />
              </View>
              <Text style={styles.gameDayTag}>DAY {item.gameDay}</Text>
              <View style={styles.matchupRow}>
                <View style={styles.teamSide}>
                  {away && <TeamLogo logo={away.logo} size={28} />}
                  <Text style={styles.teamCode}>{away?.abbreviation}</Text>
                  <Text style={styles.teamRec}>
                    ({away?.wins}-{away?.losses})
                  </Text>
                </View>

                <View style={styles.scoreCenter}>
                  {item.played ? (
                    <DisplayText style={styles.finalScore}>
                      {item.awayScore} - {item.homeScore}
                    </DisplayText>
                  ) : (
                    <Text style={styles.vsText}>@</Text>
                  )}
                  <Text style={styles.subTag}>
                    {item.played
                      ? item.forfeit
                        ? 'Forfeit'
                        : hasBox
                          ? 'Tap Box Score'
                          : 'Final'
                      : 'Scheduled'}
                  </Text>
                </View>

                <View style={[styles.teamSide, styles.teamSideRight]}>
                  <Text style={styles.teamRec}>
                    ({home?.wins}-{home?.losses})
                  </Text>
                  <Text style={styles.teamCode}>{home?.abbreviation}</Text>
                  {home && <TeamLogo logo={home.logo} size={28} />}
                </View>
              </View>
            </TouchableOpacity>
          );
        }}
      />

      </View>

      <BoxScoreModal
        visible={Boolean(inspectedGame)}
        title={`Day ${inspectedGame?.gameDay ?? ''} Box Score`}
        awayTeam={inspectedGame ? teamMap.get(inspectedGame.awayTeamId) : undefined}
        homeTeam={inspectedGame ? teamMap.get(inspectedGame.homeTeamId) : undefined}
        awayScore={inspectedGame?.awayScore}
        homeScore={inspectedGame?.homeScore}
        overtimes={inspectedBox?.overtimes}
        box={inspectedBox}
        loading={boxLoading}
        players={players}
        onClose={closeInspect}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  content: { flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center' },
  nextGameCard: {
    backgroundColor: t.accentSoft,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.accentBorder,
    padding: 10,
    marginBottom: 10,
  },
  nextGameTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  nextGameDay: { ...TYPE.small, color: t.textMuted, fontWeight: '700' },
  nextGameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nextGameInfo: { flex: 1 },
  nextGameOpp: { ...TYPE.body, color: t.text, fontWeight: '800' },
  nextGameMeta: { ...TYPE.small, color: t.textMuted, marginTop: 2 },
  nextGameCta: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  dayNav: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dayLabelBtn: { paddingVertical: 8, paddingHorizontal: 4, justifyContent: 'center' },
  dayLabel: { ...TYPE.body, fontWeight: '800', color: t.text },
  jumpRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 4, paddingHorizontal: 2 },
  jumpLabel: { ...TYPE.small, color: t.textDim },
  jumpBtn: { paddingVertical: 8, paddingHorizontal: 4 },
  jumpBtnText: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  listContent: { gap: 8, paddingBottom: 20 },
  gameCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: t.border,
    overflow: 'hidden',
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  userGameCard: { borderColor: t.accentBorder, backgroundColor: t.accentSoft },
  teamBarRow: {
    flexDirection: 'row',
    height: 4,
    marginHorizontal: -10,
    marginTop: -10,
    marginBottom: 8,
  },
  teamBarHalf: { flex: 1 },
  gameDayTag: { ...TYPE.small, color: t.textMuted, marginBottom: 4 },
  matchupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  teamSide: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  teamSideRight: { justifyContent: 'flex-end' },
  teamCode: { color: t.text, fontSize: 14, fontWeight: '800' },
  teamRec: { color: t.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  scoreCenter: { alignItems: 'center', paddingHorizontal: 8 },
  finalScore: { color: t.success, fontSize: 19, fontVariant: ['tabular-nums'] },
  vsText: { color: t.textDim, fontSize: 14, fontWeight: '700' },
  subTag: { color: t.textMuted, fontSize: 11, marginTop: 2 },
});
