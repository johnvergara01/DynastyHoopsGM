/**
 * Tracks terminal league-access failures for the active session. Permanent
 * failures (league deleted or membership removed) stop further cloud checks
 * for that league; a league alerts at most once until it is cleared or a
 * manual recheck re-arms it. Cleared on join or league replace so a restored
 * member can sync again without a restart.
 */
export interface DeadLeagueInfo {
  code: string;
  message: string;
}

const PERMANENT_CODES = new Set(['league_not_found', 'access_removed', 'not_found']);

export class LeagueAccessTracker {
  private dead = new Map<string, DeadLeagueInfo>();
  private alerted = new Set<string>();

  /** Cached permanent failure for this league (skip cloud work), or null. */
  deadInfo(leagueId: string): DeadLeagueInfo | null {
    return this.dead.get(leagueId) ?? null;
  }

  /**
   * Records a terminal failure. Returns true when the caller should show the
   * alert (first time for this league this session, across any error code).
   */
  recordFailure(leagueId: string, code: string, message: string): boolean {
    if (PERMANENT_CODES.has(code)) this.dead.set(leagueId, { code, message });
    if (this.alerted.has(leagueId)) return false;
    this.alerted.add(leagueId);
    return true;
  }

  /** Lets the next check of this league alert again (manual Sync recheck). */
  armRecheck(leagueId: string): void {
    this.alerted.delete(leagueId);
  }

  /** Clears a league's cached failure after a successful check or join. */
  clear(leagueId: string): void {
    this.dead.delete(leagueId);
    this.armRecheck(leagueId);
  }

  clearAll(): void {
    this.dead.clear();
    this.alerted.clear();
  }
}
