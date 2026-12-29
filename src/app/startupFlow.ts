/**
 * Pure startup helpers: local-fix snapshot state (claim franchise, add season
 * goals), damaged-save warning alerts and the initial load plan.
 */
import { ensureSeasonGoals } from '../engine/seasonGoals';
import type { LeagueSnapshot } from '../engine/types';
import type { LoadLocalSnapshotResult } from '../storage/localStore';
import type { AlertFn } from './alerts';

/** Startup-only local fixes: claim the user's franchise and add season goals. */
export function applyStartupState(
  snap: LeagueSnapshot,
  pid: string,
  opts: { autoClaim?: boolean } = {}
): LeagueSnapshot {
  let finalSnap = snap;
  // Auto-claim your franchise so CPU teams and other GMs leave it alone.
  // Cloud snapshots skip this: a commissioner can free a team on purpose and
  // the old auto-claim would silently take it back on the owner's next launch.
  const userTeam = finalSnap.teams.find((t) => t.id === finalSnap.userTeamId);
  if (opts.autoClaim !== false && userTeam && userTeam.ownerUserId === null) {
    finalSnap = {
      ...finalSnap,
      teams: finalSnap.teams.map((t) =>
        t.id === userTeam.id ? { ...t, ownerUserId: pid } : t
      ),
    };
  }
  // Old saves have no season goals yet: add them once the rosters exist
  if (finalSnap.players.length > 0) finalSnap = ensureSeasonGoals(finalSnap);
  return finalSnap;
}

/** Shows the Save Data Damaged alert when the local load reported a warning. */
export function alertStartupWarning(alert: AlertFn, warning?: string): boolean {
  if (!warning) return false;
  alert('Save Data Damaged', warning);
  return true;
}

export interface StartupLoadPlan {
  /** Snapshot to show first (the stored save, or a fresh undealt shell). */
  initial: LeagueSnapshot;
  /** True when onboarding should open (no save yet, or an undealt shell). */
  showOnboarding: boolean;
  /** True when the freshly built shell must be saved immediately. */
  saveInitial: boolean;
}

/** Decides the first snapshot and whether onboarding opens at startup. */
export function planStartupLoad(
  loadResult: LoadLocalSnapshotResult,
  createShell: () => LeagueSnapshot
): StartupLoadPlan {
  const storedSnap = loadResult.snapshot;
  const initial = storedSnap ?? createShell();
  return {
    initial,
    showOnboarding: !storedSnap || initial.players.length === 0,
    saveInitial: !storedSnap,
  };
}
