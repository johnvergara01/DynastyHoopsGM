/**
 * Simulation handlers (regular-season days and playoff modes). Each loop
 * yields to the UI thread between game days so long sims stay responsive.
 */
import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { simulateLeagueDay } from '../engine/leagueDay';
import { getSeasonPhase, type PlayoffSimMode } from '../engine/playoffs';
import { simStopReason, type SimStopReason } from '../engine/simStop';
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot } from '../engine/types';
import { hapticSuccess } from './haptics';

export interface SimHandlerDeps {
  snapshot: LeagueSnapshot | null;
  boxScores: Record<string, GameSimulationResult>;
  simulating: boolean;
  setSimulating: (busy: boolean) => void;
  setBusyLabel: Dispatch<SetStateAction<string | null>>;
  persist: (
    next: LeagueSnapshot,
    nextBoxes?: Record<string, GameSimulationResult>
  ) => Promise<void>;
  rememberBoxIds: (record: Record<string, GameSimulationResult>) => void;
  /** When true, multi-day sims stop on trade offers, deadline, playoffs or injuries. */
  stopOnEvents?: boolean;
  /** Called after a multi-day sim stopped early for an urgent event. */
  onSimStopped?: (reason: SimStopReason, simulatedDays: number) => void;
  /** Called after a sim that advanced at least one day/playoff step. */
  onSimComplete?: (before: LeagueSnapshot, after: LeagueSnapshot) => void;
  /** False hides manual sim controls (shared leagues: commissioner only). */
  canAdvanceTime?: boolean;
}

export function useSimHandlers({
  snapshot,
  boxScores,
  simulating,
  setSimulating,
  setBusyLabel,
  persist,
  rememberBoxIds,
  stopOnEvents = true,
  onSimStopped,
  onSimComplete,
  canAdvanceTime = true,
}: SimHandlerDeps) {
  const handleSimDays = useCallback(
    async (days: number) => {
      if (!snapshot || snapshot.league.serverManagedClock || !canAdvanceTime || snapshot.players.length === 0 || simulating) return;
      const startingSnapshot = snapshot;
      setSimulating(true);
      setBusyLabel(`Simulating ${days === 1 ? 'game day' : `${days} game days`}...`);
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
        let stopReason: SimStopReason | null = null;
        let simulatedDays = 0;
        for (let i = 0; i < days; i++) {
          const before = current;
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          simulatedDays += 1;
          Object.assign(mergedBoxes, step.results);
          if (days > 1 && stopOnEvents) {
            const reason = simStopReason(before, current);
            if (reason) {
              stopReason = reason;
              break;
            }
          }
          // Yield to the UI thread between game days so long sims stay responsive.
          if (i < days - 1) {
            setBusyLabel(`Simulating game day ${i + 2} of ${days}...`);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
        hapticSuccess();
        if (simulatedDays > 0) onSimComplete?.(startingSnapshot, current);
        if (stopReason) onSimStopped?.(stopReason, simulatedDays);
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [
      snapshot,
      boxScores,
      simulating,
      setSimulating,
      setBusyLabel,
      persist,
      rememberBoxIds,
      stopOnEvents,
      onSimStopped,
      onSimComplete,
      canAdvanceTime,
    ]
  );

  const handleSimPlayoffs = useCallback(
    async (mode: PlayoffSimMode) => {
      if (!snapshot || snapshot.league.serverManagedClock || !canAdvanceTime || snapshot.players.length === 0 || simulating) return;
      const startingSnapshot = snapshot;
      setSimulating(true);
      setBusyLabel('Simulating playoffs...');
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
        let simulatedAny = false;
        const startRound = current.playoffs?.round ?? 0;
        for (let i = 0; i < 400; i++) {
          const phase = getSeasonPhase(current);
          if (mode === 'round' && (phase !== 'playoffs' || current.playoffs?.round !== startRound)) break;
          if (mode === 'end' && phase === 'finished') break;
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          simulatedAny = true;
          Object.assign(mergedBoxes, step.results);
          if (mode === 'day' || getSeasonPhase(current) === 'finished') break;
          // Yield to the UI thread between playoff days so long sims stay responsive.
          setBusyLabel(`Simulating playoffs — day ${i + 2}...`);
          await new Promise((r) => setTimeout(r, 0));
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
        hapticSuccess();
        if (simulatedAny) onSimComplete?.(startingSnapshot, current);
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [
      snapshot,
      boxScores,
      simulating,
      setSimulating,
      setBusyLabel,
      persist,
      rememberBoxIds,
      onSimComplete,
      canAdvanceTime,
    ]
  );

  return { handleSimDays, handleSimPlayoffs };
}
