import React, { useEffect, useMemo, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { DisplayText, Text } from '../components/AppText';
import { Icon, PulseView, SoftGlow } from '../components/ui';
import { getSeasonPhase, getTeamPlayoffStatus } from '../engine/playoffs';
import type { LeagueSnapshot } from '../engine/types';
import { withAlpha, type Theme } from '../theme';
import { hapticSelection, hapticSuccess } from './haptics';

export type MilestoneKind = 'champion' | 'playoffs' | 'eliminated' | 'missed';

export interface MilestoneData {
  kind: MilestoneKind;
  title: string;
  subtitle: string;
}

/**
 * Finds a one-time season milestone between two snapshots: winning the title,
 * entering the playoffs, or having the season end. Returns null when nothing
 * changed, so normal sim days show only the game result splash.
 */
export function detectMilestone(
  before: LeagueSnapshot,
  after: LeagueSnapshot
): MilestoneData | null {
  const teamId = after.userTeamId;
  const beforeStatus = getTeamPlayoffStatus(before.playoffs, teamId, before.teams);
  const afterStatus = getTeamPlayoffStatus(after.playoffs, teamId, after.teams);

  if (afterStatus.state === 'champion' && beforeStatus.state !== 'champion') {
    return {
      kind: 'champion',
      title: 'LEAGUE CHAMPIONS',
      subtitle: 'You won the title. Your banner goes up in the rafters.',
    };
  }
  if (afterStatus.state === 'eliminated' && beforeStatus.state !== 'eliminated') {
    return {
      kind: 'eliminated',
      title: 'ELIMINATED',
      subtitle: afterStatus.label || 'Your playoff run ends here.',
    };
  }
  if (afterStatus.state === 'missed' && beforeStatus.state !== 'missed') {
    return {
      kind: 'missed',
      title: 'SEASON OVER',
      subtitle: 'You missed the playoffs this year.',
    };
  }
  if (!before.playoffs && after.playoffs && getSeasonPhase(after) !== 'finished') {
    const seed = after.playoffs.seeds[teamId];
    if (seed !== undefined) {
      return {
        kind: 'playoffs',
        title: 'PLAYOFF BOUND',
        subtitle: seed <= 6 ? `You enter as the #${seed} seed.` : `You enter the Play-In as the #${seed} seed.`,
      };
    }
  }
  return null;
}

const MILESTONE_STYLE: Record<
  MilestoneKind,
  { colorKey: 'goldLight' | 'success' | 'danger' | 'textMuted'; icon: 'trophy' | 'alert' | 'info' }
> = {
  champion: { colorKey: 'goldLight', icon: 'trophy' },
  playoffs: { colorKey: 'success', icon: 'trophy' },
  eliminated: { colorKey: 'danger', icon: 'alert' },
  missed: { colorKey: 'textMuted', icon: 'info' },
};

interface MilestoneBannerProps {
  milestone: MilestoneData | null;
  onDismiss: () => void;
  theme: Theme;
}

/** Short celebratory or season-ending banner shown once on a status change. */
export function MilestoneBanner({ milestone, onDismiss, theme }: MilestoneBannerProps) {
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [opacity] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(0.94));

  useEffect(() => {
    if (!milestone) return;
    let stopped = false;
    let anim: Animated.CompositeAnimation | null = null;
    if (milestone.kind === 'champion' || milestone.kind === 'playoffs') {
      hapticSuccess();
    } else {
      hapticSelection();
    }
    opacity.setValue(0);
    scale.setValue(0.94);
    const run = () => {
      anim = Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.spring(scale, {
          toValue: 1,
          friction: 6,
          tension: 80,
          useNativeDriver: true,
        }),
      ]);
      anim.start();
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (stopped) return;
        if (reduced) {
          opacity.setValue(1);
          scale.setValue(1);
        } else {
          run();
        }
      })
      .catch(() => {
        if (!stopped) run();
      });
    const timer = setTimeout(() => {
      if (!stopped) onDismiss();
    }, 2200);
    return () => {
      stopped = true;
      anim?.stop();
      clearTimeout(timer);
    };
  }, [milestone, onDismiss, opacity, scale]);

  if (!milestone) return null;

  const spec = MILESTONE_STYLE[milestone.kind];
  const accentColor = theme[spec.colorKey];

  return (
    <Modal visible transparent animationType="none" onRequestClose={onDismiss}>
      <Pressable
        style={styles.overlay}
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel="Dismiss season update"
      >
        <Animated.View
          style={[styles.card, { opacity, transform: [{ scale }] }]}
          accessibilityLiveRegion="polite"
        >
          {(milestone.kind === 'champion' || milestone.kind === 'playoffs') && (
            <SoftGlow
              color={accentColor}
              size={190}
              opacity={0.38}
              style={styles.badgeGlow}
            />
          )}
          <View style={[styles.topStripe, { backgroundColor: accentColor }]} />
          <PulseView
            active={milestone.kind === 'champion' || milestone.kind === 'playoffs'}
            maxScale={1.09}
            duration={1000}
            style={[styles.badge, { backgroundColor: withAlpha(accentColor, 0.16) }]}
          >
            <Icon name={spec.icon} size={26} color={accentColor} />
          </PulseView>
          <Text style={styles.eyebrow}>SEASON UPDATE</Text>
          <DisplayText style={[styles.title, { color: accentColor }]}>
            {milestone.title}
          </DisplayText>
          <Text style={styles.subtitle}>{milestone.subtitle}</Text>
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
      alignItems: 'center',
      backgroundColor: t.card,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.border,
      borderTopColor: t.mode === 'dark' ? withAlpha(t.text, 0.16) : t.border,
      paddingHorizontal: 20,
      paddingTop: 24,
      paddingBottom: 14,
      gap: 6,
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
    badge: {
      width: 52,
      height: 52,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 2,
    },
    badgeGlow: {
      top: -52,
      left: '50%',
      marginLeft: -95,
    },
    eyebrow: {
      color: t.textMuted,
      fontSize: 11,
      fontWeight: '800',
      letterSpacing: 1.4,
    },
    title: {
      fontSize: 34,
      lineHeight: 38,
      textAlign: 'center',
    },
    subtitle: {
      color: t.textBody,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      textAlign: 'center',
    },
    hint: {
      color: t.textDim,
      fontSize: 11,
      textAlign: 'center',
      marginTop: 6,
    },
  });
