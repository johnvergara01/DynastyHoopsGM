import React, { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { TeamLogo } from './TeamLogo';
import { GameSimulationResult, PlayerBoxScore } from '../engine/simulateGame';
import { Team } from '../engine/types';
import { Theme, useTheme } from '../theme';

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
}: {
  line: StatLine;
  totals?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={[styles.statRow, totals && styles.totalsRow]}>
      {STAT_COLUMNS.map((col) => (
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
      ))}
    </View>
  );
}

function NameRow({
  row,
  styles,
}: {
  row: PlayerBoxScore;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.nameCell}>
      <Text style={styles.playerName} numberOfLines={1}>
        {row.name}
      </Text>
      <Text style={styles.posTag}>{row.position}</Text>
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
          <View style={styles.scoreTeamCell}>
            {r.team ? <TeamLogo logo={r.team.logo} size={22} /> : null}
            <Text style={styles.scoreTeamName} numberOfLines={1}>
              {r.team ? `${r.team.city} ${r.team.name}` : r.side}
            </Text>
          </View>
          {labels.map((_, i) => (
            <Text key={i} style={styles.scorePeriodCell}>
              {r.periods ? String(r.periods[i] ?? 0) : ''}
            </Text>
          ))}
          <Text style={styles.scoreTotal}>{r.score ?? '—'}</Text>
        </View>
      ))}
    </View>
  );
}

function TeamBoxSection({
  team,
  rows,
  styles,
}: {
  team: Team;
  rows: PlayerBoxScore[];
  styles: ReturnType<typeof makeStyles>;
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
            <NameRow key={row.playerId} row={row} styles={styles} />
          ))}
          {bench.length > 0 ? (
            <View style={styles.groupNameCell}>
              <Text style={styles.groupLabel}>Bench</Text>
            </View>
          ) : null}
          {bench.map((row) => (
            <NameRow key={row.playerId} row={row} styles={styles} />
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
              <StatRow key={row.playerId} line={statLine(row)} styles={styles} />
            ))}
            {bench.length > 0 ? <View style={styles.groupStatRow} /> : null}
            {bench.map((row) => (
              <StatRow key={row.playerId} line={statLine(row)} styles={styles} />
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
  onClose,
}: BoxScoreModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [tab, setTab] = useState<'box' | 'pbp'>('box');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  // Every newly opened game starts on the Box Score tab with the home team
  // selected: closing resets both (the modal instance stays mounted between games).
  const handleClose = () => {
    setTab('box');
    setSelectedTeamId(null);
    onClose();
  };
  const teams = [awayTeam, homeTeam].filter((t): t is Team => Boolean(t));
  const selectedTeam =
    teams.find((t) => t.id === selectedTeamId) ?? homeTeam ?? awayTeam ?? teams[0];
  const pbpLines = box?.playByPlay ?? [];
  const ot = otLabel(box?.overtimes ?? undefined) || '';
  const hasScore = awayScore !== undefined || homeScore !== undefined;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View style={styles.modalOverlay}>
        {/* Backdrop is a sibling behind the card, so it never wraps the
            ScrollView. A Pressable parent can block touch-drag scrolling
            on Android (the wheel still works, dragging does not). */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityLabel="Close Box Score"
        />
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>{title}</Text>
            <TouchableOpacity style={styles.closeBtn} onPress={handleClose}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>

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
            </>
          ) : null}

          {box && (
            <View style={styles.tabRow}>
              {(['box', 'pbp'] as const).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
                  onPress={() => setTab(t)}
                >
                  <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
                    {t === 'box' ? 'Box Score' : 'Play-by-Play'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {tab === 'pbp' && box ? (
            pbpLines.length === 0 ? (
              <Text style={styles.emptyBox}>No play-by-play recorded for this game.</Text>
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
                      <TouchableOpacity
                        key={t.id}
                        style={[styles.teamToggleBtn, active && styles.teamToggleBtnActive]}
                        onPress={() => setSelectedTeamId(t.id)}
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
                />
              ) : null}
            </ScrollView>
          ) : loading ? (
            <Text style={styles.emptyBox}>Loading box score…</Text>
          ) : (
            <Text style={styles.emptyBox}>
              Detailed player box score was archived for this game.
            </Text>
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: t.overlayHeavy,
    justifyContent: 'center',
    padding: 12,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 16,
    padding: 16,
    maxHeight: '88%',
    borderWidth: 1,
    borderColor: t.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { color: t.text, fontSize: 15, fontWeight: '800', flex: 1, paddingRight: 8 },
  closeBtn: {
    backgroundColor: t.inset,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: t.border,
  },
  closeText: { color: t.textBody, fontSize: 13, fontWeight: '700' },
  scoreboard: {
    backgroundColor: t.inset,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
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
    fontSize: 10,
    fontWeight: '800',
    textAlign: 'center',
  },
  scorePeriodCell: {
    width: 26,
    color: t.textBody,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  scoreTotalHeader: {
    width: 36,
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
    textAlign: 'center',
  },
  scoreTotal: {
    width: 36,
    color: t.text,
    fontSize: 14,
    fontWeight: '900',
    textAlign: 'center',
  },
  scoreOt: { color: t.textMuted, fontSize: 11, fontWeight: '700', textAlign: 'center', marginBottom: 8 },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: t.accentSoft },
  tabText: { color: t.textMuted, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: t.accentText },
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
    fontSize: 9,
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
    borderRightWidth: 1,
    borderRightColor: t.border,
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
    color: t.textMuted,
    fontSize: 10,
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
    fontSize: 10,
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
    color: t.textMuted,
    fontSize: 10,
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
  },
  statPoints: { color: t.text, fontWeight: '800' },
  totalsText: { fontWeight: '900', color: t.text },
  boxScroll: { flexShrink: 1 },
  pbpScroll: { flexShrink: 1, maxHeight: 460 },
  pbpLine: {
    color: t.textBody,
    fontSize: 13,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  emptyBox: { color: t.textMuted, textAlign: 'center', paddingVertical: 20, fontSize: 13 },
});
