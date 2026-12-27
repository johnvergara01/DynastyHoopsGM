/**
 * All-Star exhibition game: a one-off East vs West showcase simulated with the
 * regular game engine. It never touches standings, records, stats or fatigue —
 * the result lives only on the season history entry and the news ticker.
 */
import { simulateGame } from './simulateGame';
import type { Player, Team, TeamLogoConfig } from './types';

export interface AllStarGameResult {
  eastScore: number;
  westScore: number;
  overtimes?: number;
  mvpPlayerId: string;
  mvpName: string;
  mvpStatsLine: string;
}

const AS_LOGO = (primaryColor: string, secondaryColor: string, monogram: string): TeamLogoConfig => ({
  primaryColor,
  secondaryColor,
  shape: 'circle',
  monogram,
});

function allStarTeam(conf: 'East' | 'West'): Team {
  const east = conf === 'East';
  return {
    id: `allstar-${conf.toLowerCase()}`,
    ownerUserId: null,
    city: conf,
    name: 'All-Stars',
    abbreviation: east ? 'EAS' : 'WES',
    conference: conf,
    wins: 0,
    losses: 0,
    logo: AS_LOGO(east ? '#1D4ED8' : '#DC2626', '#FFFFFF', 'AS'),
    startingLineupIds: [],
  };
}

/** Simple counting-stat score used only to pick the exhibition MVP. */
function gameScore(bs: {
  points: number;
  rebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
}): number {
  return (
    bs.points +
    bs.rebounds * 1.3 +
    bs.assists * 1.5 +
    bs.steals * 1.2 +
    bs.blocks * 1.0 -
    bs.turnovers * 0.5
  );
}

/**
 * Simulates the All-Star game between the two conference squads. Returns null
 * when either roster is too thin to take the floor (fewer than 5 players).
 */
export function simulateAllStarGame(
  eastRoster: Player[],
  westRoster: Player[]
): AllStarGameResult | null {
  if (eastRoster.length < 5 || westRoster.length < 5) return null;

  const east = allStarTeam('East');
  const west = allStarTeam('West');
  // East hosts the exhibition; the result is cosmetic either way.
  const sim = simulateGame(east, west, eastRoster, westRoster);

  let mvp: { id: string; name: string; score: number; line: string } | null = null;
  for (const p of [...eastRoster, ...westRoster]) {
    const bs = sim.boxScores[p.id];
    if (!bs || bs.minutes <= 0) continue;
    const score = gameScore(bs);
    if (!mvp || score > mvp.score) {
      const parts = [`${bs.points} PTS`, `${bs.rebounds} REB`, `${bs.assists} AST`];
      if (bs.steals > 0) parts.push(`${bs.steals} STL`);
      if (bs.blocks > 0) parts.push(`${bs.blocks} BLK`);
      mvp = {
        id: p.id,
        name: `${p.firstName} ${p.lastName}`,
        score,
        line: parts.join(', '),
      };
    }
  }
  if (!mvp) return null;

  return {
    eastScore: sim.homeScore,
    westScore: sim.awayScore,
    overtimes: sim.overtimes,
    mvpPlayerId: mvp.id,
    mvpName: mvp.name,
    mvpStatsLine: mvp.line,
  };
}
