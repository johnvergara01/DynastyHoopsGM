import { isHumanTeam } from './teamControl';
import {
  ActionResult,
  buildContract,
  capScaleFor,
  estimateFreeAgentSalary,
  firstApronLine,
  getContractCapHit,
  getTeamDirection,
  getTeamPayroll,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  minimumSalaryFor,
  secondApronLine,
  waivePlayer,
} from './gmActions';
import { isTwoWayPlayer, MAX_TWO_WAY_PLAYERS } from './twoWayRules';
import { addRotationMinutes } from './rotation';
import { LeagueSnapshot, Player, Team, WaiverEntry } from './types';

/** Days a waived player stays on the wire before clearing (3 game days). */
export const WAIVER_WINDOW_DAYS = 3;

/** Max players a CPU team may carry when claiming (full 15-man roster allowed). */
const CPU_WAIVER_ROSTER_CAP = MAX_ROSTER_SIZE;

const NO_CONTRACT = { annualSalary: 0, yearsRemaining: 0, playerOption: false };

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
 * Waives a user player: keeps his contract as dead money on the team's cap.
 * In the regular season he goes on the waiver wire (3 game days); in the
 * playoffs or offseason no waiver days run, so he clears at once: his contract
 * is removed and he becomes an unsigned free agent.
 */
export function waivePlayerToWire(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  const res = waivePlayer(
    playerId,
    snapshot.userTeamId,
    snapshot.players,
    snapshot.teams,
    Boolean(snapshot.offseason)
  );
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error ?? 'Could not waive the player.' };
  }
  const existing = (snapshot.waivers ?? []).filter((w) => w.playerId !== playerId);
  const immediate = Boolean(snapshot.offseason || snapshot.playoffs);
  if (immediate) {
    // No waiver entries process outside the regular season, so the player
    // clears immediately with an empty contract.
    const players = res.data.players.map((p) =>
      p.id === playerId
        ? {
            ...p,
            lastTeamId: p.lastTeamId ?? snapshot.userTeamId,
            onWaivers: false,
            contract: { ...NO_CONTRACT },
          }
        : p
    );
    return {
      ok: true,
      data: {
        ...snapshot,
        players,
        teams: res.data.teams,
        ...(existing.length > 0 ? { waivers: existing } : {}),
        lastSyncedAt: new Date().toISOString(),
      },
    };
  }
  const day = snapshot.league.currentGameDay;
  const entry: WaiverEntry = {
    playerId,
    formerTeamId: snapshot.userTeamId,
    waivedGameDay: day,
    expiresGameDay: day + WAIVER_WINDOW_DAYS,
  };
  return {
    ok: true,
    data: {
      ...snapshot,
      players: res.data.players,
      teams: res.data.teams,
      waivers: [...existing, entry],
      lastSyncedAt: new Date().toISOString(),
    },
  };
}

/** Removes the player's dead-money entry from his former team after a claim. */
function clearDeadMoney(teams: Team[], playerId: string): Team[] {
  let changed = false;
  const next = teams.map((t) => {
    if (!t.deadMoney || !t.deadMoney.some((d) => d.playerId === playerId)) return t;
    changed = true;
    return { ...t, deadMoney: t.deadMoney.filter((d) => d.playerId !== playerId) };
  });
  return changed ? next : teams;
}

/**
 * The claiming team inherits the waived contract (or gets a market deal for
 * legacy wire entries saved with an empty contract).
 */
function claimedContract(player: Player, capScale: number): Player['contract'] {
  if (player.contract.annualSalary > 0 && player.contract.yearsRemaining > 0) {
    return { ...player.contract };
  }
  return buildContract(player.age, estimateFreeAgentSalary(player, capScale), 2);
}

/**
 * The user claims a player off the wire. Regular season only. The claim must
 * fit under the cap like any signing: payroll within 115% of the cap, a
 * minimum deal, or a traded-player / mid-level exception that covers
 * the salary (TPE is reduced by the used amount; the MLE is one per season).
 */
export function claimWaiverPlayer(
  snapshot: LeagueSnapshot,
  playerId: string
): ActionResult<LeagueSnapshot> {
  if (snapshot.offseason || snapshot.playoffs) {
    return {
      ok: false,
      error: 'Waivers are only available during the regular season.',
    };
  }
  const entry = (snapshot.waivers ?? []).find((w) => w.playerId === playerId);
  const player = snapshot.players.find((p) => p.id === playerId);
  if (!entry || !player || !player.onWaivers || player.teamId !== null) {
    return { ok: false, error: 'Player is not on waivers.' };
  }
  if (entry.formerTeamId === snapshot.userTeamId) {
    return { ok: false, error: 'You cannot claim a player you waived.' };
  }
  if (snapshot.league.currentGameDay >= entry.expiresGameDay) {
    return { ok: false, error: 'The waiver window has already expired.' };
  }
  const roster = snapshot.players.filter((p) => p.teamId === snapshot.userTeamId);
  if (isTwoWayPlayer(player)) {
    if (roster.filter((p) => isTwoWayPlayer(p)).length >= MAX_TWO_WAY_PLAYERS) {
      return { ok: false, error: `Two-way slots full (${MAX_TWO_WAY_PLAYERS} max).` };
    }
  } else if (roster.filter((p) => !isTwoWayPlayer(p)).length >= MAX_ROSTER_SIZE) {
    return { ok: false, error: `Roster full (${MAX_ROSTER_SIZE} max).` };
  }

  const capScale = capScaleFor(snapshot.league.salaryCap);
  const contract = claimedContract(player, capScale);
  // The cap check uses this season's cap charge (over-36 deals charge early years more).
  const charge = getContractCapHit(contract);
  const team = snapshot.teams.find((t) => t.id === snapshot.userTeamId);
  if (!team) return { ok: false, error: 'Team not found.' };

  let teams = snapshot.teams;
  let usedException: 'mle' | 'tpe' | null = null;
  const payroll = getTeamPayroll(snapshot.userTeamId, snapshot.players, snapshot.teams);
  const fitsUnderApron =
    charge <= minimumSalaryFor(player) ||
    payroll + charge <= firstApronLine(snapshot.league.salaryCap);
  if (!fitsUnderApron && payroll > secondApronLine(snapshot.league.salaryCap)) {
    return {
      ok: false,
      error: 'Second apron: your team can only claim minimum contracts.',
    };
  }
  if (!fitsUnderApron) {
    const tpe = team.tradeExceptionAmount ?? 0;
    const mle = midLevelExceptionAmount(snapshot.league.salaryCap);
    if (tpe > 0 && charge <= tpe) {
      usedException = 'tpe';
      teams = teams.map((t) =>
        t.id === team.id
          ? { ...t, tradeExceptionAmount: Math.max(0, tpe - charge) }
          : t
      );
    } else if (!team.usedMidLevelException && charge <= mle) {
      usedException = 'mle';
      teams = teams.map((t) =>
        t.id === team.id ? { ...t, usedMidLevelException: true } : t
      );
    } else if (team.usedMidLevelException && charge <= mle) {
      return { ok: false, error: 'Mid-level exception already used this season.' };
    } else {
      return {
        ok: false,
        error: 'Insufficient cap space or exception to claim this player.',
      };
    }
  }
  teams = clearDeadMoney(teams, playerId);

  const name = `${player.firstName} ${player.lastName}`;
  const exceptionNote =
    usedException === 'mle'
      ? ' (mid-level exception)'
      : usedException === 'tpe'
        ? ' (traded player exception)'
        : '';
  const newsItem = {
    text: `You claim ${name} off waivers (${player.position}, ${player.ratings.overall} OVR)${exceptionNote}`,
    seasonYear: snapshot.league.seasonYear,
    gameDay: snapshot.league.currentGameDay,
  };

  const defaultMinutes = addRotationMinutes(snapshot.players, snapshot.userTeamId, 8);
  return {
    ok: true,
    data: {
      ...snapshot,
      players: snapshot.players.map((p) =>
        p.id === playerId
          ? {
              ...p,
              teamId: snapshot.userTeamId,
              rotationMinutes: defaultMinutes,
              onWaivers: false,
              contract,
            }
          : p
      ),
      teams,
      waivers: (snapshot.waivers ?? []).filter((w) => w.playerId !== playerId),
      news: [newsItem, ...(snapshot.news ?? [])].slice(0, 100),
      lastSyncedAt: new Date().toISOString(),
    },
  };
}

/**
 * Processes the waiver wire once per game day:
 * - expired entries convert the player to a regular free agent (contract cleared)
 * - otherwise CPU teams claim in worst-record-first priority order (one claim
 *   per team per day). Teams ranked *behind* the user in priority cannot claim
 *   an entry while the user still holds claim priority on it — the player
 *   stays on the wire for the user (or expires to free agency).
 * CPU claims must have a roster spot and fit the cap like any signing (under
 * the 115% apron, a minimum deal, a covering TPE, or the MLE); they inherit
 * the waived contract and clear the former team's dead money.
 */
export function processWaiversDay(snapshot: LeagueSnapshot): WaiverProcessResult {
  const entries = snapshot.waivers ?? [];
  if (entries.length === 0) return { snapshot, news: [] };

  const day = snapshot.league.currentGameDay;
  const cap = snapshot.league.salaryCap;
  const capScale = capScaleFor(cap);
  const mleAmount = midLevelExceptionAmount(cap);
  const news: string[] = [];
  let players = snapshot.players;
  let teams = snapshot.teams;
  const remaining: WaiverEntry[] = [];
  const claimedToday = new Set<string>();

  // Worst teams get first claim priority; the user's slot pauses CPU claims
  // so lower-priority teams can't snipe a player the user could still claim.
  const priorityOrder = getWaiverPriorityOrder(snapshot.teams);
  // One pass to track roster counts, payrolls and current team objects; the
  // claim loop updates these maps after each claim instead of rescanning all
  // players and teams for every entry and every team.
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const rosterCountByTeam = new Map<string, number>();
  const twoWayCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  for (const p of players) {
    if (!p.teamId) continue;
    if (!isTwoWayPlayer(p)) {
      rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    } else {
      twoWayCountByTeam.set(p.teamId, (twoWayCountByTeam.get(p.teamId) ?? 0) + 1);
    }
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
  }
  for (const t of teams) {
    const dead = (t.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    if (dead > 0) payrollByTeam.set(t.id, (payrollByTeam.get(t.id) ?? 0) + dead);
  }

  for (const entry of entries) {
    const player = players.find((p) => p.id === entry.playerId);
    const name = player ? `${player.firstName} ${player.lastName}` : 'A player';

    if (!player || player.teamId !== null || !player.onWaivers) {
      // Stale entry (player already moved) — drop it
      continue;
    }

    if (day >= entry.expiresGameDay) {
      players = players.map((p) =>
        p.id === entry.playerId
          ? { ...p, onWaivers: false, contract: { ...NO_CONTRACT } }
          : p
      );
      news.push(`${name} clears waivers and becomes a free agent`);
      continue;
    }

    // Try CPU claims in priority order — stopping at the user's slot
    let claimed = false;
    for (const team of priorityOrder) {
      if (isHumanTeam(team, snapshot.userTeamId)) {
        if (team.id === snapshot.userTeamId) break;
        continue;
      }
      if (claimedToday.has(team.id)) continue;
      if (isTwoWayPlayer(player)) {
        if ((twoWayCountByTeam.get(team.id) ?? 0) >= MAX_TWO_WAY_PLAYERS) continue;
      } else if ((rosterCountByTeam.get(team.id) ?? 0) >= CPU_WAIVER_ROSTER_CAP) {
        continue;
      }
      // CPU teams claim with a plan: rebuilding teams take young upside,
      // contending teams add ready depth or fill a hole, and teams skip a
      // player who would only sit behind a young player at the same spot.
      const roster = players.filter((p) => p.teamId === team.id && !isTwoWayPlayer(p));
      const covers = (r: Player) =>
        r.position === player.position || r.secondaryPosition === player.position;
      const depth = roster.filter(covers).length;
      const need = depth <= 2;
      const ovrs = roster.map((r) => r.ratings.overall).sort((a, b) => b - a);
      const direction = getTeamDirection(team.id, snapshot.teams, players, {
        salaryCap: cap,
        futurePicks: snapshot.futurePicks ?? [],
      })?.mode ?? 'buying';
      const developing = direction === 'rebuilding' || direction === 'selling';
      const upside = player.ratings.potential - player.ratings.overall;
      // Very low-rated prospects belong on two-way deals, not on a 15-man
      // standard contract. Skip them unless they can already play.
      if (player.ratings.overall < 65) continue;
      let useful = true;
      if (developing) {
        const youngAtPosition = roster.some(
          (r) => covers(r) && r.age <= 24 && (r.ratings.potential >= 78 || r.ratings.overall >= 74)
        );
        const blocksYoung = youngAtPosition && player.age >= 27 && player.ratings.overall <= 79;
        useful =
          !blocksYoung &&
          ((player.age <= 25 && (upside >= 3 || player.ratings.overall >= 68)) ||
            (need && player.age <= 29));
      } else {
        const rotationCut = ovrs[9] ?? ovrs[ovrs.length - 1] ?? 0;
        useful =
          (need && player.ratings.overall >= (ovrs[ovrs.length - 1] ?? 0) - 2) ||
          (player.ratings.overall >= rotationCut - 1 && player.age <= 35);
      }
      if (!useful) continue;

      const contract = claimedContract(player, capScale);
      // CPU claims follow the same cap rules as a signing: true setup under the
      // 115% apron, a minimum deal, a covering TPE, or the MLE.
      const charge = getContractCapHit(contract);
      const teamPayroll = payrollByTeam.get(team.id) ?? 0;
      const fitsUnderApron =
        charge <= minimumSalaryFor(player) || teamPayroll + charge <= firstApronLine(cap);
      // Second apron teams cannot use the MLE or a TPE.
      if (!fitsUnderApron && teamPayroll > secondApronLine(cap)) continue;
      let usedException: 'mle' | 'tpe' | null = null;
      if (!fitsUnderApron) {
        const current = teamById.get(team.id) ?? team;
        if ((current.tradeExceptionAmount ?? 0) > 0 && charge <= (current.tradeExceptionAmount ?? 0)) {
          usedException = 'tpe';
        } else if (!current.usedMidLevelException && charge <= mleAmount) {
          usedException = 'mle';
        } else {
          continue;
        }
      }
      const claimMinutes = addRotationMinutes(players, team.id, 8);
      players = players.map((p) =>
        p.id === entry.playerId
          ? {
              ...p,
              teamId: team.id,
              rotationMinutes: claimMinutes,
              onWaivers: false,
              contract,
            }
          : p
      );
      if (usedException === 'tpe') {
        teams = teams.map((t) =>
          t.id === team.id
            ? {
                ...t,
                tradeExceptionAmount: Math.max(0, (t.tradeExceptionAmount ?? 0) - charge),
              }
            : t
        );
      } else if (usedException === 'mle') {
        teams = teams.map((t) =>
          t.id === team.id ? { ...t, usedMidLevelException: true } : t
        );
      }
      if (usedException) {
        const updatedTeam = teams.find((t) => t.id === team.id);
        if (updatedTeam) teamById.set(team.id, updatedTeam);
      }
      // Clearing the former team's dead money lowers its payroll before the
      // claiming team's new charge is added.
      for (const t of teams) {
        const dead = t.deadMoney?.filter((d) => d.playerId === entry.playerId);
        if (dead && dead.length > 0) {
          const amount = dead.reduce((sum, d) => sum + d.annualSalary, 0);
          payrollByTeam.set(t.id, Math.max(0, (payrollByTeam.get(t.id) ?? 0) - amount));
        }
      }
      teams = clearDeadMoney(teams, entry.playerId);
      if (isTwoWayPlayer(player)) {
        twoWayCountByTeam.set(team.id, (twoWayCountByTeam.get(team.id) ?? 0) + 1);
      } else {
        rosterCountByTeam.set(team.id, (rosterCountByTeam.get(team.id) ?? 0) + 1);
      }
      payrollByTeam.set(team.id, (payrollByTeam.get(team.id) ?? 0) + charge);
      claimedToday.add(team.id);
      claimed = true;
      const exceptionNote =
        usedException === 'mle'
          ? ' (mid-level exception)'
          : usedException === 'tpe'
            ? ' (traded player exception)'
            : '';
      news.push(
        `${team.city} ${team.name} claims ${name} off waivers (${player.position}, ${player.ratings.overall} OVR)${exceptionNote}`
      );
      break;
    }

    if (!claimed) remaining.push(entry);
  }

  if (remaining.length === entries.length && news.length === 0) {
    return { snapshot, news: [] };
  }

  return {
    snapshot: { ...snapshot, players, teams, waivers: remaining },
    news,
  };
}
