import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { hapticSelection } from '../app/haptics';
import { describeSeasonResult } from '../engine/playoffs';
import type { LeagueSnapshot, Player, SeasonGoal, Team } from '../engine/types';
import { Theme, TYPE, useTheme, withAlpha } from '../theme';
import { DisplayText, Text } from './AppText';
import { TeamLogo } from './TeamLogo';
import { Button, Card, Icon, IconName, ModalShell, SectionLabel } from './ui';
import { ShareCardModal } from './ShareCardModal';
import { buildSeasonRecapCard } from '../utils/shareCards';

interface SeasonRecapModalProps {
  visible: boolean;
  onClose: () => void;
  snapshot: LeagueSnapshot;
}

interface LeaderRow {
  id: string;
  name: string;
  team: string;
  value: string;
}

interface LeaderGroup {
  label: string;
  rows: LeaderRow[];
}

interface AwardRow {
  icon: IconName;
  label: string;
  name: string;
  stats?: string;
}

function teamAbbr(teams: Team[], teamId: string | null): string {
  if (!teamId) return 'FA';
  return teams.find((t) => t.id === teamId)?.abbreviation ?? 'FA';
}

function buildLeaders(snapshot: LeagueSnapshot): LeaderGroup[] {
  const qualified = snapshot.players.filter(
    (p) => p.seasonStats.gamesPlayed >= 10 && p.teamId !== null
  );
  const pool =
    qualified.length >= 3
      ? qualified
      : snapshot.players.filter((p) => p.seasonStats.gamesPlayed > 0);
  const rate = (p: Player, stat: 'points' | 'rebounds' | 'assists') =>
    p.seasonStats[stat] / Math.max(1, p.seasonStats.gamesPlayed);
  const top = (stat: 'points' | 'rebounds' | 'assists'): LeaderRow[] =>
    [...pool]
      .sort((a, b) => rate(b, stat) - rate(a, stat))
      .slice(0, 3)
      .map((p) => ({
        id: p.id,
        name: `${p.firstName} ${p.lastName}`,
        team: teamAbbr(snapshot.teams, p.teamId),
        value: rate(p, stat).toFixed(1),
      }));
  return [
    { label: 'PPG', rows: top('points') },
    { label: 'RPG', rows: top('rebounds') },
    { label: 'APG', rows: top('assists') },
  ];
}

export function SeasonRecapModal({ visible, onClose, snapshot }: SeasonRecapModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [shareOpen, setShareOpen] = useState(false);
  const shareCard = useMemo(() => buildSeasonRecapCard(snapshot), [snapshot]);

  const {
    seasonYear,
    champion,
    finalsLine,
    userTeam,
    userRecord,
    userResult,
    goals,
    awards,
    allNbaGroups,
    hasFullAwards,
    leaders,
  } = useMemo(() => {
    const playoffs = snapshot.playoffs;
    const seasonYear = playoffs?.seasonYear ?? snapshot.league.seasonYear;
    const teamMap = new Map(snapshot.teams.map((t) => [t.id, t]));
    const champion = playoffs?.championId ? teamMap.get(playoffs.championId) : undefined;
    const finals = playoffs?.series.find((s) => s.round === 4);

    let finalsLine: string | null = null;
    if (finals && finals.winnerId) {
      const winnerIsHigh = finals.winnerId === finals.highSeedId;
      const oppId = winnerIsHigh ? finals.lowSeedId : finals.highSeedId;
      const opp = teamMap.get(oppId);
      const wins = winnerIsHigh ? finals.highWins : finals.lowWins;
      const losses = winnerIsHigh ? finals.lowWins : finals.highWins;
      finalsLine = `Won Finals ${wins}-${losses}${opp ? ` vs ${opp.abbreviation}` : ''}`;
    }

    const userTeam = teamMap.get(snapshot.userTeamId);
    const userRecord = userTeam ? `${userTeam.wins}-${userTeam.losses}` : '—';
    const userResult = describeSeasonResult(playoffs, snapshot.userTeamId);

    const historyEntry = snapshot.history?.find((h) => h.seasonYear === seasonYear);
    const goals: SeasonGoal[] = historyEntry?.goalResults ?? snapshot.seasonGoals ?? [];

    const awards: AwardRow[] = [];
    if (historyEntry?.mvpName) {
      awards.push({
        icon: 'star-filled',
        label: 'MVP',
        name: historyEntry.mvpName,
        stats: historyEntry.mvpStatsLine,
      });
    }
    const finalsMvpName = playoffs?.finalsMvp?.name ?? historyEntry?.finalsMvpName;
    if (finalsMvpName) {
      awards.push({
        icon: 'trophy',
        label: 'Finals MVP',
        name: finalsMvpName,
        stats: playoffs?.finalsMvp?.statsLine ?? historyEntry?.finalsMvpStatsLine,
      });
    }
    if (historyEntry?.dpoyName) {
      awards.push({
        icon: 'check',
        label: 'DPOY',
        name: historyEntry.dpoyName,
        stats: historyEntry.dpoyStatsLine,
      });
    }
    if (historyEntry?.royName) {
      awards.push({
        icon: 'star',
        label: 'ROY',
        name: historyEntry.royName,
        stats: historyEntry.royStatsLine,
      });
    }

    const allNbaGroups: { label: string; names: string[] }[] = [];
    if (historyEntry?.allNbaFirstTeam?.length) {
      const groups: [string, string[] | undefined][] = [
        ['First Team', historyEntry.allNbaFirstTeam],
        ['Second Team', historyEntry.allNbaSecondTeam],
        ['Third Team', historyEntry.allNbaThirdTeam],
      ];
      for (const [label, names] of groups) {
        if (names && names.length > 0) allNbaGroups.push({ label, names });
      }
    } else if (historyEntry?.allNbaNames?.length) {
      allNbaGroups.push({ label: 'All-League', names: historyEntry.allNbaNames });
    }

    const hasFullAwards = Boolean(historyEntry?.mvpName);

    return {
      seasonYear,
      champion,
      finalsLine,
      userTeam,
      userRecord,
      userResult,
      goals,
      awards,
      allNbaGroups,
      hasFullAwards,
      leaders: buildLeaders(snapshot),
    };
  }, [snapshot]);

  return (
    <>
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close Season Recap"
      title="Season Recap"
      variant="sheet"
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Champion hero */}
        <View style={styles.hero}>
          <View style={styles.heroBadge}>
            <Icon name="trophy" size={28} color={theme.goldLight} />
          </View>
          <DisplayText style={styles.heroYear} accessibilityRole="header">
            {seasonYear} SEASON
          </DisplayText>
          {champion && (
            <View style={styles.heroLogo}>
              <TeamLogo logo={champion.logo} size={56} />
            </View>
          )}
          <Text style={styles.heroChampion}>
            {champion ? `${champion.city} ${champion.name}` : 'League Champions'}
          </Text>
          <Text style={styles.heroSub}>League Champions</Text>
          {finalsLine && <Text style={styles.heroLine}>{finalsLine}</Text>}
          {awards.find((a) => a.label === 'Finals MVP')?.name ? (
            <Text style={styles.heroLine}>
              Finals MVP: {awards.find((a) => a.label === 'Finals MVP')?.name}
            </Text>
          ) : null}
        </View>

        {/* Your season */}
        <Card style={styles.section}>
          <SectionLabel>YOUR SEASON</SectionLabel>
          <View style={styles.statRow}>
            <View style={styles.statTile}>
              <Text style={styles.statValue}>{userRecord}</Text>
              <Text style={styles.statLabel}>RECORD</Text>
            </View>
            <View style={styles.statTileWide}>
              <Text style={styles.statValueSmall} numberOfLines={2}>
                {userResult}
              </Text>
              <Text style={styles.statLabel}>{userTeam?.abbreviation ?? 'YOUR TEAM'}</Text>
            </View>
          </View>

          {goals.length > 0 && (
            <View style={styles.goalList}>
              <Text style={styles.subLabel}>SEASON GOALS</Text>
              {goals.map((goal) => {
                const graded = typeof goal.met === 'boolean';
                const color = !graded
                  ? theme.textMuted
                  : goal.met
                    ? theme.success
                    : theme.danger;
                const stateText = graded ? (goal.met ? 'Met' : 'Missed') : 'Pending';
                return (
                  <View
                    key={goal.id}
                    style={styles.goalRow}
                    accessible
                    accessibilityLabel={`Goal: ${goal.text}. ${stateText}.`}
                  >
                    <Text style={[styles.goalMark, { color }]}>{goal.met ? '✓' : graded ? '✗' : '•'}</Text>
                    <Text style={styles.goalText}>{goal.text}</Text>
                    {graded && (
                      <View
                        style={[
                          styles.goalPill,
                          { borderColor: color, backgroundColor: theme.inset },
                        ]}
                      >
                        <Text style={[styles.goalPillText, { color }]}>
                          {stateText}
                        </Text>
                      </View>
                    )}
                  </View>
                );
              })}
              {goals.some((g) => g.met === undefined) && (
                <Text style={styles.hint}>Goals are graded when the offseason begins.</Text>
              )}
            </View>
          )}
        </Card>

        {/* Awards */}
        <Card style={styles.section}>
          <SectionLabel>AWARDS</SectionLabel>
          {awards.length > 0 ? (
            <View style={styles.awardGrid}>
              {awards.map((award) => (
                <View key={award.label} style={styles.awardTile}>
                  <View style={styles.awardLabelRow}>
                    <Icon name={award.icon} size={11} color={theme.goldLight} />
                    <Text style={styles.awardLabel}>{award.label}</Text>
                  </View>
                  <Text style={styles.awardName} numberOfLines={2}>
                    {award.name}
                  </Text>
                  {award.stats ? (
                    <Text style={styles.awardStats} numberOfLines={2}>
                      {award.stats}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.hint}>No awards are recorded for this season yet.</Text>
          )}
          {!hasFullAwards && (
            <Text style={styles.hint}>
              League awards are saved when the offseason begins.
            </Text>
          )}

          {allNbaGroups.length > 0 && (
            <View style={styles.allNbaBlock}>
              <Text style={styles.subLabel}>ALL-LEAGUE</Text>
              {allNbaGroups.map((group) => (
                <View key={group.label} style={styles.nameGroup}>
                  <Text style={styles.nameGroupLabel}>{group.label}</Text>
                  <View style={styles.nameChipRow}>
                    {group.names.map((name) => (
                      <View key={name} style={styles.nameChip}>
                        <Text style={styles.nameChipText} numberOfLines={1}>
                          {name}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          )}
        </Card>

        {/* League leaders */}
        <Card style={styles.section}>
          <SectionLabel>LEAGUE LEADERS</SectionLabel>
          <View style={styles.leaderColumns}>
            {leaders.map((group) => (
              <View key={group.label} style={styles.leaderColumn}>
                <Text style={styles.leaderHeading}>{group.label}</Text>
                {group.rows.length === 0 ? (
                  <Text style={styles.hint}>No qualified players.</Text>
                ) : (
                  group.rows.map((row, index) => (
                    <View
                      key={row.id}
                      style={styles.leaderRow}
                      accessible
                      accessibilityLabel={`${group.label} number ${index + 1}: ${row.name}, ${
                        row.team
                      }, ${row.value}`}
                    >
                      <Text style={styles.leaderRank}>{index + 1}</Text>
                      <View style={styles.leaderNameWrap}>
                        <Text style={styles.leaderName} numberOfLines={1}>
                          {row.name}
                        </Text>
                        <Text style={styles.leaderTeam}>{row.team}</Text>
                      </View>
                      <Text style={styles.leaderValue}>{row.value}</Text>
                    </View>
                  ))
                )}
              </View>
            ))}
          </View>
        </Card>

        <Button
          variant="secondary"
          icon="share"
          label="Share recap card"
          onPress={() => {
            hapticSelection();
            setShareOpen(true);
          }}
          accessibilityLabel="Share season recap card"
        />
        <Button
          variant="secondary"
          label="Close Recap"
          onPress={onClose}
          accessibilityLabel="Close Season Recap"
        />
      </ScrollView>
    </ModalShell>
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
  scroll: { marginTop: 4, flexShrink: 1, maxHeight: 540 },
  scrollContent: { paddingBottom: 18, gap: 12 },
  hero: {
    alignItems: 'center',
    backgroundColor: withAlpha(t.goldLight, 0.12),
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: t.goldLight,
    padding: 16,
    gap: 4,
  },
  heroBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: withAlpha(t.goldLight, 0.2),
    borderWidth: 1,
    borderColor: withAlpha(t.goldLight, 0.55),
  },
  heroYear: { color: t.goldLight, fontSize: 28, lineHeight: 32, marginTop: 2 },
  heroLogo: { marginTop: 2 },
  heroChampion: { color: t.text, ...TYPE.title, textAlign: 'center' },
  heroSub: { color: t.goldLight, fontSize: 12, fontWeight: '800', letterSpacing: 0.6 },
  heroLine: { color: t.textBody, fontSize: 13, textAlign: 'center' },
  section: { gap: 10 },
  statRow: { flexDirection: 'row', gap: 8 },
  statTile: {
    minWidth: 88,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    alignItems: 'center',
  },
  statTileWide: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: { color: t.text, fontSize: 20, fontWeight: '800' },
  statValueSmall: { color: t.text, fontSize: 14, fontWeight: '800', textAlign: 'center' },
  statLabel: { color: t.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.6, marginTop: 2 },
  subLabel: { color: t.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.7 },
  goalList: { gap: 6 },
  goalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  goalDot: { width: 7, height: 7, borderRadius: 4 },
  goalMark: { width: 14, fontSize: 13, fontWeight: '800', textAlign: 'center' },
  goalText: { flex: 1, color: t.textBody, fontSize: 13 },
  goalPill: { borderRadius: 999, borderWidth: 1, paddingVertical: 2, paddingHorizontal: 8 },
  goalPillText: { fontSize: 11, fontWeight: '800' },
  hint: { color: t.textMuted, fontSize: 12, lineHeight: 17 },
  awardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  awardTile: {
    flexGrow: 1,
    flexBasis: '46%',
    padding: 10,
    borderRadius: 10,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
    gap: 2,
  },
  awardLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  awardLabel: { color: t.goldLight, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  awardName: { color: t.text, fontSize: 14, fontWeight: '800' },
  awardStats: { color: t.textMuted, fontSize: 11 },
  allNbaBlock: { gap: 6 },
  nameGroup: { gap: 4 },
  nameGroupLabel: { color: t.textBody, fontSize: 12, fontWeight: '700' },
  nameChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  nameChip: {
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 9,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.borderSoft,
  },
  nameChipText: { color: t.textBody, fontSize: 11, fontWeight: '600' },
  leaderColumns: { gap: 12 },
  leaderColumn: { gap: 4 },
  leaderHeading: {
    color: t.accentText,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  leaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.borderSoft,
  },
  leaderRank: { width: 14, color: t.textMuted, fontSize: 12, fontWeight: '800' },
  leaderNameWrap: { flex: 1, minWidth: 0 },
  leaderName: { color: t.text, fontSize: 13, fontWeight: '700' },
  leaderTeam: { color: t.textMuted, fontSize: 11, fontWeight: '600' },
  leaderValue: { color: t.text, fontSize: 14, fontWeight: '800' },
});
