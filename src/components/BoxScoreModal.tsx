import React, { useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from './AppText';
import { Button, Chip, EmptyState, Icon, ModalShell, ScreenSwap, Skeleton } from './ui';
import { hapticSelection } from '../app/haptics';
import { TeamLogo } from './TeamLogo';
import { PlayerQuickView } from './PlayerQuickView';
import { ShareCardModal } from './ShareCardModal';
import { buildBoxScoreCard } from '../utils/shareCards';
import { Sparkline } from './charts';
import { GameSimulationResult, PlayerBoxScore } from '../engine/simulateGame';
import { Player, Team } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';

interface BoxScoreModalProps {
  visible: boolean;
  title: string;
  awayTeam?: Team;
  homeTeam?: Team;
  awayScore?: number;
  homeScore?: number;
  overtimes?: number;
  box?: GameSimulationResult;
  /** True while a stored box score is being fetched */
  loading?: boolean;
  /** Player records, used to open Player Quick View from a box score row */
  players?: Player[];
  onClose: () => void;
}

const HEADER_H = 30;
const GROUP_H = 26;
const ROW_H = 34;
const NAME_W = 122;
const STAT_W = 44;

// Yahoo Sports-style column order: PTS right after MIN, rebounds split into
// OR/DR, and +/- at the end. The stat area scrolls sideways while the player
// name column stays fixed on the left.
const STAT_COLUMNS = [
  { key: 'minutes', label: 'MIN' },
  { key: 'points', label: 'PTS' },
  { key: 'fg', label: 'FG' },
  { key: 'threePt', label: '3PT' },
  { key: 'ft', label: 'FT' },
  { key: 'rebounds', label: 'REB' },
  { key: 'assists', label: 'AST' },
  { key: 'steals', label: 'STL' },
  { key: 'blocks', label: 'BLK' },
  { key: 'turnovers', label: 'TO' },
  { key: 'fouls', label: 'PF' },
  { key: 'offReb', label: 'OR' },
  { key: 'defReb', label: 'DR' },
  { key: 'plusMinus', label: '+/-' },
] as const;

type StatKey = (typeof STAT_COLUMNS)[number]['key'];
type StatLine = Record<StatKey, string>;

function formatPlusMinus(value?: number): string {
  if (value === undefined) return '—';
  return value > 0 ? `+${value}` : String(value);
}

function statLine(row: PlayerBoxScore): StatLine {
  return {
    minutes: row.minutes.toFixed(0),
    points: String(row.points),
    fg: `${row.fgMade}/${row.fgAttempted}`,
    threePt: `${row.threePtMade}/${row.threePtAttempted}`,
    ft: `${row.ftMade}/${row.ftAttempted}`,
    rebounds: String(row.rebounds),
    assists: String(row.assists),
    steals: String(row.steals),
    blocks: String(row.blocks),
    turnovers: String(row.turnovers),
    fouls: String(row.fouls ?? 0),
    offReb: String(row.offensiveRebounds),
    defReb: String(row.defensiveRebounds),
    plusMinus: formatPlusMinus(row.plusMinus),
  };
}

function totalsLine(rows: PlayerBoxScore[]): StatLine {
  const sum = (pick: (r: PlayerBoxScore) => number) =>
    rows.reduce((acc, r) => acc + pick(r), 0);
  return {
    minutes: String(Math.round(sum((r) => r.minutes))),
    points: String(sum((r) => r.points)),
    fg: `${sum((r) => r.fgMade)}/${sum((r) => r.fgAttempted)}`,
    threePt: `${sum((r) => r.threePtMade)}/${sum((r) => r.threePtAttempted)}`,
    ft: `${sum((r) => r.ftMade)}/${sum((r) => r.ftAttempted)}`,
    rebounds: String(sum((r) => r.rebounds)),
    assists: String(sum((r) => r.assists)),
    steals: String(sum((r) => r.steals)),
    blocks: String(sum((r) => r.blocks)),
    turnovers: String(sum((r) => r.turnovers)),
    fouls: String(sum((r) => r.fouls ?? 0)),
    offReb: String(sum((r) => r.offensiveRebounds)),
    defReb: String(sum((r) => r.defensiveRebounds)),
    plusMinus: '',
  };
}

function otLabel(overtimes?: number): string {
  if (!overtimes) return '';
  return overtimes === 1 ? 'OT' : `${overtimes}OT`;
}

function periodLabels(count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    i < 4 ? String(i + 1) : i === 4 ? 'OT' : `${i - 3}OT`
  );
}

function splitRows(rows: PlayerBoxScore[], team: Team) {
  // New box scores mark starters directly. Legacy saves fall back to the
  // team's starting lineup, then to the first five by minutes.
  if (rows.some((r) => r.isStarter !== undefined)) {
    return {
      starters: rows.filter((r) => r.isStarter),
      bench: rows.filter((r) => !r.isStarter),
    };
  }
  const lineup = new Set(team.startingLineupIds ?? []);
  if (rows.some((r) => lineup.has(r.playerId))) {
    return {
      starters: rows.filter((r) => lineup.has(r.playerId)),
      bench: rows.filter((r) => !lineup.has(r.playerId)),
    };
  }
  return { starters: rows.slice(0, 5), bench: rows.slice(5) };
}

function StatRow({
  line,
  totals = false,
  styles,
  onPress,
  accessibilityLabel,
}: {
  line: StatLine;
  totals?: boolean;
  styles: ReturnType<typeof makeStyles>;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const rowStyle = [styles.statRow, totals && styles.totalsRow];
  const cells = STAT_COLUMNS.map((col) => (
    <Text
      key={col.key}
      style={[
        styles.statCell,
        col.key === 'points' && styles.statPoints,
        totals && styles.totalsText,
      ]}
    >
      {line[col.key]}
    </Text>
  ));
  if (onPress) {
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        style={rowStyle}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        {cells}
      </TouchableOpacity>
    );
  }
  return <View style={rowStyle}>{cells}</View>;
}

function NameRow({
  row,
  styles,
  onPress,
}: {
  row: PlayerBoxScore;
  styles: ReturnType<typeof makeStyles>;
  onPress?: () => void;
}) {
  const content = (
    <>
      <Text style={styles.playerName} numberOfLines={1}>
        {row.name}
      </Text>
      <Text style={styles.posTag}>{row.position}</Text>
    </>
  );
  if (onPress) {
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        style={styles.nameCell}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Open player details for ${row.name}`}
      >
        {content}
      </TouchableOpacity>
    );
  }
  return <View style={styles.nameCell}>{content}</View>;
}

/** Simple game-score formula to pick the best player in a box score. */
function gameScore(row: PlayerBoxScore): number {
  const missedFg = row.fgAttempted - row.fgMade;
  const missedFt = row.ftAttempted - row.ftMade;
  return (
    row.points +
    1.2 * row.rebounds +
    1.5 * row.assists +
    3 * row.steals +
    3 * row.blocks -
    row.turnovers -
    0.5 * missedFg -
    0.5 * missedFt
  );
}

function playerOfGame(box: GameSimulationResult): PlayerBoxScore | null {
  const rows = Object.values(box.boxScores).filter((r) => r.minutes > 0);
  if (rows.length === 0) return null;
  return rows.reduce((best, row) => (gameScore(row) > gameScore(best) ? row : best));
}

function PlayerOfGameCard({
  box,
  awayTeam,
  homeTeam,
  styles,
}: {
  box: GameSimulationResult;
  awayTeam?: Team;
  homeTeam?: Team;
  styles: ReturnType<typeof makeStyles>;
}) {
  const { theme } = useTheme();
  const best = playerOfGame(box);
  if (!best) return null;
  const team =
    best.teamId === box.homeTeamId
      ? homeTeam
      : best.teamId === box.awayTeamId
        ? awayTeam
        : undefined;
  const abbr =
    team?.abbreviation ?? (best.teamId === box.homeTeamId ? 'HOME' : 'AWAY');
  return (
    <View
      style={styles.pogCard}
      accessible
      accessibilityLabel={`Player of the game: ${best.name}, ${abbr}. ${best.points} points, ${best.rebounds} rebounds, ${best.assists} assists.`}
    >
      <Icon name="trophy" size={20} color={theme.goldLight} />
      <View style={styles.pogBody}>
        <Text style={styles.pogTitle}>PLAYER OF THE GAME</Text>
        <Text style={styles.pogName} numberOfLines={1}>
          {`${best.name} · ${abbr}`}
        </Text>
        <Text style={styles.pogStat}>
          {`${best.points} PTS · ${best.rebounds} REB · ${best.assists} AST`}
        </Text>
      </View>
    </View>
  );
}

/** Running home-minus-away lead after each period. */
function LeadTracker({
  box,
  awayTeam,
  homeTeam,
  styles,
}: {
  box: GameSimulationResult;
  awayTeam?: Team;
  homeTeam?: Team;
  styles: ReturnType<typeof makeStyles>;
}) {
  const { theme } = useTheme();
  const quarters = box.quarterScores;
  if (!quarters || quarters.home.length === 0 || quarters.away.length === 0) return null;
  const count = Math.max(quarters.home.length, quarters.away.length);
  const labels = periodLabels(count);
  const margins: number[] = [];
  let homeTotal = 0;
  let awayTotal = 0;
  for (let i = 0; i < count; i++) {
    homeTotal += quarters.home[i] ?? 0;
    awayTotal += quarters.away[i] ?? 0;
    margins.push(homeTotal - awayTotal);
  }
  const final = margins[margins.length - 1] ?? 0;
  const homeAbbr = homeTeam?.abbreviation ?? 'HOME';
  const awayAbbr = awayTeam?.abbreviation ?? 'AWAY';
  const summary =
    final === 0
      ? 'Tied'
      : `Final margin: ${final > 0 ? homeAbbr : awayAbbr} +${Math.abs(final)}`;
  const sequence = margins
    .map((m, i) =>
      m === 0
        ? `${labels[i]} tied`
        : `${labels[i]} ${m > 0 ? homeAbbr : awayAbbr} +${Math.abs(m)}`
    )
    .join(', ');
  return (
    <View
      style={styles.leadCard}
      accessible
      accessibilityLabel={`Lead tracker for ${awayAbbr} at ${homeAbbr}. ${sequence}. ${summary}.`}
    >
      <View style={styles.leadHeader}>
        <Text style={styles.leadTitle}>LEAD TRACKER</Text>
        <Text style={styles.leadSummary}>{summary}</Text>
      </View>
      <View style={styles.leadChartRow}>
        <Text style={styles.leadSide} numberOfLines={1}>
          {awayAbbr}
        </Text>
        <Sparkline
          values={margins}
          width={130}
          height={30}
          baseline={0}
          color={theme.accent}
          accessibilityLabel={`Lead by period: ${sequence}`}
        />
        <Text style={[styles.leadSide, styles.leadSideRight]} numberOfLines={1}>
          {homeAbbr}
        </Text>
      </View>
      <Text style={styles.leadHint}>{`${awayAbbr} at ${homeAbbr} · lead by period (home +)`}</Text>
    </View>
  );
}

/** Top scoreboard: one row per team with quarter columns and the total. */
function Scoreboard({
  awayTeam,
  homeTeam,
  awayScore,
  homeScore,
  box,
  styles,
}: {
  awayTeam?: Team;
  homeTeam?: Team;
  awayScore?: number;
  homeScore?: number;
  box?: GameSimulationResult;
  styles: ReturnType<typeof makeStyles>;
}) {
  const quarters = box?.quarterScores;
  const periodCount = quarters ? Math.max(quarters.home.length, quarters.away.length) : 0;
  const labels = periodLabels(periodCount);
  const rows = [
    {
      side: 'AWAY',
      team: awayTeam,
      score: awayScore,
      periods: quarters?.away,
    },
    {
      side: 'HOME',
      team: homeTeam,
      score: homeScore,
      periods: quarters?.home,
    },
  ];
  return (
    <View style={styles.scoreboard}>
      {labels.length > 0 ? (
        <View style={styles.scoreRow}>
          <View style={styles.scoreTeamCell} />
          {labels.map((label) => (
            <Text key={label} style={styles.scorePeriodHeader}>
              {label}
            </Text>
          ))}
          <Text style={styles.scoreTotalHeader}>T</Text>
        </View>
      ) : null}
      {rows.map((r) => (
        <View key={r.side} style={styles.scoreRow}>
          {r.team ? (
            <View style={[styles.teamBar, { backgroundColor: r.team.logo.primaryColor }]} />
          ) : null}
          <View style={styles.scoreTeamCell}>
            {r.team ? <TeamLogo logo={r.team.logo} size={22} /> : null}
            <Text style={styles.scoreTeamName} numberOfLines={1}>
              {r.team ? `${r.team.city} ${r.team.name}` : r.side}
            </Text>
          </View>
          {labels.map((_, i) => (
            <DisplayText key={i} style={styles.scorePeriodCell}>
              {r.periods ? String(r.periods[i] ?? 0) : ''}
            </DisplayText>
          ))}
          <DisplayText style={styles.scoreTotal}>{r.score ?? '—'}</DisplayText>
        </View>
      ))}
    </View>
  );
}

function TeamBoxSection({
  team,
  rows,
  styles,
  onOpenPlayer,
}: {
  team: Team;
  rows: PlayerBoxScore[];
  styles: ReturnType<typeof makeStyles>;
  onOpenPlayer?: (playerId: string) => void;
}) {
  const totals = totalsLine(rows);
  const { starters, bench } = splitRows(rows, team);
  return (
    <View style={styles.boxSection}>
      <View style={styles.teamHeader}>
        <TeamLogo logo={team.logo} size={22} />
        <Text style={styles.teamName} numberOfLines={1}>
          {`${team.city} ${team.name}`.toUpperCase()}
        </Text>
        <Text style={styles.swipeHint}>SWIPE ↔</Text>
      </View>
      <View style={styles.table}>
        {/* Frozen player column: stays put while the stats scroll sideways. */}
        <View style={styles.nameCol}>
          <View style={styles.headerNameCell}>
            <Text style={styles.headerName}>PLAYER</Text>
          </View>
          {starters.length > 0 ? (
            <View style={styles.groupNameCell}>
              <Text style={styles.groupLabel}>Starters</Text>
            </View>
          ) : null}
          {starters.map((row) => (
            <NameRow
              key={row.playerId}
              row={row}
              styles={styles}
              onPress={onOpenPlayer ? () => onOpenPlayer(row.playerId) : undefined}
            />
          ))}
          {bench.length > 0 ? (
            <View style={styles.groupNameCell}>
              <Text style={styles.groupLabel}>Bench</Text>
            </View>
          ) : null}
          {bench.map((row) => (
            <NameRow
              key={row.playerId}
              row={row}
              styles={styles}
              onPress={onOpenPlayer ? () => onOpenPlayer(row.playerId) : undefined}
            />
          ))}
          <View style={[styles.nameCell, styles.totalsRow]}>
            <Text style={styles.totalsName}>Team Totals</Text>
          </View>
        </View>

        <ScrollView
          horizontal
          style={styles.statsScroll}
          showsHorizontalScrollIndicator
          testID={`box-stats-${team.id}`}
        >
          <View style={styles.statsTable}>
            <View style={styles.headerRow}>
              {STAT_COLUMNS.map((col) => (
                <Text
                  key={col.key}
                  style={[styles.headerStat, col.key === 'points' && styles.headerPoints]}
                >
                  {col.label}
                </Text>
              ))}
            </View>
            {starters.length > 0 ? <View style={styles.groupStatRow} /> : null}
            {starters.map((row) => (
              <StatRow
                key={row.playerId}
                line={statLine(row)}
                styles={styles}
                onPress={onOpenPlayer ? () => onOpenPlayer(row.playerId) : undefined}
                accessibilityLabel={`Open player details for ${row.name}`}
              />
            ))}
            {bench.length > 0 ? <View style={styles.groupStatRow} /> : null}
            {bench.map((row) => (
              <StatRow
                key={row.playerId}
                line={statLine(row)}
                styles={styles}
                onPress={onOpenPlayer ? () => onOpenPlayer(row.playerId) : undefined}
                accessibilityLabel={`Open player details for ${row.name}`}
              />
            ))}
            <StatRow line={totals} totals styles={styles} />
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

export function BoxScoreModal({
  visible,
  title,
  awayTeam,
  homeTeam,
  awayScore,
  homeScore,
  box,
  loading = false,
  players,
  onClose,
}: BoxScoreModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [tab, setTab] = useState<'box' | 'pbp'>('box');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  // Every newly opened game starts on the Box Score tab with the home team
  // selected: closing resets both (the modal instance stays mounted between games).
  const handleClose = () => {
    setTab('box');
    setSelectedTeamId(null);
    setInspectedPlayerId(null);
    setShareOpen(false);
    onClose();
  };
  const teams = [awayTeam, homeTeam].filter((t): t is Team => Boolean(t));
  const selectedTeam =
    teams.find((t) => t.id === selectedTeamId) ?? homeTeam ?? awayTeam ?? teams[0];
  const inspectedPlayer =
    inspectedPlayerId && players
      ? players.find((p) => p.id === inspectedPlayerId) ?? null
      : null;
  const openPlayer = (playerId: string) => {
    if (!players || !players.some((p) => p.id === playerId)) return;
    hapticSelection();
    setInspectedPlayerId(playerId);
  };
  const pbpLines = box?.playByPlay ?? [];
  const ot = otLabel(box?.overtimes ?? undefined) || '';
  const hasScore = awayScore !== undefined || homeScore !== undefined;
  const quickViewOpen = inspectedPlayer !== null;
  const shareCard = useMemo(
    () =>
      buildBoxScoreCard({
        title,
        awayTeam,
        homeTeam,
        awayScore,
        homeScore,
        box,
      }),
    [title, awayTeam, homeTeam, awayScore, homeScore, box]
  );

  return (
    <>
    <ModalShell
      visible={visible && !quickViewOpen}
      title={title}
      onClose={handleClose}
      closeLabel="Close"
      maxHeight="92%"
      variant="sheet"
    >
          {hasScore ? (
            <>
              <Scoreboard
                awayTeam={awayTeam}
                homeTeam={homeTeam}
                awayScore={awayScore}
                homeScore={homeScore}
                box={box}
                styles={styles}
              />
              {ot !== '' ? <Text style={styles.scoreOt}>{ot}</Text> : null}
              <Button
                variant="secondary"
                icon="share"
                label="Share card"
                onPress={() => {
                  hapticSelection();
                  setShareOpen(true);
                }}
                accessibilityLabel="Share box score card"
                style={styles.shareBtn}
              />
            </>
          ) : null}

          {box ? (
            <>
              <PlayerOfGameCard
                box={box}
                awayTeam={awayTeam}
                homeTeam={homeTeam}
                styles={styles}
              />
              <LeadTracker
                box={box}
                awayTeam={awayTeam}
                homeTeam={homeTeam}
                styles={styles}
              />
            </>
          ) : null}

          {box && (
            <View style={styles.tabRow}>
              {(['box', 'pbp'] as const).map((t) => (
                <Chip
                  key={t}
                  label={t === 'box' ? 'Box Score' : 'Play-by-Play'}
                  active={tab === t}
                  onPress={() => {
                    hapticSelection();
                    setTab(t);
                  }}
                  style={styles.tabChip}
                />
              ))}
            </View>
          )}

          <ScreenSwap
            key={`${tab}:${box ? 'box' : loading ? 'loading' : 'empty'}`}
            style={styles.tabSwap}
          >
          {tab === 'pbp' && box ? (
            pbpLines.length === 0 ? (
              <View style={styles.emptyState}>
                <Icon name="info" size={22} color={theme.textDim} />
                <Text style={styles.emptyBox}>No play-by-play recorded for this game.</Text>
              </View>
            ) : (
              <FlatList
                style={styles.pbpScroll}
                data={pbpLines}
                keyExtractor={(_, i) => String(i)}
                renderItem={({ item }) => <Text style={styles.pbpLine}>{item}</Text>}
                initialNumToRender={40}
                maxToRenderPerBatch={40}
                windowSize={7}
              />
            )
          ) : box ? (
            <ScrollView style={styles.boxScroll}>
              <Text style={styles.sectionLabel}>PLAYER STATS</Text>
              {teams.length > 1 ? (
                <View style={styles.teamToggle}>
                  {teams.map((t) => {
                    const active = selectedTeam?.id === t.id;
                    return (
                      <TouchableOpacity activeOpacity={0.7}
                        key={t.id}
                        style={[styles.teamToggleBtn, active && styles.teamToggleBtnActive]}
                        onPress={() => {
                          hapticSelection();
                          setSelectedTeamId(t.id);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Show ${t.city} ${t.name} stats`}
                        accessibilityState={{ selected: active }}
                      >
                        <TeamLogo logo={t.logo} size={18} />
                        <Text
                          style={[
                            styles.teamToggleText,
                            active && styles.teamToggleTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {t.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ) : null}
              {selectedTeam ? (
                <TeamBoxSection
                  key={selectedTeam.id}
                  team={selectedTeam}
                  rows={Object.values(box.boxScores)
                    .filter((r) => r.teamId === selectedTeam.id && r.minutes > 0)
                    .sort((a, b) => b.minutes - a.minutes)}
                  styles={styles}
                  onOpenPlayer={players ? openPlayer : undefined}
                />
              ) : null}
            </ScrollView>
          ) : loading ? (
            <View style={styles.loadingWrap} accessibilityLabel="Loading box score">
              <Skeleton rows={5} />
              <Text style={styles.emptyBox}>Loading box score…</Text>
            </View>
          ) : (
            <EmptyState
              icon="info"
              title="Detailed player box score was archived for this game."
              style={styles.emptyState}
            />
          )}
          </ScreenSwap>
    </ModalShell>
    <PlayerQuickView
      player={inspectedPlayer}
      teams={teams}
      onClose={() => setInspectedPlayerId(null)}
    />
    {shareOpen && (
      <ShareCardModal
        visible={shareOpen}
        card={shareCard}
        onClose={() => setShareOpen(false)}
      />
    )}
    </>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  shareBtn: {
    alignSelf: 'flex-start',
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  scoreboard: {
    backgroundColor: t.inset,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  teamBar: {
    width: 4,
    height: 22,
    borderRadius: 2,
    marginRight: 8,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
  },
  scoreTeamCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 8,
  },
  scoreTeamName: {
    flex: 1,
    color: t.text,
    fontSize: 13,
    fontWeight: '800',
  },
  scorePeriodHeader: {
    width: 26,
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'center',
  },
  scorePeriodCell: {
    fontVariant: ['tabular-nums'],
    width: 26,
    color: t.textBody,
    fontSize: 14,
    fontWeight: '400',
    textAlign: 'center',
  },
  scoreTotalHeader: {
    width: 36,
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    textAlign: 'center',
  },
  scoreTotal: {
    fontVariant: ['tabular-nums'],
    width: 36,
    color: t.text,
    fontSize: 19,
    fontWeight: '400',
    textAlign: 'center',
  },
  scoreOt: { color: t.textMuted, fontSize: 11, fontWeight: '700', textAlign: 'center', marginBottom: 8 },
  pogCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  pogBody: { flex: 1, minWidth: 0 },
  pogTitle: {
    color: t.goldLight,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  pogName: { color: t.text, fontSize: 14, fontWeight: '800', marginTop: 1 },
  pogStat: { color: t.textBody, fontSize: 12, fontWeight: '600', marginTop: 2 },
  leadCard: {
    backgroundColor: t.inset,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  leadHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  leadTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  leadSummary: { color: t.text, fontSize: 12, fontWeight: '800' },
  leadChartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  leadSide: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    minWidth: 30,
  },
  leadSideRight: { textAlign: 'right' },
  leadHint: { color: t.textMuted, fontSize: 11, marginTop: 4 },
  tabRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 12,
  },
  tabSwap: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  tabChip: { flex: 1, borderRadius: 10 },
  sectionLabel: {
    color: t.text,
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  teamToggle: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: t.border,
  },
  teamToggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    borderRadius: 9,
  },
  teamToggleBtnActive: { backgroundColor: t.accentSoft },
  teamToggleText: { color: t.textMuted, fontSize: 12, fontWeight: '800' },
  teamToggleTextActive: { color: t.accentText },
  boxSection: { marginBottom: 18 },
  teamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 6,
  },
  teamName: { flex: 1, color: t.text, fontSize: 14, fontWeight: '900', letterSpacing: 0.4 },
  swipeHint: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginLeft: 8,
  },
  table: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    overflow: 'hidden',
  },
  nameCol: {
    width: NAME_W,
    flexShrink: 0,
    backgroundColor: t.card,
    borderRightWidth: 2,
    borderRightColor: t.border,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity > 0 ? 0.16 : 0,
    shadowRadius: 4,
    shadowOffset: { width: 2, height: 0 },
    elevation: 3,
    zIndex: 2,
  },
  headerNameCell: {
    height: HEADER_H,
    justifyContent: 'center',
    paddingHorizontal: 8,
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  headerName: {
    color: t.textBody,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  groupNameCell: {
    height: GROUP_H,
    justifyContent: 'center',
    paddingHorizontal: 8,
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  groupLabel: {
    color: t.text,
    fontSize: 11,
    fontWeight: '900',
  },
  groupStatRow: {
    height: GROUP_H,
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  nameCell: {
    height: ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  posTag: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
  },
  playerName: {
    flex: 1,
    color: t.text,
    fontSize: 12,
    fontWeight: '700',
  },
  totalsName: {
    color: t.text,
    fontSize: 11,
    fontWeight: '900',
  },
  statsScroll: { flex: 1 },
  statsTable: { minWidth: STAT_COLUMNS.length * STAT_W },
  headerRow: {
    height: HEADER_H,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  headerStat: {
    width: STAT_W,
    color: t.textBody,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  headerPoints: { color: t.text },
  statRow: {
    height: ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  totalsRow: {
    backgroundColor: t.inset,
    borderBottomWidth: 0,
  },
  statCell: {
    width: STAT_W,
    color: t.textBody,
    fontSize: 11,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  statPoints: { color: t.text, fontWeight: '800' },
  totalsText: { fontWeight: '900', color: t.text },
  boxScroll: { flexShrink: 1, maxHeight: 560 },
  pbpScroll: { flexShrink: 1, maxHeight: 460 },
  pbpLine: {
    color: t.textBody,
    fontSize: 13,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  loadingWrap: { paddingVertical: 12, paddingHorizontal: 4 },
  emptyState: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 22 },
  emptyBox: { color: t.textMuted, textAlign: 'center', ...TYPE.meta },
});
