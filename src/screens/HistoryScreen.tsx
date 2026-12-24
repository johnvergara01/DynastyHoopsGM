import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { computeHistoryRecords } from '../engine/records';
import { LeagueSnapshot } from '../engine/types';
import { Theme, useTheme } from '../theme';

interface HistoryScreenProps {
  snapshot: LeagueSnapshot;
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

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>SEASON HISTORY</Text>
      {history.length === 0 ? (
        <Text style={styles.muted}>No completed seasons yet.</Text>
      ) : (
        history.map((h) => (
          <View key={h.seasonYear} style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.year}>{h.seasonYear}</Text>
              <Text style={styles.line}>
                🏆 {h.championName} def. {h.runnerUpName} ({h.finalsScore})
              </Text>
            </View>

            <View style={styles.awardGrid}>
              {[
                { emoji: '⭐', label: 'MVP', name: h.mvpName, stats: h.mvpStatsLine },
                { emoji: '🎖️', label: 'FMVP', name: h.finalsMvpName },
                { emoji: '🥇', label: 'ROY', name: h.royName },
                { emoji: '🛡️', label: 'DPOY', name: h.dpoyName },
              ]
                .filter((a) => a.name)
                .map((a) => (
                  <View key={a.label} style={styles.awardTile}>
                    <Text style={styles.awardLabel}>
                      {a.emoji} {a.label}
                    </Text>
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
            <Text style={styles.userLine}>
              Your team: {h.userRecord}
              {h.userPlayoffResult ? ` • ${h.userPlayoffResult}` : ''}
            </Text>
          </View>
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
                records.teamTitles.slice(0, 5).map((row, i) => (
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
          </View>
        </>
      )}

      <Text style={styles.sectionTitle}>HALL OF FAME</Text>
      {hof.length === 0 ? (
        <Text style={styles.muted}>No inductees yet — legends take a while to earn it.</Text>
      ) : (
        hof.map((h) => (
          <View key={h.playerId} style={styles.card}>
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
          </View>
        ))
      )}
    </ScrollView>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 12, gap: 8, paddingBottom: 30 },
  sectionTitle: {
    color: t.text,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginTop: 6,
  },
  card: {
    backgroundColor: t.card,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.borderSoft,
    gap: 3,
  },
  year: { color: t.accentText, fontSize: 15, fontWeight: '800' },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  line: { color: t.textBody, fontSize: 13, flexShrink: 1 },
  lineLabel: { color: t.textDim, fontSize: 11, fontWeight: '800', letterSpacing: 0.6 },
  userLine: { color: t.textMuted, fontSize: 12, fontStyle: 'italic', marginTop: 2 },
  hofName: { color: t.goldLight, fontSize: 14, fontWeight: '800' },
  muted: { color: t.textMuted, fontSize: 13, paddingVertical: 8 },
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
  awardLabel: { color: t.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
  awardName: { color: t.text, fontSize: 12, fontWeight: '700' },
  awardStats: { color: t.textDim, fontSize: 10 },
  nameGroup: { gap: 4, marginTop: 4 },
  nameSubGroup: { gap: 3 },
  nameSubLabel: { color: t.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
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
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: t.borderSoft,
    gap: 4,
  },
  recordTitle: {
    color: t.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  recordLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  recordRank: { color: t.textMuted, fontSize: 11, fontWeight: '700', width: 14 },
  recordName: { color: t.textBody, fontSize: 13, flex: 1 },
  recordValue: { color: t.accentText, fontSize: 13, fontWeight: '800' },
  recordEmpty: { color: t.textMuted, fontSize: 12 },
});
