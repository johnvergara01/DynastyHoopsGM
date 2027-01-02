/**
 * Offseason draft phase: on-the-clock card, draft order, prospect board, mock
 * draft and the pick-in reveal modal. Split from OffseasonScreen.tsx.
 */
import React, { useMemo } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { DisplayText, Text } from '../../components/AppText';
import { Button, Chip, FlipReveal, Icon, ModalShell, SoftGlow } from '../../components/ui';
import { hapticSelection, hapticSuccess } from '../../app/haptics';
import { PlayerPortrait } from '../../components/PlayerPortrait';
import { TeamLogo } from '../../components/TeamLogo';
import { getPlayerArchetype } from '../../engine/archetype';
import { scoutedRatings } from '../../engine/prospectScouting';
import { prospectCeilingRange } from '../../engine/scouting';
import { OFFSEASON_MAX_ROSTER_SIZE } from '../../engine/gmActions';
import type { DraftPick, OffseasonState, Player, Team } from '../../engine/types';
import type { MockDraftPick } from '../../engine/mockDraft';
import { ratingValueColor } from '../../utils/grades';
import { useTheme } from '../../theme';
import { fmtHeight } from './offseasonModel';
import { EmptyRow, PickTimer, confirmAction } from './offseasonParts';
import { makeStyles } from './offseasonStyles';

interface DraftPhaseProps {
  off: OffseasonState;
  nextYear: number;
  teamMap: Map<string, Team>;
  userTeamId: string;
  clock: DraftPick | null;
  userOnClock: boolean;
  userPick: DraftPick | undefined;
  picksMade: number;
  secondsLeft: number | null;
  liveDraft: boolean;
  isBusy: boolean;
  timeAdvanceLocked: boolean;
  draftView: 'prospects' | 'board' | 'mock';
  setDraftView: React.Dispatch<React.SetStateAction<'prospects' | 'board' | 'mock'>>;
  draftProspects: Player[];
  selectedProspectId: string | null;
  setSelectedProspectId: React.Dispatch<React.SetStateAction<string | null>>;
  setQuickView: React.Dispatch<React.SetStateAction<{ p: Player; label: string } | null>>;
  mockDraft: MockDraftPick[];
  playerById: (id: string | null) => Player | undefined;
  scoutConf: (id: string) => number;
  draftWatchlist: string[];
  onToggleDraftWatchlist?: (id: string) => void;
  bestProspect: Player | undefined;
  standardCount: number;
  onOpenTrade?: () => void;
  onSimDraft: (mode: 'to-user' | 'all') => void;
  onDraftPlayer: (playerId: string) => void | boolean | Promise<boolean>;
  setDraftReveal: React.Dispatch<
    React.SetStateAction<{ player: Player; pickNumber: number } | null>
  >;
  onAdvanceToFreeAgency: () => void;
}

export function DraftPhase({
  off,
  nextYear,
  teamMap,
  userTeamId,
  clock,
  userOnClock,
  userPick,
  picksMade,
  secondsLeft,
  liveDraft,
  isBusy,
  timeAdvanceLocked,
  draftView,
  setDraftView,
  draftProspects,
  selectedProspectId,
  setSelectedProspectId,
  setQuickView,
  mockDraft,
  playerById,
  scoutConf,
  draftWatchlist,
  onToggleDraftWatchlist,
  bestProspect,
  standardCount,
  onOpenTrade,
  onSimDraft,
  onDraftPlayer,
  setDraftReveal,
  onAdvanceToFreeAgency,
}: DraftPhaseProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
    const selected = draftProspects.find((p) => p.id === selectedProspectId);
    const clockTeam = clock ? teamMap.get(clock.teamId) : undefined;
  const makeDraftPick = (prospect: Player) => {
    const pickNumber = clock?.pick ?? userPick?.pick ?? off.draftOrder.length;
    setSelectedProspectId(null);
    // Live-draft picks confirm asynchronously: only reveal the pick-in card
    // once the pick is actually accepted, so a rejected pick doesn't look made.
    const result = onDraftPlayer(prospect.id);
    const reveal = () => setDraftReveal({ player: prospect, pickNumber });
    if (result && typeof (result as Promise<boolean>).then === 'function') {
      void (result as Promise<boolean>).then((ok) => {
        if (ok) reveal();
      });
    } else if (result !== false) {
      reveal();
    }
  };

    return (
      <>
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>{nextYear} DRAFT</Text>
            {onOpenTrade && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.helpBtn}
                accessibilityRole="button"
                accessibilityLabel="Trade players and remaining draft picks"
                onPress={() => {
                  hapticSelection();
                  if (liveDraft && userOnClock) {
                    confirmAction(
                      'Pick timer running',
                      'The pick timer keeps running in the Trade tab. If it expires, the CPU picks for you.',
                      () => onOpenTrade?.(),
                      'Open Trade'
                    );
                    return;
                  }
                  onOpenTrade?.();
                }}
              >
                <Text style={styles.linkText}>Trade</Text>
                <Icon name="chevron-right" size={13} color={theme.accentText} />
              </TouchableOpacity>
            )}
          </View>
          {clock && (
            <Text style={styles.mutedText}>
              You can trade players and any pick that has not been used yet during the draft.
            </Text>
          )}
          {clock ? (
            <View style={[styles.clockBox, userOnClock && styles.clockBoxUser]}>
              {clockTeam && <TeamLogo logo={clockTeam.logo} size={30} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.clockTitle}>
                  Pick #{clock.pick} • {clockTeam?.city} {clockTeam?.name}
                </Text>
                <Text style={styles.mutedText}>
                  {userOnClock
                    ? 'You are on the clock!'
                    : userPick && !userPick.playerId
                      ? `Your pick is #${userPick.pick}`
                      : liveDraft ? 'Waiting for the next pick' : 'Waiting on the CPU'}
                </Text>
                {secondsLeft !== null && Number.isFinite(secondsLeft) && (
                  <PickTimer
                    secondsLeft={secondsLeft}
                    style={styles.clockTimer}
                    urgentStyle={styles.clockTimerUrgent}
                  />
                )}
              </View>
              <Text style={styles.clockCount}>
                {picksMade}/{off.draftOrder.length}
              </Text>
            </View>
          ) : (
            <Text style={styles.mutedText}>The draft is complete. Continue to free agency.</Text>
          )}
          {off.lottery.length > 0 && picksMade === 0 && (
            <Text style={styles.mutedText}>
              Lottery: {off.lottery
                .map(
                  (l) =>
                    `${teamMap.get(l.teamId)?.abbreviation} #${l.pick}${l.seedBefore !== l.pick ? ` (from #${l.seedBefore})` : ''}`
                )
                .join(' • ')}
            </Text>
          )}

          {liveDraft && userOnClock && bestProspect && (
            <View style={styles.btnRow}>
              <Button
                label="Auto-Pick Me"
                variant="secondary"
                style={styles.btnFlex}
                disabled={isBusy}
                onPress={() => {
                  const preferred = draftWatchlist
                    .map((id) => off.prospects.find((p) => p.id === id))
                    .find((p) => p !== undefined);
                  hapticSuccess();
                  makeDraftPick(preferred ?? bestProspect);
                }}
              />
              <Button
                label={`Draft ${bestProspect.firstName} ${bestProspect.lastName}`}
                variant="secondary"
                style={styles.btnFlex}
                disabled={isBusy}
                onPress={() => {
                  hapticSuccess();
                  makeDraftPick(bestProspect);
                }}
                accessibilityLabel={`Draft best available prospect ${bestProspect.firstName} ${bestProspect.lastName}`}
              />
            </View>
          )}
          {!liveDraft && <View style={styles.btnRow}>
                                  <Button
                        label="Sim to My Pick"
                        variant="secondary"
                        style={styles.btnFlex}
                        disabled={isBusy || !clock || userOnClock}
                        onPress={() => {
                          hapticSelection();
                          onSimDraft('to-user');
                        }}
                      />
            <Button
              label="Auto-Pick Me"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || !userOnClock || !bestProspect}
                                      onPress={() => {
                          if (bestProspect) {
                            hapticSuccess();
                            makeDraftPick(bestProspect);
                          }
                        }}
            />
            <Button
              label="Sim Draft"
              variant="secondary"
              style={styles.btnFlex}
              disabled={isBusy || !clock}
              onPress={() => {
              hapticSelection();
              onSimDraft('all');
            }}
            />
          </View>}
        </View>

        <View style={styles.chipRow}>
          <Chip label="Prospects" active={draftView === 'prospects'} onPress={() => { hapticSelection(); setDraftView('prospects'); }} />
          <Chip label="Draft Board" active={draftView === 'board'} onPress={() => { hapticSelection(); setDraftView('board'); }} />
          <Chip label="Mock" active={draftView === 'mock'} onPress={() => { hapticSelection(); setDraftView('mock'); }} />
        </View>

        {draftView === 'prospects' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>BEST AVAILABLE ({draftProspects.length})</Text>
            {draftProspects.length === 0 && <EmptyRow icon="info" text="No prospects left." />}
            {draftProspects.map((p, i) => {
              const isSel = p.id === selectedProspectId;
              return (
                <TouchableOpacity activeOpacity={0.7}
                  key={p.id}
                  style={[styles.playerRow, isSel && styles.selectedRow]}
                  onPress={() => {
                    hapticSelection();
                    setSelectedProspectId(isSel ? null : p.id);
                  }}
                  onLongPress={() => {
                    hapticSelection();
                    setQuickView({ p, label: 'Draft Prospect' });
                  }}
                >
                  <Text style={styles.rank}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pName} numberOfLines={1}>
                      {p.firstName} {p.lastName}
                    </Text>
                    <Text style={styles.pMeta}>
                      {p.position} • age {p.age} • {fmtHeight(p.heightInches)}
                    </Text>
                  </View>
                  <Text style={styles.ovrPot}>
                    <Text style={{ color: ratingValueColor(scoutedRatings(p, scoutConf(p.id)).overall) }}>{scoutedRatings(p, scoutConf(p.id)).overall}</Text>
                    <Text style={styles.potText}> / </Text>
                    <Text style={{ color: ratingValueColor(p.ratings.potential) }}>{prospectCeilingRange(p, scoutConf(p.id))}</Text>
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : draftView === 'board' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>DRAFT BOARD</Text>
            {off.draftOrder.map((slot) => {
              const t = teamMap.get(slot.teamId);
              const pl = playerById(slot.playerId);
              const isUser = slot.teamId === userTeamId;
              return (
                <View key={slot.pick} style={[styles.boardRow, isUser && styles.userRow]}>
                  <Text style={styles.rank}>{slot.pick}</Text>
                  {t && <TeamLogo logo={t.logo} size={20} />}
                  <Text style={styles.boardTeam}>{t?.abbreviation}</Text>
                  <Text style={styles.boardPlayer} numberOfLines={1}>
                    {pl ? `${pl.firstName} ${pl.lastName}` : clock?.pick === slot.pick ? 'On the clock...' : '—'}
                  </Text>
                  {pl && (
                    <Text style={styles.boardMeta}>
                      {pl.position} {pl.ratings.overall}/{pl.ratings.potential}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>MOCK DRAFT</Text>
            {mockDraft.length === 0 ? (
              <EmptyRow icon="info" text={clock ? 'No prospects left to project.' : 'The draft is complete.'} />
            ) : (
              mockDraft.map((p) => {
                const t = teamMap.get(p.teamId);
                const isUser = p.teamId === userTeamId;
                return (
                  <View key={p.pick} style={[styles.boardRow, isUser && styles.userRow]}>
                    <Text style={styles.rank}>{p.pick}</Text>
                    {t && <TeamLogo logo={t.logo} size={20} />}
                    <Text style={styles.boardTeam}>{t?.abbreviation ?? '???'}</Text>
                    <Text style={styles.boardPlayer} numberOfLines={1}>
                      {p.prospectName}
                    </Text>
                    {p.fillsNeed && <Text style={styles.needTag}>NEED</Text>}
                    <Text style={styles.boardMeta}>
                      {p.position} ~{p.overall}/~{p.potential}
                    </Text>
                  </View>
                );
              })
            )}
            <Text style={styles.mutedText}>
              Estimates reflect your scouting confidence. Projected best available, leaning toward each team&apos;s top position need.
            </Text>
          </View>
        )}

        {draftView === 'prospects' && (
          <>
          {liveDraft && selected && onToggleDraftWatchlist && (
            <Button
              label={draftWatchlist.includes(selected.id)
                ? `Remove from draft watchlist (#${draftWatchlist.indexOf(selected.id) + 1})`
                : 'Add to draft watchlist'}
              variant="secondary"
              disabled={isBusy}
              onPress={() => onToggleDraftWatchlist(selected.id)}
            />
          )}
          <Button
            label={
              selected
                ? `Draft ${selected.firstName} ${selected.lastName}`
                : userOnClock
                  ? 'Select a prospect to draft'
                  : 'Waiting for your pick'
            }
            disabled={isBusy || !selected || !userOnClock}
            onPress={() => {
              if (!selected) return;
              hapticSelection();
              if (standardCount >= OFFSEASON_MAX_ROSTER_SIZE) {
                confirmAction(
                  'Roster is full',
                  `You already have ${standardCount} players. You'll need to waive someone before the season starts. Draft ${selected.firstName} ${selected.lastName} anyway?`,
                  () => {
                    hapticSuccess();
                    makeDraftPick(selected);
                  },
                  'Draft'
                );
              } else {
                hapticSuccess();
                makeDraftPick(selected);
              }
            }}
          />
          </>
        )}

        {(!liveDraft || !clock) && !timeAdvanceLocked && <Button
          label="Continue to Free Agency"
          variant="secondary"
          disabled={isBusy}
          onPress={() => {
            hapticSelection();
            const go = () => {
              hapticSuccess();
              onAdvanceToFreeAgency();
            };
            if (clock) {
              confirmAction(
                'Draft not finished',
                'Remaining picks (including yours, if you have not picked yet) will be made automatically.',
                go,
                'Auto-draft & Continue'
              );
            } else {
              go();
            }
          }}
        />}
      </>
    );
}

interface DraftRevealModalProps {
  draftReveal: { player: Player; pickNumber: number } | null;
  setDraftReveal: React.Dispatch<
    React.SetStateAction<{ player: Player; pickNumber: number } | null>
  >;
  nextYear: number;
  userTeam: Team;
  scoutConf: (id: string) => number;
}

/** Pick-in reveal sheet shown after the user makes a draft pick. */
export function DraftRevealModal({
  draftReveal,
  setDraftReveal,
  nextYear,
  userTeam,
  scoutConf,
}: DraftRevealModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const draftRevealConfidence = draftReveal
    ? scoutConf(draftReveal.player.id)
    : 0.4;
  const draftRevealEstimate = draftReveal
    ? scoutedRatings(draftReveal.player, draftRevealConfidence)
    : undefined;
  return (
      <ModalShell
        visible={draftReveal !== null}
        title={draftReveal ? `${nextYear} Draft Pick` : 'Draft Pick'}
        onClose={() => setDraftReveal(null)}
        closeLabel="Close draft pick reveal"
        maxHeight="85%"
      >
        {draftReveal && draftRevealEstimate && (
          <ScrollView style={styles.modalScroll}>
            <FlipReveal key={`draft-${draftReveal.pickNumber}-${draftReveal.player.id}`}>
            {draftReveal.pickNumber === 1 && (
              <SoftGlow
                color={theme.goldLight}
                size={220}
                opacity={0.5}
                style={styles.draftPickGlow}
              />
            )}
            <View
              style={styles.revealHero}
              accessible
              accessibilityLabel={`Pick ${draftReveal.pickNumber} is in. ${userTeam.city} ${
                userTeam.name
              } select ${draftReveal.player.firstName} ${draftReveal.player.lastName}, ${
                draftReveal.player.position
              }. Scouting overall ${draftRevealEstimate.overall}, ceiling ${prospectCeilingRange(
                draftReveal.player,
                draftRevealConfidence
              )}.`}
            >
              <Text style={styles.revealKicker}>PICK #{draftReveal.pickNumber} IS IN</Text>
              <View style={styles.revealTeamRow}>
                <TeamLogo logo={userTeam.logo} size={28} />
                <Text style={styles.revealTeam}>
                  {userTeam.city} {userTeam.name}
                </Text>
              </View>
              <View style={styles.revealPortrait}>
                <PlayerPortrait player={draftReveal.player} team={userTeam} size={78} />
              </View>
              <DisplayText style={styles.revealName}>
                {draftReveal.player.firstName} {draftReveal.player.lastName}
              </DisplayText>
              <Text style={styles.revealMeta}>
                {draftReveal.player.position}
                {draftReveal.player.secondaryPosition
                  ? `/${draftReveal.player.secondaryPosition}`
                  : ''}{' '}
                • age {draftReveal.player.age} • {fmtHeight(draftReveal.player.heightInches)} •{' '}
                {getPlayerArchetype(draftReveal.player)}
              </Text>
              <Text style={styles.revealLine}>
                Scouting OVR{' '}
                <Text
                  style={{
                    color: ratingValueColor(draftRevealEstimate.overall),
                    fontWeight: '800',
                  }}
                >
                  {draftRevealEstimate.overall}
                </Text>{' '}
                • Ceiling {prospectCeilingRange(draftReveal.player, draftRevealConfidence)}
              </Text>
            </View>
            </FlipReveal>
            <View style={styles.revealBtnCol}>
              <Button
                label="Continue"
                onPress={() => {
                  hapticSelection();
                  setDraftReveal(null);
                }}
              />
            </View>
          </ScrollView>
        )}
      </ModalShell>
  );
}
