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
import { alertPersistSaveIssue, alertSaveFailed, type AlertFn } from './alerts';
import { pruneBoxScores } from './boxScores';

export interface CloudPushResult {
  synced: boolean;
  error?: string;
  conflict?: boolean;
  rev?: number;
}

export interface CloudPullResult {
  snapshot?: LeagueSnapshot;
  error?: string;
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
  pullLeagueFromCloud: (leagueId: string, userTeamId: string) => Promise<CloudPullResult>;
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

  resetCloudState(): void {
    this.cloudRev = undefined;
    this.lastSynced = null;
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
  async prepareForReplace(): Promise<void> {
    this.cancelScheduledPush();
    this.seq += 1;
    await this.chain.catch(() => {});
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
        const push = await this.deps.pushSnapshotToCloud(effective);
        if (push.conflict) {
          // Cloud state is newer: let the GM choose between keeping this change
          // (overwrite the cloud copy) and loading the latest cloud state.
          this.promptSyncConflict(effective, seq);
          return;
        }
        this.deps.onOfflineChange(!push.synced);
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
        const push = await this.deps.pushSnapshotToCloud(effective);
        if (push.conflict) {
          this.promptSyncConflict(effective, this.seq);
          return;
        }
        this.deps.onOfflineChange(!push.synced);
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

  // ---- Conflict choice ----------------------------------------------------

  /**
   * Shows the sync-conflict choice (Keep Mine / Load Latest) for a snapshot
   * that lost the cloud compare-and-swap.
   */
  promptSyncConflict(effective: LeagueSnapshot, seq: number): void {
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
    const job = this.chain.then(async () => {
      const pulled = await this.deps.pullLeagueFromCloud(
        effective.league.id,
        effective.userTeamId
      );
      if (pulled.snapshot) {
        this.latest = pulled.snapshot;
        this.lastSynced = pulled.snapshot;
        this.cloudRev = pulled.snapshot.cloudRev;
        this.deps.onSnapshot(pulled.snapshot);
        void this.deps.listStoredBoxScoreIds().then((ids) =>
          this.deps.onBoxScoreIds(new Set(ids))
        );
        if (pulled.saveFailed) alertSaveFailed(this.deps.alert, pulled.saveError);
      } else {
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
      if (!forced.synced) {
        this.deps.onOfflineChange(true);
        this.deps.alert(
          'Sync Failed',
          `${forced.error ?? 'Could not overwrite the cloud league.'} Your change is saved on this device.`
        );
        return;
      }
      this.deps.onOfflineChange(false);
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
