import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { getOnTheClock } from '../src/engine/draft';
import type { LeagueSnapshot } from '../src/engine/types';

export function draftPushEvent(snapshot: LeagueSnapshot) {
  const slot = getOnTheClock(snapshot.offseason);
  if (!slot) return null;
  const team = snapshot.teams.find((t) => t.id === slot.teamId);
  if (!team?.ownerUserId || team.cpuAutopilot) return null;
  return {
    route: snapshot.league.id + ':' + team.id,
    event: [snapshot.league.id, snapshot.league.seasonYear, slot.pick, team.id].join(':'),
    leagueId: snapshot.league.id,
    teamId: team.id,
    pick: slot.pick,
  };
}

/** Routes registered by GMs in the app, keyed `leagueId:teamId` like DRAFT_PUSH_ROUTES. */
export function snapshotPushRoutes(snapshot: LeagueSnapshot): Record<string, string> {
  const routes: Record<string, string> = {};
  for (const team of snapshot.teams) {
    if (team.draftPushToken && /^(Expo|Exponent)PushToken\[.+\]$/.test(team.draftPushToken)) {
      routes[`${snapshot.league.id}:${team.id}`] = team.draftPushToken;
    }
  }
  return routes;
}

// ---------------------------------------------------------------------------
// Delivery state: which draft-push events were sent, their Expo ticket ids and
// receipt outcomes. The state file used to be a plain list of event ids; the
// parser still accepts that shape.
// ---------------------------------------------------------------------------

export interface PushSentRecord {
  ticketId?: string;
  sentAt: string;
  /** 'ok' or an error description once Expo reports the receipt. */
  receipt?: string;
}

export interface PushState {
  sent: Record<string, PushSentRecord>;
}

const MAX_SENT_RECORDS = 10000;
/** Expo asks clients to wait ~15 minutes before fetching receipts. */
export const RECEIPT_MIN_AGE_MS = 15 * 60 * 1000;

export function parsePushState(raw: unknown): PushState {
  const sent: Record<string, PushSentRecord> = {};
  if (Array.isArray(raw)) {
    for (const eventId of raw) {
      if (typeof eventId === 'string') sent[eventId] = { sentAt: new Date(0).toISOString() };
    }
    return { sent };
  }
  if (raw && typeof raw === 'object') {
    const record = (raw as { sent?: unknown }).sent;
    if (record && typeof record === 'object') {
      for (const [eventId, value] of Object.entries(record as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') continue;
        const v = value as Partial<PushSentRecord>;
        sent[eventId] = {
          sentAt: typeof v.sentAt === 'string' ? v.sentAt : new Date(0).toISOString(),
          ...(typeof v.ticketId === 'string' ? { ticketId: v.ticketId } : {}),
          ...(typeof v.receipt === 'string' ? { receipt: v.receipt } : {}),
        };
      }
    }
  }
  return { sent };
}

function pruneSent(sent: Record<string, PushSentRecord>): Record<string, PushSentRecord> {
  const entries = Object.entries(sent)
    .sort((a, b) => Date.parse(b[1].sentAt) - Date.parse(a[1].sentAt))
    .slice(0, MAX_SENT_RECORDS);
  return Object.fromEntries(entries);
}

async function readPushState(statePath: string): Promise<PushState> {
  try {
    return parsePushState(JSON.parse(await readFile(statePath, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { sent: {} };
  }
}

async function writePushState(statePath: string, state: PushState): Promise<void> {
  await mkdir(dirname(statePath), { recursive: true });
  await writeFile(statePath + '.tmp', JSON.stringify({ sent: pruneSent(state.sent) }));
  await rename(statePath + '.tmp', statePath);
}

export interface ExpoReceipt {
  status?: string;
  message?: string;
  details?: { error?: string };
}

/** Ticket ids old enough to have a receipt and not yet recorded. */
export function pendingReceiptIds(state: PushState, nowMs: number): string[] {
  const ids: string[] = [];
  for (const record of Object.values(state.sent)) {
    if (!record.ticketId || record.receipt) continue;
    const sentMs = Date.parse(record.sentAt);
    if (Number.isFinite(sentMs) && nowMs - sentMs >= RECEIPT_MIN_AGE_MS) ids.push(record.ticketId);
  }
  return ids;
}

/** Fold Expo getReceipts results back into the state (matched by ticket id). */
export function applyReceiptResults(
  state: PushState,
  receipts: Record<string, ExpoReceipt>
): { state: PushState; failures: string[] } {
  const byTicket = new Map<string, string>();
  for (const [eventId, record] of Object.entries(state.sent)) {
    if (record.ticketId && !record.receipt) byTicket.set(record.ticketId, eventId);
  }
  const sent = { ...state.sent };
  const failures: string[] = [];
  for (const [ticketId, receipt] of Object.entries(receipts)) {
    const eventId = byTicket.get(ticketId);
    if (!eventId) continue;
    const record = sent[eventId];
    if (receipt.status === 'ok') {
      sent[eventId] = { ...record, receipt: 'ok' };
    } else {
      const reason = receipt.details?.error ?? receipt.message ?? 'unknown error';
      sent[eventId] = { ...record, receipt: `error: ${reason}` };
      failures.push(`${eventId}: ${reason}`);
    }
  }
  return { state: { sent }, failures };
}

/** Optional delivery for opted-in device routes (snapshot registrations plus operator overrides). */
export async function deliverDraftPush(snapshot: LeagueSnapshot) {
  const routesJson = process.env.DRAFT_PUSH_ROUTES;
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  const event = draftPushEvent(snapshot);
  if (!statePath || !event) return;
  const routes = {
    ...snapshotPushRoutes(snapshot),
    ...(routesJson ? (JSON.parse(routesJson) as Record<string, string>) : {}),
  };
  if (!routes[event.route]) return;
  const token = routes[event.route];
  if (!token || !/^(Expo|Exponent)PushToken\[.+\]$/.test(token)) return;
  const state = await readPushState(statePath);
  if (state.sent[event.event]) return;
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      to: token, title: 'Your draft pick', body: 'You are on the clock for pick ' + event.pick + '.',
      channelId: 'draft', data: { kind: 'draft', leagueId: event.leagueId, teamId: event.teamId },
    }),
  });
  if (!response.ok) throw new Error('Draft push request failed.');
  const result = await response.json() as { data?: { status?: string; id?: string } };
  if (result.data?.status !== 'ok') throw new Error('Draft push was not accepted.');
  state.sent[event.event] = {
    sentAt: new Date().toISOString(),
    ...(typeof result.data.id === 'string' ? { ticketId: result.data.id } : {}),
  };
  await writePushState(statePath, state);
}

/** Poll Expo receipts for sent pushes and record the outcome. Safe to call every tick. */
export async function checkDraftPushReceipts(): Promise<void> {
  const statePath = process.env.DRAFT_PUSH_STATE_PATH;
  if (!statePath) return;
  const state = await readPushState(statePath);
  const ids = pendingReceiptIds(state, Date.now());
  if (!ids.length) return;
  // Expo accepts at most 1000 ticket ids per receipt request.
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const chunk = ids.slice(offset, offset + 1000);
    const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ids: chunk }),
    });
    if (!response.ok) throw new Error('Draft push receipt request failed.');
    const result = await response.json() as { data?: Record<string, ExpoReceipt> };
    const applied = applyReceiptResults(state, result.data ?? {});
    for (const failure of applied.failures) console.error(`Draft push receipt: ${failure}`);
    state.sent = applied.state.sent;
  }
  await writePushState(statePath, state);
}
