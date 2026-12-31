import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { Icon } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import type { Team } from '../engine/types';
import { useTheme, withAlpha, type Theme } from '../theme';
import { hapticSelection, hapticSuccess } from './haptics';
import { useReducedMotion } from '../components/menuBackgroundShared';

export interface GameSplashResult {
  gameDay: number;
  opponentAbbr: string;
  userScore: number;
  oppScore: number;
  outcome: 'win' | 'loss' | 'tie';
}

export interface GameSplashData {
  away: Team;
  home: Team;
  awayScore: number;
  homeScore: number;
  userTeamId: string;
  /** Every user game played in this sim, oldest first (optional). */
  recap?: GameSplashResult[];
}

interface GameDaySplashProps {
  data: GameSplashData | null;
  onDismiss: () => void;
  theme: Theme;
}

/** Counts a score up from zero; reduced motion shows the final number at once. */
function CountUpScore({ value, style }: { value: number; style?: StyleProp<TextStyle> }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduced) return;
    let frame = 0;
    let cancelled = false;
    const startedAt = Date.now();
    const tick = () => {
      if (cancelled) return;
      const progress = Math.min(1, (Date.now() - startedAt) / 520);
      const eased = 1 - Math.pow(1 - progress, 3);
      setShown(Math.round(value * eased));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [value, reduced]);
  return (
    <DisplayText style={style} accessibilityLabel={String(value)}>
      {reduced ? value : shown}
    </DisplayText>
  );
}

/** Short result splash shown after simming when the user's team played. */
export function GameDaySplash({ data, onDismiss, theme }: GameDaySplashProps) {
  const { colorBlind } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [opacity] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(0.92));
  const [glowOpacity] = useState(() => new Animated.Value(0.35));
  const [glowScale] = useState(() => new Animated.Value(0.96));

  const hasRecap = (data?.recap?.length ?? 0) > 1;
  const userIsHome = data ? data.home.id === data.userTeamId : false;
  const userScore = data ? (userIsHome ? data.homeScore : data.awayScore) : 0;
  const oppScore = data ? (userIsHome ? data.awayScore : data.homeScore) : 0;
  const isWin = Boolean(data) && userScore > oppScore;

  useEffect(() => {
    if (!data) return;
    let stopped = false;
    let anim: Animated.CompositeAnimation | null = null;
    let glowLoop: Animated.CompositeAnimation | null = null;
    opacity.setValue(0);
    scale.setValue(0.92);
    if (isWin) hapticSuccess();
    else hapticSelection();
    const run = () => {
      anim = Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 170, useNativeDriver: true }),
        Animated.spring(scale, {
          toValue: 1,
          friction: 6,
          tension: 80,
          useNativeDriver: true,
        }),
      ]);
      anim.start();
      if (isWin) {
        glowOpacity.setValue(0.35);
        glowScale.setValue(0.96);
        glowLoop = Animated.loop(
          Animated.parallel([
            Animated.sequence([
              Animated.timing(glowOpacity, {
                toValue: 0.75,
                duration: 700,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
              }),
              Animated.timing(glowOpacity, {
                toValue: 0.35,
                duration: 700,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
              }),
            ]),
            Animated.sequence([
              Animated.timing(glowScale, {
                toValue: 1.08,
                duration: 700,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
              }),
              Animated.timing(glowScale, {
                toValue: 0.96,
                duration: 700,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
              }),
            ]),
          ])
        );
        glowLoop.start();
      }
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (stopped) return;
        if (reduced) {
          opacity.setValue(1);
          scale.setValue(1);
          glowOpacity.setValue(0.55);
          glowScale.setValue(1);
        } else {
          run();
        }
      })
      .catch(() => {
        if (!stopped) run();
      });
    // A multi-game recap stays until the user taps it; a single result
    // dismisses on its own after a short beat.
    const timer = hasRecap
      ? null
      : setTimeout(() => {
          if (!stopped) onDismiss();
        }, 2400);
    return () => {
      stopped = true;
      anim?.stop();
      glowLoop?.stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [data, hasRecap, isWin, onDismiss, opacity, scale, glowOpacity, glowScale]);

  if (!data) return null;
  const { away, home, awayScore, homeScore, userTeamId } = data;
  const outcome = userScore === oppScore ? 'tie' : userScore > oppScore ? 'win' : 'loss';
  const outcomeLabel = outcome === 'win' ? 'WIN' : outcome === 'loss' ? 'LOSS' : 'FINAL';
  const outcomeColor =
    outcome === 'win' ? theme.success : outcome === 'loss' ? theme.danger : theme.textMuted;
  const recap = data.recap && data.recap.length > 1 ? data.recap : null;
  const recapWins = recap ? recap.filter((g) => g.outcome === 'win').length : 0;
  const recapLosses = recap ? recap.filter((g) => g.outcome === 'loss').length : 0;

  const rows = [
    { team: away, score: awayScore },
    { team: home, score: homeScore },
  ];

  return (
    <Modal visible transparent animationType="none" onRequestClose={onDismiss}>
      <Pressable
        style={styles.overlay}
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel={
          recap
            ? `Dismiss game result. ${recapWins} wins and ${recapLosses} losses this sim.`
            : 'Dismiss game result'
        }
      >
        <Animated.View style={[styles.card, { opacity, transform: [{ scale }] }]}>
          {isWin && (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.winGlow,
                {
                  backgroundColor: withAlpha(theme.success, 0.24),
                  opacity: glowOpacity,
                  transform: [{ scale: glowScale }],
                },
              ]}
            />
          )}
          <View style={[styles.topStripe, { backgroundColor: outcomeColor }]} />
          <View style={styles.tagRow}>
            <Icon name="trophy" size={14} color={theme.goldLight} />
            <Text style={styles.finalTag}>FINAL</Text>
          </View>
          <View
            style={[
              styles.outcomePill,
              { borderColor: withAlpha(outcomeColor, colorBlind ? 0.95 : 0.6) },
              colorBlind && styles.outcomePillCue,
            ]}
          >
            <Text style={[styles.outcomeText, { color: outcomeColor }]}>
              {colorBlind && outcome !== 'tie' ? `${outcomeLabel} ${outcome === 'win' ? '✓' : '✕'}` : outcomeLabel}
            </Text>
          </View>
          {recap && (
            <View style={styles.recapBox}>
              <View style={styles.recapHeader}>
                <Text style={styles.recapLabel}>THIS SIM</Text>
                <Text style={styles.recapRecord}>
                  {colorBlind ? `${recapWins}W–${recapLosses}L` : `${recapWins}–${recapLosses}`}
                </Text>
              </View>
              <View style={styles.recapRow}>
                {recap.map((g, index) => {
                  const pillColor =
                    g.outcome === 'win'
                      ? theme.success
                      : g.outcome === 'loss'
                        ? theme.danger
                        : theme.textMuted;
                  const letter = g.outcome === 'win' ? 'W' : g.outcome === 'loss' ? 'L' : 'T';
                  return (
                    <View
                      key={`${g.gameDay}-${index}`}
                      style={[
                        styles.recapPill,
                        {
                          borderColor: withAlpha(pillColor, colorBlind ? 0.95 : 0.55),
                          backgroundColor: withAlpha(pillColor, 0.14),
                        },
                        colorBlind && styles.recapPillCue,
                      ]}
                      accessible
                      accessibilityLabel={`${g.outcome === 'win' ? 'Win' : g.outcome === 'loss' ? 'Loss' : 'Tie'} vs ${g.opponentAbbr}, ${g.userScore} to ${g.oppScore}`}
                    >
                      <Text style={[styles.recapPillResult, { color: pillColor }]}>{letter}</Text>
                      <Text style={styles.recapPillOpp}>{g.opponentAbbr}</Text>
                    </View>
                  );
                })}
              </View>
            </View>
          )}
          {rows.map(({ team, score }) => (
            <View key={team.id} style={styles.teamRow}>
              <TeamLogo logo={team.logo} size={40} />
              <View style={styles.teamInfo}>
                <Text style={styles.teamAbbr}>{team.abbreviation}</Text>
                <Text style={styles.teamName} numberOfLines={1}>
                  {team.city} {team.name}
                </Text>
              </View>
              <CountUpScore
                value={score}
                style={[
                  styles.score,
                  team.id === userTeamId ? styles.scoreUser : undefined,
                ]}
              />
            </View>
          ))}
          <Text style={styles.hint}>Tap to continue</Text>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: t.overlayHeavy,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    card: {
      width: '100%',
      maxWidth: 340,
      overflow: 'hidden',
      backgroundColor: t.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.border,
      borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.16) : t.border,
      paddingHorizontal: 18,
      paddingTop: 20,
      paddingBottom: 14,
      gap: 10,
      shadowColor: '#000000',
      shadowOpacity: 0.3,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 10 },
      elevation: 10,
    },
    topStripe: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 5,
    },
    winGlow: {
      position: 'absolute',
      top: -80,
      left: -40,
      right: -40,
      height: 190,
      borderRadius: 999,
    },
    tagRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    finalTag: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.4,
    },
    outcomePill: {
      alignSelf: 'center',
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 2,
      backgroundColor: t.inset,
    },
    outcomePillCue: { borderWidth: 2 },
    outcomeText: {
      fontSize: 12,
      fontWeight: '900',
      letterSpacing: 1.2,
    },
    teamRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: t.inset,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.borderSoft,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    teamInfo: { flex: 1, minWidth: 0 },
    teamAbbr: {
      color: t.text,
      fontSize: 13,
      fontWeight: '800',
    },
    teamName: {
      color: t.textMuted,
      fontSize: 11,
      marginTop: 1,
    },
    score: {
      color: t.textMuted,
      fontSize: 34,
      lineHeight: 38,
      textAlign: 'right',
      minWidth: 48,
      fontVariant: ['tabular-nums'],
    },
    scoreUser: {
      color: t.text,
    },
    recapBox: {
      backgroundColor: t.inset,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: t.borderSoft,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 6,
    },
    recapHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    recapLabel: {
      color: t.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 1.2,
    },
    recapRecord: {
      color: t.text,
      fontSize: 13,
      fontWeight: '800',
    },
    recapRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
    },
    recapPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    recapPillCue: { borderWidth: 2 },
    recapPillResult: {
      fontSize: 11,
      fontWeight: '900',
    },
    recapPillOpp: {
      color: t.textBody,
      fontSize: 10,
      fontWeight: '700',
    },
    hint: {
      color: t.textDim,
      fontSize: 11,
      textAlign: 'center',
      marginTop: 2,
    },
  });
