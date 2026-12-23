import { prospectValue } from './draft';
import type { OffseasonState, Player, Position, Team } from './types';

const POSITION_ORDER: Position[] = ['PG', 'SG', 'SF', 'PF', 'C'];

/** A team's needed positions get this share of the best available value to break BPA. */
export const MOCK_DRAFT_NEED_THRESHOLD = 0.9;

export interface MockDraftPick {
  pick: number;
  round: 1 | 2;
  teamId: string;
  prospectId: string;
  prospectName: string;
  position: Position;
  overall: number;
  potential: number;
  /** True when the projected prospect fills the team's top position need. */
  fillsNeed: boolean;
}

/** True when the player can play the position as his primary or secondary spot. */
function coversPosition(p: Player, pos: Position): boolean {
  return p.position === pos || p.secondaryPosition === pos;
}

/**
 * Orders a roster's positions from biggest need to least: fewest players who can
 * play the position first, then the lowest total OVR there, then the fixed
 * position order. A player with a secondary position covers both spots: he
 * counts as one body and his full OVR for each position he can play.
 */
export function getTeamPositionNeeds(roster: Player[]): Position[] {
  const counts = new Map<Position, number>();
  const ovrTotals = new Map<Position, number>();
  for (const pos of POSITION_ORDER) {
    counts.set(pos, 0);
    ovrTotals.set(pos, 0);
  }
  for (const p of roster) {
    for (const pos of POSITION_ORDER) {
      if (!coversPosition(p, pos)) continue;
      counts.set(pos, (counts.get(pos) ?? 0) + 1);
      ovrTotals.set(pos, (ovrTotals.get(pos) ?? 0) + p.ratings.overall);
    }
  }
  return [...POSITION_ORDER].sort((a, b) => {
    const countDiff = (counts.get(a) ?? 0) - (counts.get(b) ?? 0);
    if (countDiff !== 0) return countDiff;
    const ovrDiff = (ovrTotals.get(a) ?? 0) - (ovrTotals.get(b) ?? 0);
    if (ovrDiff !== 0) return ovrDiff;
    return POSITION_ORDER.indexOf(a) - POSITION_ORDER.indexOf(b);
  });
}

/**
 * Projects the remaining draft picks: each team takes the best available prospect
 * by scouting value, but leans toward its top position need when that need's best
 * available prospect is within 10% of the best overall value. Pure and
 * deterministic; the input offseason and players are never changed.
 */
export function projectMockDraft(
  off: OffseasonState,
  teams: Team[],
  players: Player[],
  maxPicks = 30
): MockDraftPick[] {
  if (maxPicks <= 0) return [];
  const teamIds = new Set(teams.map((t) => t.id));
  const remaining = off.draftOrder
    .filter((slot) => slot.playerId === null)
    .sort((a, b) => a.pick - b.pick);
  if (remaining.length === 0 || off.prospects.length === 0) return [];

  const available = [...off.prospects];
  const rostersByTeam = new Map<string, Player[]>();
  for (const p of players) {
    if (!p.teamId) continue;
    const roster = rostersByTeam.get(p.teamId) ?? [];
    roster.push(p);
    rostersByTeam.set(p.teamId, roster);
  }

  const out: MockDraftPick[] = [];
  for (const slot of remaining) {
    if (out.length >= maxPicks || available.length === 0) break;
    if (!teamIds.has(slot.teamId)) continue;

    const best = bestProspect(available);
    if (!best) break;
    const needs = getTeamPositionNeeds(rostersByTeam.get(slot.teamId) ?? []);
    const topNeed = needs[0];
    const bestAtNeed = bestProspect(available.filter((p) => coversPosition(p, topNeed)));
    const useNeed =
      bestAtNeed !== undefined &&
      prospectValue(bestAtNeed) >= prospectValue(best) * MOCK_DRAFT_NEED_THRESHOLD;
    const chosen = useNeed && bestAtNeed ? bestAtNeed : best;
    const fillsNeed = coversPosition(chosen, topNeed);

    const idx = available.findIndex((p) => p.id === chosen.id);
    if (idx < 0) continue;
    available.splice(idx, 1);

    out.push({
      pick: slot.pick,
      round: slot.round ?? 1,
      teamId: slot.teamId,
      prospectId: chosen.id,
      prospectName: `${chosen.firstName} ${chosen.lastName}`,
      position: chosen.position,
      overall: chosen.ratings.overall,
      potential: chosen.ratings.potential,
      fillsNeed,
    });

    // The mock pick fills a roster spot, so later picks by this team see the
    // updated positional depth.
    const roster = rostersByTeam.get(slot.teamId) ?? [];
    roster.push({ ...chosen, teamId: slot.teamId });
    rostersByTeam.set(slot.teamId, roster);
  }
  return out;
}

function bestProspect(prospects: Player[]): Player | undefined {
  const first = prospects[0];
  if (!first) return undefined;
  let best = first;
  let bestValue = prospectValue(best);
  for (let i = 1; i < prospects.length; i++) {
    const value = prospectValue(prospects[i]);
    if (value > bestValue) {
      best = prospects[i];
      bestValue = value;
    }
  }
  return best;
}
