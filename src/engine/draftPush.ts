/**
 * Draft-push delivery logic shared by the Node clock script
 * (scripts/draftPush.ts, file-backed state) and the Supabase edge function
 * (KV-table state). Pure helpers plus fetch-based send/receipt calls that
 * take an injected PushStateStore — no fs or env access here.
 */
import { getOnTheClock } from './draft';
import { getSeasonPhase } from './playoffs';
import { tradeDeadlineDay } from './schedule';
import type { LeagueSnapshot } from './types';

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

/** Persistence for push state (file on Node, KV table on the edge function). */
export interface PushStateStore {
  load(): Promise<PushState>;
  save(state: PushState): Promise<void>;
}

export const MAX_SENT_RECORDS = 10000;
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

// ---------------------------------------------------------------------------
// League alerts: every actionable event that should push to a claimed team's
// registered device. `route` is the `leagueId:teamId` key into the push-token
// routes; `event` is the dedup key stored in PushState.
// ---------------------------------------------------------------------------

export interface LeaguePushEvent {
  route: string;
  event: string;
  channel: 'draft' | 'league';
  title: string;
  body: string;
  data: Record<string, string>;
}

/** Push-worthy events awaiting a response, one per recipient team. */
export function leaguePushEvents(snapshot: LeagueSnapshot): LeaguePushEvent[] {
  const leagueId = snapshot.league.id;
  const seasonYear = snapshot.league.seasonYear;
  const events: LeaguePushEvent[] = [];
  const teamById = new Map(snapshot.teams.map((t) => [t.id, t]));
  const humanTeam = (id: string) => {
    const team = teamById.get(id);
    return team?.ownerUserId && !team.cpuAutopilot ? team : null;
  };
  const teamName = (id: string) => {
    const team = teamById.get(id);
    return team ? `${team.city} ${team.name}` : id;
  };

  const draft = draftPushEvent(snapshot);
  if (draft) {
    events.push({
      route: draft.route,
      event: draft.event,
      channel: 'draft',
      title: 'Your draft pick',
      body: 'You are on the clock for pick ' + draft.pick + '.',
      data: { kind: 'draft', leagueId, teamId: draft.teamId },
    });
  }

  const offers = [...(snapshot.pendingTradeOffers ?? [])];
  if (snapshot.pendingTradeOffer) offers.push(snapshot.pendingTradeOffer);
  const seenOffers = new Set<string>();
  for (const offer of offers) {
    if (seenOffers.has(offer.id) || !humanTeam(offer.toTeamId)) continue;
    seenOffers.add(offer.id);
    events.push({
      route: `${leagueId}:${offer.toTeamId}`,
      event: `offer:${leagueId}:${seasonYear}:${offer.id}`,
      channel: 'league',
      title: 'Trade offer',
      body: `${teamName(offer.fromTeamId)} wants to trade with you.`,
      data: { kind: 'trade-offer', leagueId, teamId: offer.toTeamId, offerId: offer.id },
    });
  }

  for (const trade of snapshot.pendingUserTrades ?? []) {
    if (!humanTeam(trade.toTeamId)) continue;
    events.push({
      route: `${leagueId}:${trade.toTeamId}`,
      event: `user-trade:${leagueId}:${seasonYear}:${trade.id}`,
      channel: 'league',
      title: 'Trade proposal',
      body: `${teamName(trade.fromTeamId)} proposed a trade — open the Trade tab to accept or decline.`,
      data: { kind: 'trade-proposal', leagueId, teamId: trade.toTeamId, tradeId: trade.id },
    });
  }

  for (const alert of snapshot.leagueAlerts ?? []) {
    if (!humanTeam(alert.teamId)) continue;
    events.push({
      route: `${leagueId}:${alert.teamId}`,
      event: `alert:${leagueId}:${alert.id}`,
      channel: 'league',
      title: alert.title,
      body: alert.body,
      data: { kind: alert.kind, leagueId, teamId: alert.teamId },
    });
  }

  for (const offer of snapshot.pendingThreeTeamTrades ?? []) {
    for (const teamId of offer.teamIds) {
      if (offer.approvedTeamIds.includes(teamId) || !humanTeam(teamId)) continue;
      events.push({
        route: `${leagueId}:${teamId}`,
        event: `three-team:${leagueId}:${seasonYear}:${offer.id}:${teamId}`,
        channel: 'league',
        title: 'Three-team trade',
        body: `A three-team trade proposed by ${teamName(offer.proposerTeamId)} needs your approval.`,
        data: { kind: 'three-team', leagueId, teamId, tradeId: offer.id },
      });
    }
  }

  if (snapshot.schedule.length > 0 && getSeasonPhase(snapshot) === 'regular') {
    const deadlineDay = tradeDeadlineDay(snapshot.schedule);
    const daysLeft = deadlineDay - snapshot.league.currentGameDay;
    // One reminder per bucket: a week out, three days out, and the final day.
    const bucket = daysLeft > 7 ? 0 : daysLeft > 3 ? 7 : daysLeft > 1 ? 3 : daysLeft >= 0 ? 1 : 0;
    if (bucket > 0) {
      for (const team of snapshot.teams) {
        if (!team.ownerUserId || team.cpuAutopilot) continue;
        events.push({
          route: `${leagueId}:${team.id}`,
          event: `deadline:${leagueId}:${seasonYear}:${deadlineDay}:${team.id}:t${bucket}`,
          channel: 'league',
          title: 'Trade deadline soon',
          body: `Trades close after Game Day ${deadlineDay} — ${daysLeft} day${daysLeft === 1 ? '' : 's'} left.`,
          data: { kind: 'deadline', leagueId, teamId: team.id },
        });
      }
    }
  }

  return events;
}

/**
 * Deliver every pending league alert to opted-in routes in a single batched
 * Expo request. No-op without push state or pending events.
 */
export async function deliverLeaguePushes(
  snapshot: LeagueSnapshot,
  store: PushStateStore,
  operatorRoutesJson?: string
): Promise<void> {
  const events = leaguePushEvents(snapshot);
  if (!events.length) return;
  const routes = {
    ...snapshotPushRoutes(snapshot),
    ...(operatorRoutesJson ? (JSON.parse(operatorRoutesJson) as Record<string, string>) : {}),
  };
  const state = await store.load();
  const pending: { event: LeaguePushEvent; token: string }[] = [];
  for (const event of events) {
    if (state.sent[event.event]) continue;
    const token = routes[event.route];
    if (token && /^(Expo|Exponent)PushToken\[.+\]$/.test(token)) pending.push({ event, token });
  }
  if (!pending.length) return;
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(
      pending.map(({ event, token }) => ({
        to: token,
        title: event.title,
        body: event.body,
        channelId: event.channel,
        data: event.data,
      }))
    ),
  });
  if (!response.ok) throw new Error('League push request failed.');
  const result = await response.json() as {
    data?: ({ status?: string; id?: string; message?: string; details?: { error?: string } } | undefined)[];
  };
  const tickets = Array.isArray(result.data) ? result.data : [];
  const now = new Date().toISOString();
  pending.forEach(({ event }, i) => {
    const ticket = tickets[i];
    if (ticket?.status === 'ok') {
      state.sent[event.event] = {
        sentAt: now,
        ...(typeof ticket.id === 'string' ? { ticketId: ticket.id } : {}),
      };
    } else {
      // Rejected tickets (bad token, etc.) are recorded so they are not retried forever.
      const reason = ticket?.details?.error ?? ticket?.message ?? 'rejected';
      state.sent[event.event] = { sentAt: now, receipt: `error: ${reason}` };
    }
  });
  await store.save({ sent: pruneSent(state.sent) });
}

/** Send the on-the-clock draft push for opted-in routes. No-op without state. */
export async function deliverDraftPush(
  snapshot: LeagueSnapshot,
  store: PushStateStore,
  operatorRoutesJson?: string
): Promise<void> {
  const event = draftPushEvent(snapshot);
  if (!event) return;
  const routes = {
    ...snapshotPushRoutes(snapshot),
    ...(operatorRoutesJson ? (JSON.parse(operatorRoutesJson) as Record<string, string>) : {}),
  };
  if (!routes[event.route]) return;
  const token = routes[event.route];
  if (!token || !/^(Expo|Exponent)PushToken\[.+\]$/.test(token)) return;
  const state = await store.load();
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
  await store.save({ sent: pruneSent(state.sent) });
}

/** Poll Expo receipts for sent pushes and record the outcome. Safe to call every tick. */
export async function checkDraftPushReceipts(store: PushStateStore): Promise<void> {
  const state = await store.load();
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
  await store.save({ sent: pruneSent(state.sent) });
}
