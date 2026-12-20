import {
  ActionResult,
  capScaleFor,
  estimateFreeAgentSalary,
  MAX_ROSTER_SIZE,
} from './gmActions';
import { LeagueSnapshot, Team, WaiverEntry } from './types';

/** Days a waived player stays on the wire before becoming a free agent. */
/** Days a waived player stays on the wire before clearing (3 game days). */
export const WAIVER_WINDOW_DAYS = 3;

/** Max players a CPU team may carry when claiming (full 15-man roster allowed). */
const CPU_WAIVER_ROSTER_CAP = MAX_ROSTER_SIZE;

export interface WaiverProcessResult {
  snapshot: LeagueSnapshot;
  /** News lines for the league ticker */
  news: string[];
}

/** Worst-record-first claim order across the whole league (1 = first to claim). */
export function getWaiverPriorityOrder(teams: Team[]): Team[] {
  // Teams that have not played yet have no win percentage: rank them as the
  // worst record (ahead of teams that already played) instead of as .500.
  const pct = (t: Team) =>
    t.wins + t.losses > 0 ? t.wins / (t.wins + t.losses) : 0;
  return [...teams].sort((a, b) => {
    const byPct = pct(a) - pct(b);
    if (byPct !== 0) return byPct;
    const byGames = a.wins + a.losses - (b.wins + b.losses);
    if (byGames !== 0) return byGames;
    return a.wins - b.wins;
  });
}

/** The user's waiver claim rank (1 = next to claim). Null without a user team. */
export function getWaiverClaimRank(snapshot: LeagueSnapshot): number | null {
  const order = getWaiverPriorityOrder(snapshot.teams);
  const idx = order.findIndex((t) => t.id === snapshot.userTeamId);
  return idx >= 0 ? idx + 1 : null;
}

/**
 * The user claims a player off the wire. Allowed any time before expiry —
 * CPU teams still respect priority order and won't claim "through" the user.
 */
export function claimWaiverPlayer(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  const entry = (snapshot.waivers ?? []).find((w) => w.playerId === playerId);
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!entry || !player || !player.onWaivers || player.teamId !== null) {
    return { ok: false, error: 'Player is not on waivers.' };
  }
  if (snapshot.league.currentGameDay >= entry.expiresGameDay) {
    return { ok: false, error: 'The waiver window has already expired.' };
  }
  const roster = snapshot.players.filter((p) => p.teamId === snapshot.userTeamId);
  if (roster.length >= MAX_ROSTER_SIZE) {
    return { ok: false, error: `Roster full (${MAX_ROSTER_SIZE} max).` };
  }

  const salary = estimateFreeAgentSalary(
    player,
    capScaleFor(snapshot.league.salaryCap)
  );
  const name = `${player.firstName} ${player.lastName}`;
  const newsItem = {
    text: `You claim ${name} off waivers (${player.position}, ${player.ratings.overall} OVR)`,
    seasonYear: snapshot.league.seasonYear,
    gameDay: snapshot.league.currentGameDay,
  };

  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) =>
        p.id === playerId
          ? {
              ...p,
              teamId: snapshot.userTeamId,
              rotationMinutes: 8,
              onWaivers: false,
              contract: {
                annualSalary: salary,
                yearsRemaining: 2,
                playerOption: false,
              },
            }
          : p
      ),
      waivers: (snapshot.waivers ?? []).filter((w) => w.playerId !== playerId),
      news: [newsItem, ...(snapshot.news ?? [])].slice(0, 100),
      lastSyncedAt: new Date().toISOString(),
    },
  };
}

/**
 * Processes the waiver wire once per game day:
 * - expired entries convert the player to a regular free agent
 * - otherwise CPU teams claim in worst-record-first priority order (one claim
 *   per team per day). Teams ranked *behind* the user in priority cannot claim
 *   an entry while the user still holds claim priority on it — the player
 *   stays on the wire for the user (or expires to free agency).
 */
export function processWaiversDay(snapshot: LeagueSnapshot): WaiverProcessResult {
  const entries = snapshot.waivers ?? [];
  if (entries.length === 0) return { snapshot, news: [] };

  const day = snapshot.league.currentGameDay;
  const capScale = capScaleFor(snapshot.league.salaryCap);
  const news: string[] = [];
  let players = snapshot.players;
  const remaining: WaiverEntry[] = [];
  const claimedToday = new Set<string>();

  // Worst teams get first claim priority; the user's slot pauses CPU claims
  // so lower-priority teams can't snipe a player the user could still claim.
  const priorityOrder = getWaiverPriorityOrder(snapshot.teams);

  for (const entry of entries) {
    const player = players.find((p) => p.id === entry.playerId);
    const name = player ? `${player.firstName} ${player.lastName}` : 'A player';

    if (!player || player.teamId !== null || !player.onWaivers) {
      // Stale entry (player already moved) — drop it
      continue;
    }

    if (day >= entry.expiresGameDay) {
      players = players.map((p) =>
        p.id === entry.playerId ? { ...p, onWaivers: false } : p
      );
      news.push(`${name} clears waivers and becomes a free agent`);
      continue;
    }

    // Try CPU claims in priority order — stopping at the user's slot
    let claimed = false;
    for (const team of priorityOrder) {
      if (team.id === snapshot.userTeamId) break;
      if (team.ownerUserId) continue;
      if (claimedToday.has(team.id)) continue;
      const roster = players.filter((p) => p.teamId === team.id);
      if (roster.length >= CPU_WAIVER_ROSTER_CAP) continue;

      // CPU rosters routinely operate over the cap in this engine, so claims
      // only require a roster spot; the contract is still priced at market.
      const salary = estimateFreeAgentSalary(player, capScale);

      players = players.map((p) =>
        p.id === entry.playerId
          ? {
              ...p,
              teamId: team.id,
              rotationMinutes: 8,
              onWaivers: false,
              contract: {
                annualSalary: salary,
                yearsRemaining: 2,
                playerOption: false,
              },
            }
          : p
      );
      claimedToday.add(team.id);
      claimed = true;
      news.push(
        `${team.city} ${team.name} claims ${name} off waivers (${player.position}, ${player.ratings.overall} OVR)`
      );
      break;
    }

    if (!claimed) remaining.push(entry);
  }

  if (remaining.length === entries.length && news.length === 0) {
    return { snapshot, news: [] };
  }

  return {
    snapshot: { ...snapshot, players, waivers: remaining },
    news,
  };
}
