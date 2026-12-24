import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { TeamLogo } from '../components/TeamLogo';
import {
  getPlayoffLeaders,
  getTeamPlayoffStatus,
  homeTeamForGame,
  PlayoffLeaderStat,
  roundName,
  seriesStatusText,
  sortStandings,
} from '../engine/playoffs';
import { GameSimulationResult } from '../engine/simulateGame';
import { LeagueSnapshot, PlayoffGame, PlayoffSeries, Team } from '../engine/types';
import { Theme, useTheme } from '../theme';

interface PlayoffsScreenProps {
  snapshot: LeagueSnapshot;
  /** Session cache of box scores (full history loads on demand) */
  boxScores: Record<string, GameSimulationResult>;
  /** Ids of all stored box scores */
  boxScoreIds?: ReadonlySet<string>;
  /** Fetches a single game's box score from storage */
  onLoadBoxScore?: (gameId: string) => Promise<GameSimulationResult | null>;
}

type Conf = 'East' | 'West';
type TabMode = Conf | 'Finals' | 'Leaders';

const SHORT_ROUND: Record<number, string> = {
  1: 'Round 1',
  2: 'Semifinals',
  3: 'Conf Finals',
  4: 'Finals',
};

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------

function TeamLine({
  team,
  seed,
  wins,
  won,
  lost,
}: {
  team?: Team;
  seed?: number;
  wins?: number;
  won?: boolean;
  lost?: boolean;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={[styles.teamLine, lost && styles.dim]}>
      <Text style={styles.seedText}>{seed ?? ''}</Text>
      {team ? <TeamLogo logo={team.logo} size={18} /> : <View style={styles.logoPlaceholder} />}
      <Text style={[styles.teamAbbr, won && styles.winnerText]} numberOfLines={1}>
        {team?.abbreviation ?? 'TBD'}
      </Text>
      <Text style={[styles.winsText, won && styles.winnerText]}>{wins ?? ''}</Text>
    </View>
  );
}

function SeriesCard({
  series,
  teamMap,
  statusText,
  userTeamId,
  onPress,
}: {
  series: PlayoffSeries;
  teamMap: Map<string, Team>;
  statusText: string;
  userTeamId: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const involvesUser = series.highSeedId === userTeamId || series.lowSeedId === userTeamId;
  const highWon = series.winnerId === series.highSeedId;
  const lowWon = series.winnerId === series.lowSeedId;
  return (
    <TouchableOpacity
      style={[styles.seriesCard, involvesUser && styles.seriesCardUser]}
      onPress={onPress}
    >
      <TeamLine
        team={teamMap.get(series.highSeedId)}
        seed={series.highSeedNum}
        wins={series.highWins}
        won={highWon}
        lost={lowWon}
      />
      <View style={styles.seriesDivider} />
      <TeamLine
        team={teamMap.get(series.lowSeedId)}
        seed={series.lowSeedNum}
        wins={series.lowWins}
        won={lowWon}
        lost={highWon}
      />
      <Text style={styles.seriesStatus} numberOfLines={1}>
        {statusText}
      </Text>
    </TouchableOpacity>
  );
}

function PlaceholderCard({ top, bottom }: { top?: Team; bottom?: Team }) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={[styles.seriesCard, styles.placeholderCard]}>
      <TeamLine team={top} />
      <View style={styles.seriesDivider} />
      <TeamLine team={bottom} />
      <Text style={styles.seriesStatus}>Upcoming</Text>
    </View>
  );
}

function formatGameScore(g: PlayoffGame, teamMap: Map<string, Team>): string {
  const away = teamMap.get(g.awayTeamId)?.abbreviation ?? '???';
  const home = teamMap.get(g.homeTeamId)?.abbreviation ?? '???';
  const ot = g.overtimes ? (g.overtimes === 1 ? ' OT' : ` ${g.overtimes}OT`) : '';
  const ff = g.forfeit ? ' (forfeit)' : '';
  return `${away} ${g.awayScore} @ ${home} ${g.homeScore}${ot}${ff}`;
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export function PlayoffsScreen({
  snapshot,
  boxScores,
  onLoadBoxScore,
}: PlayoffsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { teams, playoffs, userTeamId, schedule } = snapshot;

  const teamMap = useMemo(
    () => new Map<string, Team>(teams.map((t) => [t.id, t])),
    [teams]
  );
  const userTeam = teams.find((t) => t.id === userTeamId) ?? teams[0];

  const [tab, setTab] = useState<TabMode>(userTeam.conference);
  const [statCat, setStatCat] = useState<PlayoffLeaderStat>('PPG');
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [inspectedGame, setInspectedGame] = useState<PlayoffGame | null>(null);
  const [inspectedBox, setInspectedBox] = useState<GameSimulationResult | undefined>();
  const [boxLoading, setBoxLoading] = useState(false);
  const inspectSeq = useRef(0);

  // Fetch the tapped game's box score on demand
  const inspectGame = useCallback(
    (g: PlayoffGame) => {
      setInspectedGame(g);
      const cached = boxScores[g.gameId];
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
      void onLoadBoxScore(g.gameId)
        .then((box) => {
          if (inspectSeq.current !== seq) return;
          setInspectedBox(box ?? undefined);
          setBoxLoading(false);
        })
        .catch(() => {
          if (inspectSeq.current === seq) setBoxLoading(false);
        });
    },
    [boxScores, onLoadBoxScore]
  );

  const closeInspect = () => {
    inspectSeq.current++;
    setInspectedGame(null);
    setInspectedBox(undefined);
    setBoxLoading(false);
  };

  const remainingDays = useMemo(
    () => new Set(schedule.filter((g) => !g.played).map((g) => g.gameDay)).size,
    [schedule]
  );

  const userStatus = useMemo(
    () => getTeamPlayoffStatus(playoffs, userTeamId, teams),
    [playoffs, userTeamId, teams]
  );

  const leaders = useMemo(
    () => (playoffs ? getPlayoffLeaders(playoffs, statCat, 15) : []),
    [playoffs, statCat]
  );

  // Standings scan the whole schedule for tiebreakers, so keep it out of render.
  const rankedPicture = useMemo(() => {
    if (playoffs) return [];
    const conf: Conf = tab === 'West' ? 'West' : 'East';
    return sortStandings(teams.filter((t) => t.conference === conf), schedule);
  }, [playoffs, tab, teams, schedule]);

  // -------------------------------------------------------------------------
  // Before the playoffs: show the playoff picture
  // -------------------------------------------------------------------------
  if (!playoffs) {
    const conf: Conf = tab === 'West' ? 'West' : 'East';
    const ranked = rankedPicture;
    return (
      <View style={styles.screen}>
        <View style={styles.tabRow}>
          {(['East', 'West'] as Conf[]).map((c) => (
            <TouchableOpacity
              key={c}
              style={[styles.tabBtn, conf === c && styles.tabBtnActive]}
              onPress={() => setTab(c)}
            >
              <Text style={styles.tabText}>{c}ern Conf</Text>
            </TouchableOpacity>
          ))}
        </View>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <Text style={styles.pictureTitle}>PLAYOFF PICTURE</Text>
          <Text style={styles.pictureSub}>
            {ranked.length >= 10
              ? 'Top 6 in each conference clinch; seeds 7-10 play the Play-In for the last two spots.'
              : 'Top 8 in each conference make the playoffs.'}{' '}
            {remainingDays > 0
              ? `${remainingDays} game day${remainingDays === 1 ? '' : 's'} left in the regular season.`
              : 'The regular season is complete.'}
          </Text>
          <View style={styles.tableWrap}>
            {ranked.map((t, i) => {
              const isUser = t.id === userTeamId;
              const gp = t.wins + t.losses;
              const pct = gp > 0 ? (t.wins / gp).toFixed(3).replace(/^0/, '') : '.000';
              // With a Play-In, the cutline is after seed 10 (seeds 7-10 stay alive).
              const cutline = ranked.length >= 10 ? 9 : 7;
              return (
                <View
                  key={t.id}
                  style={[
                    styles.pictureRow,
                    isUser && styles.userRow,
                    i === cutline && styles.cutlineRow,
                    i > cutline && styles.dim,
                  ]}
                >
                  <Text style={styles.pictureRank}>{i + 1}</Text>
                  <TeamLogo logo={t.logo} size={22} />
                  <Text style={styles.pictureName} numberOfLines={1}>
                    {t.city} {t.name}
                  </Text>
                  <Text style={styles.pictureRec}>
                    {t.wins}-{t.losses}
                  </Text>
                  <Text style={styles.picturePct}>{pct}</Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
      </View>
    );
  }

  // -------------------------------------------------------------------------
  // Bracket views
  // -------------------------------------------------------------------------
  const openSeries = (s: PlayoffSeries) => setSeriesId(s.id);
  const statusFor = (s: PlayoffSeries) => seriesStatusText(s, teams);

  const findSeries = (round: number, conf: PlayoffSeries['conference'], slot: number) =>
    playoffs.series.find((s) => s.round === round && s.conference === conf && s.slot === slot);

  const renderConferenceBracket = (conf: Conf) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={styles.bracketRow}>
        {(() => {
          // Play-In games (seeds 7-10) sit before the bracket when the league uses one.
          const playIn = playoffs.series
            .filter((s) => s.round === 0 && s.conference === conf)
            .sort((a, b) => a.slot - b.slot);
          if (playIn.length === 0) return null;
          return (
            <View style={styles.roundCol}>
              <Text
                style={[styles.roundTitle, playoffs.round === 0 && styles.roundTitleActive]}
              >
                Play-In
              </Text>
              <View style={styles.roundSeries}>
                {playIn.map((s) => (
                  <SeriesCard
                    key={s.id}
                    series={s}
                    teamMap={teamMap}
                    statusText={statusFor(s)}
                    userTeamId={userTeamId}
                    onPress={() => openSeries(s)}
                  />
                ))}
              </View>
            </View>
          );
        })()}
        {[1, 2, 3].map((round) => {
          const slots = 4 / Math.pow(2, round - 1);
          return (
            <View key={round} style={styles.roundCol}>
              <Text
                style={[styles.roundTitle, playoffs.round === round && styles.roundTitleActive]}
              >
                {SHORT_ROUND[round]}
              </Text>
              <View style={styles.roundSeries}>
                {Array.from({ length: slots }, (_, i) => {
                  const s = findSeries(round, conf, i);
                  if (s) {
                    return (
                      <SeriesCard
                        key={s.id}
                        series={s}
                        teamMap={teamMap}
                        statusText={statusFor(s)}
                        userTeamId={userTeamId}
                        onPress={() => openSeries(s)}
                      />
                    );
                  }
                  // Not created yet: show teams that have already won the feeder series.
                  // (Round 1 placeholders skip this: with a Play-In its feeders are not bracket series.)
                  const feederA = round > 1 ? findSeries(round - 1, conf, i * 2)?.winnerId : undefined;
                  const feederB = round > 1 ? findSeries(round - 1, conf, i * 2 + 1)?.winnerId : undefined;
                  return (
                    <PlaceholderCard
                      key={`${conf}-${round}-${i}`}
                      top={feederA ? teamMap.get(feederA) : undefined}
                      bottom={feederB ? teamMap.get(feederB) : undefined}
                    />
                  );
                })}
              </View>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );

  const renderFinals = () => {
    const finals = playoffs.series.find((s) => s.round === 4);
    const champ = playoffs.championId ? teamMap.get(playoffs.championId) : undefined;
    const confChamp = (conf: Conf) => {
      const id = playoffs.series.find((s) => s.round === 3 && s.conference === conf)?.winnerId;
      return id ? teamMap.get(id) : undefined;
    };
    return (
      <View style={styles.finalsWrap}>
        {champ && (
          <View style={styles.championCard}>
            <Text style={styles.championTrophy}>🏆</Text>
            <TeamLogo logo={champ.logo} size={56} />
            <Text style={styles.championName}>
              {champ.city} {champ.name}
            </Text>
            <Text style={styles.championSub}>{playoffs.seasonYear} Champions</Text>
            {playoffs.finalsMvp && (
              <Text style={styles.championMvp}>
                Finals MVP: {playoffs.finalsMvp.name} ({playoffs.finalsMvp.statsLine})
              </Text>
            )}
          </View>
        )}
        <Text style={styles.roundTitleActive}>{roundName(4)}</Text>
        <View style={styles.finalsCardWrap}>
          {finals ? (
            <SeriesCard
              series={finals}
              teamMap={teamMap}
              statusText={statusFor(finals)}
              userTeamId={userTeamId}
              onPress={() => openSeries(finals)}
            />
          ) : (
            <PlaceholderCard top={confChamp('East')} bottom={confChamp('West')} />
          )}
        </View>
        {finals && finals.games.length > 0 && (
          <View style={styles.tableWrap}>
            {finals.games.map((g) => (
              <TouchableOpacity
                key={g.gameId}
                style={styles.gameRow}
                onPress={() => {
                  setSeriesId(finals.id);
                  inspectGame(g);
                }}
              >
                <Text style={styles.gameNum}>G{g.gameNumber}</Text>
                <Text style={styles.gameText}>{formatGameScore(g, teamMap)}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  const renderLeaders = () => (
    <View>
      <View style={styles.chipRow}>
        {(['PPG', 'RPG', 'APG'] as PlayoffLeaderStat[]).map((c) => (
          <TouchableOpacity
            key={c}
            style={[styles.chip, statCat === c && styles.chipActive]}
            onPress={() => setStatCat(c)}
          >
            <Text style={styles.chipText}>{c}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={styles.tableWrap}>
        {leaders.length === 0 ? (
          <Text style={styles.emptyText}>Play at least one playoff day to see leaders.</Text>
        ) : (
          leaders.map((l, i) => (
            <View key={l.playerId} style={styles.leaderRow}>
              <Text style={styles.leaderRank}>{i + 1}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.leaderName} numberOfLines={1}>
                  {l.name}
                </Text>
                <Text style={styles.leaderSub}>
                  {teamMap.get(l.teamId)?.abbreviation ?? '???'} • {l.gp} GP
                </Text>
              </View>
              <Text style={styles.leaderValue}>{l.value.toFixed(1)}</Text>
            </View>
          ))
        )}
      </View>
    </View>
  );

  // -------------------------------------------------------------------------
  // Series detail modal
  // -------------------------------------------------------------------------
  const activeSeries = seriesId ? playoffs.series.find((s) => s.id === seriesId) : undefined;

  const seriesLeaders = (s: PlayoffSeries, teamId: string) =>
    Object.values(s.playerStats)
      .filter((l) => l.teamId === teamId && l.gp > 0)
      .sort((a, b) => b.pts / b.gp - a.pts / a.gp)
      .slice(0, 3);

  const renderSeriesModal = () => {
    if (!activeSeries) return null;
    const s = activeSeries;
    const title =
      s.conference === 'Finals' ? 'Finals' : `${s.conference} • ${roundName(s.round)}`;
    const nextHome = !s.winnerId ? teamMap.get(homeTeamForGame(s, s.games.length + 1)) : undefined;
    return (
      <Modal
        visible={Boolean(activeSeries) && !inspectedGame}
        animationType="slide"
        transparent
        onRequestClose={() => setSeriesId(null)}
      >
        <View style={styles.modalOverlay}>
          {/* Backdrop is a sibling behind the card, so it never wraps the
              ScrollView. A Pressable parent can block touch-drag scrolling
              on Android (the wheel still works, dragging does not). */}
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSeriesId(null)}
            accessibilityLabel="Close Series"
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{title}</Text>
              <TouchableOpacity onPress={() => setSeriesId(null)}>
                <Text style={styles.closeText}>Close</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.modalMatchup}>
              {[s.highSeedId, s.lowSeedId].map((id, idx) => {
                const t = teamMap.get(id);
                const w = idx === 0 ? s.highWins : s.lowWins;
                const seed = idx === 0 ? s.highSeedNum : s.lowSeedNum;
                return (
                  <View key={id} style={styles.modalTeam}>
                    {t && <TeamLogo logo={t.logo} size={36} />}
                    <Text style={styles.modalTeamName}>
                      {seed ? `(${seed}) ` : ''}
                      {t?.abbreviation}
                    </Text>
                    <Text style={[styles.modalWins, s.winnerId === id && styles.winnerText]}>
                      {w}
                    </Text>
                  </View>
                );
              })}
            </View>
            <Text style={styles.modalStatus}>{statusFor(s)}</Text>

            <ScrollView style={styles.modalScroll}>
              {s.games.map((g) => (
                <TouchableOpacity
                  key={g.gameId}
                  style={styles.gameRow}
                  onPress={() => inspectGame(g)}
                >
                  <Text style={styles.gameNum}>G{g.gameNumber}</Text>
                  <Text style={styles.gameText}>{formatGameScore(g, teamMap)}</Text>
                  <Text style={styles.gameBox}>Box ›</Text>
                </TouchableOpacity>
              ))}
              {nextHome && (
                <Text style={styles.nextGame}>
                  Next: Game {s.games.length + 1} at {nextHome.abbreviation}
                </Text>
              )}

              {s.games.length > 0 && (
                <View style={styles.leadersBlock}>
                  <Text style={styles.leadersTitle}>SERIES LEADERS (PTS / REB / AST per game)</Text>
                  {[s.highSeedId, s.lowSeedId].map((id) => (
                    <View key={id} style={{ marginTop: 6 }}>
                      <Text style={styles.leadersTeam}>{teamMap.get(id)?.abbreviation}</Text>
                      {seriesLeaders(s, id).map((l) => (
                        <Text key={l.name} style={styles.leadersLine}>
                          {l.name}  {(l.pts / l.gp).toFixed(1)} / {(l.reb / l.gp).toFixed(1)} /{' '}
                          {(l.ast / l.gp).toFixed(1)}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    );
  };

  const tabs: { id: TabMode; label: string }[] = [
    { id: 'East', label: 'East' },
    { id: 'West', label: 'West' },
    { id: 'Finals', label: 'Finals' },
    { id: 'Leaders', label: 'Leaders' },
  ];

  const bannerStyle =
    userStatus.state === 'champion'
      ? styles.bannerChamp
      : userStatus.state === 'eliminated' || userStatus.state === 'missed'
        ? styles.bannerOut
        : styles.bannerAlive;

  return (
    <View style={styles.screen}>
      <View style={styles.tabRow}>
        {tabs.map((t) => (
          <TouchableOpacity
            key={t.id}
            style={[styles.tabBtn, tab === t.id && styles.tabBtnActive]}
            onPress={() => setTab(t.id)}
          >
            <Text style={styles.tabText}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {userStatus.label !== '' && (
        <View style={[styles.banner, bannerStyle]}>
          <Text style={styles.bannerText}>
            {userTeam.abbreviation}: {userStatus.label}
          </Text>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {playoffs.series.length === 0 && (
          <Text style={styles.emptyText}>
            This league is too small for a full bracket - the best record takes the title.
          </Text>
        )}
        {tab === 'East' && renderConferenceBracket('East')}
        {tab === 'West' && renderConferenceBracket('West')}
        {tab === 'Finals' && renderFinals()}
        {tab === 'Leaders' && renderLeaders()}
      </ScrollView>

      {renderSeriesModal()}

      <BoxScoreModal
        visible={Boolean(inspectedGame)}
        title={`Game ${inspectedGame?.gameNumber ?? ''} • Day ${inspectedGame?.gameDay ?? ''}`}
        awayTeam={inspectedGame ? teamMap.get(inspectedGame.awayTeamId) : undefined}
        homeTeam={inspectedGame ? teamMap.get(inspectedGame.homeTeamId) : undefined}
        awayScore={inspectedGame?.awayScore}
        homeScore={inspectedGame?.homeScore}
        overtimes={inspectedGame?.overtimes}
        box={inspectedBox}
        loading={boxLoading}
        onClose={closeInspect}
      />
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  scrollContent: { paddingBottom: 24 },
  tabRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  tabBtn: {
    flex: 1,
    backgroundColor: t.card,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: t.accentSoft },
  tabText: { color: t.text, fontSize: 13, fontWeight: '700' },

  banner: { borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10, marginBottom: 10 },
  bannerAlive: { backgroundColor: t.accentSoft, borderWidth: 1, borderColor:t.accentBorder },
  bannerOut: { backgroundColor: t.card, borderWidth: 1, borderColor:t.textFaint },
  bannerChamp: { backgroundColor: t.warningSoft, borderWidth: 1, borderColor:t.goldLight },
  bannerText: { color: t.text, fontSize: 13, fontWeight: '700' },

  // Bracket
  bracketRow: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  roundCol: { width: 168 },
  roundTitle: {
    color: t.textMuted,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textAlign: 'center',
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  roundTitleActive: {
    color: t.goldLight,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textAlign: 'center',
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  roundSeries: { flexGrow: 1, justifyContent: 'space-around', gap: 10 },
  seriesCard: {
    backgroundColor: t.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 5,
  },
  seriesCardUser: { borderColor:t.accentBorder, backgroundColor: t.accentSoft },
  placeholderCard: { opacity: 0.55, borderStyle: 'dashed' },
  seriesDivider: { height: 1, backgroundColor: t.border, marginVertical: 2 },
  seriesStatus: { color: t.textMuted, fontSize: 11, marginTop: 3, textAlign: 'center' },
  teamLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  seedText: { color: t.textDim, fontSize: 11, fontWeight: '700', width: 12, textAlign: 'right' },
  logoPlaceholder: { width: 18, height: 18, borderRadius: 9, backgroundColor: t.border },
  teamAbbr: { color: t.textBody, fontSize: 14, fontWeight: '700', flex: 1 },
  winsText: { color: t.textBody, fontSize: 14, fontWeight: '800', width: 18, textAlign: 'right' },
  winnerText: { color: t.success },
  dim: { opacity: 0.45 },

  // Finals
  finalsWrap: { gap: 10 },
  finalsCardWrap: { alignSelf: 'center', width: 220 },
  championCard: {
    alignItems: 'center',
    gap: 4,
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.goldLight,
    padding: 16,
  },
  championTrophy: { fontSize: 28 },
  championName: { color: t.text, fontSize: 18, fontWeight: '800', marginTop: 4 },
  championSub: { color: t.goldLight, fontSize: 13, fontWeight: '700' },
  championMvp: { color: t.textBody, fontSize: 13, marginTop: 6, textAlign: 'center' },

  // Tables / lists
  tableWrap: {
    backgroundColor: t.inset,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: t.border,
    marginTop: 6,
  },
  emptyText: { color: t.textMuted, padding: 16, textAlign: 'center', fontSize: 13 },
  gameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  gameNum: { color: t.goldLight, fontSize: 13, fontWeight: '800', width: 26 },
  gameText: { color: t.text, fontSize: 13, fontWeight: '600', flex: 1 },
  gameBox: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  nextGame: { color: t.textMuted, fontSize: 13, paddingVertical: 10, paddingHorizontal: 10 },

  chipRow: { flexDirection: 'row', gap: 6, marginBottom: 6 },
  chip: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 6,
    backgroundColor: t.card,
    alignItems: 'center',
  },
  chipActive: { backgroundColor: t.accentSoft },
  chipText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  leaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  leaderRank: { color: t.textMuted, fontSize: 13, width: 20, textAlign: 'center' },
  leaderName: { color: t.text, fontSize: 13, fontWeight: '700' },
  leaderSub: { color: t.textMuted, fontSize: 11 },
  leaderValue: { color: t.success, fontSize: 14, fontWeight: '800' },

  // Playoff picture
  pictureTitle: { color: t.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 0.8 },
  pictureSub: { color: t.textBody, fontSize: 13, marginTop: 4, marginBottom: 4 },
  pictureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  pictureRank: { color: t.textMuted, fontSize: 13, width: 18, textAlign: 'center' },
  pictureName: { color: t.text, fontSize: 13, fontWeight: '700', flex: 1 },
  pictureRec: { color: t.textBody, fontSize: 13, width: 54, textAlign: 'right' },
  picturePct: { color: t.textMuted, fontSize: 13, width: 40, textAlign: 'right' },
  userRow: { backgroundColor: t.accentSoft },
  cutlineRow: { borderBottomWidth: 2, borderBottomColor: t.brand },

  // Series modal
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 14,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: 14,
    maxHeight: '85%',
  },
  modalScroll: { flexShrink: 1 },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalTitle: { color: t.text, fontSize: 15, fontWeight: '800', flex: 1, paddingRight: 8 },
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  modalMatchup: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTeam: { alignItems: 'center', gap: 4 },
  modalTeamName: { color: t.text, fontSize: 14, fontWeight: '800' },
  modalWins: { color: t.textBody, fontSize: 26, fontWeight: '800' },
  modalStatus: {
    color: t.success,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 10,
  },
  leadersBlock: { marginTop: 10, paddingHorizontal: 10 },
  leadersTitle: { color: t.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  leadersTeam: { color: t.goldLight, fontSize: 13, fontWeight: '800' },
  leadersLine: { color: t.textBody, fontSize: 13, marginTop: 2 },
});
