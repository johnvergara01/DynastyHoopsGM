/**
 * Player motivations (pure functions).
 *
 * Every player has one off-court priority stored on `Player.motivation`:
 *  - money: wants the biggest contract; asks for more and tests the market.
 *  - winning: wants to win; morale tracks team results and he will not re-sign
 *    with a losing team.
 *  - stats: wants minutes and numbers; morale tracks his role and he will not
 *    re-sign while stuck on the bench.
 *  - loyalty: wants to stay; happier with his team, cheaper to keep.
 *  - security: wants a long guaranteed deal; prefers (and pays for) length.
 *
 * Absent motivation (old saves before migration, neutral test players) has no
 * effect. New players get a motivation from a deterministic hash of their id,
 * so rookies never change the seeded random stream.
 */
import type { Player, PlayerMotivation, Team } from './types';

export type { PlayerMotivation } from './types';

export const PLAYER_MOTIVATIONS: readonly PlayerMotivation[] = [
  'money',
  'winning',
  'stats',
  'loyalty',
  'security',
];

export const MOTIVATION_LABELS: Record<PlayerMotivation, string> = {
  money: 'Money',
  winning: 'Winning',
  stats: 'Stats',
  loyalty: 'Loyalty',
  security: 'Security',
};

export const MOTIVATION_DESCRIPTIONS: Record<PlayerMotivation, string> = {
  money: 'wants the biggest contract',
  winning: 'wants to play for a winner',
  stats: 'wants minutes and big numbers',
  loyalty: 'wants to stay with his team',
  security: 'wants a long guaranteed deal',
};

/** Share of new players with each motivation (the weights total 1). */
const MOTIVATION_MIX: { motivation: PlayerMotivation; weight: number }[] = [
  { motivation: 'money', weight: 0.28 },
  { motivation: 'winning', weight: 0.24 },
  { motivation: 'stats', weight: 0.2 },
  { motivation: 'loyalty', weight: 0.16 },
  { motivation: 'security', weight: 0.12 },
];

/** Deterministic 0..1 hash of a key, so motivations never change for a player id. */
function hash01(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Motivation assigned to a player id (deterministic, weighted). */
export function motivationForId(id: string): PlayerMotivation {
  const roll = hash01(`motivation:${id}`);
  let acc = 0;
  for (const m of MOTIVATION_MIX) {
    acc += m.weight;
    if (roll < acc) return m.motivation;
  }
  return 'money';
}

/** Current motivation, or null when absent or malformed (neutral player). */
export function getMotivation(player: Player): PlayerMotivation | null {
  const raw = player.motivation;
  return raw && (PLAYER_MOTIVATIONS as readonly string[]).includes(raw) ? raw : null;
}

/** Expected rotation minutes from overall (same rule as the morale model). */
export function expectedRotationMinutes(player: Player): number {
  return clamp(16 + (player.ratings.overall - 70) * 0.9, 0, 34);
}

/** Multiplier on the contract ask from motivation. */
export function motivationAskFactor(player: Player): number {
  switch (getMotivation(player)) {
    case 'money':
      return 1.12;
    case 'stats':
      return 1.05;
    case 'loyalty':
      return 0.94;
    default:
      return 1;
  }
}

/** Overall rating at which a player is treated as a star (same as CPU_STAR_RESIGN_OVR). */
export const MOTIVATION_STAR_OVR = 86;

/** Multiplier on a CPU team's chance to re-sign the player. */
export function motivationResignFactor(player: Player): number {
  switch (getMotivation(player)) {
    case 'money':
      // Stars still re-sign most of the time when the team pays the max; role
      // players who want money test the market.
      return player.ratings.overall >= MOTIVATION_STAR_OVR ? 0.85 : 0.65;
    case 'loyalty':
      return 1.3;
    case 'security':
      return 1.05;
    default:
      return 1;
  }
}

/** Role promised to a player by his current team this season, if any. */
export function rolePromiseFor(player: Player, team: Team | undefined): 'starter' | 'sixthMan' | null {
  if (!team?.rolePromises) return null;
  return team.rolePromises.find((promise) => promise.playerId === player.id)?.role ?? null;
}

/**
 * Whether the team is keeping a role promise: true when kept, false when
 * broken, null when no promise exists. An injured player is not treated as a
 * broken promise while he recovers.
 */
export function rolePromiseKept(player: Player, team: Team | undefined): boolean | null {
  const role = rolePromiseFor(player, team);
  if (!role || !team) return null;
  if (
    (player.injury && player.injury.daysRemaining > 0) ||
    (player.injuryReturnGames ?? 0) > 0
  ) {
    return true;
  }
  const starts = (team.startingLineupIds ?? []).includes(player.id);
  if (role === 'starter') return starts || player.rotationMinutes >= 28;
  return player.rotationMinutes >= 18;
}

/**
 * Why the player will not re-sign or extend with this team (a lowercase
 * phrase for UI/news), or null when he is open to staying. Winning players
 * walk from losing teams; stats players walk when their role is too small.
 * A broken role promise makes any player think about leaving.
 */
export function motivationWantsOutReason(
  player: Player,
  team: Team | undefined
): string | null {
  if (!team) return null;
  if (rolePromiseKept(player, team) === false) return 'the team broke a role promise';
  const motivation = getMotivation(player);
  if (motivation === 'winning') {
    const games = team.wins + team.losses;
    const winPct = games > 0 ? team.wins / games : 0.5;
    if (games >= 10) {
      if (winPct <= 0.4) return 'he wants to play for a winner';
    } else if (team.franchisePlan?.direction === 'rebuilding') {
      return 'he wants to play for a winner';
    }
  }
  if (motivation === 'stats') {
    if (player.rotationMinutes < expectedRotationMinutes(player) * 0.5) {
      return 'he wants a bigger role';
    }
  }
  return null;
}
