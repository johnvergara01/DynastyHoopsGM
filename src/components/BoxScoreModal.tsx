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
  return overtimes === 1 ? ' (OT)' : ` (${overtimes}OT)`;
}

function pct(made: number, att: number): string {
  return att > 0 ? `${Math.round((made / att) * 100)}%` : '—';
}

function PlayerLine({
  row,
  styles,
}: {
  row: PlayerBoxScore;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <>
      <View style={styles.boxRow}>
        <Text style={[styles.bCell, styles.bName]} numberOfLines={1}>
          {row.name}
        </Text>
        <Text style={styles.bCell}>{row.minutes.toFixed(0)}</Text>
        <Text style={[styles.bCell, styles.bold]}>{row.points}</Text>
        <Text style={styles.bCell}>{row.rebounds}</Text>
        <Text style={styles.bCell}>{row.assists}</Text>
        <Text style={styles.bCell}>{row.steals}</Text>
        <Text style={styles.bCell}>{row.blocks}</Text>
      </View>
      <View style={[styles.boxRow, styles.splitsRow]}>
        <Text style={[styles.bCell, styles.bSubLabel]}>FG%</Text>
        <Text style={styles.bCell}>{pct(row.fgMade, row.fgAttempted)}</Text>
        <Text style={[styles.bCell, styles.bSubLabel]}>3P%</Text>
        <Text style={styles.bCell}>{pct(row.threePtMade, row.threePtAttempted)}</Text>
        <Text style={[styles.bCell, styles.bSubLabel]}>FT%</Text>
        <Text style={styles.bCell}>{pct(row.ftMade, row.ftAttempted)}</Text>
        <Text style={[styles.bCell, styles.bSubLabel]}>TO</Text>
        <Text style={styles.bCell}>{row.turnovers}</Text>
        <Text style={[styles.bCell, styles.bSubLabel]}>PF</Text>
        <Text style={styles.bCell}>{row.fouls ?? 0}</Text>
      </View>
    </>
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
            <TouchableOpacity onPress={handleClose}>
              <Text style={styles.closeText}>Close</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.modalScore}>
            {awayTeam?.abbreviation} {awayScore} — {homeScore} {homeTeam?.abbreviation}
            {otLabel(overtimes)}
          </Text>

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
                    <Text style={styles.boxTeamTitle}>
                      {t.city} {t.name}
                    </Text>
                    <View style={styles.boxHeaderRow}>
                      <Text style={[styles.bCell, styles.bName]}>PLAYER</Text>
                      <Text style={styles.bCell}>MIN</Text>
                      <Text style={styles.bCell}>PTS</Text>
                      <Text style={styles.bCell}>REB</Text>
                      <Text style={styles.bCell}>AST</Text>
                      <Text style={styles.bCell}>STL</Text>
                      <Text style={styles.bCell}>BLK</Text>
                    </View>
                    <View style={styles.boxSubHeaderRow}>
                      <Text style={[styles.bCell, styles.bSubLabel]}>FG%</Text>
                      <Text style={[styles.bCell, styles.bSubLabel]}>3P%</Text>
                      <Text style={[styles.bCell, styles.bSubLabel]}>FT%</Text>
                      <Text style={[styles.bCell, styles.bSubLabel]}>TO</Text>
                      <Text style={[styles.bCell, styles.bSubLabel]}>PF</Text>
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
    padding: 14,
  },
  modalCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: 14,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: { color: t.text, fontSize: 15, fontWeight: '800', flex: 1, paddingRight: 8 },
  closeText: { color: t.accentText, fontSize: 14, fontWeight: '700' },
  modalScore: {
    color: t.success,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 10,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    borderRadius: 8,
    padding: 3,
    marginBottom: 10,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 6,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: t.accentSoft },
  tabText: { color: t.textMuted, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: t.accentText },
  boxSection: { marginBottom: 14 },
  boxTeamTitle: { color: t.text, fontSize: 14, fontWeight: '800', marginBottom: 4 },
  boxHeaderRow: {
    flexDirection: 'row',
    backgroundColor: t.inset,
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  boxSubHeaderRow: {
    flexDirection: 'row',
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  boxRow: {
    flexDirection: 'row',
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  splitsRow: { paddingTop: 0, paddingBottom: 6 },
  bCell: { color: t.textBody, fontSize: 12, width: 34, textAlign: 'right' },
  bSubLabel: { color: t.textDim, fontSize: 10, textAlign: 'left' },
  bName: { flex: 1, textAlign: 'left', color: t.text },
  bold: { fontWeight: '800', color: t.text },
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
