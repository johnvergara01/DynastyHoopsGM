import React, { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { TeamLogo } from '../components/TeamLogo';
import { GameSimulationResult } from '../engine/simulateGame';
import { ScheduledGame, Team } from '../engine/types';
import { Theme, useTheme } from '../theme';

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
}

export function ScheduleScreen({
  currentGameDay,
  schedule,
  teams,
  userTeamId,
  boxScores,
  boxScoreIds,
  onLoadBoxScore,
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

  const nextUserGameDay = useMemo(() => {
    const days = schedule
      .filter(
        (g) =>
          !g.played &&
          (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
      )
      .map((g) => g.gameDay);
    return days.length > 0 ? Math.min(...days) : null;
  }, [schedule, userTeamId]);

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
      {/* Controls */}
      <View style={styles.controls}>
        <TouchableOpacity
          style={[styles.filterBtn, myTeamOnly && styles.filterBtnActive]}
          onPress={() => setMyTeamOnly((v) => !v)}
        >
          <Text style={[styles.filterText, myTeamOnly && styles.filterTextActive]}>
            {myTeamOnly ? 'My Team Schedule' : 'League Calendar'}
          </Text>
        </TouchableOpacity>

        {!myTeamOnly && (
          <View style={styles.dayNav}>
            <TouchableOpacity
              style={styles.navArrow}
              onPress={() => setSelectedDay((d) => Math.max(1, d - 1))}
              accessibilityRole="button"
              accessibilityLabel="Previous day"
            >
              <Text style={styles.navArrowText}>◀</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSelectedDay(currentGameDay)}>
              <Text style={styles.dayLabel}>
                Day {selectedDay} {selectedDay === currentGameDay ? '(Today)' : ''}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.navArrow}
              onPress={() => setSelectedDay((d) => Math.min(maxDay, d + 1))}
              accessibilityRole="button"
              accessibilityLabel="Next day"
            >
              <Text style={styles.navArrowText}>▶</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {!myTeamOnly && (nextUserGameDay !== null || (lastPlayedDay !== null && lastPlayedDay !== selectedDay)) && (
        <View style={styles.jumpRow}>
          {nextUserGameDay !== null && (
            <TouchableOpacity
              style={styles.jumpBtn}
              onPress={() => setSelectedDay(nextUserGameDay)}
            >
              <Text style={styles.jumpBtnText}>My Next Game</Text>
            </TouchableOpacity>
          )}
          {lastPlayedDay !== null && lastPlayedDay !== selectedDay && (
            <TouchableOpacity
              style={styles.jumpBtn}
              onPress={() => setSelectedDay(lastPlayedDay)}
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
        renderItem={({ item }) => {
          const away = teamMap.get(item.awayTeamId);
          const home = teamMap.get(item.homeTeamId);
          const isUser =
            item.awayTeamId === userTeamId || item.homeTeamId === userTeamId;
          const hasBox = hasStoredBox(item.id);

          return (
            <TouchableOpacity
              style={[styles.gameCard, isUser && styles.userGameCard]}
              disabled={!item.played}
              onPress={() => inspectGame(item)}
            >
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
                    <Text style={styles.finalScore}>
                      {item.awayScore} - {item.homeScore}
                    </Text>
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
        onClose={closeInspect}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  filterBtn: {
    backgroundColor: t.card,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
  },
  filterBtnActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  filterText: { color: t.text, fontSize: 13, fontWeight: '700' },
  filterTextActive: { color: t.accentText },
  dayNav: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  navArrow: {
    backgroundColor: t.card,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.border,
  },
  navArrowText: { color: t.text, fontSize: 13, fontWeight: '700' },
  dayLabel: { color: t.text, fontSize: 14, fontWeight: '800' },
  jumpRow: { flexDirection: 'row', gap: 6, marginTop: 8 },
  jumpBtn: {
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  jumpBtnText: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  listContent: { gap: 8, paddingBottom: 20 },
  gameCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: t.border,
  },
  userGameCard: { borderColor: t.accentBorder, backgroundColor: t.accentSoft },
  gameDayTag: { color: t.textMuted, fontSize: 11, fontWeight: '700', marginBottom: 4 },
  matchupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  teamSide: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  teamSideRight: { justifyContent: 'flex-end' },
  teamCode: { color: t.text, fontSize: 14, fontWeight: '800' },
  teamRec: { color: t.textMuted, fontSize: 12 },
  scoreCenter: { alignItems: 'center', paddingHorizontal: 8 },
  finalScore: { color: t.success, fontSize: 15, fontWeight: '800' },
  vsText: { color: t.textDim, fontSize: 14, fontWeight: '700' },
  subTag: { color: t.textMuted, fontSize: 11, marginTop: 2 },
});
