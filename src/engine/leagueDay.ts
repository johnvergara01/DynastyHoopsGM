import { isHumanTeam } from './teamControl';
import {
  generateCpuTradeOffer,
  restoreCpuRotationsForRecoveredPlayers,
  runCpuRosterManagement,
  runCpuTrades,
} from './cpuAI';
import {
  buildFinalsHistoryEntry,
  getSeasonPhase,
  maybeStartPlayoffs,
  roundName,
  simulatePlayoffDay,
} from './playoffs';
import {
  FATIGUE_RECOVERY_PER_REST_DAY,
  FATIGUE_RECOVERY_AFTER_GAME,
  isPastTradeDeadline,
  simulateCurrentGameDay,
  tradeDeadlineDay,
} from './schedule';
import { processWaiversDay, WAIVER_WINDOW_DAYS } from './waivers';
import { resolvePendingCpuTrades } from './pendingTrades';
import { resolveThreeTeamProposals } from './pendingThreeTeamTrades';
import { awardRaceCheckpoints, midseasonAwardRaceNews } from './awardRace';
import { GameInjuryEvent, GameSimulationResult } from './simulateGame';
import {
  capScaleFor,
  getContractAsk,
  getContractCapHit,
  getTeamDirection,
  isBlockedFromTeam,
  MAX_ROSTER_SIZE,
  midLevelExceptionAmount,
  minimumSalaryFor,
  secondApronLine,
} from './gmActions';
import { LeagueNewsItem, LeagueSnapshot, Player, Team } from './types';
import { applyMoraleDay } from './morale';
import { addRotationMinutes } from './rotation';
import { isTwoWayPlayer } from './twoWayRules';
import { applyTrainingProgress, suggestedTraining } from './training';
import { draftPickMarket } from './draft';

const MAX_NEWS_ITEMS = 100;

function nameMapOf(players: Player[]): Map<string, string> {
  return new Map(players.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
}

/** Deterministic template picker so headlines vary without using randomness. */
function pickHeadline(options: string[], seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return options[hash % options.length];
}

/**
 * Ids of 0-minute players whose injury healed today: the day-start injury ran
 * out (daysRemaining > 0 before, no injury after). Used to restore a CPU
 * rotation after recoverInjuriesOneDay so a recovered player plays again.
 */
function recoveredZeroMinuteIds(before: Player[], after: Player[]): Set<string> {
  const beforeById = new Map(before.map((p) => [p.id, p]));
  const ids = new Set<string>();
  for (const p of after) {
    if (!p.teamId || p.rotationMinutes !== 0) continue;
    const priorInjury = beforeById.get(p.id)?.injury;
    if (priorInjury && priorInjury.daysRemaining > 0 && !p.injury) ids.add(p.id);
  }
  return ids;
}

/**
 * Derives ticker headlines from a day's games. Routine 30-point games are
 * skipped; only standout nights make the wire: 40+ scoring games, triple-
 * doubles, 20+ rebounds, 18+ assists, 8+ steals, 10+ blocks, overtime thrillers
 * with no bigger story, and injury news.
 */
export function newsFromResults(
  results: Record<string, GameSimulationResult>,
  names: Map<string, string>,
  seasonYear: number,
  gameDay?: number,
  teams: Team[] = []
): LeagueNewsItem[] {
  const items: LeagueNewsItem[] = [];
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const teamName = (id: string) => {
    const t = teamById.get(id);
    return t ? `${t.city} ${t.name}` : id;
  };
  const push = (text: string) => {
    items.push({ text, seasonYear, gameDay });
  };

  for (const res of Object.values(results)) {
    const homeWon = res.homeScore >= res.awayScore;
    const home = teamName(res.homeTeamId);
    const away = teamName(res.awayTeamId);
    const winner = homeWon ? home : away;
    const loser = homeWon ? away : home;
    const winnerScore = homeWon ? res.homeScore : res.awayScore;
    const loserScore = homeWon ? res.awayScore : res.homeScore;
    const boxes = Object.values(res.boxScores);
    const teamByPlayer = new Map(boxes.map((b) => [b.playerId, b.teamId]));
    let gameHeadlines = 0;

    for (const bs of boxes) {
      const name = bs.name || names.get(bs.playerId) || bs.playerId;
      const team = teamName(bs.teamId);
      const opp = teamName(bs.teamId === res.homeTeamId ? res.awayTeamId : res.homeTeamId);
      const won = bs.teamId === (homeWon ? res.homeTeamId : res.awayTeamId);
      const seed = `${bs.playerId}:${gameDay ?? 0}:${bs.points}:${bs.rebounds}:${bs.assists}`;
      const winLine = pickHeadline(
        [`as ${team} beat ${opp}`, `in ${team}'s win over ${opp}`],
        seed
      );
      const lossLine = pickHeadline(
        [`in ${team}'s loss to ${opp}`, `as ${opp} hold off ${team}`],
        seed
      );
      const outcome = won ? winLine : lossLine;
      const isTripleDouble = bs.points >= 10 && bs.rebounds >= 10 && bs.assists >= 10;
      let text: string | null = null;

      if (isTripleDouble) {
        const line = `${bs.points} pts, ${bs.rebounds} reb, ${bs.assists} ast`;
        text = pickHeadline(
          won
            ? bs.points >= 40
              ? [
                  `${name} explodes for ${bs.points} in a triple-double as ${team} beat ${opp}`,
                  `${name}'s ${bs.points}-point triple-double powers ${team} past ${opp}`,
                ]
              : [
                  `${name} posts a triple-double (${line}) ${winLine}`,
                  `${name} records a triple-double (${line}) ${winLine}`,
                  `${name}'s triple-double (${line}) powers ${team} past ${opp}`,
                ]
            : [
                `${name}'s triple-double (${line}) not enough ${lossLine}`,
                `${name} records a triple-double (${line}), but ${opp} top ${team}`,
              ],
          seed
        );
      } else if (bs.points >= 60) {
        text = pickHeadline(
          won
            ? [
                `${name} makes history with ${bs.points} points ${winLine}`,
                `${name} delivers a legendary ${bs.points}-point night ${winLine}`,
                `${name} explodes for ${bs.points} in a night to remember ${winLine}`,
              ]
            : [
                `${name}'s historic ${bs.points}-point night spoiled ${lossLine}`,
                `${name} pours in ${bs.points}, but ${opp} stun ${team}`,
              ],
          seed
        );
      } else if (bs.points >= 50) {
        text = pickHeadline(
          won
            ? [
                `${name} goes off for ${bs.points} as ${team} take down ${opp}`,
                `${name}'s ${bs.points}-point masterclass lifts ${team} over ${opp}`,
                `${name} erupts for ${bs.points} in a statement win over ${opp}`,
              ]
            : [
                `${name}'s ${bs.points}-point masterpiece spoiled as ${opp} edge ${team}`,
                `${name} erupts for ${bs.points}, but ${opp} hold off ${team}`,
              ],
          seed
        );
      } else if (bs.points >= 40) {
        text = pickHeadline(
          won
            ? [
                `${name} pours in ${bs.points} as ${team} take down ${opp}`,
                `${name}'s ${bs.points}-point night powers ${team} past ${opp}`,
                `${name} catches fire for ${bs.points} ${winLine}`,
                `${name} drops ${bs.points} in a statement win over ${opp}`,
              ]
            : [
                `${name}'s ${bs.points} not enough as ${opp} hold off ${team}`,
                `${name} pours in ${bs.points}, but ${opp} top ${team}`,
                `${name} goes off for ${bs.points} in a losing effort against ${opp}`,
              ],
          seed
        );
      } else if (bs.rebounds >= 20) {
        text = `${name} dominates the glass with ${bs.rebounds} rebounds ${outcome}`;
      } else if (bs.assists >= 18) {
        text = `${name} orchestrates the offense with ${bs.assists} assists ${outcome}`;
      } else if (bs.steals >= 8) {
        text = `${name} wreaks havoc with ${bs.steals} steals ${outcome}`;
      } else if (bs.blocks >= 10) {
        text = `${name} swats ${bs.blocks} shots ${outcome}`;
      }

      if (text) {
        push(text);
        gameHeadlines += 1;
      }
    }

    if (gameHeadlines === 0 && res.overtimes && res.overtimes > 0) {
      const ot = res.overtimes === 1 ? 'OT' : `${res.overtimes}OT`;
      push(`${winner} outlast ${loser} ${winnerScore}-${loserScore} in ${ot} classic`);
    }

    for (const inj of res.injuries ?? []) {
      const who = names.get(inj.playerId) ?? inj.playerId;
      const teamId = teamByPlayer.get(inj.playerId);
      const team = teamId ? teamName(teamId) : '';
      const seed = `${inj.playerId}:${inj.description}:${inj.daysRemaining}`;
      if (inj.seasonEnding) {
        push(
          pickHeadline(
            team
              ? [
                  `${team} hit with major blow: ${who} out for season with ${inj.description}`,
                  `${who} out for season with ${inj.description}`,
                ]
              : [`${who} out for season with ${inj.description}`],
            seed
          )
        );
      } else {
        push(
          pickHeadline(
            team
              ? [
                  `${team} without ${who} for ${inj.daysRemaining}d due to ${inj.description}`,
                  `${who} exits with ${inj.description}, expected to miss ${inj.daysRemaining}d`,
                ]
              : [`${who} exits with ${inj.description}, out ${inj.daysRemaining}d`],
            seed
          )
        );
      }
    }
  }
  return items;
}

function prependNews(
  snapshot: LeagueSnapshot,
  items: LeagueNewsItem[]
): LeagueNewsItem[] | undefined {
  if (items.length === 0) return snapshot.news;
  return [...items, ...(snapshot.news ?? [])].slice(0, MAX_NEWS_ITEMS);
}

function recoverInjuriesOneDay(
  players: Player[],
  /** Players hurt today: the injury starts today, so it does not tick down yet. */
  newInjuryIds?: ReadonlySet<string>
): Player[] {
  return players.map((p) => {
    if (!p.injury || newInjuryIds?.has(p.id)) return p;
    const nextDays = p.injury.daysRemaining - 1;
    return {
      ...p,
      injury: nextDays > 0 ? { ...p.injury, daysRemaining: nextDays } : null,
      ...(nextDays <= 0 ? { injuryReturnGames: 2 } : {}),
    };
  });
}

/**
 * Playoff injury replacements: a CPU team still alive in the playoffs that has an
 * injured player and an open roster spot signs the best free agent it can pay for
 * (true cap room, a minimum deal, the traded-player exception, or the mid-level
 * exception — the same rules CPU teams use in free agency). No trades or waivers
 * run during the playoffs; this only fills injury holes. One signing per team per day.
 */
function signPlayoffInjuryReplacements(
  teams: Team[],
  players: Player[],
  salaryCap: number,
  userTeamId: string,
  aliveTeamIds: Set<string>,
  seasonYear: number
): { teams: Team[]; players: Player[]; news: string[] } {
  let nextTeams = teams;
  let nextPlayers = players;
  const news: string[] = [];
  const capScale = capScaleFor(salaryCap);
  const mle = midLevelExceptionAmount(salaryCap);

  const freeAgents = nextPlayers
    .filter(
      (p) =>
        p.teamId === null &&
        !p.onWaivers &&
        !(p.injury && p.injury.daysRemaining > 0)
    )
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  if (freeAgents.length === 0) return { teams, players, news };

  // One pass over the player pool builds the roster and payroll lookups the
  // team loop needs; each signing updates the maps for the team it changes.
  const rosterCountByTeam = new Map<string, number>();
  const payrollByTeam = new Map<string, number>();
  const injuredTeamIds = new Set<string>();
  for (const p of nextPlayers) {
    if (!p.teamId) continue;
    // Roster counts cover standard players only (two-way deals do not count).
    if (!isTwoWayPlayer(p)) {
      rosterCountByTeam.set(p.teamId, (rosterCountByTeam.get(p.teamId) ?? 0) + 1);
    }
    payrollByTeam.set(p.teamId, (payrollByTeam.get(p.teamId) ?? 0) + getContractCapHit(p.contract));
    // A two-way player cannot play in the playoffs, so his injury does not open
    // a hole in the playoff rotation (do not count him as an available body).
    if (p.injury && p.injury.daysRemaining > 0 && !p.contract.twoWay) {
      injuredTeamIds.add(p.teamId);
    }
  }
  for (const t of nextTeams) {
    const dead = (t.deadMoney ?? []).reduce((sum, d) => sum + d.annualSalary, 0);
    if (dead > 0) payrollByTeam.set(t.id, (payrollByTeam.get(t.id) ?? 0) + dead);
  }
  // Free agents are signed at most once per day. The `freeAgents` list above is a
  // snapshot, so a signed player's stale entry still has teamId === null.
  const signedPlayerIds = new Set<string>();

  for (const baseTeam of teams) {
    if (isHumanTeam(baseTeam, userTeamId)) continue;
    if (!aliveTeamIds.has(baseTeam.id)) continue;
    if ((rosterCountByTeam.get(baseTeam.id) ?? 0) >= MAX_ROSTER_SIZE) continue;
    if (!injuredTeamIds.has(baseTeam.id)) continue;

    const payroll = payrollByTeam.get(baseTeam.id) ?? 0;
    const team = nextTeams.find((t) => t.id === baseTeam.id) ?? baseTeam;
    const fitsCap = (sal: number, fa: Player) =>
      sal <= minimumSalaryFor(fa) || payroll + sal <= salaryCap;
    const overSecondApron = payroll > secondApronLine(salaryCap);
    const exceptionFor = (sal: number): 'tpe' | 'mle' | null => {
      if (overSecondApron) return null;
      if ((team.tradeExceptionAmount ?? 0) >= sal) return 'tpe';
      if (!team.usedMidLevelException && sal <= mle) return 'mle';
      return null;
    };

    let target: Player | undefined;
    let usedException: 'tpe' | 'mle' | null = null;
    for (const fa of freeAgents) {
      if (fa.teamId !== null || signedPlayerIds.has(fa.id)) continue;
      if (isBlockedFromTeam(fa, team.id, seasonYear)) continue;
      const sal = getContractAsk(fa, capScale, 1);
      if (fitsCap(sal, fa)) {
        target = fa;
        break;
      }
      const ex = exceptionFor(sal);
      if (ex) {
        target = fa;
        usedException = ex;
        break;
      }
    }
    if (!target) continue;

    const sal = getContractAsk(target, capScale, 1);
    const signedId = target.id;
    if (usedException === 'tpe') {
      nextTeams = nextTeams.map((t) =>
        t.id === team.id
          ? { ...t, tradeExceptionAmount: Math.max(0, (t.tradeExceptionAmount ?? 0) - sal) }
          : t
      );
    } else if (usedException === 'mle') {
      nextTeams = nextTeams.map((t) =>
        t.id === team.id ? { ...t, usedMidLevelException: true } : t
      );
    }
    // A full 240-minute rotation leaves no room for a new signing: take the
    // needed minutes from the team's injured players so the replacement can
    // actually play. The stored rotation stays legal when the star returns.
    let addedMinutes = addRotationMinutes(nextPlayers, team.id, 8);
    if (addedMinutes < 8) {
      let need = 8 - addedMinutes;
      const cuts = new Map<string, number>();
      const donors = nextPlayers
        .filter(
          (p) =>
            p.teamId === team.id &&
            (p.injury?.daysRemaining ?? 0) > 0 &&
            p.rotationMinutes > 0
        )
        .sort((a, b) => b.rotationMinutes - a.rotationMinutes);
      for (const donor of donors) {
        if (need <= 0) break;
        const cut = Math.min(donor.rotationMinutes, need);
        cuts.set(donor.id, donor.rotationMinutes - cut);
        need -= cut;
      }
      if (cuts.size > 0) {
        nextPlayers = nextPlayers.map((p) =>
          cuts.has(p.id) ? { ...p, rotationMinutes: cuts.get(p.id) ?? 0 } : p
        );
        addedMinutes = addRotationMinutes(nextPlayers, team.id, 8);
      }
    }
    nextPlayers = nextPlayers.map((p) =>
      p.id === signedId
        ? {
            ...p,
            teamId: team.id,
            rotationMinutes: addedMinutes,
            contract: { annualSalary: sal, yearsRemaining: 1, playerOption: false },
          }
        : p
    );
    signedPlayerIds.add(signedId);
    rosterCountByTeam.set(team.id, (rosterCountByTeam.get(team.id) ?? 0) + 1);
    payrollByTeam.set(team.id, payroll + sal);
    const tag = usedException === 'mle' ? ' (MLE)' : usedException === 'tpe' ? ' (TPE)' : '';
    const fa = nextPlayers.find((p) => p.id === signedId) as Player;
    news.push(
      `${team.abbreviation} signs ${fa.firstName} ${fa.lastName} (${fa.position}, ${fa.ratings.overall} OVR)${tag} as a playoff injury replacement`
    );
  }
  return { teams: nextTeams, players: nextPlayers, news };
}

/** Applies injury events from simulated games to the player pool (with history). */
function applyInjuryEvents(
  players: Player[],
  events: GameInjuryEvent[] | undefined,
  seasonYear: number
): Player[] {
  if (!events || events.length === 0) return players;
  const byPlayer = new Map(events.map((e) => [e.playerId, e]));
  return players.map((p) => {
    const inj = byPlayer.get(p.id);
    if (!inj) return p;
    return {
      ...p,
      injury: {
        description: inj.description,
        daysRemaining: inj.daysRemaining,
        seasonEnding: inj.seasonEnding,
      },
      injuryReturnGames: 0,
      injuryHistory: [
        ...(p.injuryHistory ?? []),
        { description: inj.description, daysOut: inj.daysRemaining, seasonYear },
      ].slice(-15),
    };
  });
}

export interface LeagueDayResult {
  snapshot: LeagueSnapshot;
  results: Record<string, GameSimulationResult>;
  /** False when there was nothing left to simulate (champion already crowned) */
  simulated: boolean;
}

/**
 * Advances the league by exactly one game day, whatever phase it is in:
 * - regular season: plays that day's slate (CPU roster AI runs every 10th day)
 *   and opens the playoffs the moment the last regular-season game is played
 * - playoffs: plays one game in every live series
 * - finished / offseason: no-op until the GM starts the next season
 */
export function simulateLeagueDay(
  snapshot: LeagueSnapshot,
  advanceTimestamp = true,
  diagnostics?: {
    skipTraining?: boolean;
    skipCpuManagement?: boolean;
    /** Keep each CPU team's existing training plan (used by training diagnostics). */
    keepTrainingPlans?: boolean;
  }
): LeagueDayResult {
  const current = maybeStartPlayoffs(snapshot);
  const phase = getSeasonPhase(current);

  if (phase === 'finished' || phase === 'offseason' || (phase === 'playoffs' && !current.playoffs)) {
    return { snapshot: current, results: {}, simulated: false };
  }

  if (phase === 'playoffs' && current.playoffs) {
    const out = simulatePlayoffDay(
      current.league,
      current.teams,
      current.players,
      current.playoffs,
      advanceTimestamp
    );

    // Count games missed by players who were already injured for today's playoff games
    // (each team plays at most one playoff game per day)
    const playoffDay = current.league.currentGameDay;
    const playedTeamIds = new Set(
      out.playoffs.series
        .flatMap((s) => s.games)
        .filter((g) => g.gameDay === playoffDay)
        .flatMap((g) => [g.homeTeamId, g.awayTeamId])
    );
    const newInjuryIds = new Set((out.injuries ?? []).map((e) => e.playerId));
    const withInjuries = applyInjuryEvents(
      current.players,
      out.injuries,
      current.league.seasonYear
    );
    const playedInPlayoffGame = new Set<string>();
    for (const res of Object.values(out.results)) {
      for (const bs of Object.values(res.boxScores)) {
        if (bs.minutes > 0) playedInPlayoffGame.add(bs.playerId);
      }
    }
    const counted = withInjuries.map((p) => {
      const played = Boolean(p.teamId && playedTeamIds.has(p.teamId));
      const rampGames =
        played && playedInPlayoffGame.has(p.id) && (p.injuryReturnGames ?? 0) > 0
          ? Math.max(0, (p.injuryReturnGames ?? 0) - 1)
          : p.injuryReturnGames;
      const next = rampGames !== p.injuryReturnGames ? { ...p, injuryReturnGames: rampGames } : p;
      if (!played || newInjuryIds.has(p.id)) return next;
      if (!next.injury || next.injury.daysRemaining <= 0) return next;
      return { ...next, gamesMissed: (next.gamesMissed ?? 0) + 1 };
    });

    // Carry playoff fatigue forward; everyone else recovers for the day
    const fatigueByPlayer = new Map<string, number>();
    for (const res of Object.values(out.results)) {
      for (const bs of Object.values(res.boxScores)) {
        fatigueByPlayer.set(bs.playerId, bs.fatigueEnd);
      }
    }
    const withFatigue = counted.map((p) => {
      const f = fatigueByPlayer.get(p.id);
      if (f !== undefined) return { ...p, fatigue: Math.max(0, f - FATIGUE_RECOVERY_AFTER_GAME) };
      if (p.teamId && playedTeamIds.has(p.teamId)) return p;
      return {
        ...p,
        fatigue: Math.max(0, (p.fatigue ?? 0) - FATIGUE_RECOVERY_PER_REST_DAY),
      };
    });

    const playoffNews = newsFromResults(
      out.results,
      nameMapOf(current.players),
      current.league.seasonYear,
      playoffDay,
      current.teams
    );

    // CPU playoff teams fill injury holes from the free-agent pool (no trades/waivers).
    // Injuries that expire today heal before this check, so a short injury does
    // not make a team sign a replacement it no longer needs.
    const recoveredPlayers = recoverInjuriesOneDay(withFatigue, newInjuryIds);
    const justRecoveredIds = recoveredZeroMinuteIds(withFatigue, recoveredPlayers);
    let nextTeams = current.teams;
    let nextPlayers = recoveredPlayers;
    if (!out.playoffs.championId) {
      // Teams still playing: everyone in a live series this round, plus the
      // winners of decided series (they advance). A Play-In loser who wins
      // Game C stays alive because Game C is in the current round.
      const alive = new Set<string>();
      const currentRound = out.playoffs.round;
      for (const s of out.playoffs.series) {
        if (s.round !== currentRound) continue;
        if (!s.winnerId) {
          alive.add(s.highSeedId);
          alive.add(s.lowSeedId);
        } else {
          alive.add(s.winnerId);
        }
      }
      const filled = signPlayoffInjuryReplacements(
        current.teams,
        recoveredPlayers,
        current.league.salaryCap,
        current.userTeamId,
        alive,
        current.league.seasonYear
      );
      nextTeams = filled.teams;
      nextPlayers = filled.players;
      for (const text of filled.news) {
        playoffNews.push({
          text,
          seasonYear: current.league.seasonYear,
          gameDay: playoffDay,
        });
      }
    }
    // A CPU player who was injured when the optimizer last ran has 0 rotation
    // minutes; when he recovers, rebuild that team's rotation so he plays again
    // instead of staying parked on the bench for the rest of the playoffs.
    const recoveredRosters = restoreCpuRotationsForRecoveredPlayers(
      nextTeams,
      nextPlayers,
      current.userTeamId,
      current.league.salaryCap,
      current.futurePicks ?? [],
      justRecoveredIds
    );
    nextTeams = recoveredRosters.teams;
    nextPlayers = recoveredRosters.players;

    // Write a provisional history entry as soon as the Finals end so the
    // champion shows in League → History before the offseason begins.
    const finalsHistory =
      out.playoffs.championId && !current.playoffs?.championId
        ? buildFinalsHistoryEntry(out.playoffs, nextTeams, current.userTeamId)
        : null;
    const history = finalsHistory
      ? [
          finalsHistory,
          ...(current.history ?? []).filter(
            (h) => h.seasonYear !== finalsHistory.seasonYear
          ),
        ]
      : current.history;

    // Series clinchers, Finals MVP and the championship make the wire at once.
    const prevWinners = new Map(
      (current.playoffs.series ?? []).map((s) => [s.id, s.winnerId])
    );
    const teamLabel = (teamId: string) => {
      const t = current.teams.find((x) => x.id === teamId);
      return t ? `${t.city} ${t.name}` : teamId;
    };
    for (const s of out.playoffs.series) {
      if (!s.winnerId || prevWinners.get(s.id)) continue;
      const loserId = s.winnerId === s.highSeedId ? s.lowSeedId : s.highSeedId;
      const winnerWins = s.winnerId === s.highSeedId ? s.highWins : s.lowWins;
      const loserWins = s.winnerId === s.highSeedId ? s.lowWins : s.highWins;
      const text =
        s.round === 0
          ? `${teamLabel(s.winnerId)} beats ${teamLabel(loserId)} in the Play-In`
          : `${teamLabel(s.winnerId)} beats ${teamLabel(loserId)} ${winnerWins}-${loserWins} in the ${roundName(s.round)}`;
      playoffNews.push({
        text,
        seasonYear: current.league.seasonYear,
        gameDay: playoffDay,
      });
    }
    if (out.playoffs.championId && !current.playoffs.championId) {
      playoffNews.push({
        text: `${teamLabel(out.playoffs.championId)} win the ${current.league.seasonYear} championship!`,
        seasonYear: current.league.seasonYear,
        gameDay: playoffDay,
      });
      if (out.playoffs.finalsMvp) {
        playoffNews.push({
          text: `${out.playoffs.finalsMvp.name} wins Finals MVP after averaging ${out.playoffs.finalsMvp.statsLine}`,
          seasonYear: current.league.seasonYear,
          gameDay: playoffDay,
        });
      }
    }

    return {
      snapshot: applyMoraleDay({
        ...current,
        league: out.league,
        teams: nextTeams,
        players: nextPlayers,
        playoffs: out.playoffs,
        history,
        news: prependNews(current, playoffNews),
        lastSyncedAt: new Date().toISOString(),
      }),
      results: out.results,
      simulated: true,
    };
  }

  // Pending CPU trades resolve at the start of the day, before waivers/games.
  const pendingTrades = resolvePendingCpuTrades(current);

  // Waiver wire runs before the day's games (no transactions during playoffs)
  const waiverResult = processWaiversDay(resolveThreeTeamProposals(pendingTrades.snapshot));
  const pre = waiverResult.snapshot;
  const waiverNews: LeagueNewsItem[] = [
    ...pendingTrades.news,
    ...waiverResult.news.map((text) => ({
      text,
      seasonYear: pre.league.seasonYear,
      gameDay: pre.league.currentGameDay,
    })),
  ];

  const sim = simulateCurrentGameDay(
    pre.league,
    pre.teams,
    pre.players,
    pre.schedule,
    advanceTimestamp
  );

  let nextTeams = sim.teams;
  let nextPlayers = sim.players;
  let nextFuturePicks = pre.futurePicks ?? [];
  let nextWaivers = pre.waivers ?? [];
  let nextOffer = pre.pendingTradeOffer ?? null;
  let nextOffers = [...(pre.pendingTradeOffers ?? [])];
  const cpuNews: LeagueNewsItem[] = [];

  // Trade deadline: CPU activity spikes on the day, then the window closes
  // for everyone until the next season.
  const deadlineDay = tradeDeadlineDay(pre.schedule);
  const dayJustPlayed = current.league.currentGameDay;
  const isDeadlineDay = dayJustPlayed === deadlineDay;
  const deadlinePassed = isPastTradeDeadline(pre.league, pre.schedule);
  if (isDeadlineDay) {
    cpuNews.push({
      text: `🔔 TRADE DEADLINE (Day ${deadlineDay}): CPU teams are making their final moves — roster spots freeze after today`,
      seasonYear: current.league.seasonYear,
      gameDay: dayJustPlayed,
    });
  } else if (dayJustPlayed === deadlineDay + 1) {
    cpuNews.push({
      text: 'The trade deadline has passed — rosters are set for the stretch run',
      seasonYear: current.league.seasonYear,
      gameDay: dayJustPlayed,
    });
  }

  // Roster management stays on its 10-day cadence. Trade talks run only every
  // 20 days early in the season, every 5 days in the 20 days before the
  // deadline, and on deadline day itself; the window closes after the deadline.
  const cpuCycleDay = sim.league.currentGameDay % 10 === 0;
  const deadlineTradeDay = isDeadlineDay && !deadlinePassed;
  const preDeadlineTradeDay =
    !deadlinePassed && !isDeadlineDay && deadlineDay - dayJustPlayed <= 20 &&
    dayJustPlayed % 5 === 0;
  const earlyTradeDay =
    !deadlinePassed && !isDeadlineDay && !preDeadlineTradeDay &&
    sim.league.currentGameDay % 20 === 0;
  const runRosterManagement = cpuCycleDay || deadlineTradeDay;
  const runTradeMarket =
    !deadlinePassed && (deadlineTradeDay || preDeadlineTradeDay || earlyTradeDay);
  if ((runRosterManagement || runTradeMarket) && !diagnostics?.skipCpuManagement) {
    if (runRosterManagement) {
      const ai = runCpuRosterManagement(
        nextTeams,
        nextPlayers,
        sim.league.salaryCap,
        current.userTeamId,
        pre.futurePicks ?? [],
        current.league.seasonYear
      );
      const beforeAi = new Map(nextPlayers.map((p) => [p.id, p.teamId]));
      nextWaivers = [
        ...nextWaivers,
        ...ai.waivedPlayerIds.flatMap((playerId) => {
          const formerTeamId = beforeAi.get(playerId);
          // The wire runs before each day's games, so a player placed on
          // waivers after today's games first sees tomorrow's waiver run.
          // Count three full claim days from the next game day.
          return formerTeamId ? [{
            playerId, formerTeamId, waivedGameDay: sim.league.currentGameDay,
            expiresGameDay: sim.league.currentGameDay + WAIVER_WINDOW_DAYS,
          }] : [];
        }),
      ];
      // CPU waivers make the wire as soon as the team places the player on it.
      for (const playerId of ai.waivedPlayerIds) {
        const formerTeamId = beforeAi.get(playerId);
        const player = nextPlayers.find((p) => p.id === playerId);
        const team = nextTeams.find((t) => t.id === formerTeamId);
        if (team && player) {
          cpuNews.push({
            text: `${team.city} ${team.name} placed ${player.firstName} ${player.lastName} on waivers`,
            seasonYear: current.league.seasonYear,
            gameDay: dayJustPlayed,
          });
        }
      }
      nextTeams = ai.teams;
      nextPlayers = ai.players;
    }

    // CPU teams make deals with each other (more before the deadline, none after it)
    const draftMarket = draftPickMarket(current);
    if (runTradeMarket) {
      const deals = runCpuTrades(
        nextTeams,
        nextPlayers,
        nextFuturePicks,
        current.userTeamId,
        current.league.seasonYear,
        deadlineTradeDay ? 5 : preDeadlineTradeDay ? 2 : 1,
        sim.league.salaryCap,
        dayJustPlayed,
        draftMarket,
        deadlineDay
      );
      nextTeams = deals.teams;
      nextPlayers = deals.players;
      nextFuturePicks = deals.futurePicks;
      for (const text of deals.trades) {
        cpuNews.push({
          text,
          seasonYear: current.league.seasonYear,
          gameDay: current.league.currentGameDay,
        });
      }
      // Trade talks: name a player a CPU team has put on the block.
      if (preDeadlineTradeDay && Math.random() < 0.6) {
        const talks = nextTeams
          .filter((t) => !isHumanTeam(t, current.userTeamId))
          .map((t) => {
            const dir = getTeamDirection(t.id, nextTeams, nextPlayers, {
              salaryCap: sim.league.salaryCap,
              futurePicks: nextFuturePicks,
            });
            const id = dir?.shoppingIds[0];
            const player = id ? nextPlayers.find((p) => p.id === id) : undefined;
            return player ? { team: t, player } : null;
          })
          .filter((x): x is { team: Team; player: Player } => x !== null);
        if (talks.length > 0) {
          const talk = talks[Math.floor(Math.random() * talks.length)];
          cpuNews.push({
            text: `TRADE TALKS: ${talk.team.city} ${talk.team.name} have made ${talk.player.firstName} ${talk.player.lastName} available`,
            seasonYear: current.league.seasonYear,
            gameDay: dayJustPlayed,
          });
        }
      }
    }

    // Shared leagues keep a separate CPU offer for each claimed team.
    const shared = current.userTeamId === '';
    const targets = shared
      ? nextTeams.filter((t) => isHumanTeam(t, '')).map((t) => t.id)
      : [current.userTeamId];
    const offerChance = deadlineTradeDay ? 0.7 : cpuCycleDay ? 0.45 : 0.3;
    for (const targetId of targets) {
      const existing = shared ? nextOffers.find((o) => o.toTeamId === targetId) : nextOffer;
      const stale = !existing || dayJustPlayed - existing.createdGameDay > 20;
      if (deadlinePassed || !stale || Math.random() >= offerChance) continue;
      const targetTeam = nextTeams.find((t) => t.id === targetId);
      const memory = targetTeam?.cpuOfferMemory;
      const avoidPlayerIds =
        memory &&
        memory.seasonYear === current.league.seasonYear &&
        dayJustPlayed - memory.gameDay <= 60
          ? memory.playerIds
          : [];
      const offer = generateCpuTradeOffer(nextTeams, nextPlayers, nextFuturePicks, targetId,
        current.league.seasonYear, dayJustPlayed, sim.league.salaryCap, draftMarket,
        { avoidPlayerIds });
      if (!offer) continue;
      if (shared) nextOffers = [...nextOffers.filter((o) => o.toTeamId !== targetId), offer];
      else nextOffer = offer;
      nextTeams = nextTeams.map((t) =>
        t.id === targetId
          ? {
              ...t,
              cpuOfferMemory: {
                seasonYear: current.league.seasonYear,
                gameDay: dayJustPlayed,
                playerIds: offer.userPlayerIds,
              },
            }
          : t
      );
      const cpuTeam = nextTeams.find((t) => t.id === offer.fromTeamId);
      cpuNews.push({
        text: `TRADE OFFER: ${cpuTeam ? `${cpuTeam.city} ${cpuTeam.name}` : 'A team'} wants to trade with ${nextTeams.find((t) => t.id === targetId)?.abbreviation ?? targetId}`,
        seasonYear: current.league.seasonYear, gameDay: dayJustPlayed,
      });
    }
  }

  const rsNews = newsFromResults(
    sim.results,
    nameMapOf(nextPlayers),
    current.league.seasonYear,
    current.league.currentGameDay,
    nextTeams
  );

  // Mid-season award race checkpoints (25%, 50%, 75% of the regular-season days)
  const raceNews: LeagueNewsItem[] = [];
  const lastDay = sim.schedule.reduce((m, g) => Math.max(m, g.gameDay), 0);
  for (const cp of awardRaceCheckpoints(lastDay)) {
    if (cp.day !== dayJustPlayed) continue;
    raceNews.push(
      ...midseasonAwardRaceNews(
        nextTeams,
        nextPlayers,
        current.league.seasonYear,
        dayJustPlayed,
        cp.percent
      )
    );
  }

  const regularNewInjuryIds = new Set<string>();
  for (const res of Object.values(sim.results)) {
    for (const inj of res.injuries ?? []) regularNewInjuryIds.add(inj.playerId);
  }
  const recoveredPlayers = recoverInjuriesOneDay(nextPlayers, regularNewInjuryIds);
  // A CPU player who was injured when the optimizer last ran has 0 rotation
  // minutes; when he recovers, rebuild that team's rotation so he plays again
  // instead of sitting until the next 10-day management cycle.
  const justRecoveredIds = recoveredZeroMinuteIds(nextPlayers, recoveredPlayers);
  const recoveredRosters = restoreCpuRotationsForRecoveredPlayers(
    nextTeams,
    recoveredPlayers,
    current.userTeamId,
    sim.league.salaryCap,
    nextFuturePicks,
    justRecoveredIds
  );
  let next = maybeStartPlayoffs({
    ...pre,
    league: sim.league,
    teams: recoveredRosters.teams,
    players: recoveredRosters.players,
    schedule: sim.schedule,
    futurePicks: nextFuturePicks,
    waivers: nextWaivers,
    pendingTradeOffer: nextOffer,
    pendingTradeOffers: nextOffers,
    news: prependNews(pre, [...waiverNews, ...cpuNews, ...rsNews, ...raceNews]),
    lastSyncedAt: new Date().toISOString(),
  });

  // Daily morale drift, plus one small training block every 10th game day
  // (the same cadence as CPU roster management). Pure, no-ops when unchanged.
  next = applyMoraleDay(next);
  if (dayJustPlayed % 10 === 0 && !diagnostics?.skipTraining) {
    const rosters = new Map<string, Player[]>();
    for (const p of next.players) {
      if (!p.teamId) continue;
      const roster = rosters.get(p.teamId) ?? [];
      roster.push(p);
      rosters.set(p.teamId, roster);
    }
    if (!diagnostics?.keepTrainingPlans) {
      next = { ...next, teams: next.teams.map((team) => {
        if (isHumanTeam(team, next.userTeamId)) return team;
        const plan = suggestedTraining(rosters.get(team.id) ?? []);
        const intensity = team.franchisePlan?.direction === 'contending' ? 'low' : plan.intensity;
        return { ...team, trainingFocus: plan.focus, trainingIntensity: intensity };
      }) };
    }
    next = applyTrainingProgress(next);
  }

  return { snapshot: next, results: sim.results, simulated: true };
}

/** Plays out whatever is left (regular season and/or playoffs) until a champion exists. */
export function autoCompletePlayoffs(snapshot: LeagueSnapshot): LeagueSnapshot {
  let current = snapshot;
  for (let i = 0; i < 400 && getSeasonPhase(current) !== 'finished'; i++) {
    const step = simulateLeagueDay(current, false);
    current = step.snapshot;
    if (!step.simulated) break;
  }
  return current;
}
