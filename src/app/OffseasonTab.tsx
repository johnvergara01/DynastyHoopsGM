/**
 * Offseason tab host: wires the OffseasonScreen callbacks to the engine
 * (re-sign, team options, draft, free agency, start season, auto-pilot).
 */
import React from 'react';
import { Alert } from 'react-native';
import { draftProspect, simulateDraftStep } from '../engine/draft';
import { resolvePendingCpuTrades } from '../engine/pendingTrades';
import { startDraftClock, submitLiveDraftPick, toggleDraftWatchlist } from '../engine/liveDraft';
import { fetchServerTime } from '../storage/cloudSync';
import { leagueSyncsToCloud } from '../storage/supabaseClient';
import { simulateFreeAgencyDay } from '../engine/freeAgency';
import {
  advanceToDraftSteps,
  advanceToFreeAgency,
  advanceToLotterySteps,
  autoCompleteOffseasonSteps,
  declineTeamOption,
  exerciseTeamOption,
  getUserExpiringPlayers,
  releaseExpiringPlayer,
  resignAllExpiring,
  resignPlayer,
  runDraftDayCpuTrades,
  runOffseasonCpuActivity,
  startNextSeasonSteps,
} from '../engine/offseason';
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot } from '../engine/types';
import { observeProspect } from '../engine/prospectScouting';
import { OffseasonScreen } from '../screens/OffseasonScreen';

type OffseasonScreenProps = React.ComponentProps<typeof OffseasonScreen>;

interface OffseasonTabProps {
  snapshot: LeagueSnapshot;
  simulating: boolean;
  /** False in shared leagues for non-commissioner GMs: no manual time advance. */
  canAdvanceTime: boolean;
  runWithBusy: (label: string, work: () => void | Promise<void>) => Promise<void>;
  setBusyLabel: (label: string | null) => void;
  persist: (
    next: LeagueSnapshot,
    nextBoxes?: Record<string, GameSimulationResult>
  ) => Promise<void>;
  onOfferFreeAgent: OffseasonScreenProps['onOfferFreeAgent'];
  onWithdrawOffer: OffseasonScreenProps['onWithdrawOffer'];
  onSignTwoWay: OffseasonScreenProps['onSignTwoWay'];
  onOpenSettings: () => void;
  /** Opens the Trade tab so trades can be made during the draft. */
  onOpenTrade?: () => void;
  /** Offers one-step undo for a completed action. */
  offerUndo?: (prev: LeagueSnapshot, label: string) => void;
  /** Server clock offset in ms (shared draft countdown). */
  serverOffsetMs?: number;
}

export function OffseasonTab({
  snapshot,
  simulating,
  canAdvanceTime,
  runWithBusy,
  setBusyLabel,
  persist,
  onOfferFreeAgent,
  onWithdrawOffer,
  onSignTwoWay,
  onOpenSettings,
  onOpenTrade,
  offerUndo,
  serverOffsetMs,
}: OffseasonTabProps) {
  // Single-player leagues (`multiplayer === false`) use the local draft flow.
  const cloudLeague = leagueSyncsToCloud(snapshot);
  return (
    <OffseasonScreen
      snapshot={snapshot}
      liveDraft={cloudLeague}
      clockManaged={Boolean(snapshot.league.serverManagedClock)}
      canAdvanceTime={canAdvanceTime}
      serverOffsetMs={serverOffsetMs}
      onToggleDraftWatchlist={(id) => { void persist(toggleDraftWatchlist(snapshot, id)); }}
      onScout={(id) => { const next = observeProspect(snapshot, id); if (next !== snapshot) void persist(next); }}
      isBusy={simulating}
      onResign={(playerId, years, salary, noTrade) => {
        const res = resignPlayer(snapshot, playerId, years, salary, noTrade);
        if (res.ok && res.data) {
          persist(res.data);
          return true;
        }
        if (res.error) Alert.alert('Re-sign', res.error);
        return false;
      }}
      onResignAll={() => {
        const res = resignAllExpiring(snapshot);
        if (res.ok && res.data) {
          const count =
            getUserExpiringPlayers(snapshot).length -
            getUserExpiringPlayers(res.data).length;
          offerUndo?.(
            snapshot,
            count === 1 ? 'Re-signed 1 player' : `Re-signed ${count} players`
          );
          void persist(res.data);
          return true;
        }
        if (res.error) Alert.alert('Re-sign', res.error);
        return false;
      }}
      onLetGo={(playerId) => {
        const res = releaseExpiringPlayer(snapshot, playerId);
        if (res.ok && res.data) persist(res.data);
        else if (res.error) Alert.alert('Offseason', res.error);
      }}
      onExerciseTeamOption={(playerId) => {
        const res = exerciseTeamOption(snapshot, playerId);
        if (res.ok && res.data) persist(res.data);
        else if (res.error) Alert.alert('Team option', res.error);
      }}
      onDeclineTeamOption={(playerId) => {
        const res = declineTeamOption(snapshot, playerId);
        if (res.ok && res.data) persist(res.data);
        else if (res.error) Alert.alert('Team option', res.error);
      }}
      onAdvanceToLottery={() => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        void runWithBusy('Running the draft lottery...', async () => {
          const gen = advanceToLotterySteps(snapshot);
          let current: LeagueSnapshot | undefined;
          for (;;) {
            const next = gen.next();
            if (next.done) {
              if (next.value.ok && next.value.data) current = next.value.data;
              else if (next.value.error) Alert.alert('Offseason', next.value.error);
              break;
            }
            setBusyLabel(next.value.label);
            await new Promise((r) => setTimeout(r, 0));
          }
          if (current) {
            current = runOffseasonCpuActivity(current);
            await persist(current);
          }
        });
      }}
      onAdvanceToDraft={() => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        void runWithBusy('Opening the draft...', async () => {
          const pending = resolvePendingCpuTrades(snapshot);
          const start: LeagueSnapshot = pending.news.length > 0
            ? {
                ...pending.snapshot,
                news: [...pending.news, ...(pending.snapshot.news ?? [])].slice(0, 100),
              }
            : pending.snapshot;
          const gen = advanceToDraftSteps(start);
          let current: LeagueSnapshot | undefined;
          for (;;) {
            const next = gen.next();
            if (next.done) {
              if (next.value.ok && next.value.data) current = next.value.data;
              else if (next.value.error) Alert.alert('Offseason', next.value.error);
              break;
            }
            setBusyLabel(next.value.label);
            await new Promise((r) => setTimeout(r, 0));
          }
          if (current) {
            current = runDraftDayCpuTrades(current);
            if (cloudLeague) {
              const time = await fetchServerTime();
              current = startDraftClock(current, time.ms);
            }
            await persist(current);
          }
        });
      }}
      onDraftPlayer={(prospectId) => {
        if (cloudLeague) {
          return (async () => {
            const time = await fetchServerTime();
            const ready = startDraftClock(snapshot, time.ms);
            const res = submitLiveDraftPick(ready, prospectId, time.ms);
            if (res.ok && res.data) {
              await persist(res.data);
              return true;
            }
            if (res.error) Alert.alert('Draft', res.error);
            return false;
          })();
        }
        const res = draftProspect(snapshot, prospectId);
        if (res.ok && res.data) {
          const prospect =
            snapshot.players.find((p) => p.id === prospectId) ??
            snapshot.offseason?.prospects.find((p) => p.id === prospectId);
          const label = prospect
            ? `Drafted ${prospect.firstName} ${prospect.lastName}`
            : 'Drafted prospect';
          offerUndo?.(snapshot, label);
          persist(res.data);
          return true;
        }
        if (res.error) Alert.alert('Draft', res.error);
        return false;
      }}
      onSimDraft={(mode) => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        if (cloudLeague) return;
        void runWithBusy('Running the draft...', async () => {
          let current = snapshot;
          let picks = 0;
          for (;;) {
            const step = simulateDraftStep(current, mode === 'to-user');
            if (!step.progress) break;
            current = step.snapshot;
            picks++;
            if (picks % 5 === 0) {
              setBusyLabel(`Running the draft... pick ${picks}`);
              await new Promise((r) => setTimeout(r, 0));
            }
          }
          await persist(current);
        });
      }}
      onAdvanceToFreeAgency={() => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        if (cloudLeague && snapshot.offseason?.draftOrder.some((p) => !p.playerId)) return;
        const res = advanceToFreeAgency(snapshot);
        if (res.ok && res.data) persist(runOffseasonCpuActivity(res.data));
        else if (res.error) Alert.alert('Draft', res.error);
      }}
      onSimFreeAgency={(days) => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        void runWithBusy('Simulating free agency...', async () => {
          let current = snapshot;
          for (let i = 0; i < days; i++) {
            const off = current.offseason;
            if (!off || off.phase !== 'freeAgency' || off.freeAgencyDay >= off.freeAgencyDays) break;
            setBusyLabel(
              `Simulating free agency — day ${off.freeAgencyDay + 1} of ${off.freeAgencyDays}...`
            );
            await new Promise((r) => setTimeout(r, 0));
            current = simulateFreeAgencyDay(current);
          }
          if (current.offseason?.phase === 'freeAgency') {
            current = runOffseasonCpuActivity(current, { offerChance: 0.2 });
          }
          await persist(current);
        });
      }}
      onOfferFreeAgent={onOfferFreeAgent}
      onWithdrawOffer={onWithdrawOffer}
      onSignTwoWay={onSignTwoWay}
      onOpenSettings={onOpenSettings}
      onOpenTrade={onOpenTrade}
      onStartSeason={() => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        void runWithBusy('Starting the new season...', async () => {
          const gen = startNextSeasonSteps(snapshot);
          for (;;) {
            const next = gen.next();
            if (next.done) {
              if (next.value.ok && next.value.data) await persist(next.value.data);
              else if (next.value.error) Alert.alert('Cannot Start Season', next.value.error);
              break;
            }
            setBusyLabel(next.value.label);
            await new Promise((r) => setTimeout(r, 0));
          }
        });
      }}
      onAutoOffseason={() => {
        if (snapshot.league.serverManagedClock || !canAdvanceTime) return;
        void runWithBusy('Running the full offseason...', async () => {
          const gen = autoCompleteOffseasonSteps(snapshot);
          let current = snapshot;
          for (;;) {
            const next = gen.next();
            if (next.done) {
              current = next.value;
              break;
            }
            setBusyLabel(next.value.label);
            await new Promise((r) => setTimeout(r, 30));
          }
          await persist(current);
        });
      }}
    />
  );
}
