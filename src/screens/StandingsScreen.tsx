import React, { useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text } from '../components/AppText';
import { Chip, EmptyState, Icon, ModalShell, ScreenSwap, SectionLabel, Skeleton } from '../components/ui';
import { hapticSelection } from '../app/haptics';
import { TeamLogo } from '../components/TeamLogo';
import { sortStandings } from '../engine/playoffs';
import { HallOfFameEntry, Player, ScheduledGame, Team } from '../engine/types';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';

interface StandingsScreenProps {
  teams: Team[];
  players: Player[];
  userTeamId: string;
  hallOfFame?: HallOfFameEntry[];
  /** Regular-season schedule — enables head-to-head/conference/point-diff tiebreakers */
  schedule?: ScheduledGame[];
  /** Shows pulsing placeholder rows while standings data is still loading. */
  loading?: boolean;
  /** Pull-to-refresh state owned by the League screen. */
  refreshing?: boolean;
  onRefresh?: () => void | Promise<void>;
}

type TabMode = 'East' | 'West' | 'Leaders';
type StatCategory = 'PPG' | 'RPG' | 'APG' | 'SPG' | 'BPG' | 'INJ';

export function StandingsScreen({
  teams,
  players,
  userTeamId,
  schedule,
  loading = false,
  refreshing = false,
  onRefresh,
}: StandingsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [tab, setTab] = useState<TabMode>('East');
  const [statCat, setStatCat] = useState<StatCategory>('PPG');
  const [tiebreakOpen, setTiebreakOpen] = useState(false);
  const [compareOpponentId, setCompareOpponentId] = useState<string | null>(null);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  const [tabDirection, setTabDirection] = useState<-1 | 0 | 1>(0);
  const tabOrder: Record<TabMode, number> = { East: 0, West: 1, Leaders: 2 };
  const selectTab = (next: TabMode) => {
    hapticSelection();
    if (next === tab) return;
    setTabDirection(tabOrder[next] > tabOrder[tab] ? 1 : -1);
    setTab(next);
  };

  const compareTeams = useMemo(() => {
    const user = teams.find((t) => t.id === userTeamId);
    if (!user) return null;
    const next = (schedule ?? [])
      .filter(
        (g) =>
          !g.played && (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
      )
      .sort((a, b) => a.gameDay - b.gameDay)[0];
    const nextId = next
      ? next.homeTeamId === userTeamId
        ? next.awayTeamId
        : next.homeTeamId
      : undefined;
    const fallback =
      teams.find((t) => t.id === nextId) ?? teams.find((t) => t.id !== userTeamId);
    const opponent =
      teams.find((t) => t.id === compareOpponentId && t.id !== userTeamId) ?? fallback;
    if (!opponent) return null;
    const metrics = (team: Team) => {
      let pf = 0;
      let pa = 0;
      let gp = 0;
      for (const g of schedule ?? []) {
        if (!g.played || g.homeScore === undefined || g.awayScore === undefined) continue;
        if (g.homeTeamId === team.id) {
          pf += g.homeScore;
          pa += g.awayScore;
          gp++;
        } else if (g.awayTeamId === team.id) {
          pf += g.awayScore;
          pa += g.homeScore;
          gp++;
        }
      }
      const roster = players
        .filter((p) => p.teamId === team.id)
        .sort((a, b) => b.ratings.overall - a.ratings.overall)
        .slice(0, 5);
      const ovr = roster.length
        ? roster.reduce((sum, p) => sum + p.ratings.overall, 0) / roster.length
        : 0;
      const wl = team.wins + team.losses;
      return {
        gp,
        ppg: gp ? pf / gp : 0,
        papg: gp ? pa / gp : 0,
        winPct: wl ? team.wins / wl : 0,
        ovr,
      };
    };
    return {
      user,
      opponent,
      userStats: metrics(user),
      opponentStats: metrics(opponent),
    };
  }, [compareOpponentId, players, schedule, teams, userTeamId]);

  const compareRows = useMemo(() => {
    if (!compareTeams) return [];
    const { userStats: a, opponentStats: b } = compareTeams;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    const num = (v: number) => v.toFixed(1);
    const rows = [
      {
        label: 'Win %',
        a: a.winPct,
        b: b.winPct,
        aLabel: a.winPct > 0 || a.gp > 0 || compareTeams.user.wins > 0 ? pct(a.winPct) : '—',
        bLabel:
          b.winPct > 0 || b.gp > 0 || compareTeams.opponent.wins > 0 ? pct(b.winPct) : '—',
        max: 1,
      },
      {
        label: 'Points / game',
        a: a.ppg,
        b: b.ppg,
        aLabel: a.gp ? num(a.ppg) : '—',
        bLabel: b.gp ? num(b.ppg) : '—',
        max: Math.max(a.ppg, b.ppg, 1),
      },
      {
        label: 'Points allowed',
        a: a.papg,
        b: b.papg,
        aLabel: a.gp ? num(a.papg) : '—',
        bLabel: b.gp ? num(b.papg) : '—',
        max: Math.max(a.papg, b.papg, 1),
      },
      {
        label: 'Roster rating',
        a: a.ovr,
        b: b.ovr,
        aLabel: a.ovr > 0 ? Math.round(a.ovr).toString() : '—',
        bLabel: b.ovr > 0 ? Math.round(b.ovr).toString() : '—',
        max: 100,
      },
    ];
    return rows.map((row) => ({
      ...row,
      aPct: Math.max(0, Math.min(100, (row.a / row.max) * 100)),
      bPct: Math.max(0, Math.min(100, (row.b / row.max) * 100)),
    }));
  }, [compareTeams]);

  const pickerTeams = useMemo(
    () =>
      [...teams]
        .filter((t) => t.id !== userTeamId)
        .sort(
          (a, b) =>
            a.city.localeCompare(b.city) || a.name.localeCompare(b.name)
        ),
    [teams, userTeamId]
  );

  // Last 10 completed results for each team, newest first.
  const lastTenByTeam = useMemo(() => {
    const map = new Map<string, { wins: number; losses: number }>();
    if (!schedule) return map;
    const played = schedule
      .filter(
        (g) =>
          g.played &&
          g.homeScore !== undefined &&
          g.awayScore !== undefined &&
          g.homeScore !== g.awayScore
      )
      .sort((a, b) => b.gameDay - a.gameDay);
    const addResult = (teamId: string, won: boolean) => {
      const row = map.get(teamId) ?? { wins: 0, losses: 0 };
      if (row.wins + row.losses >= 10) return;
      if (won) row.wins += 1;
      else row.losses += 1;
      map.set(teamId, row);
    };
    for (const g of played) {
      const homeWon = (g.homeScore ?? 0) > (g.awayScore ?? 0);
      addResult(g.homeTeamId, homeWon);
      addResult(g.awayTeamId, !homeWon);
    }
    return map;
  }, [schedule]);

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
      const form = lastTenByTeam.get(t.id);
      const formGp = form ? form.wins + form.losses : 0;
      return {
        rank: index + 1,
        team: t,
        pct,
        gb: gb === 0 ? '—' : gb.toFixed(1),
        l10: form && formGp > 0 ? `${form.wins}-${form.losses}` : '—',
        l10Wins: form?.wins ?? 0,
        l10Losses: form?.losses ?? 0,
      };
    });
  }, [teams, tab, schedule, lastTenByTeam]);

  // 10+ teams per conference use the Play-In: top 6 clinch, 7-10 play in.
  const hasPlayIn = conferenceStandings.length >= 10;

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
      <View style={styles.content}>
      <View style={styles.tabRow}>
        {(['East', 'West', 'Leaders'] as TabMode[]).map((t) => (
          <Chip
            key={t}
            label={t === 'Leaders' ? 'Leaders' : `${t}ern`}
            active={tab === t}
            onPress={() => selectTab(t)}
            style={styles.tabChip}
          />
        ))}
      </View>

      <ScreenSwap
        key={loading ? 'loading' : tab === 'Leaders' ? `leaders:${statCat}` : tab}
        direction={tabDirection}
        style={styles.swap}
      >
      {loading ? (
        <View style={[styles.tableWrap, styles.skeletonWrap]}>
          <View style={styles.skeletonPad}>
            <Skeleton rows={8} />
          </View>
        </View>
      ) : tab !== 'Leaders' ? (
        <>
        {compareTeams && (
          <View style={styles.compareCard}>
            <View style={styles.compareHeader}>
              <SectionLabel>COMPARE TEAMS</SectionLabel>
              <Chip
                label="Change"
                onPress={() => {
                  hapticSelection();
                  setComparePickerOpen(true);
                }}
                accessibilityLabel="Change comparison team"
                style={styles.compareChip}
              />
            </View>
            <View style={styles.compareTeamsRow}>
              <View style={styles.compareTeamCol}>
                <TeamLogo logo={compareTeams.user.logo} size={24} />
                <View>
                  <Text style={styles.compareTeamAbbr}>{compareTeams.user.abbreviation}</Text>
                  <Text style={styles.compareTeamMeta}>{compareTeams.user.city}</Text>
                </View>
              </View>
              <Text style={styles.compareVs}>VS</Text>
              <View style={[styles.compareTeamCol, styles.compareTeamColRight]}>
                <View style={styles.compareTeamRightInfo}>
                  <Text style={styles.compareTeamAbbr}>{compareTeams.opponent.abbreviation}</Text>
                  <Text style={styles.compareTeamMeta}>{compareTeams.opponent.city}</Text>
                </View>
                <TeamLogo logo={compareTeams.opponent.logo} size={24} />
              </View>
            </View>
            {compareRows.map((row) => (
              <View key={row.label} style={styles.compareRow}>
                <View style={styles.compareValueRow}>
                  <Text style={styles.compareValue}>{row.aLabel}</Text>
                  <Text style={styles.compareLabel}>{row.label}</Text>
                  <Text style={[styles.compareValue, styles.compareValueRight]}>
                    {row.bLabel}
                  </Text>
                </View>
                <View style={styles.compareBars}>
                  <View style={styles.compareTrack}>
                    <View
                      style={[
                        styles.compareFill,
                        {
                          width: `${row.aPct}%`,
                          backgroundColor: compareTeams.user.logo.primaryColor,
                        },
                      ]}
                    />
                  </View>
                  <View style={styles.compareTrack}>
                    <View
                      style={[
                        styles.compareFill,
                        styles.compareFillRight,
                        {
                          width: `${row.bPct}%`,
                          backgroundColor: compareTeams.opponent.logo.primaryColor,
                        },
                      ]}
                    />
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}
        <View style={styles.tableWrap}>
          <View style={[styles.row, styles.headerRow]}>
            <Text style={[styles.cell, styles.rkCol, styles.bold]}>RK</Text>
            <Text style={[styles.cell, styles.teamCol, styles.bold]}>TEAM</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>W</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>L</Text>
            <Text style={[styles.cell, styles.pctCol, styles.bold]}>PCT</Text>
            <Text style={[styles.cell, styles.gbCol, styles.bold]}>GB</Text>
            <Text
              style={[styles.cell, styles.l10Col, styles.bold]}
              accessibilityLabel="Last 10 games record"
            >
              L10
            </Text>
          </View>
          <FlatList
            style={styles.list}
            data={conferenceStandings}
            keyExtractor={(item) => item.team.id}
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
            renderItem={({ item }) => {
              const isUser = item.team.id === userTeamId;
              const playoffCutRank = hasPlayIn ? 6 : 8;
              const cutLabel =
                item.rank === playoffCutRank
                  ? 'PLAYOFF LINE'
                  : hasPlayIn && item.rank === 10
                    ? 'PLAY-IN LINE'
                    : null;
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
                      <View
                        style={[
                          styles.teamColorBar,
                          { backgroundColor: item.team.logo.primaryColor },
                        ]}
                      />
                      <TeamLogo logo={item.team.logo} size={22} />
                      <Text style={styles.teamName} numberOfLines={1}>
                        {item.team.city} {item.team.name}{item.team.cpuAutopilot ? ' · CPU auto-pilot' : ''}
                      </Text>
                    </View>
                    <Text style={[styles.cell, styles.numCol]}>{item.team.wins}</Text>
                    <Text style={[styles.cell, styles.numCol]}>{item.team.losses}</Text>
                    <Text style={[styles.cell, styles.pctCol]}>{item.pct}</Text>
                    <Text style={[styles.cell, styles.gbCol]}>{item.gb}</Text>
                    <Text
                      style={[
                        styles.cell,
                        styles.l10Col,
                        item.l10 !== '—' && styles.l10Value,
                      ]}
                      accessibilityLabel={
                        item.l10 === '—'
                          ? 'No games played yet'
                          : `Last ${item.l10Wins + item.l10Losses} games: ${item.l10Wins} wins, ${item.l10Losses} losses`
                      }
                    >
                      {item.l10}
                    </Text>
                  </View>
                  {cutLabel && (
                    <View style={styles.playoffDividerRow}>
                      <View
                        style={[
                          styles.playoffDividerLine,
                          cutLabel === 'PLAY-IN LINE' && styles.playInDividerLine,
                        ]}
                      />
                      <Text
                        style={[
                          styles.playoffDividerLabel,
                          cutLabel === 'PLAY-IN LINE' && styles.playInDividerLabel,
                        ]}
                      >
                        {cutLabel}
                      </Text>
                      <View
                        style={[
                          styles.playoffDividerLine,
                          cutLabel === 'PLAY-IN LINE' && styles.playInDividerLine,
                        ]}
                      />
                    </View>
                  )}
                </>
              );
            }}
          />
        </View>
        <TouchableOpacity
          activeOpacity={0.7}
          style={styles.tiebreakBtn}
          onPress={() => {
            hapticSelection();
            setTiebreakOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="View tiebreaker rules"
        >
          <Icon name="info" size={14} color={theme.accentText} />
          <Text style={styles.tiebreakBtnText}>How ties are broken</Text>
        </TouchableOpacity>
        </>
      ) : (
        <View style={styles.tableWrap}>
          <View style={styles.statFilterRow}>
            {(['PPG', 'RPG', 'APG', 'SPG', 'BPG', 'INJ'] as StatCategory[]).map((c) => (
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

          <View style={[styles.row, styles.headerRow]}>
            <Text style={[styles.cell, styles.rkCol, styles.bold]}>RK</Text>
            <Text style={[styles.cell, styles.teamCol, styles.bold]}>PLAYER</Text>
            <Text style={[styles.cell, styles.numCol, styles.bold]}>GP</Text>
            <Text style={[styles.cell, styles.pctCol, styles.bold]}>{statCat}</Text>
          </View>

          <FlatList
            style={styles.list}
            data={leaders}
            keyExtractor={(item) => item.player.id}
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
              <EmptyState
                icon="info"
                title="Simulate at least 1 game day to populate league leaders."
              />
            }
            renderItem={({ item, index }) => {
              const team = item.player.teamId
                ? teamMap.get(item.player.teamId)
                : undefined;
              return (
                <View style={styles.row}>
                  <Text style={[styles.cell, styles.rkCol]}>{index + 1}</Text>
                  <View style={[styles.teamCol, styles.playerCell]}>
                    {team && (
                      <View
                        style={[
                          styles.teamColorBar,
                          { backgroundColor: team.logo.primaryColor },
                        ]}
                      />
                    )}
                    <View style={styles.playerInfo}>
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
      </ScreenSwap>
      </View>
      <ModalShell
        visible={tiebreakOpen}
        onClose={() => setTiebreakOpen(false)}
        closeLabel="Close tiebreaker rules"
        title="Tiebreakers"
      >
        <ScrollView style={styles.tiebreakScroll} nestedScrollEnabled>
        <Text style={styles.tiebreakIntro}>
          Teams with the same record are ranked in this order:
        </Text>
        {[
          '1. Win percentage',
          '2. Total wins',
          '3. Head-to-head record',
          '4. Conference record',
          '5. Point differential',
          '6. Team id (stable final tiebreak)',
        ].map((line) => (
          <Text key={line} style={styles.tiebreakLine}>
            {line}
          </Text>
        ))}
        </ScrollView>
      </ModalShell>
      {comparePickerOpen && compareTeams && (
        <ModalShell
          visible={comparePickerOpen}
          onClose={() => setComparePickerOpen(false)}
          closeLabel="Close comparison team picker"
          title="Compare With"
          maxHeight="75%"
          variant="sheet"
        >
          <ScrollView style={styles.pickerScroll} nestedScrollEnabled>
            {pickerTeams.map((team) => {
              const active = team.id === compareTeams.opponent.id;
              return (
                <TouchableOpacity
                  key={team.id}
                  style={[styles.pickerRow, active && styles.pickerRowActive]}
                  activeOpacity={0.75}
                  onPress={() => {
                    hapticSelection();
                    setCompareOpponentId(team.id);
                    setComparePickerOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Compare with ${team.city} ${team.name}`}
                  accessibilityState={{ selected: active }}
                >
                  <TeamLogo logo={team.logo} size={24} />
                  <View style={styles.pickerInfo}>
                    <Text style={styles.pickerName} numberOfLines={1}>
                      {team.city} {team.name}
                    </Text>
                    <Text style={styles.pickerMeta}>
                      {team.abbreviation} · {team.conference} · {team.wins}-{team.losses}
                    </Text>
                  </View>
                  {active && <Icon name="check" size={16} color={theme.accentText} />}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </ModalShell>
      )}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  compareCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
    padding: 10,
    gap: 8,
  },
  compareHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  compareChip: { minHeight: 28, paddingVertical: 4, paddingHorizontal: 10 },
  compareTeamsRow: { flexDirection: 'row', alignItems: 'center' },
  compareTeamCol: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  compareTeamColRight: { justifyContent: 'flex-end' },
  compareTeamRightInfo: { alignItems: 'flex-end' },
  compareTeamAbbr: { ...TYPE.body, color: t.text, fontWeight: '800' },
  compareTeamMeta: { ...TYPE.small, color: t.textMuted },
  compareVs: { ...TYPE.small, color: t.textDim, fontWeight: '800', marginHorizontal: 8 },
  compareRow: { gap: 4 },
  compareValueRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  compareValue: { ...TYPE.meta, color: t.text, fontWeight: '800', minWidth: 44 },
  compareValueRight: { textAlign: 'right' },
  compareLabel: { ...TYPE.small, color: t.textMuted },
  compareBars: { flexDirection: 'row', gap: 8 },
  compareTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    backgroundColor: t.inset,
    overflow: 'hidden',
  },
  compareFill: { height: 6, borderRadius: 3 },
  compareFillRight: { alignSelf: 'flex-end' },
  pickerScroll: { flexGrow: 0 },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.borderSoft,
    marginBottom: 6,
    backgroundColor: t.inset,
  },
  pickerRowActive: { borderColor: t.accentBorder, backgroundColor: t.accentSoft },
  pickerInfo: { flex: 1, gap: 2 },
  pickerName: { ...TYPE.body, color: t.text, fontWeight: '700' },
  pickerMeta: { ...TYPE.small, color: t.textMuted },
  screen: { flex: 1, backgroundColor: t.bg, padding: 10 },
  content: { flex: 1, width: '100%', maxWidth: 820, alignSelf: 'center' },
  swap: { flex: 1, minHeight: 0 },
  tabRow: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  tabChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
  },
  tableWrap: {
    flex: 1,
    minHeight: 0,
    backgroundColor: t.inset,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: t.border,
    borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.14) : t.border,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  // The list must fill the bounded card height so every row can scroll into view.
  list: {
    flex: 1,
    minHeight: 0,
  },
  statFilterRow: {
    flexDirection: 'row',
    gap: 6,
    padding: 8,
    backgroundColor: t.card,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  statChip: {
    flex: 1,
    minHeight: 36,
    paddingVertical: 4,
    paddingHorizontal: 0,
    borderRadius: 8,
  },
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
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  playInDividerLine: { backgroundColor: t.textMuted, opacity: 0.6 },
  playInDividerLabel: { color: t.textMuted },
  l10Value: { color: t.text, fontWeight: '700' },
  tiebreakBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: t.card,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  tiebreakBtnText: { color: t.accentText, fontSize: 12, fontWeight: '700' },
  tiebreakScroll: { flexShrink: 1, maxHeight: 360 },
  tiebreakIntro: { color: t.textBody, fontSize: 13, marginBottom: 8, lineHeight: 18 },
  tiebreakLine: { color: t.text, fontSize: 13, lineHeight: 22 },
  cell: {
    color: t.textBody,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  bold: { fontWeight: '800', color: t.text },
  accent: { color: t.success },
  rkCol: { width: 24 },
  teamCol: { flex: 1, textAlign: 'left', paddingRight: 4 },
  teamCell: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  teamColorBar: { width: 3, height: 18, borderRadius: 2 },
  playerCell: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  playerInfo: { flex: 1 },
  teamName: { color: t.text, fontSize: 13, fontWeight: '700', flex: 1 },
  numCol: { width: 28 },
  pctCol: { width: 42 },
  gbCol: { width: 32 },
  l10Col: { width: 40 },
  playerName: { color: t.text, fontSize: 13, fontWeight: '700' },
  playerSub: { color: t.textMuted, fontSize: 11 },
  skeletonWrap: { flex: 0, flexGrow: 0 },
  skeletonPad: { padding: 12 },
});
