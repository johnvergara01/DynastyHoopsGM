import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Icon, ModalShell } from '../../components/ui';
import { clampRotationMinutes, GAME_TEAM_MINUTES } from '../../app/lineupRules';
import type { Player, Position } from '../../engine/types';
import { useTheme } from '../../theme';
import { makeStyles } from './rosterStyles';

interface LineupEditorModalProps {
  visible: boolean;
  onClose: () => void;
  userStarterIds: string[];
  userRosterSorted: Player[];
  positionMinutes: Record<Position, number>;
  totalRotationMinutes: number;
  onAutoOptimizeTeam?: () => void;
  onUpdateMinutes?: (playerId: string, minutes: number) => void;
  onToggleStarter?: (playerId: string) => void;
  adjustStarterMinutes: (delta: number) => void;
  canAddStarterMinutes: boolean;
  canRemoveStarterMinutes: boolean;
}

/** Starters and rotation minutes for the user team. */
export function LineupEditorModal({
  visible,
  onClose,
  userStarterIds,
  userRosterSorted,
  positionMinutes,
  totalRotationMinutes,
  onAutoOptimizeTeam,
  onUpdateMinutes,
  onToggleStarter,
  adjustStarterMinutes,
  canAddStarterMinutes,
  canRemoveStarterMinutes,
}: LineupEditorModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close lineup editor"
      title={
        <>
          <Text style={styles.modalTitle}>Edit Lineup</Text>
          <Text style={styles.modalSub}>
            Starters {userStarterIds.length}/5 •{' '}
            {userRosterSorted.filter((p) => p.rotationMinutes > 0).length} in rotation
          </Text>
        </>
      }
    >
      <View style={styles.posMinRow}>
        {(['PG', 'SG', 'SF', 'PF', 'C'] as const).map((pos) => (
          <View key={pos} style={styles.posMinBox}>
            <Text style={styles.posMinVal}>{positionMinutes[pos]}</Text>
            <Text style={styles.posMinLbl}>{pos}</Text>
          </View>
        ))}
      </View>
      <Text
        style={[
          styles.posMinHint,
          totalRotationMinutes === GAME_TEAM_MINUTES && { color: theme.success },
          totalRotationMinutes > GAME_TEAM_MINUTES && { color: theme.danger },
        ]}
      >
        {totalRotationMinutes > GAME_TEAM_MINUTES
          ? `Rotation minutes by position — ${totalRotationMinutes}′ allocated, ${
              totalRotationMinutes - GAME_TEAM_MINUTES
            }′ over the ${GAME_TEAM_MINUTES}′ game limit. Reduce minutes to add more.`
          : `Rotation minutes by position — ${totalRotationMinutes}′ allocated, ${
              GAME_TEAM_MINUTES - totalRotationMinutes
            }′ remaining of a ${GAME_TEAM_MINUTES}′ game.`}
      </Text>
      {onAutoOptimizeTeam && (
        <TouchableOpacity
          style={styles.autoLineupBtn}
          onPress={onAutoOptimizeTeam}
          accessibilityRole="button"
          accessibilityLabel="Auto-Set Lineup"
        >
          <Text style={styles.autoLineupBtnText}>Auto-Set Lineup</Text>
        </TouchableOpacity>
      )}
      {onUpdateMinutes && userStarterIds.length > 0 && (
        <View style={styles.bulkMinRow}>
          <Text style={styles.bulkMinLabel}>ALL STARTERS</Text>
          <TouchableOpacity
            style={[styles.bulkMinBtn, !canRemoveStarterMinutes && styles.btnDisabled]}
            disabled={!canRemoveStarterMinutes}
            onPress={() => adjustStarterMinutes(-2)}
            accessibilityRole="button"
            accessibilityLabel="Remove 2 minutes from every starter"
            accessibilityState={{ disabled: !canRemoveStarterMinutes }}
          >
            <Text style={styles.bulkMinBtnText}>−2 Starters</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.bulkMinBtn, !canAddStarterMinutes && styles.btnDisabled]}
            disabled={!canAddStarterMinutes}
            onPress={() => adjustStarterMinutes(2)}
            accessibilityRole="button"
            accessibilityLabel="Add 2 minutes to every starter"
            accessibilityState={{ disabled: !canAddStarterMinutes }}
          >
            <Text style={styles.bulkMinBtnText}>+2 Starters</Text>
          </TouchableOpacity>
        </View>
      )}
      <ScrollView style={styles.lineupScroll}>
        {userRosterSorted.map((p) => {
          const isStarter = userStarterIds.includes(p.id);
          const starterLocked = !isStarter && userStarterIds.length >= 5;
          const injured = (p.injury?.daysRemaining ?? 0) > 0;
          return (
            <View key={p.id} style={styles.lineupRow}>
              <TouchableOpacity
                style={[styles.lineupStar, starterLocked && { opacity: 0.35 }]}
                disabled={starterLocked}
                onPress={() => onToggleStarter?.(p.id)}
                accessibilityRole="button"
                accessibilityLabel={
                  isStarter
                    ? `Remove ${p.firstName} ${p.lastName} from starters`
                    : `Set ${p.firstName} ${p.lastName} as starter`
                }
                accessibilityState={{ selected: isStarter, disabled: starterLocked }}
              >
                <Icon
                  name={isStarter ? 'star-filled' : 'star'}
                  size={18}
                  color={isStarter ? theme.goldLight : theme.textMuted}
                />
              </TouchableOpacity>
              <View style={styles.lineupPlayerCol}>
                <Text style={styles.lineupName} numberOfLines={1}>
                  {p.firstName} {p.lastName}
                </Text>
                <Text style={styles.lineupMeta}>
                  {p.position} • OVR {p.ratings.overall}
                  {injured ? ' • OUT' : ''}
                </Text>
              </View>
              <View style={styles.lineupMinCol}>
                <View style={styles.lineupMinBtns}>
                  {[-5, -1, 1, 5].map((d) => {
                    const next = clampRotationMinutes(p.rotationMinutes + d);
                    const delta = next - p.rotationMinutes;
                    const blockedByBudget =
                      delta > 0 && totalRotationMinutes + delta > GAME_TEAM_MINUTES;
                    const disabled = delta === 0 || blockedByBudget;
                    return (
                      <TouchableOpacity
                        key={d}
                        style={[styles.lineupMinBtn, disabled && styles.btnDisabled]}
                        disabled={disabled}
                        onPress={() => onUpdateMinutes?.(p.id, next)}
                        accessibilityRole="button"
                        accessibilityLabel={
                          d > 0
                            ? `Increase ${p.firstName} ${p.lastName} minutes by ${d}`
                            : `Decrease ${p.firstName} ${p.lastName} minutes by ${-d}`
                        }
                        accessibilityState={{ disabled }}
                      >
                        <Text style={styles.lineupMinBtnText}>
                          {d > 0 ? `+${d}` : d}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.lineupMinValue}>{p.rotationMinutes}′</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>
      <Text style={styles.lineupHint}>
        Tap the star to set starters (max 5). Minutes are per-game rotation targets (0–42).
        Injured players stay listed — they return automatically.
      </Text>
    </ModalShell>
  );
}
