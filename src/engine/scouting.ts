import { estimateFreeAgentSalary, getTeamDirection, TeamDirectionOptions, TRADE_STAR_OVR } from './gmActions';
import { FranchiseDirection, Player, Position, Team } from './types';

export { prospectCeilingRange } from './prospectScouting';

export type TeamMode = FranchiseDirection;

export interface TradeBlockEntry {
  player: Player;
  reason: string;
  score: number;
}

export interface TradeTargetEntry {
  player: Player;
  fromTeamId: string;
  fromTeamAbbr: string;
  reason: string;
}

export interface ScoutReport {
  team: Team;
  mode: TeamMode;
  modeLabel: string;
  summary: string;
  tradeBlock: TradeBlockEntry[];
  targets: TradeTargetEntry[];
}

export const TEAM_MODE_INFO: Record<
  TeamMode,
  { label: string; summary: string }
> = {
  contending: {
    label: 'CONTENDING',
    summary:
      'Chasing a title. Protects its core and only moves pieces for a clearly better return.',
  },
  buying: {
    label: 'BUYING',
    summary:
      'Pushing for the playoffs. Will trade picks or depth for help at a position of need.',
  },
  selling: {
    label: 'SELLING',
    summary:
      'Outside the playoff picture. Will move veterans and expiring contracts for youth and picks.',
  },
  rebuilding: {
    label: 'REBUILDING',
    summary:
      'Building for the future. Moving veterans and expiring contracts for youth and picks.',
  },
};

/**
 * Team mode for display. Uses the same shared team direction as trade
 * valuation (roster-strength early read blended with the record), so the scout
 * badge and the trade math cannot disagree. Without `players` it falls back to
 * the raw record after 10 games.
 */
export function teamModeOf(
  team: Team,
  players?: Player[],
  options?: TeamDirectionOptions
): TeamMode {
  if (players && players.length > 0) {
    const dir = getTeamDirection(team.id, [team], players, options);
    if (dir) return dir.mode;
  }
  const gp = team.wins + team.losses;
  if (gp === 0) return 'buying';
  const pct = team.wins / gp;
  if (pct >= 0.58) return 'contending';
  if (pct >= 0.5) return 'buying';
  if (pct > 0.42) return 'selling';
  return 'rebuilding';
}

/**
 * Derives a scouting report for a team: its competitive direction, which of
 * its players are likely available (trade block), and which opponents it
 * would most plausibly target based on positional need.
 */
export function scoutTeam(
  teamId: string,
  teams: Team[],
  players: Player[],
  options?: TeamDirectionOptions
): ScoutReport | null {
  const team = teams.find((t) => t.id === teamId);
  if (!team) return null;

  const direction = getTeamDirection(teamId, teams, players, options);
  const mode = direction?.mode ?? teamModeOf(team, players);
  const info = TEAM_MODE_INFO[mode];
  const earlyRead = team.wins + team.losses < 10;
  const roster = players
    .filter((p) => p.teamId === teamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  if (roster.length === 0) return null;

  // A player counts at his primary and secondary position (mirrors the
  // lineup optimizer in cpuAI.ts, which also slides players to secondary spots).
  const playsPosition = (p: Player, pos: Position) =>
    p.position === pos || p.secondaryPosition === pos;
  const positionsOf = (p: Player): Position[] =>
    p.secondaryPosition && p.secondaryPosition !== p.position
      ? [p.position, p.secondaryPosition]
      : [p.position];

  // ---- Trade block: score each rostered player by movability ----
  // Untouchables (a win-now team's core, a seller's or rebuilder's young
  // cornerstones) never appear on the block — the trade acceptance rule
  // protects them.
  const untouchable = new Set(direction?.untouchableIds ?? []);
  const block: TradeBlockEntry[] = [];
  for (const p of roster) {
    if (untouchable.has(p.id)) continue;

    let score = 0;
    const reasons: string[] = [];

    if (p.age >= 31) {
      score += 3;
      reasons.push('aging vet');
    } else if (p.age >= 28 && mode !== 'contending') {
      score += 1;
      reasons.push('veteran');
    }
    if (p.contract.yearsRemaining <= 1) {
      score += 2;
      reasons.push('expiring');
    }
    // Over-market contract: a deal the team would like to move.
    if (
      p.contract.yearsRemaining > 0 &&
      p.contract.annualSalary > estimateFreeAgentSalary(p) * 1.15
    ) {
      score += 1;
      reasons.push('overpaid');
    }
    // Position logjam: two+ teammates sharing a position (primary or
    // secondary) rated within ~4 OVR
    const pPositions = positionsOf(p);
    const peers = roster.filter(
      (x) =>
        x.id !== p.id &&
        positionsOf(x).some((pos) => pPositions.includes(pos))
    );
    if (peers.some((x) => Math.abs(x.ratings.overall - p.ratings.overall) <= 4)) {
      score += 2;
      reasons.push('logjam');
    }
    if (p.ratings.overall <= 62 && mode !== 'contending') {
      score += 1;
      reasons.push('depth piece');
    }
    if (mode === 'rebuilding' && (p.age >= 27 || p.ratings.overall >= 76)) {
      score += 2;
    }
    // Sellers shop veterans and stars; young role players stay out of the block.
    if (mode === 'selling' && (p.age >= 27 || p.ratings.overall >= TRADE_STAR_OVR)) {
      score += 2;
    }
    if (score <= 0) continue;
    block.push({
      player: p,
      reason: reasons.slice(0, 2).join(' + ') || 'available',
      score,
    });
  }
  // Explicit trade-block tags on the team (Team.tradeBlockIds): always list
  // those players, even when the movability score would leave them off.
  const explicitBlock = new Set(team.tradeBlockIds ?? []);
  for (const p of roster) {
    if (!explicitBlock.has(p.id)) continue;
    const existing = block.find((e) => e.player.id === p.id);
    if (existing) {
      existing.reason = existing.reason ? `${existing.reason} + on trade block` : 'on trade block';
      existing.score = Math.max(existing.score, 6);
    } else {
      block.push({ player: p, reason: 'on trade block', score: 6 });
    }
  }
  block.sort(
    (a, b) => b.score - a.score || a.player.ratings.overall - b.player.ratings.overall
  );

  // ---- Targets: weakest positions -> best upgrade options league-wide ----
  const positions = ['PG', 'SG', 'SF', 'PF', 'C'] as const;
  const bestAtPos = new Map<string, number>();
  for (const pos of positions) {
    const best = roster
      .filter((p) => playsPosition(p, pos))
      .reduce((m, p) => Math.max(m, p.ratings.overall), 0);
    bestAtPos.set(pos, best);
  }
  const weakest = [...positions]
    .sort((a, b) => (bestAtPos.get(a) ?? 0) - (bestAtPos.get(b) ?? 0))
    .slice(0, 2);

  const targets: TradeTargetEntry[] = [];
  const seen = new Set<string>();

  if (mode === 'rebuilding' || mode === 'selling') {
    // Rebuilders and sellers hunt young upside anywhere on the league, not positional fits
    const youth = players
      .filter(
        (p) =>
          p.teamId !== null &&
          p.teamId !== teamId &&
          p.age <= 25 &&
          p.ratings.potential >= 74
      )
      .sort(
        (a, b) =>
          b.ratings.potential - a.ratings.potential ||
          b.ratings.overall - a.ratings.overall
      )
      .slice(0, 6);
    for (const c of youth) {
      const from = teams.find((t) => t.id === c.teamId);
      targets.push({
        player: c,
        fromTeamId: c.teamId as string,
        fromTeamAbbr: from?.abbreviation ?? '???',
        reason: `${c.age}yo · POT ${c.ratings.potential}`,
      });
    }
  } else {
    // Contending/buying/selling teams chase upgrades at their weakest positions
    for (const pos of weakest) {
      const teamBest = bestAtPos.get(pos) ?? 0;
      const candidates = players
        .filter(
          (p) =>
            p.teamId !== null &&
            p.teamId !== teamId &&
            playsPosition(p, pos) &&
            p.ratings.overall >= Math.max(teamBest + 3, 72)
        )
        .sort((a, b) => b.ratings.overall - a.ratings.overall)
        .slice(0, 2);
      for (const c of candidates) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const from = teams.find((t) => t.id === c.teamId);
        targets.push({
          player: c,
          fromTeamId: c.teamId as string,
          fromTeamAbbr: from?.abbreviation ?? '???',
          reason:
            c.ratings.overall >= teamBest + 8
              ? `big ${pos} upgrade`
              : `fills ${pos} need`,
        });
      }
    }
    targets.sort((a, b) => b.player.ratings.overall - a.player.ratings.overall);
  }

  return {
    team,
    mode,
    modeLabel: info.label,
    summary:
      (earlyRead ? 'Early read — projected from roster strength. ' : '') +
      info.summary,
    tradeBlock: block.slice(0, 6),
    targets: targets.slice(0, 6),
  };
}
