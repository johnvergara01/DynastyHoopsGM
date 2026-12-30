/**
 * Node-side draft-push delivery: file-backed PushStateStore plus thin wrappers
 * around the shared logic in src/engine/draftPush.ts (also used by the
 * Supabase edge clock, which stores state in a KV table instead).
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  checkDraftPushReceipts as checkReceipts,
  deliverDraftPush as deliverPush,
  deliverLeaguePushes as deliverLeague,
  parsePushState,
  type PushState,
  type PushStateStore,
} from '../src/engine/draftPush';
import type { LeagueSnapshot } from '../src/engine/types';

export {
  applyReceiptResults,
  draftPushEvent,
  leaguePushEvents,
  parsePushState,
  pendingReceiptIds,
  RECEIPT_MIN_AGE_MS,
  snapshotPushRoutes,
} from '../src/engine/draftPush';
export type { ExpoReceipt, LeaguePushEvent, PushSentRecord, PushState } from '../src/engine/draftPush';

function fileStore(statePath: string): PushStateStore {
  return {
    async load(): Promise<PushState> {
      try {
        return parsePushState(JSON.parse(await readFile(statePath, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return { sent: {} };
      }
    },
    async save(state: PushState): Promise<void> {
      await mkdir(dirname(statePath), { recursive: true });
      await writeFile(statePath + '.tmp', JSON.stringify(state));
      await rename(statePath + '.tmp', statePath);
    },
  };
}

/** File-backed push state, or null when this runner has no state path configured. */
export function nodePushStore(): PushStateStore | null {
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  return statePath ? fileStore(statePath) : null;
}

/** Optional delivery for opted-in device routes (snapshot registrations plus operator overrides). */
export async function deliverDraftPush(snapshot: LeagueSnapshot) {
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  if (!statePath) return;
  await deliverPush(snapshot, fileStore(statePath), process.env.DRAFT_PUSH_ROUTES);
}

/** League alerts (draft pick, trade offers/proposals, deadline) for opted-in routes. */
export async function deliverLeaguePushes(snapshot: LeagueSnapshot) {
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  if (!statePath) return;
  await deliverLeague(snapshot, fileStore(statePath), process.env.DRAFT_PUSH_ROUTES);
}

/** Poll Expo receipts for sent pushes and record the outcome. Safe to call every tick. */
export async function checkDraftPushReceipts(): Promise<void> {
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  if (!statePath) return;
  await checkReceipts(fileStore(statePath));
}
