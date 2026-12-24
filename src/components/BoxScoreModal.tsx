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

function otLabel(overtimes?: number): string {
  if (!overtimes) return '';
  return overtimes === 1 ? 'OT' : `${overtimes}OT`;
}

function PlayerLine({
  row,
  styles,
}: {
  row: PlayerBoxScore;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.playerBlock}>
      <View style={styles.playerRow}>
        <Text style={styles.playerName} numberOfLines={1}>
          {row.name}
        </Text>
        <Text style={styles.statCell}>{row.minutes.toFixed(0)}</Text>
        <Text style={[styles.statCell, styles.statPoints]}>{row.points}</Text>
        <Text style={styles.statCell}>{row.rebounds}</Text>
        <Text style={styles.statCell}>{row.assists}</Text>
      </View>
      <Text style={styles.playerDetail}>
        {`FG ${row.fgMade}/${row.fgAttempted} · 3P ${row.threePtMade}/${row.threePtAttempted} · FT ${row.ftMade}/${row.ftAttempted} · STL ${row.steals} · BLK ${row.blocks} · TO ${row.turnovers} · PF ${row.fouls ?? 0}`}
      </Text>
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
                return (
                  <View key={t.id} style={styles.boxSection}>
                    <Text style={styles.teamName}>
                      {t.city} {t.name}
                    </Text>
                    <View style={styles.headerRow}>
                      <Text style={styles.headerName}>PLAYER</Text>
                      <Text style={styles.headerStat}>MIN</Text>
                      <Text style={styles.headerStat}>PTS</Text>
                      <Text style={styles.headerStat}>REB</Text>
                      <Text style={styles.headerStat}>AST</Text>
                    </View>
                    {rows.map((r) => (
                      <PlayerLine key={r.playerId} row={r} styles={styles} />
                    ))}
                  </View>
                );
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
  teamName: { color: t.text, fontSize: 14, fontWeight: '800', marginBottom: 6 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: t.inset,
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  headerName: {
    flex: 1,
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    textAlign: 'left',
  },
  headerStat: {
    width: 36,
    color: t.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    textAlign: 'right',
  },
  playerBlock: {
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  playerRow: { flexDirection: 'row', alignItems: 'center' },
  playerName: { flex: 1, color: t.text, fontSize: 13, fontWeight: '700', paddingRight: 6 },
  statCell: { width: 36, color: t.textBody, fontSize: 13, textAlign: 'right' },
  statPoints: { color: t.text, fontWeight: '800' },
  playerDetail: { color: t.textMuted, fontSize: 11, marginTop: 2 },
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
