import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { BoxScoreModal } from '../components/BoxScoreModal';
import { ShareCardModal } from '../components/ShareCardModal';
import { Button, Card, Chip, EmptyState, Icon, ModalShell } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { hapticSelection } from '../app/haptics';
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
import { buildPlayoffBracketCard } from '../utils/shareCards';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';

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
      <View
        style={[
          styles.teamColorBar,
          { backgroundColor: team?.logo.primaryColor ?? theme.border },
        ]}
      />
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
  const isFinals = series.round === 4;
  const highWon = series.winnerId === series.highSeedId;
  const lowWon = series.winnerId === series.lowSeedId;
  return (
    <TouchableOpacity
      activeOpacity={0.7}
      style={[
        styles.seriesCard,
        involvesUser && styles.seriesCardUser,
        isFinals && styles.seriesCardFinals,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${teamMap.get(series.highSeedId)?.abbreviation ?? 'TBD'} vs ${
        teamMap.get(series.lowSeedId)?.abbreviation ?? 'TBD'
      }, ${series.highWins}-${series.lowWins}. ${statusText}. Open series details`}
    >
      <View style={styles.seriesAccentRow}>
        <View
          style={[
            styles.seriesAccentHalf,
            {
              backgroundColor:
                teamMap.get(series.highSeedId)?.logo.primaryColor ?? theme.border,
            },
          ]}
        />
        <View
          style={[
            styles.seriesAccentHalf,
            {
              backgroundColor:
                teamMap.get(series.lowSeedId)?.logo.primaryColor ?? theme.border,
            },
          ]}
        />
      </View>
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

function BracketConnector() {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <View style={styles.connectorCol} pointerEvents="none">
      <View style={styles.connectorLine} />
    </View>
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
  const [shareOpen, setShareOpen] = useState(false);
  const inspectSeq = useRef(0);
  const shareCard = useMemo(() => buildPlayoffBracketCard(snapshot), [snapshot]);

  // Fetch the tapped game's box score on demand
  const inspectGame = useCallback(
    (g: PlayoffGame) => {
      hapticSelection();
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
  const userConf: Conf = userTeam.conference === 'West' ? 'West' : 'East';
  const confStandings = useMemo(() => {
    const pool = playoffs ? [] : teams;
    return {
      East: sortStandings(pool.filter((t) => t.conference === 'East'), schedule),
      West: sortStandings(pool.filter((t) => t.conference === 'West'), schedule),
    };
  }, [playoffs, teams, schedule]);

  // -------------------------------------------------------------------------
  // Before the playoffs: show the playoff picture and top seeds
  // -------------------------------------------------------------------------
  if (!playoffs) {
    const ranked = confStandings[userConf];
    const seed = ranked.findIndex((t) => t.id === userTeamId) + 1;
    const hasPlayIn = ranked.length >= 10;
    const record = `${userTeam.wins}-${userTeam.losses}`;
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.scrollContent}>
        <Card style={styles.pictureCard}>
          <Text style={styles.pictureTitle}>PLAYOFF PICTURE</Text>
          <Text style={styles.pictureSub}>
            {hasPlayIn
              ? 'Top 6 in each conference clinch; seeds 7-10 play the Play-In for the last two spots.'
              : 'Top 8 in each conference make the playoffs.'}{' '}
            {remainingDays > 0
              ? `${remainingDays} game day${remainingDays === 1 ? '' : 's'} left in the regular season.`
              : 'The regular season is complete.'}
          </Text>
          <Text style={styles.pictureSeed}>
            {seed > 0
              ? `Your seed: #${seed} in the ${userConf} · ${record}`
              : `Your record: ${record}`}
          </Text>
          <View style={styles.pictureCols}>
            {(['East', 'West'] as Conf[]).map((conf) => (
              <View key={conf} style={styles.pictureCol}>
                <Text style={styles.pictureConf}>{conf}</Text>
                {confStandings[conf].slice(0, 4).map((t, i) => (
                  <View
                    key={t.id}
                    style={[
                      styles.pictureTeamRow,
                      t.id === userTeamId && styles.pictureTeamRowUser,
                    ]}
                  >
                    <Text style={styles.pictureRank}>{i + 1}</Text>
                    <Text style={styles.pictureAbbr}>{t.abbreviation}</Text>
                    <Text style={styles.pictureRec}>
                      {t.wins}-{t.losses}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
          <Text style={styles.pictureHint}>Top 4 seeds shown. Full standings are in the Standings tab.</Text>
        </Card>
      </ScrollView>
    );
  }

  // -------------------------------------------------------------------------
  // Bracket views
  // -------------------------------------------------------------------------
  const openSeries = (s: PlayoffSeries) => setSeriesId(s.id);
  const statusFor = (s: PlayoffSeries) => seriesStatusText(s, teams);

  const findSeries = (round: number, conf: PlayoffSeries['conference'], slot: number) =>
    playoffs.series.find((s) => s.round === round && s.conference === conf && s.slot === slot);

  const renderConferenceBracket = (conf: Conf) => {
    const columns: React.ReactNode[] = [];
    // Play-In games (seeds 7-10) sit before the bracket when the league uses one.
    const playIn = playoffs.series
      .filter((s) => s.round === 0 && s.conference === conf)
      .sort((a, b) => a.slot - b.slot);
    if (playIn.length > 0) {
      columns.push(
        <View key="playin" style={styles.roundCol}>
          <Text style={[styles.roundTitle, playoffs.round === 0 && styles.roundTitleActive]}>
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
    }
    [1, 2, 3].forEach((round) => {
      if (columns.length > 0) columns.push(<BracketConnector key={`conn-${round}`} />);
      const slots = 4 / Math.pow(2, round - 1);
      columns.push(
        <View key={round} style={styles.roundCol}>
          <Text style={[styles.roundTitle, playoffs.round === round && styles.roundTitleActive]}>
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
    });
    return (
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.bracketRow}>{columns}</View>
      </ScrollView>
    );
  };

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
            <View style={styles.championTrophyWrap}>
              <Icon name="trophy" size={26} color={theme.goldLight} />
            </View>
            <TeamLogo logo={champ.logo} size={56} />
            <DisplayText style={styles.championName}>
              {champ.city} {champ.name}
            </DisplayText>
            <DisplayText style={styles.championSub}>{playoffs.seasonYear} Champions</DisplayText>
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
                activeOpacity={0.7}
                style={styles.gameRow}
                onPress={() => {
                  setSeriesId(finals.id);
                  inspectGame(g);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Game ${g.gameNumber}: ${formatGameScore(g, teamMap)}. Open box score`}
              >
                <Text style={styles.gameNum}>G{g.gameNumber}</Text>
                <Text style={styles.gameText}>{formatGameScore(g, teamMap)}</Text>
                <Icon name="chevron-right" size={15} color={theme.accentText} />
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
          <Chip
            key={c}
            label={c}
            active={statCat === c}
            onPress={() => {
              hapticSelection();
              setStatCat(c);
            }}
            style={styles.statChip}
          />
        ))}
      </View>
      <View style={styles.tableWrap}>
        {leaders.length === 0 ? (
          <EmptyState
            icon="info"
            title="Play at least one playoff day to see leaders."
          />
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
      <ModalShell
        visible={Boolean(activeSeries) && !inspectedGame}
        title={title}
        onClose={() => setSeriesId(null)}
        closeLabel="Close Series"
        maxHeight="85%"
      >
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
                    <DisplayText style={[styles.modalWins, s.winnerId === id && styles.winnerText]}>
                      {w}
                    </DisplayText>
                  </View>
                );
              })}
            </View>
            <Text style={styles.modalStatus}>{statusFor(s)}</Text>

            <ScrollView style={styles.modalScroll}>
              {s.games.map((g) => (
                <TouchableOpacity
                  key={g.gameId}
                  activeOpacity={0.7}
                  style={styles.gameRow}
                  onPress={() => inspectGame(g)}
                  accessibilityRole="button"
                  accessibilityLabel={`Game ${g.gameNumber}: ${formatGameScore(g, teamMap)}. Open box score`}
                >
                  <Text style={styles.gameNum}>G{g.gameNumber}</Text>
                  <Text style={styles.gameText}>{formatGameScore(g, teamMap)}</Text>
                  <View style={styles.gameBoxRow}>
                    <Text style={styles.gameBox}>Box</Text>
                    <Icon name="chevron-right" size={13} color={theme.accentText} />
                  </View>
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
      </ModalShell>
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
          <Chip
            key={t.id}
            label={t.label}
            active={tab === t.id}
            onPress={() => {
              hapticSelection();
              setTab(t.id);
            }}
            style={styles.tabChip}
          />
        ))}
      </View>

      {userStatus.label !== '' && (
        <View style={[styles.banner, bannerStyle]}>
          <Text style={styles.bannerText}>
            {userTeam.abbreviation}: {userStatus.label}
          </Text>
        </View>
      )}

      {playoffs.series.length > 0 && (
        <View style={styles.shareRow}>
          <Button
            label="Share bracket"
            icon="share"
            variant="secondary"
            onPress={() => {
              hapticSelection();
              setShareOpen(true);
            }}
            style={styles.shareBtn}
            accessibilityLabel="Share playoff bracket"
          />
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {playoffs.series.length === 0 && (
          <EmptyState
            icon="info"
            title="This league is too small for a full bracket - the best record takes the title."
          />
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
        players={snapshot.players}
        onClose={closeInspect}
      />
      {shareOpen && (
        <ShareCardModal
          visible={shareOpen}
          card={shareCard}
          onClose={() => setShareOpen(false)}
        />
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  scrollContent: {
    paddingBottom: 24,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  tabChip: { flex: 1, borderRadius: 10 },
  statChip: { flex: 1, borderRadius: 10 },
  shareRow: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    alignItems: 'flex-end',
    marginBottom: 8,
  },
  shareBtn: { minHeight: 34, paddingVertical: 6, paddingHorizontal: 12 },

  banner: {
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 10,
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
  },
  bannerAlive: { backgroundColor: t.accentSoft, borderWidth: 1, borderColor:t.accentBorder },
  bannerOut: { backgroundColor: t.card, borderWidth: 1, borderColor:t.textFaint },
  bannerChamp: { backgroundColor: t.warningSoft, borderWidth: 1, borderColor:t.goldLight },
  bannerText: { color: t.text, fontSize: 13, fontWeight: '700' },

  // Bracket
  bracketRow: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  roundCol: { width: 168 },
  connectorCol: { width: 14, alignItems: 'center', paddingTop: 30, paddingBottom: 4 },
  connectorLine: { flex: 1, width: 1, backgroundColor: t.border, opacity: 0.8 },
  roundTitle: {
    color: t.textMuted,
    ...TYPE.cardTitle,
    textAlign: 'center',
    textTransform: 'uppercase',
    alignSelf: 'center',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: 8,
  },
  roundTitleActive: {
    color: t.accentText,
    backgroundColor: t.accentSoft,
    borderColor: t.accentBorder,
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
    overflow: 'hidden',
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  seriesAccentRow: {
    flexDirection: 'row',
    height: 3,
    marginHorizontal: -8,
    marginTop: -6,
    marginBottom: 4,
  },
  seriesAccentHalf: { flex: 1 },
  teamColorBar: { width: 3, height: 16, borderRadius: 2 },
  seriesCardUser: {
    borderColor: t.accentBorder,
    borderWidth: 1.5,
    backgroundColor: t.accentSoft,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 7,
  },
  seriesCardFinals: {
    borderColor: t.goldLight,
    borderWidth: 1.5,
    backgroundColor: withAlpha(t.goldLight, 0.1),
  },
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
    shadowColor: '#000000',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  championTrophyWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: withAlpha(t.goldLight, 0.14),
    borderWidth: 1,
    borderColor: withAlpha(t.goldLight, 0.5),
    marginBottom: 2,
  },
  championName: { color: t.text, fontSize: 26, marginTop: 4, textAlign: 'center' },
  championSub: { color: t.goldLight, fontSize: 16, textAlign: 'center' },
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
  gameBoxRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  gameBox: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  nextGame: { color: t.textMuted, fontSize: 13, paddingVertical: 10, paddingHorizontal: 10 },

  chipRow: { flexDirection: 'row', gap: 6, marginBottom: 6 },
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
  pictureCard: { gap: 6 },
  pictureTitle: { color: t.textMuted, ...TYPE.cardTitle },
  pictureSub: { color: t.textBody, fontSize: 13, lineHeight: 18 },
  pictureSeed: { color: t.text, fontSize: 14, fontWeight: '800' },
  pictureCols: { flexDirection: 'row', gap: 12, marginTop: 4 },
  pictureCol: { flex: 1, gap: 4 },
  pictureConf: { color: t.goldLight, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  pictureTeamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 6,
  },
  pictureTeamRowUser: { backgroundColor: t.accentSoft },
  pictureRank: { color: t.textDim, fontSize: 12, fontWeight: '700', width: 14 },
  pictureAbbr: { color: t.text, fontSize: 12, fontWeight: '700', flex: 1 },
  pictureRec: {
    color: t.textMuted,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  pictureHint: { color: t.textDim, fontSize: 12 },

  // Series modal
  modalScroll: { flexShrink: 1, maxHeight: 480 },
  modalMatchup: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTeam: { alignItems: 'center', gap: 4 },
  modalTeamName: { color: t.text, fontSize: 14, fontWeight: '800' },
  modalWins: { color: t.textBody, fontSize: 30 },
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
