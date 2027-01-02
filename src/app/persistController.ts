/**
 * Save + cloud-sync orchestration extracted from App.tsx so the flow can be
 * tested under Node without React Native. App.tsx owns React state and passes
 * state setters / alert / storage functions in as dependencies; this class owns
 * the newest-wins persist queue, cloud rev tracking, the prefs-only debounced
 * push, and the Sync Conflict choice (Keep Mine / Load Latest).
 */
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot } from '../engine/types';
import { onlyLocalPrefsDiffer } from '../storage/snapshotDiff';
import { rebaseSnapshot } from '../storage/snapshotMerge';
import { alertPersistSaveIssue, alertSaveFailed, type AlertFn } from './alerts';
import { pruneBoxScores } from './boxScores';
import { LeagueAccessTracker, type DeadLeagueInfo } from './leagueAccessTracker';

export interface CloudPushResult {
  synced: boolean;
  error?: string;
  conflict?: boolean;
  rev?: number;
  /** 401/403/not-found: retrying will not help; stop and tell the user. */
  terminal?: boolean;
  errorCode?: string;
}

export interface CloudPullResult {
  snapshot?: LeagueSnapshot;
  error?: string;
  errorCode?: string;
  /** 401/403/not-found: retrying will not help. */
  terminal?: boolean;
  /** Shared box-score game ids from the cloud side table, when pulled. */
  sharedBoxScoreIds?: string[];
  saveFailed?: boolean;
  saveError?: string;
}

export interface SaveLocalResult {
  ok: boolean;
  error?: string;
  warning?: string;
}

export type SnapshotUpdate =
  | LeagueSnapshot
  | null
  | ((current: LeagueSnapshot | null) => LeagueSnapshot | null);

export interface PersistControllerDeps {
  /** Cloud sync is configured AND the current league uses it (not single-player). */
  isCloudEnabled: () => boolean;
  maxBoxScores: number;
  saveLocalSnapshot: (snapshot: LeagueSnapshot) => Promise<SaveLocalResult>;
  pushSnapshotToCloud: (snapshot: LeagueSnapshot) => Promise<CloudPushResult>;
  forcePushSnapshotToCloud: (snapshot: LeagueSnapshot) => Promise<CloudPushResult>;
  pullLeagueFromCloud: (
    leagueId: string,
    userTeamId: string,
    cacheLocally?: boolean
  ) => Promise<CloudPullResult>;
  saveLocalBoxScores: (
    boxes: Record<string, GameSimulationResult>
  ) => Promise<string[] | null>;
  listStoredBoxScoreIds: () => Promise<string[]>;
  alert: AlertFn;
  onSnapshot: (update: SnapshotUpdate) => void;
  onBoxScores: (boxes: Record<string, GameSimulationResult>) => void;
  onBoxScoreIds: (ids: ReadonlySet<string>) => void;
  onOfflineChange: (offline: boolean) => void;
  /** Called after each successful local snapshot save (slot metadata refresh). */
  onLocalSaved?: (snapshot: LeagueSnapshot) => void;
  /** Persists/clears the unsynced marker for the active league namespace. */
  setUnsyncedFlag?: (leagueId: string | null) => Promise<void> | void;
  /** Shown once when the cloud reports a terminal access error (401/403/missing). */
  onAccessError?: (message: string, code?: string, leagueId?: string) => void;
  setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  /** Debounce for prefs-only cloud pushes (default 1200 ms). */
  localPushDelayMs?: number;
  warn?: (message: string, err: unknown) => void;
}

export class PersistController {
  /** Increments on every persist and on league replace; newest wins. */
  seq = 0;
  /** Serialized save/push chain. */
  chain: Promise<void> = Promise.resolve();
  /** Newest snapshot handed to persist (or set at startup/join/reset). */
  latest: LeagueSnapshot | null = null;
  /** Latest known cloud rev. */
  cloudRev: number | undefined = undefined;
  /** Snapshot data the cloud copy is known to match (last push or pull). */
  lastSynced: LeagueSnapshot | null = null;
  /** Save Failed / Storage Nearly Full alert already shown this session. */
  storageAlerted = false;
  /** Local cloud-visible changes not yet accepted by the cloud (retried on reconnect). */
  pendingPush: LeagueSnapshot | null = null;
  /** True while the Sync Conflict alert waits for the user's choice. */
  conflictPromptOpen = false;
  /**
   * Single owner for terminal access-failure state: permanent failures stop
   * cloud work for that league and a league alerts once per session until it
   * is cleared or a manual recheck re-arms it.
   */
  private readonly accessTracker = new LeagueAccessTracker();
  /** Increments on every emitted access alert (manual Sync detects new alerts). */
  accessAlertCount = 0;
  /** The pending push must force-overwrite (after Keep Mine failed offline). */
  private pendingForce = false;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly deps: PersistControllerDeps;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly localPushDelayMs: number;
  private readonly warn: (message: string, err: unknown) => void;

  constructor(deps: PersistControllerDeps) {
    this.deps = deps;
    this.setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn =
      deps.clearTimeoutFn ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.localPushDelayMs = deps.localPushDelayMs ?? 1200;
    this.warn = deps.warn ?? ((message, err) => console.warn(message, err));
  }

  // ---- State accessors used by App.tsx ------------------------------------

  setLatest(snapshot: LeagueSnapshot | null): void {
    this.latest = snapshot;
  }

  /** Syncs the tracked cloud rev from a snapshot that carries one. */
  recordCloudRev(snapshot: LeagueSnapshot): void {
    if (snapshot.cloudRev !== undefined) this.cloudRev = snapshot.cloudRev;
  }

  setCloudRev(rev: number | undefined): void {
    this.cloudRev = rev;
  }

  markCloudSynced(snapshot: LeagueSnapshot): void {
    this.lastSynced = snapshot;
  }

  hasPendingPush(): boolean {
    return this.pendingPush !== null;
  }

  /**
   * Sets the in-memory pending push and mirrors a durable dirty marker for
   * the active namespace, so an offline edit survives an app restart and is
   * retried before startup catch-up can pull a newer remote row over it.
   */
  private setPendingPush(snapshot: LeagueSnapshot | null, force = false): void {
    this.pendingPush = snapshot;
    this.pendingForce = snapshot !== null && force;
    try {
      const result = this.deps.setUnsyncedFlag?.(snapshot ? snapshot.league.id : null);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {});
      }
    } catch {
      // The in-memory queue still retries while this session is open.
    }
  }

  /** Queues a snapshot whose cloud push failed outside persist (e.g. catch-up sim). */
  markPendingPush(snapshot: LeagueSnapshot, force = false): void {
    this.latest = snapshot;
    this.setPendingPush(snapshot, force);
  }

  /** Clears the pending marker after a successful remote pull. */
  clearPendingPush(): void {
    this.setPendingPush(null);
  }

  resetCloudState(): void {
    this.cloudRev = undefined;
    this.lastSynced = null;
    // In-memory only: another namespace's durable dirty marker stays on disk
    // so switching back to that league later can still recover its change.
    this.pendingPush = null;
    this.pendingForce = false;
    this.conflictPromptOpen = false;
  }

  /** Reports the cloud offline/online badge state (delegates to the App setter). */
  setOffline(offline: boolean): void {
    this.deps.onOfflineChange(offline);
  }

  cancelScheduledPush(): void {
    if (this.timer) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }

  /**
   * Joining or resetting a league: cancel any debounced push, invalidate
   * queued saves and wait for in-flight jobs so they cannot write old league
   * data after storage is cleared.
   */
  async   prepareForReplace(): Promise<void> {
    this.cancelScheduledPush();
    // Keep the namespace's durable dirty marker: it may belong to a league we
    // are switching away from, and deleting the slot clears it when needed.
    this.pendingPush = null;
    this.pendingForce = false;
    this.conflictPromptOpen = false;
    this.seq += 1;
    await this.chain.catch(() => {});
  }

  // ---- Terminal access errors ---------------------------------------------

  /** Cached permanent failure for a league (skip cloud work), or null. */
  deadLeagueInfo(leagueId: string): DeadLeagueInfo | null {
    return this.accessTracker.deadInfo(leagueId);
  }

  /** Clears one league's failure after a successful check or join. */
  clearAccessFailure(leagueId: string): void {
    this.accessTracker.clear(leagueId);
  }

  /** Clears every cached failure (slot switch, restore, new league). */
  clearAllAccessFailures(): void {
    this.accessTracker.clearAll();
  }

  /** Manual Sync recheck: the league may alert one more time. */
  armAccessRecheck(leagueId: string): void {
    this.accessTracker.armRecheck(leagueId);
  }

  /**
   * Records a terminal access failure and alerts once per league (until the
   * league is cleared or re-armed). Returns true when an alert was emitted.
   */
  reportAccessFailure(leagueId: string, code: string, message: string): boolean {
    if (!this.accessTracker.recordFailure(leagueId, code, message)) return false;
    this.accessAlertCount += 1;
    if (this.deps.onAccessError) this.deps.onAccessError(message, code, leagueId);
    else this.deps.alert('League Unavailable', message);
    return true;
  }

  private showAccessError(message: string, code?: string, leagueId?: string): void {
    const id = leagueId ?? this.latest?.league.id ?? 'unknown';
    this.reportAccessFailure(id, code ?? 'terminal', message);
  }

  /**
   * A 401/403/not-found push is terminal: clear the queued change, stop
   * retrying and show one clear message instead of staying Offline forever.
   */
  private handleTerminalPush(
    push: {
      terminal?: boolean;
      error?: string;
      errorCode?: string;
    },
    leagueId?: string
  ): boolean {
    if (!push.terminal) return false;
    this.setPendingPush(null);
    this.deps.onOfflineChange(false);
    this.showAccessError(
      push.error ?? 'This league is no longer available.',
      push.errorCode,
      leagueId
    );
    return true;
  }

  // ---- Persist queue ------------------------------------------------------

  async persist(
    next: LeagueSnapshot,
    nextBoxes?: Record<string, GameSimulationResult>
  ): Promise<void> {
    const seq = ++this.seq;
    this.latest = next;
    this.deps.onSnapshot(next);
    // Serialize local saves and cloud pushes. Two quick actions then never race
    // on the same cloud revision (false conflict, or an older result winning).
    const job = this.chain
      .then(async () => {
        // A newer persist already queued the newest state: skip the stale
        // local save and cloud push (the newer job writes the newest data).
        const stale = seq !== this.seq;
        let effective: LeagueSnapshot | undefined;
        if (!stale) {
          // A queued change may already have advanced the cloud rev: use the newest one.
          effective =
            this.cloudRev !== undefined && this.cloudRev !== next.cloudRev
              ? { ...next, cloudRev: this.cloudRev }
              : next;
          const saved = await this.deps.saveLocalSnapshot(effective);
          if (saved.ok) this.deps.onLocalSaved?.(effective);
          if (!this.storageAlerted && (!saved.ok || saved.warning)) {
            this.storageAlerted = true;
            alertPersistSaveIssue(this.deps.alert, saved);
          }
        }
        // Box scores have their own merge index, so save them even from a
        // superseded job: the newest job may not carry any box scores.
        if (nextBoxes) {
          const pruned = pruneBoxScores(nextBoxes, this.deps.maxBoxScores);
          this.deps.onBoxScores(pruned);
          const storedIds = await this.deps.saveLocalBoxScores(pruned);
          // Keep the known-id set in step with the stored index (old games drop at the cap).
          if (storedIds) this.deps.onBoxScoreIds(new Set(storedIds));
        }
        if (!effective) return;
        // A newer change arrived while saving: let it do the cloud push.
        if (seq !== this.seq) return;
        // Watchlist / read-marker changes: push after a short delay instead
        // of uploading the full snapshot for every tap.
        const lastSynced = this.lastSynced;
        if (
          this.deps.isCloudEnabled() &&
          (this.cloudRev ?? effective.cloudRev) !== undefined &&
          lastSynced !== null &&
          lastSynced.league.id === effective.league.id &&
          onlyLocalPrefsDiffer(lastSynced, effective)
        ) {
          this.scheduleLocalOnlyCloudPush();
          return;
        }
        // Single-player leagues never reach the cloud: skip the push entirely.
        if (!this.deps.isCloudEnabled()) return;
        this.setPendingPush(effective);
        const push = await this.deps.pushSnapshotToCloud(effective);
        if (this.handleTerminalPush(push, effective.league.id)) return;
        if (push.conflict) {
          // Cloud state is newer: try a silent three-way rebase first (remote
          // sim progress + local team action usually touch disjoint fields),
          // and only prompt when the changes genuinely overlap.
          const resolved = await this.resolveConflict(effective, seq);
          if (!resolved) {
            this.setPendingPush(effective);
            this.promptSyncConflict(effective, seq);
          }
          return;
        }
        this.deps.onOfflineChange(!push.synced);
        if (!push.synced) {
          // Stay marked unsynced so the next poll / foreground retries it.
          this.setPendingPush(effective);
          return;
        }
        this.setPendingPush(null);
        // Record the new cloud rev so the next push CASes correctly
        if (push.synced) {
          const syncedSnap =
            push.rev !== undefined ? { ...effective, cloudRev: push.rev } : effective;
          this.lastSynced = syncedSnap;
          if (push.rev !== undefined) {
            this.cloudRev = push.rev;
            if (seq === this.seq && effective.cloudRev !== push.rev) {
              this.latest = syncedSnap;
              this.deps.onSnapshot(syncedSnap);
              const savedSynced = await this.deps.saveLocalSnapshot(syncedSnap);
              if (savedSynced.ok) this.deps.onLocalSaved?.(syncedSnap);
              if (
                !this.storageAlerted &&
                (!savedSynced.ok || savedSynced.warning)
              ) {
                this.storageAlerted = true;
                alertPersistSaveIssue(this.deps.alert, savedSynced);
              }
            }
          }
        }
      })
      .catch((err) => {
        this.warn('[app] persist failed:', err);
      });
    this.chain = job;
    await job;
  }

  // ---- Debounced prefs-only push -----------------------------------------

  /**
   * Watchlist / read-marker changes go to the cloud on a short delay so rapid
   * taps do not upload the full snapshot once per tap.
   */
  scheduleLocalOnlyCloudPush(): void {
    this.cancelScheduledPush();
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      const job = this.chain.then(async () => {
        const snap = this.latest;
        if (!snap || this.lastSynced === snap) return;
        const effective: LeagueSnapshot =
          this.cloudRev !== undefined && this.cloudRev !== snap.cloudRev
            ? { ...snap, cloudRev: this.cloudRev }
            : snap;
        if (!this.deps.isCloudEnabled()) return;
        this.setPendingPush(effective);
        const push = await this.deps.pushSnapshotToCloud(effective);
        if (this.handleTerminalPush(push, effective.league.id)) return;
        if (push.conflict) {
          const resolved = await this.resolveConflict(effective, this.seq);
          if (!resolved) {
            this.setPendingPush(effective);
            this.promptSyncConflict(effective, this.seq);
          }
          return;
        }
        this.deps.onOfflineChange(!push.synced);
        if (!push.synced) {
          this.setPendingPush(effective);
          return;
        }
        this.setPendingPush(null);
        if (push.synced) {
          const syncedSnap =
            push.rev !== undefined ? { ...effective, cloudRev: push.rev } : effective;
          this.lastSynced = syncedSnap;
          if (push.rev !== undefined) {
            this.cloudRev = push.rev;
            if (this.latest === snap && snap.cloudRev !== push.rev) {
              this.latest = syncedSnap;
              this.deps.onSnapshot((cur) => (cur === snap ? syncedSnap : cur));
              const savedSynced = await this.deps.saveLocalSnapshot(syncedSnap);
              if (savedSynced.ok) this.deps.onLocalSaved?.(syncedSnap);
              if (
                !this.storageAlerted &&
                (!savedSynced.ok || savedSynced.warning)
              ) {
                this.storageAlerted = true;
                alertPersistSaveIssue(this.deps.alert, savedSynced);
              }
            }
          }
        }
      });
      this.chain = job.catch((err) => {
        this.warn('[app] cloud push failed:', err);
      });
    }, this.localPushDelayMs);
  }

  // ---- Offline recovery ----------------------------------------------------

  /**
   * Retries a cloud push that failed while offline. Runs on the save/push
   * queue, uses the newest local snapshot, and falls back to the normal
   * conflict rebase / prompt path when the cloud rev moved in the meantime.
   * Returns true when the pending change reached the cloud (or was replaced
   * by a conflict choice), false when it is still unsynced.
   */
  async retryPendingPush(): Promise<boolean> {
    if (!this.pendingPush || !this.deps.isCloudEnabled()) return false;
    const run = async (): Promise<boolean> => {
      const pending = this.pendingPush;
      if (!pending || !this.deps.isCloudEnabled()) return false;
      const baseSnap =
        this.latest && this.latest.league.id === pending.league.id ? this.latest : pending;
      const seq = this.seq;
      const effective: LeagueSnapshot =
        this.cloudRev !== undefined && this.cloudRev !== baseSnap.cloudRev
          ? { ...baseSnap, cloudRev: this.cloudRev }
          : baseSnap;
      const force = this.pendingForce;
      const push = force
        ? await this.deps.forcePushSnapshotToCloud(effective)
        : await this.deps.pushSnapshotToCloud(effective);
      if (this.handleTerminalPush(push, effective.league.id)) return false;
      if (!force && push.conflict) {
        const resolved = await this.resolveConflict(effective, seq);
        if (!resolved) {
          this.setPendingPush(effective);
          this.promptSyncConflict(effective, seq);
        }
        return resolved;
      }
      this.deps.onOfflineChange(!push.synced);
      if (!push.synced) {
        this.setPendingPush(effective, force);
        return false;
      }
      this.setPendingPush(null);
      const syncedSnap =
        push.rev !== undefined ? { ...effective, cloudRev: push.rev } : effective;
      this.lastSynced = syncedSnap;
      if (push.rev !== undefined) this.cloudRev = push.rev;
      if (seq === this.seq) {
        this.latest = syncedSnap;
        this.deps.onSnapshot((cur) => (cur === baseSnap ? syncedSnap : cur));
        const saved = await this.deps.saveLocalSnapshot(syncedSnap);
        if (saved.ok) this.deps.onLocalSaved?.(syncedSnap);
        if (!this.storageAlerted && (!saved.ok || saved.warning)) {
          this.storageAlerted = true;
          alertPersistSaveIssue(this.deps.alert, saved);
        }
      }
      return true;
    };
    const job = this.chain.then(run);
    this.chain = job.then(
      () => undefined,
      (err) => {
        this.warn('[app] retry pending push failed:', err);
      }
    );
    try {
      return await job;
    } catch {
      return false;
    }
  }

  // ---- Conflict resolution -------------------------------------------------

  /**
   * Attempts to resolve a lost compare-and-swap without prompting: pulls the
   * latest cloud state and three-way merges it against `lastSynced` (the
   * common ancestor). Disjoint changes (e.g. remote clock sim progress plus a
   * local lineup edit) merge and re-push silently; overlapping changes, a
   * failed pull, or a second conflict return false so the caller shows the
   * usual Keep Mine / Load Latest choice.
   */
  private async resolveConflict(
    effective: LeagueSnapshot,
    seq: number
  ): Promise<boolean> {
    const base = this.lastSynced;
    if (!base || base.league.id !== effective.league.id) return false;
    // Do not cache this speculative pull on disk: a conflict keeps the local
    // save intact for Keep Mine / offline retry. Only adopt-remote saves it.
    const pulled = await this.deps.pullLeagueFromCloud(
      effective.league.id,
      effective.userTeamId,
      false
    );
    if (pulled.terminal) {
      this.clearPendingPush();
      this.deps.onOfflineChange(false);
      this.showAccessError(
        pulled.error ?? 'This league is no longer available.',
        pulled.errorCode,
        effective.league.id
      );
      return true;
    }
    if (!pulled.snapshot) return false;
    // A newer local change arrived during the pull: leave the cloud state and
    // sync base untouched. That newer persist job will hit the revision
    // conflict itself and rebase its own snapshot against the remote row.
    if (seq !== this.seq) return true;
    const remote = pulled.snapshot;
    const rebase = rebaseSnapshot(base, effective, remote);
    if (rebase.kind === 'conflict') return false;

    if (rebase.kind === 'adopt-remote') {
      // No cloud-visible local changes — the remote state is strictly newer.
      this.clearPendingPush();
      this.recordPulledCloudState(remote);
      this.latest = remote;
      this.deps.onSnapshot(remote);
      const saved = await this.deps.saveLocalSnapshot(remote);
      if (saved.ok) this.deps.onLocalSaved?.(remote);
      if (!this.storageAlerted && (!saved.ok || saved.warning)) {
        this.storageAlerted = true;
        alertPersistSaveIssue(this.deps.alert, saved);
      }
      return true;
    }

    const merged = rebase.snapshot;
    const push = await this.deps.pushSnapshotToCloud(merged);
    if (this.handleTerminalPush(push, merged.league.id)) return true;
    // A newer local edit arrived during the merged push: leave the sync base
    // and rev untouched so that newer job conflicts and rebases its snapshot
    // onto the merged remote row instead of overwriting it.
    if (seq !== this.seq) return true;
    if (push.conflict) return false;
    if (!push.synced) {
      // Couldn't reach the cloud — keep the merged change and retry on reconnect.
      this.deps.onOfflineChange(true);
      this.setPendingPush(merged);
      return true;
    }
    this.deps.onOfflineChange(false);
    this.setPendingPush(null);
    const syncedSnap =
      push.rev !== undefined ? { ...merged, cloudRev: push.rev } : merged;
    this.lastSynced = syncedSnap;
    if (push.rev !== undefined) this.cloudRev = push.rev;
    this.latest = syncedSnap;
    this.deps.onSnapshot(syncedSnap);
    const saved = await this.deps.saveLocalSnapshot(syncedSnap);
    if (saved.ok) this.deps.onLocalSaved?.(syncedSnap);
    if (!this.storageAlerted && (!saved.ok || saved.warning)) {
      this.storageAlerted = true;
      alertPersistSaveIssue(this.deps.alert, saved);
    }
    return true;
  }

  /** Bookkeeping after any successful cloud pull (rebase or Load Latest). */
  private recordPulledCloudState(remote: LeagueSnapshot): void {
    this.lastSynced = remote;
    this.cloudRev = remote.cloudRev;
    void this.deps.listStoredBoxScoreIds().then((ids) =>
      this.deps.onBoxScoreIds(new Set(ids))
    );
  }

  /**
   * Pulls the active league after a server-side membership/role change
   * (remove or promote). Runs on the save/push queue, keeps queued local
   * edits safe, and applies the fresh row only when no newer local edit or
   * pending push exists.
   */
  async refreshFromCloudAfterServerChange(): Promise<LeagueSnapshot | null> {
    if (!this.deps.isCloudEnabled()) return null;
    if (this.pendingPush) {
      const alertsBefore = this.accessAlertCount;
      await this.retryPendingPush();
      // A terminal retry cleared the queue and already alerted: stop instead
      // of pulling (which could alert again for a different error code).
      if (
        this.pendingPush ||
        this.conflictPromptOpen ||
        this.accessAlertCount > alertsBefore
      ) {
        return null;
      }
    }
    const initial = this.latest;
    if (!initial) return null;
    const leagueId = initial.league.id;
    const callSeq = this.seq;
    let applied: LeagueSnapshot | null = null;
    const job = this.chain.then(async () => {
      if (this.pendingPush || this.conflictPromptOpen) return;
      const current = this.latest;
      if (!current || current.league.id !== leagueId) return;
      // A local edit queued after this refresh started increments seq: skip
      // the remote apply and let that persist job hit the revision conflict
      // and rebase against the server change. A persist queued before this
      // call has already run on the chain; its synced snapshot bookkeeping
      // changes `latest` without changing seq and must not skip the pull.
      if (this.seq !== callSeq) return;
      const pulled = await this.deps.pullLeagueFromCloud(leagueId, current.userTeamId);
      if (!pulled.snapshot) {
        if (pulled.terminal) {
          this.deps.onOfflineChange(false);
          this.showAccessError(
            pulled.error ?? 'This league is no longer available.',
            pulled.errorCode,
            leagueId
          );
        }
        return;
      }
      // A newer local edit arrived during the pull: let its persist job handle
      // the revision conflict instead of replacing its base snapshot here.
      if (this.seq !== callSeq) return;
      const remote = pulled.snapshot;
      this.latest = remote;
      this.lastSynced = remote;
      this.cloudRev = remote.cloudRev;
      this.deps.onSnapshot(remote);
      void this.deps.listStoredBoxScoreIds().then((ids) =>
        this.deps.onBoxScoreIds(new Set(ids))
      );
      if (pulled.saveFailed) alertSaveFailed(this.deps.alert, pulled.saveError);
      applied = remote;
    });
    this.chain = job.catch((err) => {
      this.warn('[app] refresh after server change failed:', err);
    });
    await job.catch(() => {});
    return applied;
  }

  // ---- Conflict choice ----------------------------------------------------

  /**
   * Shows the sync-conflict choice (Keep Mine / Load Latest) for a snapshot
   * that lost the cloud compare-and-swap.
   */
  promptSyncConflict(effective: LeagueSnapshot, seq: number): void {
    this.conflictPromptOpen = true;
    this.deps.onOfflineChange(false);
    this.deps.alert(
      'Sync Conflict',
      'This league was changed on another device. Keep your change (overwrites the cloud league) or load the latest cloud state (your last change is lost)?',
      [
        {
          text: 'Load Latest',
          style: 'destructive',
          onPress: () => this.loadLatestAfterConflict(effective),
        },
        {
          text: 'Keep Mine',
          onPress: () => this.keepMineAfterConflict(effective, seq),
        },
      ],
      { cancelable: false }
    );
  }

  private async loadLatestAfterConflict(effective: LeagueSnapshot): Promise<void> {
    // Run on the save/push queue so a save queued after the prompt cannot
    // interleave with the pull and overwrite it with old-league data.
    this.conflictPromptOpen = false;
    const job = this.chain.then(async () => {
      const pulled = await this.deps.pullLeagueFromCloud(
        effective.league.id,
        effective.userTeamId
      );
      if (pulled.snapshot) {
        this.setPendingPush(null);
        this.latest = pulled.snapshot;
        this.lastSynced = pulled.snapshot;
        this.cloudRev = pulled.snapshot.cloudRev;
        this.deps.onSnapshot(pulled.snapshot);
        void this.deps.listStoredBoxScoreIds().then((ids) =>
          this.deps.onBoxScoreIds(new Set(ids))
        );
        if (pulled.saveFailed) alertSaveFailed(this.deps.alert, pulled.saveError);
      } else if (pulled.terminal) {
        this.setPendingPush(null);
        this.deps.onOfflineChange(false);
        this.showAccessError(
          pulled.error ?? 'This league is no longer available.',
          pulled.errorCode,
          effective.league.id
        );
      } else {
        // The user chose to discard the local change. Do not keep a pending
        // push: retrying it on reconnect would reverse that choice. The normal
        // cloud-rev check pulls the newer row once the device is back online.
        this.setPendingPush(null);
        this.deps.onOfflineChange(true);
        this.deps.alert(
          'Sync Failed',
          pulled.error ?? 'Could not load the latest league state.'
        );
      }
    });
    this.chain = job.catch((err) => {
      this.warn('[app] load latest after conflict failed:', err);
    });
    await job;
  }

  private async keepMineAfterConflict(
    effective: LeagueSnapshot,
    seq: number
  ): Promise<void> {
    // Enqueued after any in-flight save/push (and after a newer change that was
    // queued after the prompt) so the force push uses the newest snapshot and
    // does not race a normal persist.
    this.conflictPromptOpen = false;
    const job = this.chain.then(async () => {
      const latest = this.latest;
      const latestSeq = this.seq;
      const base =
        latest && latest.league.id === effective.league.id ? latest : effective;
      const toPush =
        base.cloudRev !== effective.cloudRev
          ? { ...base, cloudRev: effective.cloudRev }
          : base;
      const forced = await this.deps.forcePushSnapshotToCloud(toPush);
      if (this.handleTerminalPush(forced, toPush.league.id)) return;
      if (!forced.synced) {
        this.deps.onOfflineChange(true);
        // Keep it queued as a force push so reconnecting finishes the overwrite.
        this.setPendingPush(toPush, true);
        this.deps.alert(
          'Sync Failed',
          `${forced.error ?? 'Could not overwrite the cloud league.'} Your change is saved on this device.`
        );
        return;
      }
      this.deps.onOfflineChange(false);
      this.setPendingPush(null);
      if (forced.rev !== undefined) {
        this.cloudRev = forced.rev;
        const withRev = { ...toPush, cloudRev: forced.rev };
        this.lastSynced = withRev;
        const stillCurrent =
          latestSeq === this.seq &&
          (this.latest === null || this.latest === base);
        if (stillCurrent) {
          this.latest = withRev;
          this.deps.onSnapshot((cur) => (cur === base ? withRev : cur));
          const savedSynced = await this.deps.saveLocalSnapshot(withRev);
          if (savedSynced.ok) this.deps.onLocalSaved?.(withRev);
          if (
            !this.storageAlerted &&
            (!savedSynced.ok || savedSynced.warning)
          ) {
            this.storageAlerted = true;
            alertPersistSaveIssue(this.deps.alert, savedSynced);
          }
        }
      }
    });
    this.chain = job.catch((err) => {
      this.warn('[app] keep mine after conflict failed:', err);
    });
    await job;
  }
}
