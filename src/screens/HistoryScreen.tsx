import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { Card, EmptyState, Icon, type IconName } from '../components/ui';
import { computeAchievements } from '../engine/achievements';
import { computeHistoryRecords } from '../engine/records';
import { LeagueSnapshot } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';

interface HistoryScreenProps {
  snapshot: LeagueSnapshot;
}

interface NameCount {
  name: string;
  count: number;
}

interface CareerLeader {
  name: string;
  value: number;
}

function cleanName(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed === 'N/A' || trimmed === '-') return null;
  return trimmed;
}

/** Code-unit compare so ties sort the same on every device. */
function compareNames(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function countAwards(names: (string | undefined)[]): NameCount[] {
  const counts = new Map<string, number>();
  for (const raw of names) {
    const name = cleanName(raw);
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || compareNames(a.name, b.name));
}

function topLeaders(players: LeagueSnapshot['hallOfFame'], pick: (p: NonNullable<LeagueSnapshot['hallOfFame']>[number]) => number): CareerLeader[] {
  return [...(players ?? [])]
    .map((p) => ({ name: p.name, value: pick(p) }))
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value || compareNames(a.name, b.name))
    .slice(0, 5);
}

export function HistoryScreen({ snapshot }: HistoryScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const history = useMemo(
    () => [...(snapshot.history ?? [])].sort((a, b) => b.seasonYear - a.seasonYear),
    [snapshot.history]
  );
  const hof = useMemo(
    () => [...(snapshot.hallOfFame ?? [])].sort((a, b) => b.retiredYear - a.retiredYear),
    [snapshot.hallOfFame]
  );
  const records = useMemo(
    () => computeHistoryRecords(snapshot.history ?? []),
    [snapshot.history]
  );
  const achievements = useMemo(() => computeAchievements(snapshot), [snapshot]);
  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const awardCounts = useMemo(() => {
    const entries = snapshot.history ?? [];
    return {
      finalsMvps: countAwards(entries.map((h) => h.finalsMvpName)),
      dpoy: countAwards(entries.map((h) => h.dpoyName)),
      roy: countAwards(entries.map((h) => h.royName)),
      allStars: countAwards(
        entries.flatMap((h) =>
          h.allStarEast || h.allStarWest
            ? [...(h.allStarEast ?? []), ...(h.allStarWest ?? [])]
            : (h.allStarNames ?? [])
        )
      ),
    };
  }, [snapshot.history]);
  const careerLeaders = useMemo(
    () => ({
      points: topLeaders(snapshot.hallOfFame, (p) => p.careerPoints),
      rebounds: topLeaders(snapshot.hallOfFame, (p) => p.careerRebounds),
      assists: topLeaders(snapshot.hallOfFame, (p) => p.careerAssists),
      games: topLeaders(snapshot.hallOfFame, (p) => p.careerGames),
    }),
    [snapshot.hallOfFame]
  );

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.achievementHead}>
        <Text style={styles.sectionTitle}>ACHIEVEMENTS</Text>
        <Text style={styles.achievementCount}>
          {unlockedCount}/{achievements.length}
        </Text>
      </View>
      <View style={styles.achievementList}>
        {achievements.map((a) => (
          <View
            key={a.id}
            style={[styles.achievementRow, !a.unlocked && styles.achievementRowLocked]}
            accessible
            accessibilityLabel={`${a.title}: ${a.unlocked ? 'unlocked' : 'locked'}${a.progress ? `, ${a.progress.current} of ${a.progress.target}` : ''}`}
          >
            <Text style={styles.achievementIcon}>{a.icon}</Text>
            <View style={styles.achievementBody}>
              <View style={styles.achievementTitleRow}>
                <Text
                  style={[
                    styles.achievementTitle,
                    !a.unlocked && styles.achievementTextLocked,
                  ]}
                >
                  {a.title}
                </Text>
                {a.detail ? (
                  <Text style={styles.achievementDetail}>{a.detail}</Text>
                ) : null}
              </View>
              <Text
                style={[
                  styles.achievementDesc,
                  !a.unlocked && styles.achievementTextLocked,
                ]}
              >
                {a.description}
              </Text>
              {a.progress && a.progress.current < a.progress.target ? (
                <View style={styles.achievementBarTrack}>
                  <View
                    style={[
                      styles.achievementBarFill,
                      {
                        width: `${Math.round(
                          (a.progress.current / a.progress.target) * 100
                        )}%`,
                      },
                    ]}
                  />
                </View>
              ) : null}
            </View>
          </View>
        ))}
      </View>

      <Text style={styles.sectionTitle}>SEASON HISTORY</Text>
      {history.length === 0 ? (
        <EmptyState icon="info" title="No completed seasons yet." />
      ) : (
        history.map((h) => (
          <Card key={h.seasonYear} style={styles.historyCard}>
            <View style={styles.cardHeader}>
              <DisplayText style={styles.year}>{h.seasonYear}</DisplayText>
              <View style={styles.championRow}>
                <Icon name="trophy" size={15} color={theme.goldLight} />
                <Text style={styles.line}>
                  {h.championName} def. {h.runnerUpName} ({h.finalsScore})
                </Text>
              </View>
            </View>

            <View style={styles.awardGrid}>
              {(
                [
                  { icon: 'star-filled' as IconName, label: 'MVP', name: h.mvpName, stats: h.mvpStatsLine },
                  { icon: 'trophy' as IconName, label: 'FMVP', name: h.finalsMvpName },
                  { icon: 'star' as IconName, label: 'ROY', name: h.royName },
                  { icon: 'check' as IconName, label: 'DPOY', name: h.dpoyName },
                ]
              )
                .filter((a) => a.name)
                .map((a) => (
                  <View key={a.label} style={styles.awardTile}>
                    <View style={styles.awardLabelRow}>
                      <Icon name={a.icon} size={11} color={theme.goldLight} />
                      <Text style={styles.awardLabel}>{a.label}</Text>
                    </View>
                    <Text style={styles.awardName} numberOfLines={1}>
                      {a.name}
                    </Text>
                    {a.stats ? (
                      <Text style={styles.awardStats} numberOfLines={1}>
                        {a.stats}
                      </Text>
                    ) : null}
                  </View>
                ))}
            </View>

            {h.allNbaFirstTeam ? (
              <View style={styles.nameGroup}>
                <Text style={styles.lineLabel}>ALL-LEAGUE</Text>
                {(
                  [
                    ['FIRST TEAM', h.allNbaFirstTeam],
                    ['SECOND TEAM', h.allNbaSecondTeam],
                    ['THIRD TEAM', h.allNbaThirdTeam],
                  ] as const
                ).map(([teamLabel, names]) => (
                  <View key={teamLabel} style={styles.nameSubGroup}>
                    <Text style={styles.nameSubLabel}>{teamLabel}</Text>
                    <View style={styles.nameChipRow}>
                      {(names ?? []).map((n) => (
                        <View key={n} style={styles.nameChip}>
                          <Text style={styles.nameChipText} numberOfLines={1}>
                            {n}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ))}
              </View>
            ) : h.allNbaNames && h.allNbaNames.length > 0 ? (
              <View style={styles.nameGroup}>
                <Text style={styles.lineLabel}>ALL-LEAGUE</Text>
                <View style={styles.nameChipRow}>
                  {h.allNbaNames.map((n) => (
                    <View key={n} style={styles.nameChip}>
                      <Text style={styles.nameChipText} numberOfLines={1}>
                        {n}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            {h.allStarEast ? (
              <View style={styles.nameGroup}>
                <Text style={styles.lineLabel}>ALL-STAR</Text>
                <View style={styles.confRow}>
                  <View style={styles.confCol}>
                    <Text style={styles.nameSubLabel}>EAST</Text>
                    <View style={styles.nameChipRow}>
                      {h.allStarEast.map((n) => (
                        <View key={n} style={styles.nameChip}>
                          <Text style={styles.nameChipText} numberOfLines={1}>
                            {n}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                  <View style={styles.confCol}>
                    <Text style={styles.nameSubLabel}>WEST</Text>
                    <View style={styles.nameChipRow}>
                      {(h.allStarWest ?? []).map((n) => (
                        <View key={n} style={styles.nameChip}>
                          <Text style={styles.nameChipText} numberOfLines={1}>
                            {n}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                </View>
              </View>
            ) : h.allStarNames && h.allStarNames.length > 0 ? (
              <View style={styles.nameGroup}>
                <Text style={styles.lineLabel}>ALL-STAR</Text>
                <View style={styles.nameChipRow}>
                  {h.allStarNames.map((n) => (
                    <View key={n} style={styles.nameChip}>
                      <Text style={styles.nameChipText} numberOfLines={1}>
                        {n}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
            {h.allStarGame && (
              <Text style={styles.userLine}>
                All-Star Game:{' '}
                {h.allStarGame.eastScore > h.allStarGame.westScore ? 'East' : 'West'}{' '}
                {Math.max(h.allStarGame.eastScore, h.allStarGame.westScore)}–
                {Math.min(h.allStarGame.eastScore, h.allStarGame.westScore)} • MVP:{' '}
                {h.allStarGame.mvpName} ({h.allStarGame.mvpStatsLine})
              </Text>
            )}
            <Text style={styles.userLine}>
              Your team: {h.userRecord}
              {h.userPlayoffResult ? ` • ${h.userPlayoffResult}` : ''}
            </Text>
          </Card>
        ))
      )}

      {history.length > 0 && (
        <>
          <Text style={styles.sectionTitle}>RECORDS</Text>
          <View style={styles.recordsWrap}>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST TITLES</Text>
              {records.teamTitles.length === 0 ? (
                <Text style={styles.recordEmpty}>No champions yet.</Text>
              ) : (
                records.teamTitles.map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.count} titles`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST FINALS APPEARANCES</Text>
              {records.finalsAppearances.length === 0 ? (
                <Text style={styles.recordEmpty}>No Finals yet.</Text>
              ) : (
                records.finalsAppearances.slice(0, 5).map((row, i) => (
                  <View key={`${row.name}-${i}`} style={styles.recordLine}>
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST MVPS</Text>
              {records.mvpAwards.length === 0 ? (
                <Text style={styles.recordEmpty}>No MVP awards yet.</Text>
              ) : (
                records.mvpAwards.slice(0, 5).map((row, i) => (
                  <View key={`${row.name}-${i}`} style={styles.recordLine}>
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>BEST USER SEASONS</Text>
              {records.bestUserSeasons.length === 0 ? (
                <Text style={styles.recordEmpty}>No season records yet.</Text>
              ) : (
                records.bestUserSeasons.map((row, i) => (
                  <View key={`${row.seasonYear}-${i}`} style={styles.recordLine}>
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.seasonYear} season
                    </Text>
                    <Text style={styles.recordValue}>{row.record}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST FINALS MVPS</Text>
              {awardCounts.finalsMvps.length === 0 ? (
                <Text style={styles.recordEmpty}>No Finals MVP awards yet.</Text>
              ) : (
                awardCounts.finalsMvps.slice(0, 5).map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.count} Finals MVP awards`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST DPOY AWARDS</Text>
              {awardCounts.dpoy.length === 0 ? (
                <Text style={styles.recordEmpty}>No DPOY awards yet.</Text>
              ) : (
                awardCounts.dpoy.slice(0, 5).map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.count} Defensive Player of the Year awards`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST ROY AWARDS</Text>
              {awardCounts.roy.length === 0 ? (
                <Text style={styles.recordEmpty}>No ROY awards yet.</Text>
              ) : (
                awardCounts.roy.slice(0, 5).map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.count} Rookie of the Year awards`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
            <View style={styles.recordCard}>
              <Text style={styles.recordTitle}>MOST ALL-STAR SELECTIONS</Text>
              {awardCounts.allStars.length === 0 ? (
                <Text style={styles.recordEmpty}>No All-Star selections yet.</Text>
              ) : (
                awardCounts.allStars.slice(0, 5).map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.count} All-Star selections`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.count}</Text>
                  </View>
                ))
              )}
            </View>
          </View>
        </>
      )}

      <Text style={styles.sectionTitle}>CAREER LEADERS</Text>
      {hof.length < 2 ? (
        <View style={styles.recordCard}>
          <Text style={styles.recordEmpty}>
            {hof.length === 0
              ? 'No Hall of Fame careers yet.'
              : 'Career leaderboards appear once two or more players are in the Hall of Fame.'}
          </Text>
        </View>
      ) : (
        <View style={styles.recordsWrap}>
          {([
            ['CAREER POINTS', careerLeaders.points, 'points'],
            ['CAREER REBOUNDS', careerLeaders.rebounds, 'rebounds'],
            ['CAREER ASSISTS', careerLeaders.assists, 'assists'],
            ['CAREER GAMES', careerLeaders.games, 'games played'],
          ] as const).map(([title, rows, unit]) => (
            <View key={title} style={styles.recordCard}>
              <Text style={styles.recordTitle}>{title}</Text>
              {rows.length === 0 ? (
                <Text style={styles.recordEmpty}>No careers recorded yet.</Text>
              ) : (
                rows.map((row, i) => (
                  <View
                    key={`${row.name}-${i}`}
                    style={styles.recordLine}
                    accessible
                    accessibilityLabel={`${i + 1}. ${row.name}, ${row.value.toLocaleString()} ${unit}`}
                  >
                    <Text style={styles.recordRank}>{i + 1}</Text>
                    <Text style={styles.recordName} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={styles.recordValue}>{row.value.toLocaleString()}</Text>
                  </View>
                ))
              )}
            </View>
          ))}
        </View>
      )}

      <Text style={styles.sectionTitle}>HALL OF FAME</Text>
      {hof.length === 0 ? (
        <EmptyState
          icon="trophy"
          title="No inductees yet — legends take a while to earn it."
        />
      ) : (
        hof.map((h) => (
          <Card key={h.playerId} style={styles.historyCard}>
            <Text style={styles.hofName}>
              {h.jerseyNumber ? `#${h.jerseyNumber} ` : ''}
              {h.name}
            </Text>
            <Text style={styles.line}>
              {h.position} • Peak {h.peakOverall} OVR • {h.careerGames} GP •{' '}
              {h.careerPoints.toLocaleString()} PTS • {h.careerRebounds.toLocaleString()} REB •{' '}
              {h.careerAssists.toLocaleString()} AST
            </Text>
            <Text style={styles.line}>
              {h.championships}xChamp • {h.mvps}xMVP • {h.finalsMvps}xFMVP
              {h.retiredYear ? ` • Retired ${h.retiredYear}` : ''}
            </Text>
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: {
    padding: 12,
    gap: 8,
    paddingBottom: 30,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  sectionTitle: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginTop: 6,
  },
  historyCard: { gap: 4 },
  year: { color: t.accentText, fontSize: 20, lineHeight: 24 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  championRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
  },
  line: { ...TYPE.meta, fontWeight: '400', color: t.textBody, flexShrink: 1 },
  lineLabel: { ...TYPE.small, color: t.textDim, letterSpacing: 0.6 },
  userLine: { color: t.textMuted, fontSize: 12, fontStyle: 'italic', marginTop: 2 },
  hofName: { color: t.goldLight, fontSize: 14, fontWeight: '800' },
  awardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  awardTile: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: t.bg,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.borderSoft,
    padding: 6,
    gap: 1,
  },
  awardLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  awardLabel: { color: t.textMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  awardName: { color: t.text, fontSize: 12, fontWeight: '700' },
  awardStats: { color: t.textDim, fontSize: 11 },
  nameGroup: { gap: 4, marginTop: 4 },
  nameSubGroup: { gap: 3 },
  nameSubLabel: { ...TYPE.small, color: t.textMuted, letterSpacing: 0.5 },
  confRow: { flexDirection: 'row', gap: 10 },
  confCol: { flex: 1, gap: 4 },
  nameChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  nameChip: {
    backgroundColor: t.bg,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.borderSoft,
    paddingVertical: 3,
    paddingHorizontal: 7,
  },
  nameChipText: { color: t.textBody, fontSize: 11, fontWeight: '600' },
  recordsWrap: { gap: 8 },
  recordCard: {
    backgroundColor: t.card,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: t.border,
    gap: 4,
    shadowColor: t.cardShadow.color,
    shadowOpacity: t.cardShadow.opacity,
    shadowRadius: t.cardShadow.radius,
    shadowOffset: { width: 0, height: t.cardShadow.offsetY },
    elevation: t.cardShadow.elevation,
  },
  recordTitle: {
    ...TYPE.small,
    color: t.textMuted,
    letterSpacing: 0.6,
  },
  recordLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  recordRank: { color: t.textMuted, fontSize: 11, fontWeight: '700', width: 14 },
  recordName: { color: t.textBody, fontSize: 13, flex: 1 },
  recordValue: { color: t.accentText, fontSize: 13, fontWeight: '800' },
  recordEmpty: { color: t.textMuted, fontSize: 12 },
  achievementHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  achievementCount: { ...TYPE.small, color: t.textMuted, letterSpacing: 0.4 },
  achievementList: { gap: 6 },
  achievementRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: t.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.border,
    padding: 12,
  },
  achievementRowLocked: { opacity: 0.55 },
  achievementIcon: { fontSize: 20, lineHeight: 24 },
  achievementBody: { flex: 1, gap: 3 },
  achievementTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  achievementTitle: { color: t.text, fontSize: 13, fontWeight: '800', flexShrink: 1 },
  achievementDetail: { color: t.textMuted, fontSize: 11, fontWeight: '600' },
  achievementDesc: { color: t.textBody, fontSize: 12, fontWeight: '400' },
  achievementTextLocked: { color: t.textMuted },
  achievementBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: t.inset,
    marginTop: 4,
    overflow: 'hidden',
  },
  achievementBarFill: { height: 4, borderRadius: 2, backgroundColor: t.accent },
});
