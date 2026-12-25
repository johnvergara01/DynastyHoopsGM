import React, { useMemo, useState } from 'react';
import {
  FlatList,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { TeamLogo } from '../components/TeamLogo';
import { sortStandings } from '../engine/playoffs';
import { HallOfFameEntry, Player, ScheduledGame, Team } from '../engine/types';
import { Theme, useTheme } from '../theme';

interface StandingsScreenProps {
  teams: Team[];
  players: Player[];
  userTeamId: string;
  hallOfFame?: HallOfFameEntry[];
  /** Regular-season schedule — enables head-to-head/conference/point-diff tiebreakers */
  schedule?: ScheduledGame[];
}

type TabMode = 'East' | 'West' | 'Leaders';
type StatCategory = 'PPG' | 'RPG' | 'APG' | 'SPG' | 'BPG' | 'INJ';

export function StandingsScreen({
  teams,
  players,
  userTeamId,
  schedule,
}: StandingsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [tab, setTab] = useState<TabMode>('East');
  const [statCat, setStatCat] = useState<StatCategory>('PPG');

  const teamMap = useMemo(
    () => new Map<string, Team>(teams.map((t) => [t.id, t])),
    [teams]
  );

  const conferenceStandings = useMemo(() => {
    if (tab === 'Leaders') return [];
    const list = sortStandings(
      teams.filter((t) => t.conference === tab),
      schedule
    );
    const leader = list[0];
    return list.map((t, index) => {
      const gb = leader
        ? ((leader.wins - t.wins) + (t.losses - leader.losses)) / 2
        : 0;
      const gp = t.wins + t.losses;
      const pct = gp > 0 ? (t.wins / gp).toFixed(3).replace(/^0/, '') : '.000';
      return {
        rank: index + 1,
        team: t,
        pct,
        gb: gb === 0 ? '—' : gb.toFixed(1),
      };
    });
  }, [teams, tab, schedule]);

  const leaders = useMemo(() => {
    const getStat = (p: Player): number => {
      const gp = Math.max(1, p.seasonStats.gamesPlayed);
      switch (statCat) {
        case 'PPG':
          return p.seasonStats.points / gp;
        case 'RPG':
          return p.seasonStats.rebounds / gp;
        case 'APG':
          return p.seasonStats.assists / gp;
        case 'SPG':
          return p.seasonStats.steals / gp;
        case 'BPG':
          return p.seasonStats.blocks / gp;
        case 'INJ':
          return p.gamesMissed ?? 0;
      }
    };
    const pool =
      statCat === 'INJ'
        ? players.filter((p) => (p.gamesMissed ?? 0) > 0 || p.injury)
        : players.filter((p) => p.seasonStats.gamesPlayed > 0);
    return pool
      .map((p) => ({ player: p, value: getStat(p) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 25);
  }, [players, statCat]);

  return (
    <View style={styles.screen}>
      <View style={styles.tabRow}>
        {(['East', 'West', 'Leaders'] as TabMode[]).map((t) => (
          <TouchableOpacity
            key={t}
            style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
            onPress={() => setTab(t)}
          >
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === 'Leaders' ? 'Leaders' : `${t}ern`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab !== 'Leaders' ? (
        <View style={[styles.tableWrap, styles.standingsWrap]}>
          <View style={[styles.row, styles.headerRow]}>
            <Text style={[styles.cell, styles.rkCol, styles.bold]}>RK</Text>
            <Text style={[styles.cell, styles.teamCol, styles.bold]}>TEAM</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>W</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>L</Text>
            <Text style={[styles.cell, styles.pctCol, styles.bold]}>PCT</Text>
            <Text style={[styles.cell, styles.gbCol, styles.bold]}>GB</Text>
          </View>
          <FlatList
            data={conferenceStandings}
            keyExtractor={(item) => item.team.id}
            scrollEnabled={conferenceStandings.length > 15}
            renderItem={({ item }) => {
              const isUser = item.team.id === userTeamId;
              const isPlayoffCut = item.rank === 8;
              return (
                <>
                  <View
                    style={[
                      styles.row,
                      isUser && styles.userRow,
                    ]}
                  >
                    <Text style={[styles.cell, styles.rkCol]}>{item.rank}</Text>
                    <View style={[styles.teamCol, styles.teamCell]}>
                      <TeamLogo logo={item.team.logo} size={22} />
                      <Text style={styles.teamName} numberOfLines={1}>
                        {item.team.city} {item.team.name}
                      </Text>
                    </View>
                    <Text style={[styles.cell, styles.numCol]}>{item.team.wins}</Text>
                    <Text style={[styles.cell, styles.numCol]}>{item.team.losses}</Text>
                    <Text style={[styles.cell, styles.pctCol]}>{item.pct}</Text>
                    <Text style={[styles.cell, styles.gbCol]}>{item.gb}</Text>
                  </View>
                  {isPlayoffCut && (
                    <View style={styles.playoffDividerRow}>
                      <View style={styles.playoffDividerLine} />
                      <Text style={styles.playoffDividerLabel}>PLAYOFF LINE</Text>
                      <View style={styles.playoffDividerLine} />
                    </View>
                  )}
                </>
              );
            }}
          />
        </View>
      ) : (
        <View style={styles.tableWrap}>
          <View style={styles.statFilterRow}>
            {(['PPG', 'RPG', 'APG', 'SPG', 'BPG', 'INJ'] as StatCategory[]).map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.chip, statCat === c && styles.chipActive]}
                onPress={() => setStatCat(c)}
              >
                <Text style={[styles.chipText, statCat === c && styles.chipTextActive]}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={[styles.row, styles.headerRow]}>
            <Text style={[styles.cell, styles.rkCol, styles.bold]}>RK</Text>
            <Text style={[styles.cell, styles.teamCol, styles.bold]}>PLAYER</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>GP</Text>
            <Text style={[styles.cell, styles.pctCol, styles.bold]}>{statCat}</Text>
          </View>

          <FlatList
            data={leaders}
            keyExtractor={(item) => item.player.id}
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                Simulate at least 1 game day to populate league leaders.
              </Text>
            }
            renderItem={({ item, index }) => {
              const team = item.player.teamId
                ? teamMap.get(item.player.teamId)
                : undefined;
              return (
                <View style={styles.row}>
                  <Text style={[styles.cell, styles.rkCol]}>{index + 1}</Text>
                  <View style={styles.teamCol}>
                    <Text style={styles.playerName} numberOfLines={1}>
                      {item.player.firstName} {item.player.lastName}
                    </Text>
                    <Text style={styles.playerSub}>
                      {team?.abbreviation ?? 'FA'} • {item.player.position} • OVR{' '}
                      {item.player.ratings.overall}
                      {item.player.injury
                        ? ` • OUT ${item.player.injury.daysRemaining}d`
                        : ''}
                    </Text>
                  </View>
                  <Text style={[styles.cell, styles.numCol]}>
                    {item.player.seasonStats.gamesPlayed}
                  </Text>
                  <Text style={[styles.cell, styles.pctCol, styles.bold, styles.accent]}>
                    {statCat === 'INJ' ? item.value : item.value.toFixed(1)}
                  </Text>
                </View>
              );
            }}
          />
        </View>
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  tabRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  tabBtn: {
    flex: 1,
    backgroundColor: t.card,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: t.border,
  },
  tabBtnActive: { backgroundColor: t.accentSoft, borderColor: t.accentBorder },
  tabText: { color: t.textMuted, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: t.accentText },
  tableWrap: {
    flex: 1,
    backgroundColor: t.inset,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: t.border,
  },
  standingsWrap: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 1,
  },
  statFilterRow: {
    flexDirection: 'row',
    gap: 6,
    padding: 8,
    backgroundColor: t.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  chip: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: t.inset,
    alignItems: 'center',
  },
  chipActive: { backgroundColor: t.accentSoft },
  chipText: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: t.accentText },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: t.borderSoft,
  },
  headerRow: {
    backgroundColor: t.card,
    borderBottomColor: t.border,
  },
  userRow: {
    backgroundColor: t.accentSoft,
    borderLeftWidth: 3,
    borderLeftColor: t.accent,
  },
  playoffDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 2,
    backgroundColor: t.inset,
  },
  playoffDividerLine: {
    flex: 1,
    height: 1.5,
    backgroundColor: t.brand,
    opacity: 0.75,
  },
  playoffDividerLabel: {
    color: t.brand,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  cell: {
    color: t.textBody,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  bold: { fontWeight: '800', color: t.text },
  accent: { color: t.success },
  rkCol: { width: 28 },
  teamCol: { flex: 1, textAlign: 'left', paddingRight: 6 },
  teamCell: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  teamName: { color: t.text, fontSize: 13, fontWeight: '700', flex: 1 },
  numCol: { width: 34 },
  pctCol: { width: 48 },
  gbCol: { width: 40 },
  playerName: { color: t.text, fontSize: 13, fontWeight: '700' },
  playerSub: { color: t.textMuted, fontSize: 11 },
  emptyText: { color: t.textMuted, padding: 16, textAlign: 'center', fontSize: 13 },
});
