/**
 * Player morale and team chemistry (pure functions).
 *
 * Morale is a 0-100 number stored on `Player.morale` (absent = 70). It drifts
 * each game day toward a target set by team results and playing time relative
 * to the player's role. Team chemistry is the rotation's average morale and
 * makes a small, bounded change to a team's shooting in `simulateGame`.
 * Morale also nudges contract asks (`moraleAskFactor`).
 *
 * Everything here is deterministic (no Math.random) so tests are stable.
 */
import { expectedRotationMinutes, getMotivation, rolePromiseKept } from './motivation';
import type { LeagueSnapshot, Player, Team } from './types';

export const MORALE_BASELINE = 70;
export const MORALE_MIN = 0;
export const MORALE_MAX = 100;
/** Largest morale change per simulated day (points). */
export const MORALE_DAILY_STEP = 2;
/** Largest make-probability swing from chemistry (±1.5% around baseline). */
export const CHEMISTRY_SIM_SWING = 0.015;
/** Largest contract-ask swing from morale (±30% around baseline). */
export const MORALE_ASK_SWING = 0.3;
/**
 * Morale points from the baseline (70) that give the full ask swing: happy
 * players at 100+ ask 30% less, unhappy players at 20 or below ask 30% more.
 */
export const MORALE_ASK_RANGE = 50;
/**
 * Morale at or below this value: the player refuses to sign or re-sign any
 * contract (free agency, re-signing, extensions and two-way deals).
 */
export const MORALE_REFUSAL_THRESHOLD = 20;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/** Current morale (0-100); missing or malformed values read as the baseline. */
export function getMorale(player: Player): number {
  const raw = player.morale;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return MORALE_BASELINE;
  return clamp(raw, MORALE_MIN, MORALE_MAX);
}

/**
 * Team chemistry: average morale of the rotation (players with rotation
 * minutes > 0; if none, the top 8 by rotation minutes). Falls back to the
 * baseline when the roster is empty.
 */
export function teamChemistryFromRoster(roster: Player[]): number {
  if (roster.length === 0) return MORALE_BASELINE;
  let rotation = roster.filter((p) => p.rotationMinutes > 0);
  if (rotation.length === 0) {
    rotation = [...roster].sort((a, b) => b.rotationMinutes - a.rotationMinutes).slice(0, 8);
  }
  const avg = rotation.reduce((sum, p) => sum + getMorale(p), 0) / rotation.length;
  return Math.round(avg * 10) / 10;
}

/**
 * Multiplier on a team's effective shooting in the game sim. Exactly 1 at
 * baseline chemistry (70); ±1.5% at 30+ points away, clamped to that range.
 */
export function chemistrySimModifier(chemistry: number): number {
  const clamped = clamp(chemistry, MORALE_MIN, MORALE_MAX);
  if (clamped === MORALE_BASELINE) return 1;
  const delta = ((clamped - MORALE_BASELINE) / 30) * CHEMISTRY_SIM_SWING;
  return clamp(1 + delta, 1 - CHEMISTRY_SIM_SWING, 1 + CHEMISTRY_SIM_SWING);
}

/**
 * Contract ask / acceptance multiplier from morale: happy players ask less
 * (down to 0.70 at 100 morale), unhappy players ask more (up to 1.30 at 20
 * morale or below). Exactly 1 at the baseline of 70.
 */
export function moraleAskFactor(player: Player): number {
  const morale = getMorale(player);
  if (morale === MORALE_BASELINE) return 1;
  const delta = ((morale - MORALE_BASELINE) / MORALE_ASK_RANGE) * MORALE_ASK_SWING;
  return Math.round(clamp(1 - delta, 1 - MORALE_ASK_SWING, 1 + MORALE_ASK_SWING) * 1000) / 1000;
}

/**
 * Whether the player is too unhappy to sign or re-sign a contract. True when
 * his morale is at or below MORALE_REFUSAL_THRESHOLD.
 */
export function refusesContract(player: Player): boolean {
  return getMorale(player) <= MORALE_REFUSAL_THRESHOLD;
}

/**
 * Morale target for a player given his team. Drivers:
 *  - team winning percentage (0.500 is neutral), worth up to ±20 points;
 *  - rotation minutes vs an expectation from overall (a player with zero
 *    rotation minutes gets a clear penalty).
 * A free agent (no team) always targets the baseline.
 */
export function moraleTarget(player: Player, team: Team | undefined): number {
  if (!team) return MORALE_BASELINE;
  // Motivation changes what drives morale: winning-first players ride the
  // team record harder (and do not mind a smaller role), stats-first players
  // ride their minutes harder (and care less about wins), money-first players
  // care about neither. Loyal players stay happier; security-minded players
  // want a long deal.
  let winMult = 1;
  let minutesMult = 1;
  let flat = 0;
  switch (getMotivation(player)) {
    case 'winning':
      winMult = 1.6;
      minutesMult = 0.7;
      break;
    case 'stats':
      winMult = 0.6;
      minutesMult = 1.6;
      break;
    case 'money':
      winMult = 0.4;
      minutesMult = 0.5;
      break;
    case 'loyalty':
      winMult = 0.8;
      flat = 6;
      break;
    case 'security':
      winMult = 0.8;
      minutesMult = 0.8;
      flat =
        player.contract.yearsRemaining >= 3
          ? 4
          : player.contract.yearsRemaining <= 1
            ? -6
            : 0;
      break;
  }
  const promise = rolePromiseKept(player, team);
  if (promise === true) flat += 4;
  else if (promise === false) flat -= 14;
  const games = team.wins + team.losses;
  const winPct = games > 0 ? team.wins / games : 0.5;
  const winFactor = clamp((winPct - 0.5) * 40 * winMult, -26, 26);
  let minutesFactor: number;
  if (player.rotationMinutes <= 0) {
    minutesFactor = -15 * minutesMult;
  } else {
    // A 70 OVR player expects ~16 minutes; each overall point adds ~0.9 min.
    const expected = expectedRotationMinutes(player);
    minutesFactor = clamp((player.rotationMinutes - expected) * 0.6, -20, 12) * minutesMult;
  }
  return clamp(Math.round(MORALE_BASELINE + flat + winFactor + minutesFactor), 20, MORALE_MAX);
}

/**
 * One game day of morale drift for every player: the value moves toward the
 * player's target by at most MORALE_DAILY_STEP, rounded to whole points.
 * Rostered players use their team's record and their role; free agents drift
 * back to the baseline. Returns a new snapshot, or the same reference when
 * nothing changed.
 */
export function applyMoraleDay(snapshot: LeagueSnapshot): LeagueSnapshot {
  const teamById = new Map<string, Team>(snapshot.teams.map((t) => [t.id, t]));
  let changed = false;
  const players = snapshot.players.map((player) => {
    const current = getMorale(player);
    const team = player.teamId ? teamById.get(player.teamId) : undefined;
    const target = moraleTarget(player, team);
    const step = clamp(target - current, -MORALE_DAILY_STEP, MORALE_DAILY_STEP);
    const next = Math.round(clamp(current + step, MORALE_MIN, MORALE_MAX));
    // Do not materialize a neutral morale on players that had none yet.
    if (player.morale === next) return player;
    if (player.morale === undefined && next === MORALE_BASELINE) return player;
    changed = true;
    return { ...player, morale: next };
  });
  return changed ? { ...snapshot, players } : snapshot;
}
