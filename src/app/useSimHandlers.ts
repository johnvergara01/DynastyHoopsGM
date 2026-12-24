/**
 * Simulation handlers (regular-season days and playoff modes). Each loop
 * yields to the UI thread between game days so long sims stay responsive.
 */
import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { simulateLeagueDay } from '../engine/leagueDay';
import { getSeasonPhase, type PlayoffSimMode } from '../engine/playoffs';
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
}

export function useSimHandlers({
  snapshot,
  boxScores,
  simulating,
  setSimulating,
  setBusyLabel,
  persist,
  rememberBoxIds,
}: SimHandlerDeps) {
  const handleSimDays = useCallback(
    async (days: number) => {
      if (!snapshot || snapshot.players.length === 0 || simulating) return;
      setSimulating(true);
      setBusyLabel(`Simulating ${days === 1 ? 'game day' : `${days} game days`}...`);
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
        for (let i = 0; i < days; i++) {
          const step = simulateLeagueDay(current, true);
          if (!step.simulated) {
            current = step.snapshot;
            break;
          }
          current = step.snapshot;
          mergedBoxes = { ...mergedBoxes, ...step.results };
          // Yield to the UI thread between game days so long sims stay responsive.
          if (i < days - 1) {
            setBusyLabel(`Simulating game day ${i + 2} of ${days}...`);
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
        hapticSuccess();
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [snapshot, boxScores, simulating, setSimulating, setBusyLabel, persist, rememberBoxIds]
  );

  const handleSimPlayoffs = useCallback(
    async (mode: PlayoffSimMode) => {
      if (!snapshot || snapshot.players.length === 0 || simulating) return;
      setSimulating(true);
      setBusyLabel('Simulating playoffs...');
      await new Promise((r) => setTimeout(r, 80));
      try {
        let current = snapshot;
        let mergedBoxes = { ...boxScores };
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
          mergedBoxes = { ...mergedBoxes, ...step.results };
          if (mode === 'day' || getSeasonPhase(current) === 'finished') break;
          // Yield to the UI thread between playoff days so long sims stay responsive.
          setBusyLabel(`Simulating playoffs — day ${i + 2}...`);
          await new Promise((r) => setTimeout(r, 0));
        }
        rememberBoxIds(mergedBoxes);
        await persist(current, mergedBoxes);
        hapticSuccess();
      } finally {
        setSimulating(false);
        setBusyLabel(null);
      }
    },
    [snapshot, boxScores, simulating, setSimulating, setBusyLabel, persist, rememberBoxIds]
  );

  return { handleSimDays, handleSimPlayoffs };
}
