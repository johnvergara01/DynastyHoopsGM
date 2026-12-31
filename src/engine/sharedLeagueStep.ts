import { advanceLiveDraft } from './liveDraft';
import { simulateLeagueDay } from './leagueDay';
import { advanceOffseasonClock } from './offseasonClock';
import { resolveThreeTeamProposals } from './pendingThreeTeamTrades';
import { getSeasonPhase } from './playoffs';
import { updateTeamInactivity } from './teamControl';
import type { GameSimulationResult } from './simulateGame';
import type { LeagueSnapshot } from './types';

/** Run synchronous simulation with a repeatable stream for this league tick. */
export function withLeagueRandom<T>(key: string, run: () => T): T {
  let state = 2166136261;
  for (let i = 0; i < key.length; i++) state = Math.imul(state ^ key.charCodeAt(i), 16777619);
  const original = Math.random;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  try { return run(); } finally { Math.random = original; }
}

/** Advance the shared league independently of the device requesting the tick. */
export function stepSharedLeague(snapshot: LeagueSnapshot, dueMs: number) {
  const localTeamId = snapshot.userTeamId;
  const legacyOfferTeamId = snapshot.teams.find((t) => t.ownerUserId)?.id ?? localTeamId;
  const normalized = updateTeamInactivity({
    ...snapshot,
    userTeamId: '',
    pendingTradeOffers: [
      ...(snapshot.pendingTradeOffers ?? []).filter((o) => o.id !== snapshot.pendingTradeOffer?.id),
      ...(snapshot.pendingTradeOffer ? [snapshot.pendingTradeOffer] : []),
    ],
    pendingTradeOffer: null,
    offseason: snapshot.offseason ? {
      ...snapshot.offseason,
      userOffers: snapshot.offseason.userOffers?.map((o) => ({ ...o, teamId: o.teamId ?? legacyOfferTeamId })),
    } : snapshot.offseason,
  }, dueMs);
  const key = [snapshot.league.id, snapshot.league.seasonYear, snapshot.league.currentGameDay,
    snapshot.offseason?.phase ?? 'season', dueMs].join(':');
  const step = withLeagueRandom(key, () => {
    const phase = getSeasonPhase(normalized);
    return phase === 'regular' || phase === 'playoffs'
      ? simulateLeagueDay(normalized, false)
      : advanceOffseasonClock(normalized, false);
  });
  const boxes = { ...(snapshot.sharedBoxScores ?? {}), ...('results' in step ? step.results as Record<string, GameSimulationResult> : {}) };
  const recentBoxes = Object.fromEntries(Object.entries(boxes).slice(-120));
  return {
    ...step,
    snapshot: { ...step.snapshot, sharedBoxScores: recentBoxes, userTeamId: localTeamId, lastSyncedAt: new Date(dueMs).toISOString() },
  };
}


/** Advance ready three-team deals, then CPU and expired draft slots, using the same stream on every runner. */
export function stepSharedDraft(snapshot: LeagueSnapshot, nowMs: number) {
  const key = [snapshot.league.id, snapshot.league.seasonYear, 'draft',
    snapshot.offseason?.draftOrder.find((p) => !p.playerId)?.pick].join(':');
  return withLeagueRandom(key, () => {
    const resolved = resolveThreeTeamProposals(snapshot);
    const step = advanceLiveDraft(resolved, nowMs);
    return { snapshot: step.snapshot, changed: step.changed || resolved !== snapshot };
  });
}
