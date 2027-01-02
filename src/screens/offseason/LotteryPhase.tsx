/**
 * Offseason lottery phase: lottery results, the full draft order and the
 * pick-by-pick lottery reveal modal. Split from OffseasonScreen.tsx.
 */
import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from '../../components/AppText';
import { Button, FlipReveal, Icon, ModalShell } from '../../components/ui';
import { hapticSelection } from '../../app/haptics';
import { TeamLogo } from '../../components/TeamLogo';
import type { DraftPick, OffseasonState, Team } from '../../engine/types';
import { useTheme } from '../../theme';
import { type LotteryRevealState } from './offseasonModel';
import { makeStyles } from './offseasonStyles';

interface LotteryPhaseProps {
  off: OffseasonState;
  nextYear: number;
  teamMap: Map<string, Team>;
  userTeamId: string;
  timeAdvanceLocked: boolean;
  isBusy: boolean;
  onAdvanceToDraft: () => void;
  setLotteryReveal: React.Dispatch<React.SetStateAction<LotteryRevealState | null>>;
}

export function LotteryPhase({
  off,
  nextYear,
  teamMap,
  userTeamId,
  timeAdvanceLocked,
  isBusy,
  onAdvanceToDraft,
  setLotteryReveal,
}: LotteryPhaseProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
    const renderSlot = (slot: DraftPick) => {
      const t = teamMap.get(slot.teamId);
      const orig =
        slot.originalTeamId && slot.originalTeamId !== slot.teamId
          ? teamMap.get(slot.originalTeamId)
          : undefined;
      const isUser = slot.teamId === userTeamId;
      return (
        <View key={slot.pick} style={[styles.boardRow, isUser && styles.userRow]}>
          <Text style={styles.rank}>{slot.pick}</Text>
          {t && <TeamLogo logo={t.logo} size={20} />}
          <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
          <Text style={styles.boardPlayer} numberOfLines={1}>
            {t ? `${t.city} ${t.name}` : 'Unknown team'}
          </Text>
          {orig && <Text style={styles.boardMeta}>via {orig.abbreviation}</Text>}
        </View>
      );
    };
    const round1 = off.draftOrder.filter((slot) => slot.round === 1);
    const round2 = off.draftOrder.filter((slot) => slot.round === 2);
    return (
      <>
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{nextYear} DRAFT LOTTERY</Text>
            {off.lottery.length > 0 && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.helpBtn}
                accessibilityRole="button"
                accessibilityLabel="Reveal draft lottery picks"
                onPress={() => {
                  hapticSelection();
                  setLotteryReveal({
                    order: [...off.lottery].sort((a, b) => b.pick - a.pick),
                    revealed: 1,
                  });
                }}
              >
                <Text style={styles.linkText}>Reveal picks</Text>
                <Icon name="chevron-right" size={13} color={theme.accentText} />
              </TouchableOpacity>
            )}
          </View>
          {off.lottery.length > 0 ? (
            off.lottery.map((l) => {
              const t = teamMap.get(l.teamId);
              const moved = l.seedBefore !== l.pick;
              return (
                <View
                  key={`${l.teamId}-${l.pick}`}
                  style={[styles.boardRow, l.teamId === userTeamId && styles.userRow]}
                >
                  <Text style={styles.rank}>#{l.pick}</Text>
                  {t && <TeamLogo logo={t.logo} size={20} />}
                  <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
                  <Text style={styles.boardPlayer} numberOfLines={1}>
                    {t ? `${t.city} ${t.name}` : 'Unknown team'}
                  </Text>
                  <Text style={styles.boardMeta}>
                    {moved ? `▲ from #${l.seedBefore}` : `seed #${l.seedBefore}`}
                  </Text>
                </View>
              );
            })
          ) : (
            <Text style={styles.mutedText}>
              No lottery teams this year; the order follows the standings.
            </Text>
          )}
          <Text style={styles.mutedText}>
            The {nextYear} draft order is set. Trades are open during the offseason, and
            remaining picks can still change hands on draft day until they are used.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>DRAFT ORDER • ROUND 1</Text>
          {round1.map(renderSlot)}
          {round2.length > 0 && (
            <>
              <Text style={[styles.cardTitle, styles.roundTitle]}>
                DRAFT ORDER • ROUND 2
              </Text>
              {round2.map(renderSlot)}
            </>
          )}
        </View>

        {!timeAdvanceLocked && <Button
          label="Continue to the Draft"
          disabled={isBusy}
          onPress={() => {
            hapticSelection();
            onAdvanceToDraft();
          }}
        />}
      </>
    );
}

interface LotteryRevealModalProps {
  lotteryReveal: LotteryRevealState | null;
  setLotteryReveal: React.Dispatch<React.SetStateAction<LotteryRevealState | null>>;
  nextYear: number;
  teamMap: Map<string, Team>;
  userTeamId: string;
}

/** Step-by-step lottery reveal sheet. */
export function LotteryRevealModal({
  lotteryReveal,
  setLotteryReveal,
  nextYear,
  teamMap,
  userTeamId,
}: LotteryRevealModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const lotteryCurrent = lotteryReveal
    ? lotteryReveal.order[Math.min(lotteryReveal.revealed, lotteryReveal.order.length) - 1]
    : undefined;
  return (
      <ModalShell
        visible={lotteryReveal !== null}
        title={lotteryReveal ? `${nextYear} Draft Lottery` : 'Draft Lottery'}
        onClose={() => setLotteryReveal(null)}
        closeLabel="Close lottery reveal"
        maxHeight="85%"
      >
        {lotteryReveal && lotteryCurrent && (() => {
          const total = lotteryReveal.order.length;
          const revealed = Math.min(lotteryReveal.revealed, total);
          const done = revealed >= total;
          const t = teamMap.get(lotteryCurrent.teamId);
          const move = lotteryCurrent.seedBefore - lotteryCurrent.pick;
          const movement =
            move > 0
              ? `Moved up ${move} spot${move === 1 ? '' : 's'} (was #${lotteryCurrent.seedBefore})`
              : move < 0
                ? `Slid ${-move} spot${-move === 1 ? '' : 's'} (was #${lotteryCurrent.seedBefore})`
                : `Stayed at #${lotteryCurrent.pick}`;
          const shownRows = lotteryReveal.order.slice(0, revealed);
          return (
            <ScrollView style={styles.modalScroll}>
              <FlipReveal key={`lottery-${revealed}-${lotteryCurrent.teamId}`}>
              <View
                style={styles.revealHero}
                accessible
                accessibilityLiveRegion="polite"
                accessibilityLabel={`Lottery pick ${revealed} of ${total}: pick ${lotteryCurrent.pick}, ${
                  t ? `${t.city} ${t.name}` : 'unknown team'
                }. ${movement}`}
              >
                <Text style={styles.revealKicker}>
                  {done
                    ? `LOTTERY COMPLETE • ${revealed} OF ${total}`
                    : `PICK ${revealed} OF ${total}`}
                </Text>
                <DisplayText style={styles.revealPick}>#{lotteryCurrent.pick}</DisplayText>
                <View style={styles.revealTeamRow}>
                  {t && <TeamLogo logo={t.logo} size={30} />}
                  <Text style={styles.revealTeam}>
                    {t ? `${t.city} ${t.name}` : 'Unknown team'}
                  </Text>
                </View>
                <Text style={styles.revealMove}>{movement}</Text>
              </View>
              </FlipReveal>

              {!done ? (
                <View style={styles.revealBtnCol}>
                  <Button
                    label="Reveal Next Pick"
                    onPress={() => {
                      hapticSelection();
                      setLotteryReveal({ ...lotteryReveal, revealed: revealed + 1 });
                    }}
                  />
                  <Button
                    label="Show All"
                    variant="secondary"
                    onPress={() => {
                      hapticSelection();
                      setLotteryReveal({ ...lotteryReveal, revealed: total });
                    }}
                  />
                </View>
              ) : (
                <>
                  <View style={styles.card}>
                    {shownRows.map((l) => {
                      const rowTeam = teamMap.get(l.teamId);
                      const moved = l.seedBefore !== l.pick;
                      const up = l.seedBefore > l.pick;
                      return (
                        <View
                          key={`${l.teamId}-${l.pick}`}
                          style={[styles.boardRow, l.teamId === userTeamId && styles.userRow]}
                        >
                          <Text style={styles.rank}>#{l.pick}</Text>
                          {rowTeam && <TeamLogo logo={rowTeam.logo} size={20} />}
                          <Text style={styles.boardTeam}>{rowTeam?.abbreviation ?? '???'}</Text>
                          <Text style={styles.boardPlayer} numberOfLines={1}>
                            {rowTeam ? `${rowTeam.city} ${rowTeam.name}` : 'Unknown team'}
                          </Text>
                          <Text style={styles.boardMeta}>
                            {moved
                              ? `${up ? '▲' : '▼'} from #${l.seedBefore}`
                              : `seed #${l.seedBefore}`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                  <View style={styles.revealBtnCol}>
                    <Button
                      label="Done"
                      onPress={() => {
                        hapticSelection();
                        setLotteryReveal(null);
                      }}
                    />
                  </View>
                </>
              )}
            </ScrollView>
          );
        })()}
      </ModalShell>
  );
}
