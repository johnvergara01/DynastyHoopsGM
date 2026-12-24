import React, { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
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
const ROW_H = 38;
const NAME_W = 120;
const STAT_W = 46;

// ESPN-style column order. PTS sits at the right end, so the stat area
// scrolls sideways while the player name column stays fixed on the left.
const STAT_COLUMNS = [
  { key: 'minutes', label: 'MIN' },
  { key: 'fg', label: 'FG' },
  { key: 'threePt', label: '3PT' },
  { key: 'ft', label: 'FT' },
  { key: 'rebounds', label: 'REB' },
  { key: 'assists', label: 'AST' },
  { key: 'steals', label: 'STL' },
  { key: 'blocks', label: 'BLK' },
  { key: 'turnovers', label: 'TO' },
  { key: 'fouls', label: 'PF' },
  { key: 'points', label: 'PTS' },
] as const;

type StatKey = (typeof STAT_COLUMNS)[number]['key'];
type StatLine = Record<StatKey, string>;

function statLine(row: PlayerBoxScore): StatLine {
  return {
    minutes: row.minutes.toFixed(0),
    fg: `${row.fgMade}/${row.fgAttempted}`,
    threePt: `${row.threePtMade}/${row.threePtAttempted}`,
    ft: `${row.ftMade}/${row.ftAttempted}`,
    rebounds: String(row.rebounds),
    assists: String(row.assists),
    steals: String(row.steals),
    blocks: String(row.blocks),
    turnovers: String(row.turnovers),
    fouls: String(row.fouls ?? 0),
    points: String(row.points),
  };
}

function totalsLine(rows: PlayerBoxScore[]): StatLine {
  const sum = (pick: (r: PlayerBoxScore) => number) =>
    rows.reduce((acc, r) => acc + pick(r), 0);
  return {
    minutes: String(Math.round(sum((r) => r.minutes))),
    fg: `${sum((r) => r.fgMade)}/${sum((r) => r.fgAttempted)}`,
    threePt: `${sum((r) => r.threePtMade)}/${sum((r) => r.threePtAttempted)}`,
    ft: `${sum((r) => r.ftMade)}/${sum((r) => r.ftAttempted)}`,
    rebounds: String(sum((r) => r.rebounds)),
    assists: String(sum((r) => r.assists)),
    steals: String(sum((r) => r.steals)),
    blocks: String(sum((r) => r.blocks)),
    turnovers: String(sum((r) => r.turnovers)),
    fouls: String(sum((r) => r.fouls ?? 0)),
    points: String(sum((r) => r.points)),
  };
}

function otLabel(overtimes?: number): string {
  if (!overtimes) return '';
  return overtimes === 1 ? 'OT' : `${overtimes}OT`;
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
  return (
    <View style={styles.boxSection}>
      <View style={styles.teamHeader}>
        <View style={[styles.teamBar, { backgroundColor: team.logo.primaryColor }]} />
        <Text style={styles.teamName}>
          {team.city} {team.name}
        </Text>
        <Text style={styles.swipeHint}>SWIPE ↔</Text>
      </View>
      <View style={styles.table}>
        {/* Frozen player column: stays put while the stats scroll sideways. */}
        <View style={styles.nameCol}>
          <View style={styles.headerNameCell}>
            <Text style={styles.headerName}>PLAYER</Text>
          </View>
          {rows.map((row) => (
            <View key={row.playerId} style={styles.nameCell}>
              <Text style={styles.posTag}>{row.position}</Text>
              <Text style={styles.playerName} numberOfLines={1}>
                {row.name}
              </Text>
            </View>
          ))}
          <View style={[styles.nameCell, styles.totalsRow]}>
            <Text style={styles.totalsName}>Team</Text>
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
            {rows.map((row) => (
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
  overtimes,
  box,
  loading = false,
  onClose,
}: BoxScoreModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [tab, setTab] = useState<'box' | 'pbp'>('box');
  // Every newly opened game starts on the Box Score tab: closing resets the
  // tab (the modal instance stays mounted between games).
  const handleClose = () => {
    setTab('box');
    onClose();
  };
  const teams = [awayTeam, homeTeam].filter((t): t is Team => Boolean(t));
  const pbpLines = box?.playByPlay ?? [];
  const awayWon =
    awayScore !== undefined && homeScore !== undefined && awayScore > homeScore;
  const homeWon =
    awayScore !== undefined && homeScore !== undefined && homeScore > awayScore;
  const ot = otLabel(overtimes);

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

          {awayScore !== undefined || homeScore !== undefined ? (
            <View style={styles.scoreboard}>
              <View style={styles.scoreSide}>
                <Text style={styles.scoreAbbr}>{awayTeam?.abbreviation ?? 'AWAY'}</Text>
                {awayTeam?.name ? (
                  <Text style={styles.scoreTeam} numberOfLines={1}>
                    {awayTeam.name}
                  </Text>
                ) : null}
                <Text style={[styles.scoreNumber, awayWon && styles.scoreNumberWin]}>
                  {awayScore ?? '—'}
                </Text>
              </View>
              <Text style={styles.scoreDash}>–</Text>
              <View style={[styles.scoreSide, styles.scoreSideRight]}>
                <Text style={styles.scoreAbbr}>{homeTeam?.abbreviation ?? 'HOME'}</Text>
                {homeTeam?.name ? (
                  <Text style={styles.scoreTeam} numberOfLines={1}>
                    {homeTeam.name}
                  </Text>
                ) : null}
                <Text style={[styles.scoreNumber, homeWon && styles.scoreNumberWin]}>
                  {homeScore ?? '—'}
                </Text>
              </View>
            </View>
          ) : null}
          {ot !== '' ? <Text style={styles.scoreOt}>{ot}</Text> : null}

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
              {teams.map((t) => {
                const rows = Object.values(box.boxScores)
                  .filter((r) => r.teamId === t.id)
                  .sort((a, b) => b.minutes - a.minutes);
                return <TeamBoxSection key={t.id} team={t} rows={rows} styles={styles} />;
              })}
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
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  scoreSide: { flex: 1 },
  scoreSideRight: { alignItems: 'flex-end' },
  scoreAbbr: { color: t.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  scoreTeam: { color: t.textDim, fontSize: 11, marginTop: 1 },
  scoreNumber: { color: t.textBody, fontSize: 30, fontWeight: '900', marginTop: 2 },
  scoreNumberWin: { color: t.success },
  scoreDash: { color: t.textDim, fontSize: 20, fontWeight: '800', marginHorizontal: 10 },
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
  boxSection: { marginBottom: 18 },
  teamHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  teamBar: {
    width: 4,
    height: 16,
    borderRadius: 2,
    marginRight: 7,
  },
  teamName: { flex: 1, color: t.text, fontSize: 14, fontWeight: '800' },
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
  nameCell: {
    height: ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  posTag: {
    width: 22,
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
  },
  playerName: {
    flex: 1,
    color: t.text,
    fontSize: 13,
    fontWeight: '700',
  },
  totalsName: {
    color: t.text,
    fontSize: 12,
    fontWeight: '800',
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
    letterSpacing: 0.4,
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
    fontSize: 12,
    textAlign: 'center',
  },
  statPoints: { color: t.text, fontWeight: '800' },
  totalsText: { fontWeight: '800', color: t.text },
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
