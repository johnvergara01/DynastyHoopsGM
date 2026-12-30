import { historyPlayoffResultForTeam } from './records';
import type { LeagueSnapshot, Milestone } from './types';

const isPlayoffBerth = (result?: string) =>
  !!result &&
  result !== 'Missed the playoffs' &&
  !result.startsWith('Lost in the Play-In');

/**
 * Derives the user's franchise milestones from season history, current
 * roster awards, and the Hall of Fame. Pure — safe to call every render.
 */
export function computeMilestones(snapshot: LeagueSnapshot): Milestone[] {
  const { history = [], teams, players, userTeamId, hallOfFame = [] } = snapshot;
  const out: Milestone[] = [];

  const titles = history.filter((h) => h.championTeamId === userTeamId);
  const results = history.map((h) => historyPlayoffResultForTeam(h, userTeamId));
  const runnerUps = history.filter((_, i) => results[i] === 'Lost in the Finals');
  const confFinals = history.filter(
    (_, i) => results[i] === 'Lost in the Conference Finals'
  );
  const berths = results.filter(isPlayoffBerth);

  // Seasonal milestones, newest first
  const seasonal: Milestone[] = [
    ...titles.map((h) => ({
      icon: '🏆',
      title: `${h.seasonYear} — League Champions`,
      detail: `Finals: ${h.finalsScore} vs ${h.runnerUpName}`,
      seasonYear: h.seasonYear,
    })),
    ...runnerUps.map((h) => ({
      icon: '🥈',
      title: `${h.seasonYear} — Finals Appearance`,
      detail: `Lost ${h.finalsScore} to ${h.championName}`,
      seasonYear: h.seasonYear,
    })),
    ...confFinals.map((h) => ({
      icon: '🥉',
      title: `${h.seasonYear} — Conference Finals`,
      detail: `Eliminated in the Conference Finals`,
      seasonYear: h.seasonYear,
    })),
  ].sort((a, b) => (b.seasonYear ?? 0) - (a.seasonYear ?? 0));
  out.push(...seasonal);

  // Aggregate milestones
  if (titles.length >= 3) {
    out.push({
      icon: '👑',
      title: `${titles.length} championships — a dynasty`,
      detail: 'Three or more titles captured',
    });
  }
  if (berths.length > 0) {
    out.push({
      icon: '🎟️',
      title: `${berths.length} playoff berth${berths.length === 1 ? '' : 's'}`,
      detail: `Out of ${history.length} completed season${history.length === 1 ? '' : 's'}`,
    });
  }

  // Awards held by players currently on the user's roster
  const rosterAwards = players
    .filter((p) => p.teamId === userTeamId)
    .reduce(
      (acc, p) => {
        const a = p.awards;
        if (!a) return acc;
        acc.mvps += a.mvps ?? 0;
        acc.fmvp += a.finalsMvps ?? 0;
        acc.championships += a.championships ?? 0;
        acc.roy += a.roy ?? 0;
        acc.dpoy += a.dpoy ?? 0;
        acc.allStar += a.allStar ?? 0;
        acc.allNba += a.allNba ?? 0;
        return acc;
      },
      { mvps: 0, fmvp: 0, championships: 0, roy: 0, dpoy: 0, allStar: 0, allNba: 0 }
    );

  const awardBits: string[] = [];
  if (rosterAwards.mvps > 0)
    awardBits.push(`${rosterAwards.mvps} MVP${rosterAwards.mvps === 1 ? '' : 's'}`);
  if (rosterAwards.fmvp > 0)
    awardBits.push(`${rosterAwards.fmvp} Finals MVP${rosterAwards.fmvp === 1 ? '' : 's'}`);
  if (rosterAwards.roy > 0)
    awardBits.push(`${rosterAwards.roy} ROY`);
  if (rosterAwards.dpoy > 0)
    awardBits.push(`${rosterAwards.dpoy} DPOY`);
  if (rosterAwards.allStar > 0)
    awardBits.push(`${rosterAwards.allStar} All-Star`);
  if (rosterAwards.allNba > 0)
    awardBits.push(`${rosterAwards.allNba} All-NBA`);
  if (rosterAwards.championships > 0)
    awardBits.push(`${rosterAwards.championships} title${rosterAwards.championships === 1 ? '' : 's'} won`);
  if (awardBits.length > 0) {
    out.push({
      icon: '🌟',
      title: 'Roster award case',
      detail: awardBits.join(' • '),
    });
  }

  const hofCount = hallOfFame.filter((h) => h.teamId === userTeamId).length;
  if (hofCount > 0) {
    out.push({
      icon: '🏛️',
      title: `${hofCount} Hall of Famer${hofCount === 1 ? '' : 's'} developed`,
      detail: 'Retired legends who finished their careers with the franchise',
    });
  }

  // Current dominance: best record in league right now
  const userTeam = teams.find((t) => t.id === userTeamId);
  if (userTeam && userTeam.wins + userTeam.losses > 0) {
    const best = [...teams].sort((a, b) => {
      const ar = a.wins + a.losses > 0 ? a.wins / (a.wins + a.losses) : 0;
      const br = b.wins + b.losses > 0 ? b.wins / (b.wins + b.losses) : 0;
      return br - ar;
    })[0];
    if (best?.id === userTeamId && userTeam.wins + userTeam.losses >= 20) {
      out.push({
        icon: '🔥',
        title: 'Best record in the league',
        detail: `${userTeam.wins}-${userTeam.losses} through ${userTeam.wins + userTeam.losses} games`,
      });
    }
  }

  return out;
}
