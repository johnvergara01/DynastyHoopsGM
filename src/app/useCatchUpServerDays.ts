/**
 * Server-day catch-up hook: loops 5-day catch-up batches until the league is
 * current (up to 75 days per call), yields between steps, and owns the
 * known-box-score-id set for this session.
 */
import { useCallback, useState } from 'react';
import type { GameSimulationResult } from '../engine/simulateGame';
import type { LeagueSnapshot } from '../engine/types';
import {
  checkAndAdvanceServerDays,
  fetchLeagueRev,
  fetchServerTime,
  listStoredBoxScoreIds,
  pullLeagueFromCloud,
  saveLocalSnapshot,
  saveLocalBoxScores,
  type ServerTimeResult,
} from '../storage/hybridStore';
import { isSupabaseConfigured } from '../storage/supabaseClient';
import { mergeBoxIds } from './boxScores';
import type { PersistController } from './persistController';

export interface CatchUpResult {
  snapshot: LeagueSnapshot;
  boxScores: Record<string, GameSimulationResult>;
  daysSimulated: number;
  serverTime: ServerTimeResult;
  saveFailed: boolean;
  saveError?: string;
  /** Shared box-score game ids from the cloud side table, when pulled. */
  sharedBoxScoreIds?: string[];
  /** Cloud membership/access check failed (removed or denied). */
  accessBlocked?: boolean;
  /** Terminal error returned by a cloud push during catch-up. */
  accessError?: string;
  /** Error code for the terminal push failure, when known. */
  accessErrorCode?: string;
}

export function useCatchUpServerDays(controller: PersistController) {
  // Ids of every box score in local storage (full history isn't held in
  // memory — individual games are fetched on demand via handleLoadBoxScore)
  const [boxScoreIds, setBoxScoreIds] = useState<ReadonlySet<string>>(new Set());

  // Merge newly-produced box score ids into the known-id set
  const rememberBoxIds = useCallback(
    (record: Record<string, GameSimulationResult>) => {
      setBoxScoreIds((prev) => mergeBoxIds(prev, record));
    },
    []
  );

  // Server-day catch-up can span many 5-day batches when the app hasn't
  // been opened in a while. Loops until the league is current (or a sane
  // cap), yielding between batches so the UI stays responsive.
  const catchUpServerDays = useCallback(
    async (
      snap: LeagueSnapshot,
      boxes: Record<string, GameSimulationResult>,
      onProgress?: (label: string) => void
    ): Promise<CatchUpResult> => {
      let cur = snap;
      let curBoxes = boxes;
      let daysSimulated = 0;
      let saveFailed = false;
      let saveError: string | undefined;
      let accessError: string | undefined;
      let accessErrorCode: string | undefined;
      // Single-player leagues (`multiplayer === false`) stay fully local.
      const leagueCloud = isSupabaseConfigured && snap.league.multiplayer !== false;
      let serverTime = await fetchServerTime(leagueCloud);
      if (leagueCloud) {
        await controller.chain;
        if (controller.conflictPromptOpen) {
          return { snapshot: cur, boxScores: curBoxes, daysSimulated, serverTime, saveFailed, saveError };
        }
        if (controller.hasPendingPush()) {
          // An offline change (from this session or a previous launch) must
          // be pushed / rebased before any pull or simulation can replace it.
          await controller.retryPendingPush();
          const latest =
            controller.latest && controller.latest.league.id === snap.league.id
              ? controller.latest
              : cur;
          if (latest !== cur) {
            cur = latest;
            curBoxes = { ...curBoxes, ...(cur.sharedBoxScores ?? {}) };
          }
          if (controller.conflictPromptOpen || controller.hasPendingPush()) {
            return { snapshot: cur, boxScores: curBoxes, daysSimulated, serverTime, saveFailed, saveError };
          }
          if (snap.league.serverManagedClock) {
            // retryPendingPush already synced / merged the newest snapshot.
            return { snapshot: cur, boxScores: curBoxes, daysSimulated, serverTime, saveFailed, saveError };
          }
        }
      }
      if (leagueCloud && snap.league.serverManagedClock) {
        const seq = controller.seq;
        await controller.chain;
        // Cheap rev probe first: foregrounding the app used to pull the full
        // state_json (and the box-score payload in-season) every time, even
        // when the cloud row hadn't moved.
        const remoteRev = await fetchLeagueRev(snap.league.id);
        if (remoteRev !== null && remoteRev <= (snap.cloudRev ?? -1)) {
          return {
            snapshot: cur,
            boxScores: curBoxes,
            daysSimulated,
            serverTime,
            saveFailed,
            saveError,
          };
        }
        // Pull is ids-only now: per-game box rows lazy-load on demand via
        // handleLoadBoxScore, so foreground refresh never bulk-downloads the
        // ~2.4MB payload. includeBoxScores is kept for call-site compatibility.
        const pulled = await pullLeagueFromCloud(snap.league.id, snap.userTeamId, false, {
          includeBoxScores: !snap.offseason,
          localPrefs: {
            watchlistIds: snap.watchlistIds,
            newsSeenKey: snap.newsSeenKey,
          },
        });
        if (pulled.snapshot && seq === controller.seq &&
            (pulled.snapshot.cloudRev ?? 0) >= (snap.cloudRev ?? 0)) {
          cur = pulled.snapshot;
          curBoxes = { ...curBoxes, ...(cur.sharedBoxScores ?? {}) };
          const saved = await saveLocalSnapshot(cur);
          const ids = await saveLocalBoxScores(cur.sharedBoxScores ?? {});
          if (ids) setBoxScoreIds(new Set(ids));
          if (!saved.ok || ids === null) {
            saveFailed = true;
            saveError = saved.error ?? 'Could not cache shared league data.';
          }
          controller.recordCloudRev(cur);
          controller.markCloudSynced(cur);
          controller.clearPendingPush();
          return {
            snapshot: cur,
            boxScores: curBoxes,
            daysSimulated,
            serverTime,
            saveFailed,
            saveError,
            sharedBoxScoreIds: pulled.sharedBoxScoreIds,
          };
        }
        return { snapshot: cur, boxScores: curBoxes, daysSimulated, serverTime, saveFailed, saveError };
      }
      // 15 iterations x 5 days = 75 days max per call
      for (let i = 0; i < 15; i++) {
        onProgress?.(
          daysSimulated > 0
            ? `Catching up — ${daysSimulated} day${daysSimulated === 1 ? '' : 's'} simulated...`
            : 'Catching up...'
        );
        await new Promise((r) => setTimeout(r, 0));
        const res = await checkAndAdvanceServerDays(
          cur,
          curBoxes,
          async (label) => {
            onProgress?.(label);
            await new Promise((r) => setTimeout(r, 0));
          },
          serverTime
        );
        serverTime = res.serverTime;
        daysSimulated += res.daysSimulated;
        cur = res.snapshot;
        curBoxes = res.boxScores;
        if (res.saveFailed) {
          saveFailed = true;
          saveError = res.saveError ?? saveError;
        }
        if (res.accessError) {
          accessError = res.accessError;
          accessErrorCode = res.accessErrorCode;
          if (leagueCloud) controller.setOffline(false);
          break;
        }
        if (leagueCloud) {
          if (res.conflict) controller.setOffline(false);
          else if (res.cloudSynced !== undefined) controller.setOffline(!res.cloudSynced);
          if (!res.conflict && res.cloudSynced === false && res.daysSimulated > 0) {
            // Simulated locally but the cloud push failed: keep it queued so a
            // later pull cannot silently replace those days.
            controller.markPendingPush(cur);
          }
        }
        // Keep the cloud revision and synced snapshot in step with catch-up
        // (push, pull-on-conflict, or an unchanged local mode snapshot).
        controller.recordCloudRev(cur);
        if (res.cloudSynced === true || res.conflict) {
          controller.clearPendingPush();
          controller.markCloudSynced(cur);
        } else if (leagueCloud && res.cloudSynced === undefined && res.daysSimulated === 0) {
          // Nothing was pushed or simulated: cur is the freshly pulled cloud row
          // (or the already-synced local copy), so it is the new merge base.
          controller.markCloudSynced(cur);
        }
        if (res.daysSimulated === 0) break;
        await new Promise((r) => setTimeout(r, 30));
      }
      if (daysSimulated > 0) {
        // Use the stored index so box-score ids dropped at the cap leave the set.
        const storedIds = await listStoredBoxScoreIds();
        setBoxScoreIds(new Set(storedIds));
      } else {
        rememberBoxIds(curBoxes);
      }
      return {
        snapshot: cur,
        boxScores: curBoxes,
        daysSimulated,
        serverTime,
        saveFailed,
        saveError,
        ...(accessError ? { accessError, accessErrorCode, accessBlocked: true } : {}),
      };
    },
    [rememberBoxIds, controller]
  );

  return { boxScoreIds, setBoxScoreIds, rememberBoxIds, catchUpServerDays };
}
