/**
 * Pure helpers for the manual Sync and membership-check access flow. App.tsx
 * wires these to React state; keeping the decision logic here lets Node tests
 * cover alert ordering and reconnect behavior.
 */
import type { DeadLeagueInfo } from './leagueAccessTracker';

export type AccessAlertTitle = 'League Deleted' | 'League Access' | 'League Unavailable';

const ACCESS_DENIED_CODES = new Set(['access_removed', 'access_denied', 'not_found']);

/** Alert title for a terminal cloud error code. */
export function accessAlertTitle(code?: string): AccessAlertTitle {
  if (code === 'league_not_found') return 'League Deleted';
  if (code && ACCESS_DENIED_CODES.has(code)) return 'League Access';
  return 'League Unavailable';
}

export type MembershipCheckDecision = 'report' | 'rejoin' | 'offline' | 'ignore';

/** Picks the UI action for a failed membership check. */
export function membershipFailureDecision(
  code: string,
  opts: { rejoinSuppressed: boolean }
): MembershipCheckDecision {
  if (code === 'league_not_found' || ACCESS_DENIED_CODES.has(code)) return 'report';
  if (code === 'needs_password') return opts.rejoinSuppressed ? 'ignore' : 'rejoin';
  if (code === 'offline' || code === 'session_failed') return 'offline';
  return 'ignore';
}

/** True when a cached permanent failure should skip cloud work. */
export function skipCloudCheck(dead: DeadLeagueInfo | null, force: boolean): boolean {
  return Boolean(dead) && !force;
}

export type ManualSyncGateResult = 'ready' | 'conflict' | 'access-alerted' | 'pending-push-failed';

export interface ManualSyncGateDeps {
  armRecheck: (leagueId: string) => void;
  hasPendingPush: () => boolean;
  retryPendingPush: () => Promise<boolean>;
  conflictPromptOpen: () => boolean;
  accessAlertCount: () => number;
}

/**
 * Prepares a manual Sync: re-arms one access alert, retries a queued offline
 * push before any pull, and stops on a conflict, a terminal alert, or a
 * still-failing push so the caller can show the Offline alert.
 */
export async function prepareManualSync(
  deps: ManualSyncGateDeps,
  leagueId: string
): Promise<ManualSyncGateResult> {
  deps.armRecheck(leagueId);
  if (!deps.hasPendingPush()) return 'ready';
  const alertsBefore = deps.accessAlertCount();
  await deps.retryPendingPush();
  if (deps.conflictPromptOpen()) return 'conflict';
  if (deps.accessAlertCount() > alertsBefore) return 'access-alerted';
  if (deps.hasPendingPush()) return 'pending-push-failed';
  return 'ready';
}
