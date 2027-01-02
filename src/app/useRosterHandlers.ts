import { useCallback } from 'react';
import { Alert } from 'react-native';
import {
  capScaleFor,
  estimateFreeAgentSalary,
  extendPlayerContract,
  getContractAsk,
  getContractLengthPreference,
  signFreeAgent,
  toggleStarter,
} from '../engine/gmActions';
import {
  bestRivalOffer,
  negotiateFreeAgentContract,
  submitFreeAgentOffer,
  withdrawFreeAgentOffer,
} from '../engine/freeAgency';
import { getSeasonPhase } from '../engine/playoffs';
import { optimizeTeamLineupAndRotation } from '../engine/cpuAI';
import { buyoutPlayer } from '../engine/buyouts';
import { toggleTradeBlockPlayer } from '../engine/tradeBlock';
import { isRestingTeam, normalizeTrainingFocus } from '../engine/training';
import { signTwoWayContract } from '../engine/twoWay';
import { claimWaiverPlayer, waivePlayerToWire } from '../engine/waivers';
import type { GameSimulationResult } from '../engine/simulateGame';
import type {
  LeagueSnapshot,
  TeamStrategy,
  TrainingFocus,
  TrainingIntensity,
} from '../engine/types';
import type { StarterChecklistId } from './checklistState';
import { applyMinutesChange, applyMinutesChanges } from './lineupRules';

export interface RosterHandlerDeps {
  snapshot: LeagueSnapshot | null;
  snapshotRef: { current: LeagueSnapshot | null };
  persist: (
    next: LeagueSnapshot,
    nextBoxes?: Record<string, GameSimulationResult>,
    opts?: { auto?: boolean }
  ) => Promise<unknown>;
  withNews: (base: LeagueSnapshot, texts: string[]) => LeagueSnapshot;
  playerName: (
    players: { id: string; firstName: string; lastName: string }[],
    id: string
  ) => string;
  offerUndo: (prev: LeagueSnapshot, label: string) => void;
  markStarterStep: (id: StarterChecklistId) => void;
}

/** Roster, contract and lineup handlers for the user's team. */
export function useRosterHandlers(deps: RosterHandlerDeps) {
  const {
    snapshot,
    snapshotRef,
    persist,
    withNews,
    playerName,
    offerUndo,
    markStarterStep,
  } = deps;

  const handleSignFreeAgent = useCallback(
    (playerId: string, years = 2) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const name = playerName(snapshot.players, playerId);
      const target = snapshot.players.find((p) => p.id === playerId);

      // During offseason free agency, offers wait until the next free-agency day
      // is simulated (see submitFreeAgentOffer). Offers are not open in the
      // re-sign, lottery or draft phases.
      if (snapshot.offseason && target) {
        if (snapshot.offseason.phase !== 'freeAgency') {
          return { ok: false, error: 'Free-agent offers open after the draft.' };
        }
        const offerYears = getContractLengthPreference(target).preferredYears;
        const ask = getContractAsk(target, capScaleFor(snapshot.league.salaryCap), offerYears);
        const res = submitFreeAgentOffer(snapshot, playerId, ask, offerYears);
        if (!res.ok || !res.data) {
          return { ok: false, error: res.error ?? 'Could not submit the offer.' };
        }
        persist(res.data);
        Alert.alert(
          'Offer submitted',
          `${name} has a ${offerYears}-year offer at $${(ask / 1e6).toFixed(1)}M/yr. He decides when the next free-agency day is simulated.`
        );
        return { ok: true };
      }

      const attempt = (offerSalary?: number, snap: LeagueSnapshot = snapshot) => {
        const offerTarget = snap.players.find((p) => p.id === playerId);
        const offerName = playerName(snap.players, playerId);
        let res = signFreeAgent(
          playerId,
          snap.userTeamId,
          snap.players,
          snap.teams,
          snap.league.salaryCap,
          years,
          false,
          offerSalary,
          snap.league.seasonYear,
          false,
          Boolean(snap.offseason)
        );
        let usedMle = false;
        if (!res.ok) {
          // Retry once through the mid-level exception (one over-cap signing per season)
          const retry = signFreeAgent(
            playerId,
            snap.userTeamId,
            snap.players,
            snap.teams,
            snap.league.salaryCap,
            years,
            true,
            offerSalary,
            snap.league.seasonYear,
            false,
            Boolean(snap.offseason)
          );
          if (retry.ok) {
            res = retry;
            usedMle = true;
          }
        }
        if (res.ok && res.data) {
          const normalSalary = offerTarget
            ? estimateFreeAgentSalary(offerTarget, capScaleFor(snap.league.salaryCap))
            : 0;
          const outbid = offerSalary !== undefined && offerSalary > normalSalary;
          const next = withNews(
            {
              ...snap,
              players: res.data.players,
              teams: res.data.teams,
            },
            [
              `You sign ${offerName}${usedMle ? ' (mid-level exception)' : ''}${outbid ? ` — outbid a rival at $${((offerSalary ?? 0) / 1e6).toFixed(1)}M/yr` : ''}`,
            ]
          );
          offerUndo(snap, `Signed ${offerName}`);
          persist(next);
        }
        return { ok: res.ok, error: res.error };
      };

      // Offseason free agency: star free agents draw rival offers. The user must
      // beat the best rival salary or the player signs elsewhere.
      const rival = bestRivalOffer(snapshot, playerId);
      if (rival && target) {
        const normalSalary = estimateFreeAgentSalary(target, capScaleFor(snapshot.league.salaryCap));
        if (normalSalary < rival.salary) {
          const rivalTeam = snapshot.teams.find((t) => t.id === rival.teamId);
          const rivalName = rivalTeam ? `${rivalTeam.city} ${rivalTeam.name}` : 'A rival team';
          const winSalary = Math.round((rival.salary * 1.05) / 100_000) * 100_000;
          Alert.alert(
            'Rival Offer',
            `${rivalName} offered ${name} ${rival.years}y at $${(rival.salary / 1e6).toFixed(1)}M/yr. Sign him at $${(winSalary / 1e6).toFixed(1)}M/yr to win the bidding?`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: `Sign at $${(winSalary / 1e6).toFixed(1)}M`,
                onPress: () => {
                  // The alert can sit open while the league changes (for example
                  // a server pull or clock tick): sign against the latest data.
                  attempt(winSalary, snapshotRef.current ?? snapshot);
                },
              },
            ]
          );
          // The rival Alert above is the only prompt; tell the popup not to
          // show a second error alert for this handled case.
          return {
            ok: false,
            error: 'Rival offer on the table — beat it to sign the player.',
            handled: true,
          };
        }
      }
      return attempt();
    },
    [snapshot, snapshotRef, persist, withNews, playerName, offerUndo]
  );

  const handleOfferFreeAgent = useCallback(
    (playerId: string, salary: number, years: number, noTrade?: boolean) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (snapshot.offseason) {
        const res = submitFreeAgentOffer(snapshot, playerId, salary, years, { noTrade });
        if (res.ok && res.data) persist(res.data);
        else if (res.error) Alert.alert('Offer', res.error);
        return { ok: res.ok, error: res.error };
      }
      const res = negotiateFreeAgentContract(snapshot, playerId, salary, years, { noTrade });
      if (res.ok && res.data) {
        const name = playerName(snapshot.players, playerId);
        const yearsLabel = years === 1 ? '1 year' : `${years} years`;
        const next = withNews(res.data, [
          `You sign ${name} at $${(salary / 1_000_000).toFixed(1)}M/yr for ${yearsLabel}${noTrade ? ' with a no-trade clause' : ''}`,
        ]);
        offerUndo(snapshot, `Signed ${name}`);
        persist(next);
      } else if (res.error) Alert.alert('Offer', res.error);
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleWithdrawOffer = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      persist(withdrawFreeAgentOffer(snapshot, playerId));
    },
    [snapshot, persist]
  );

  const handleWaivePlayer = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = waivePlayerToWire(snapshot, playerId);
      if (res.ok && res.data) {
        const immediate = Boolean(snapshot.offseason || snapshot.playoffs);
        const next = withNews(res.data, [
          immediate
            ? `You waive ${playerName(snapshot.players, playerId)}`
            : `You waive ${playerName(snapshot.players, playerId)} (waivers)`,
        ]);
        offerUndo(snapshot, `Waived ${playerName(snapshot.players, playerId)}`);
        persist(next);
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleClaimWaiver = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = claimWaiverPlayer(snapshot, playerId);
      if (res.ok && res.data) {
        offerUndo(snapshot, `Claimed ${playerName(snapshot.players, playerId)}`);
        persist(res.data);
      }
      // RosterScreen shows the single error Alert for failed claims.
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, playerName, offerUndo]
  );

  const handleBuyoutPlayer = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (getSeasonPhase(snapshot) === 'playoffs') {
        return { ok: false, error: 'Contracts cannot be bought out during the playoffs.' };
      }
      const res = buyoutPlayer(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        snapshot.league.seasonYear,
        getSeasonPhase(snapshot) === 'offseason'
      );
      if (res.ok && res.data) {
        const next = withNews(
          { ...snapshot, teams: res.data.teams, players: res.data.players },
          [`You buy out ${playerName(snapshot.players, playerId)}`]
        );
        offerUndo(snapshot, `Bought out ${playerName(snapshot.players, playerId)}`);
        persist(next);
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );

  const handleSignTwoWay = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      if (snapshot.offseason && snapshot.offseason.phase !== 'freeAgency') {
        return { ok: false, error: 'Two-way deals can be signed during offseason free agency.' };
      }
      const res = signTwoWayContract(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        snapshot.league.seasonYear,
        snapshot.league.salaryCap
      );
      if (res.ok && res.data) {
        persist(
          withNews(
            { ...snapshot, teams: res.data.teams, players: res.data.players },
            [`You sign ${playerName(snapshot.players, playerId)} to a two-way contract`]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName]
  );

  const handleToggleTradeBlock = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      const teams = toggleTradeBlockPlayer(
        snapshot.teams,
        snapshot.players,
        snapshot.userTeamId,
        playerId
      );
      if (teams === snapshot.teams) return;
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  const handleUpdateTrainingFocus = useCallback(
    (focus: TrainingFocus) => {
      if (!snapshot) return;
      const teams = snapshot.teams.map((t) => {
        if (t.id !== snapshot.userTeamId) return t;
        // Changing the focus while resting keeps the team on Rest.
        if (isRestingTeam(t)) {
          return { ...t, trainingFocus: focus, trainingIntensity: 'rest' as const };
        }
        return { ...t, trainingFocus: focus };
      });
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  const handleUpdateTrainingIntensity = useCallback(
    (intensity: TrainingIntensity) => {
      if (!snapshot) return;
      const teams = snapshot.teams.map((t) => {
        if (t.id !== snapshot.userTeamId) return t;
        // A team with no focus yet starts with Offense when an active
        // intensity is picked; Rest leaves the saved focus alone.
        if (intensity !== 'rest' && normalizeTrainingFocus(t) === 'none') {
          return { ...t, trainingFocus: 'offense' as const, trainingIntensity: intensity };
        }
        return { ...t, trainingIntensity: intensity };
      });
      persist({ ...snapshot, teams });
    },
    [snapshot, persist]
  );

  // Rotation edits respect the 0-42 per-player range and the 240-minute team
  // budget. Only a real change persists and ticks the Getting started step.
  const handleUpdateMinutes = useCallback(
    (playerId: string, minutes: number) => {
      if (!snapshot) return;
      const updated = applyMinutesChange(
        snapshot.players,
        snapshot.userTeamId,
        playerId,
        minutes
      );
      if (!updated) return;
      offerUndo(snapshot, 'Rotation updated');
      persist({ ...snapshot, players: updated });
      markStarterStep('lineup');
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );

  const handleUpdateMinutesBulk = useCallback(
    (targets: Record<string, number>) => {
      if (!snapshot) return;
      const updated = applyMinutesChanges(
        snapshot.players,
        snapshot.userTeamId,
        targets
      );
      if (!updated) return;
      offerUndo(snapshot, 'Lineup updated');
      persist({ ...snapshot, players: updated });
      markStarterStep('lineup');
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );

  const handleToggleWatchlist = useCallback(
    (playerId: string) => {
      if (!snapshot) return;
      const current = snapshot.watchlistIds ?? [];
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];
      // Passive view state: do not count it as a GM action or reset idle seasons.
      persist({ ...snapshot, watchlistIds: next }, undefined, { auto: true });
    },
    [snapshot, persist]
  );

  const handleToggleStarter = useCallback(
    (playerId: string) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = toggleStarter(playerId, snapshot.userTeamId, snapshot.teams);
      if (res.ok && res.data) {
        offerUndo(snapshot, 'Lineup updated');
        persist({ ...snapshot, teams: res.data });
        markStarterStep('lineup');
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, markStarterStep, offerUndo]
  );


  const handleAutoLineup = useCallback(() => {
    if (!snapshot) return;
    const userTeam = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
    if (!userTeam) return;
    const optimized = optimizeTeamLineupAndRotation(userTeam, snapshot.players);
    offerUndo(snapshot, 'Lineup optimized');
    persist({
      ...snapshot,
      teams: snapshot.teams.map((t) =>
        t.id === optimized.team.id ? optimized.team : t
      ),
      players: optimized.players,
    });
    markStarterStep('lineup');
  }, [snapshot, persist, markStarterStep, offerUndo]);

  const handleUpdateTeamStrategy = useCallback(
    (patch: Partial<TeamStrategy>) => {
      if (!snapshot) return;
      persist({
        ...snapshot,
        teams: snapshot.teams.map((t) =>
          t.id === snapshot.userTeamId
            ? {
                ...t,
                strategy: {
                  pace: 50,
                  threePointRate: 50,
                  defensiveScheme: 50,
                  ...(t.strategy ?? {}),
                  ...patch,
                },
              }
            : t
        ),
      });
    },
    [snapshot, persist]
  );

  const handleAutoTeamPlan = useCallback(
    (strategy: TeamStrategy, focus: TrainingFocus, intensity: TrainingIntensity) => {
      if (!snapshot) return;
      persist({
        ...snapshot,
        teams: snapshot.teams.map((t) =>
          t.id === snapshot.userTeamId
            ? { ...t, strategy, trainingFocus: focus, trainingIntensity: intensity }
            : t
        ),
      });
    },
    [snapshot, persist]
  );

  const handleExtendPlayer = useCallback(
    (playerId: string, years: number, salary: number, noTrade = false) => {
      if (!snapshot) return { ok: false, error: 'League not loaded.' };
      const res = extendPlayerContract(
        playerId,
        snapshot.userTeamId,
        snapshot.players,
        snapshot.league.salaryCap,
        snapshot.teams,
        { years, salary, noTrade }
      );
      if (res.ok && res.data) {
        const name = playerName(snapshot.players, playerId);
        const currentYears =
          snapshot.players.find((p) => p.id === playerId)?.contract.yearsRemaining ?? 0;
        offerUndo(snapshot, `Extended ${name}`);
        persist(
          withNews(
            { ...snapshot, players: res.data },
            [
              `You extend ${name} (+${years}y at $${(salary / 1_000_000).toFixed(1)}M/yr after ${currentYears} more year${currentYears === 1 ? '' : 's'})`,
            ]
          )
        );
      }
      return { ok: res.ok, error: res.error };
    },
    [snapshot, persist, withNews, playerName, offerUndo]
  );


  return {
    handleSignFreeAgent,
    handleOfferFreeAgent,
    handleWithdrawOffer,
    handleWaivePlayer,
    handleClaimWaiver,
    handleBuyoutPlayer,
    handleSignTwoWay,
    handleToggleTradeBlock,
    handleUpdateTrainingFocus,
    handleUpdateTrainingIntensity,
    handleUpdateMinutes,
    handleUpdateMinutesBulk,
    handleToggleWatchlist,
    handleToggleStarter,
    handleAutoLineup,
    handleUpdateTeamStrategy,
    handleAutoTeamPlan,
    handleExtendPlayer,
  };
}
