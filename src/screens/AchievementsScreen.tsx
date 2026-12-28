import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { computeAchievements } from '../engine/achievements';
import { LeagueSnapshot } from '../engine/types';
import { Theme, TYPE, useTheme } from '../theme';

interface AchievementsScreenProps {
  snapshot: LeagueSnapshot;
}

/** GM achievements for the human player's franchise (titles, playoffs, roster awards, trades). */
export function AchievementsScreen({ snapshot }: AchievementsScreenProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const achievements = useMemo(() => computeAchievements(snapshot), [snapshot]);
  const unlockedCount = achievements.filter((a) => a.unlocked).length;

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
