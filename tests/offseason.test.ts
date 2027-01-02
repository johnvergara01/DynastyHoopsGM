/// <reference types="node" />
/**
 * Engine tests for the offseason flow and free agency:
 *  - phase guards (season vs offseason vs wrong offseason phase)
 *  - beginOffseason: progression, aging, retirement, expiring contracts, player options, goals, history
 *  - re-sign phase: re-sign / release (player options are never a user decision)
 *  - advanceToDraft + draft: class size, order, user pick, full simulated draft
 *  - advanceToFreeAgency + offers: submit / withdraw / resolve, patience discount, rival outbids
 *  - startNextSeason: roster validation, new season reset, schedule, picks, goals
 *  - autoCompleteOffseason and its step generator (busy-overlay labels)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { runCpuRosterManagement } from '../src/engine/cpuAI';
import {
  bestAvailableProspect,
  draftClassSizeFor,
  draftProspect,
  generateDraftClass,
  generateFutureDraftPicks,
  getOnTheClock,
  rookieContractYears,
  rookieSalary,
  simulateDraft,
  simulateDraftStep,
} from '../src/engine/draft';
import {
  bestRivalOffer,
  FREE_AGENCY_DAYS,
  negotiateFreeAgentContract,
  simulateFreeAgencyDay,
  submitFreeAgentOffer,
  withdrawFreeAgentOffer,
} from '../src/engine/freeAgency';
import { ntcAdjustedSalary } from '../src/engine/noTradeClause';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import {
  acceptsContractOffer,
  capScaleFor,
  getAcceptableSalary,
  getContractAsk,
  getContractLengthPreference,
  getSalaryFloor,
  getTeamPayroll,
  maxSalaryFor,
  MIN_VETERAN_SALARY,
  OFFSEASON_MAX_ROSTER_SIZE,
  shouldPlayerRetire,
  shouldRetire,
} from '../src/engine/gmActions';
import {
  advanceToDraft,
  advanceToFreeAgency,
  advanceToLottery,
  autoCompleteOffseason,
  autoCompleteOffseasonSteps,
  beginOffseason,
  declineTeamOption,
  exerciseTeamOption,
  getUserExpiringPlayers,
  getUserTeamOptionPlayers,
  releaseExpiringPlayer,
  resignPlayer,
  runOffseasonCpuActivity,
  startNextSeason,
  validateUserRosterForSeason,
} from '../src/engine/offseason';
import { advanceOffseasonClock } from '../src/engine/offseasonClock';
import {
  createPlayoffState,
  describeSeasonResult,
  getSeasonPhase,
  simulatePlayoffDay,
} from '../src/engine/playoffs';
import { MORALE_REFUSAL_THRESHOLD } from '../src/engine/morale';
import { generateSeasonGoals } from '../src/engine/seasonGoals';
import type {
  LeagueSnapshot,
  PlayoffState,
  Player,
  SeasonHistoryEntry,
} from '../src/engine/types';
import { makePlayer, makeRatings, makeSnapshotShell, makeTeam, withSeededRandom } from './helpers';

const SEED = 20261220;
const CAP = 140_000_000;
const TEAM_COUNT = 18;
const NO_CONTRACT = { annualSalary: 0, yearsRemaining: 0, playerOption: false };
const POSITIONS_FOR_TEST: ('PG' | 'SG' | 'SF' | 'PF' | 'C')[] = ['PG', 'SG', 'SF', 'PF', 'C'];

/** Runs action with Math.random fixed to one value (for testing a roll outcome). */
function withFixedRandom<T>(value: number, action: () => T): T {
  const original = Math.random;
  Math.random = () => value;
  try {
    return action();
  } finally {
    Math.random = original;
  }
}

/** Runs action with a fixed sequence of Math.random values, then falls back. */
function withRandomSequence<T>(values: number[], action: () => T): T {
  const original = Math.random;
  let i = 0;
  Math.random = () => (i < values.length ? values[i++] : original());
  try {
    return action();
  } finally {
    Math.random = original;
  }
}

interface Fixture {
  season: LeagueSnapshot;
  userTeamId: string;
  ids: { reSign: string; release: string; option: string };
  initialReSignStats: { gamesPlayed: number; points: number };
  userWins: number;
  begun: LeagueSnapshot;
  summary: SeasonHistoryEntry;
  resigned: LeagueSnapshot;
  advanced: LeagueSnapshot;
  postFa: LeagueSnapshot;
}

function playerById(snap: LeagueSnapshot, id: string): Player {
  const p = snap.players.find((x) => x.id === id);
  assert.ok(p, `player ${id} not found`);
  return p;
}

/** Deterministic 18-team league (8 East, 10 West) with a real simulated bracket. */
function buildFixture(): Fixture {
  const gen = generateBellCurveLeague(TEAM_COUNT, 9, 24);
  const ai = runCpuRosterManagement(
    gen.teams.map((t) => ({ ...t, ownerUserId: null })),
    gen.players,
    CAP,
    '__none__'
  );
  const userTeamId = ai.teams[0].id;

  // Clear standings with distinct wins inside each conference: East 58..23 wins
  // (8 teams, all qualify), West 64..28 wins (10 teams, the bottom two miss the
  // playoffs and enter the lottery). The user team is the West #1 seed.
  const rankInConf = new Map<string, number>();
  const teams = ai.teams.map((t) => {
    const rank = rankInConf.get(t.conference) ?? 0;
    rankInConf.set(t.conference, rank + 1);
    const wins = t.conference === 'West' ? 64 - rank * 4 : 58 - rank * 5;
    return { ...t, wins, losses: 82 - wins };
  });
  const userWins = teams[0].wins;

  const userRoster = ai.players.filter((p) => p.teamId === userTeamId);
  const score = (p: Player) =>
    p.age <= 30 && p.ratings.overall >= 72 ? 0 : p.age <= 31 ? 1 : 2;
  const pool = [...userRoster].sort((a, b) => score(a) - score(b) || b.ratings.overall - a.ratings.overall);
  assert.ok(pool.length >= 3, 'user roster has at least 3 players');
  const [pReSign, pRelease, pOption] = pool;

  const stats = { gamesPlayed: 70, points: 1400 };
  const players = ai.players.map((p) => {
    if (p.id === pReSign.id) {
      return {
        ...p,
        peakOverall: 99,
        contract: { ...p.contract, yearsRemaining: 1, playerOption: false, teamOption: false },
        seasonStats: { ...p.seasonStats, gamesPlayed: stats.gamesPlayed, points: stats.points },
      };
    }
    if (p.id === pRelease.id) {
      return { ...p, contract: { ...p.contract, yearsRemaining: 1, playerOption: false, teamOption: false } };
    }
    if (p.id === pOption.id) {
      // Paid far above his market ask so he exercises his own player option.
      const optionSalary = Math.round((getContractAsk(p, 1) * 2) / 100_000) * 100_000;
      return { ...p, contract: { annualSalary: optionSalary, yearsRemaining: 2, playerOption: true, teamOption: false } };
    }
    if (p.teamId === userTeamId) {
      return { ...p, contract: { ...p.contract, yearsRemaining: 2, playerOption: false, teamOption: false } };
    }
    // CPU options would auto-resolve and change the fixture rosters; clear them.
    if (p.contract.teamOption) {
      return { ...p, contract: { ...p.contract, teamOption: false } };
    }
    return p;
  });

  // Real postseason with the generated rosters: Play-In is skipped (East has only
  // 8 teams), and the top 8 of each conference play a 4-round bracket to a champion.
  let league = {
    id: 'offseason-test',
    name: 'Offseason Test',
    seasonYear: 2026,
    currentGameDay: 95,
    nextSimTimestamp: new Date(0).toISOString(),
    simIntervalHours: 24,
    salaryCap: CAP,
  };
  let playoffs = createPlayoffState(teams, 2026);
  let guard = 0;
  while (!playoffs.championId && guard < 100) {
    const out = simulatePlayoffDay(league, teams, players, playoffs);
    league = out.league;
    playoffs = out.playoffs;
    guard += 1;
  }
  assert.ok(playoffs.championId, 'the simulated bracket produced a champion');

  const base: LeagueSnapshot = {
    league,
    teams,
    players,
    schedule: [],
    futurePicks: generateFutureDraftPicks(teams, 2026),
    userTeamId,
    lastSyncedAt: new Date(0).toISOString(),
    history: [],
    playoffs,
  };
  const season: LeagueSnapshot = { ...base, seasonGoals: generateSeasonGoals(base) };

  // --- Offseason start (awards, progression, retirements, expiring deals).
  const begunRes = beginOffseason(season);
  const begun = begunRes.snapshot;
  const summary = begunRes.summary;

  // --- Re-sign phase: re-sign one, release one (the player option already resolved).
  const reSignPlayer = playerById(begun, pReSign.id);
  const pref = getContractLengthPreference(reSignPlayer);
  const altYears = pref.preferredYears === 1 ? 3 : 1;
  const resignRes = resignPlayer(begun, pReSign.id, altYears);
  assert.ok(resignRes.ok && resignRes.data);
  const releaseRes = releaseExpiringPlayer(resignRes.data, pRelease.id);
  assert.ok(releaseRes.ok && releaseRes.data);
  const resigned = releaseRes.data;

  // --- Draft opens (CPU re-signs / walks, lottery, draft class).
  const advRes = advanceToDraft(resigned);
  assert.ok(advRes.ok && advRes.data);
  const advanced = advRes.data;

  // --- Draft completes (auto-picked) and free agency opens.
  const faRes = advanceToFreeAgency(advanced);
  assert.ok(faRes.ok && faRes.data);
  const postFa = faRes.data;

  return {
    season,
    userTeamId,
    ids: { reSign: pReSign.id, release: pRelease.id, option: pOption.id },
    initialReSignStats: stats,
    userWins,
    begun,
    summary,
    resigned,
    advanced,
    postFa,
  };
}

let cached: Fixture | null = null;
function getFixture(): Fixture {
  if (!cached) cached = withSeededRandom(SEED, buildFixture);
  return cached;
}

function withExtraFas(snap: LeagueSnapshot, extras: Player[]): LeagueSnapshot {
  return { ...snap, players: [...snap.players, ...extras] };
}

/**
 * Caps the user roster at 13 players on veteran-minimum contracts (as a GM would
 * after waiving extras) so free-agent offers fit under the cap and the 15-man limit.
 */
function makeUserRoom(snap: LeagueSnapshot): LeagueSnapshot {
  const userPlayers = snap.players.filter((p) => p.teamId === snap.userTeamId);
  const keep = new Set(userPlayers.slice(0, 13).map((p) => p.id));
  return {
    ...snap,
    players: snap.players.map((p) => {
      if (p.teamId !== snap.userTeamId) return p;
      if (!keep.has(p.id)) {
        return { ...p, teamId: null, rotationMinutes: 0, contract: { ...NO_CONTRACT } };
      }
      return { ...p, contract: { ...p.contract, annualSalary: MIN_VETERAN_SALARY } };
    }),
  };
}

/** Fills every CPU roster to the 20-man offseason limit so no rival offer or CPU signing can happen. */
function fullCpuSnapshot(snap: LeagueSnapshot): LeagueSnapshot {
  const fillers: Player[] = [];
  for (const t of snap.teams) {
    if (t.id === snap.userTeamId) continue;
    const count = snap.players.filter((p) => p.teamId === t.id).length;
    for (let i = count; i < OFFSEASON_MAX_ROSTER_SIZE; i++) {
      fillers.push(
        makePlayer({
          id: `filler-${t.id}-${i}`,
          teamId: t.id,
          pos: 'SG',
          ovr: 65,
          age: 24,
          salaryM: 2.1,
          years: 1,
        })
      );
    }
  }
  return withExtraFas(snap, fillers);
}

// ---------------------------------------------------------------------------
// Phase derivation and guards
// ---------------------------------------------------------------------------

test('getSeasonPhase derives regular / playoffs / finished / offseason', () => {
  const w = getFixture();
  assert.equal(getSeasonPhase({ playoffs: null, offseason: null }), 'regular');
  assert.equal(getSeasonPhase({ playoffs: w.season.playoffs }), 'finished');
  assert.equal(
    getSeasonPhase({ playoffs: { ...(w.season.playoffs as PlayoffState), championId: null } }),
    'playoffs'
  );
  assert.equal(getSeasonPhase({ playoffs: w.season.playoffs, offseason: w.begun.offseason }), 'offseason');
});

test('offseason actions reject snapshots in the wrong phase', () => {
  const w = getFixture();
  const wrong = 'That step is not available in the current offseason phase.';

  // Regular-season / finished-phase snapshot has no offseason.
  assert.equal(resignPlayer(w.season, w.ids.reSign, 2).error, 'The offseason has not started.');
  assert.equal(releaseExpiringPlayer(w.season, w.ids.release).error, 'The offseason has not started.');
  assert.equal(advanceToDraft(w.season).error, 'The offseason has not started.');
  assert.equal(advanceToFreeAgency(w.season).error, 'The offseason has not started.');
  assert.equal(startNextSeason(w.season).error, 'The offseason has not started.');
  assert.equal(
    submitFreeAgentOffer(w.season, w.ids.reSign, 5_000_000, 2).error,
    'The offseason has not started.'
  );

  // Free-agent offers open only in the free-agency phase.
  const faNotOpen = 'Free-agent offers open after the draft.';
  assert.equal(submitFreeAgentOffer(w.begun, w.ids.reSign, 5_000_000, 2).error, faNotOpen);
  assert.equal(submitFreeAgentOffer(w.advanced, w.ids.reSign, 5_000_000, 2).error, faNotOpen);

  // Re-sign phase (advanceToDraft is the valid action that closes this phase).
  assert.equal(advanceToFreeAgency(w.begun).error, wrong);
  assert.equal(startNextSeason(w.begun).error, wrong);
  assert.equal(draftProspect(w.begun, 'x').error, 'The draft is not in progress.');

  // Draft phase. Re-sign actions work in every offseason phase; a player who
  // is not waiting on a decision is still rejected.
  assert.equal(advanceToDraft(w.advanced).error, wrong);
  assert.equal(startNextSeason(w.advanced).error, wrong);
  assert.equal(resignPlayer(w.advanced, w.ids.reSign, 2).error, 'That player is not awaiting a contract decision.');
  assert.equal(draftProspect(w.resigned, 'x').error, 'The draft is not in progress.');

  // Free-agency phase.
  assert.equal(draftProspect(w.postFa, 'x').error, 'The draft is not in progress.');
  assert.equal(resignPlayer(w.postFa, w.ids.reSign, 2).error, 'That player is not awaiting a contract decision.');
  assert.equal(advanceToDraft(w.postFa).error, wrong);
  assert.equal(advanceToLottery(w.season).error, 'The offseason has not started.');
  assert.equal(advanceToLottery(w.advanced).error, wrong);
  assert.equal(advanceToLottery(w.postFa).error, wrong);

  // Lottery phase: only opening the draft is allowed.
  const lot = withSeededRandom(SEED + 21, () => advanceToLottery(w.begun));
  assert.ok(lot.ok && lot.data);
  assert.equal(advanceToLottery(lot.data).error, wrong);
  assert.equal(startNextSeason(lot.data).error, wrong);
  assert.equal(draftProspect(lot.data, 'x').error, 'The draft is not in progress.');
  assert.equal(submitFreeAgentOffer(lot.data, w.ids.reSign, 5_000_000, 2).error, faNotOpen);
});

// ---------------------------------------------------------------------------
// beginOffseason
// ---------------------------------------------------------------------------

test('beginOffseason: progresses and ages players, retires by rule, grades goals, records history', () => {
  const w = getFixture();
  const { season, begun, summary } = w;
  const off = begun.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'resign');
  assert.equal(off.seasonYear, 2026);
  assert.equal(off.freeAgencyDay, 0);
  assert.equal(off.freeAgencyDays, FREE_AGENCY_DAYS);
  assert.equal(off.prospects.length, 0);
  assert.equal(off.draftOrder.length, 0);
  assert.equal(off.userOffers, undefined);

  // Summary + history.
  const champ = season.teams.find((t) => t.id === (season.playoffs as PlayoffState).championId);
  assert.ok(champ);
  assert.equal(summary.seasonYear, 2026);
  assert.equal(summary.championTeamId, champ.id);
  assert.equal(summary.championName, `${champ.city} ${champ.name}`);
  const po = season.playoffs as PlayoffState;
  const finals = po.series.find((s) => s.round === 4);
  assert.ok(finals && finals.winnerId, 'the finals series is complete');
  const winnerId = finals.winnerId;
  const loserId = winnerId === finals.highSeedId ? finals.lowSeedId : finals.highSeedId;
  const runnerUp = season.teams.find((t) => t.id === loserId);
  assert.ok(runnerUp);
  assert.equal(summary.runnerUpName, `${runnerUp.city} ${runnerUp.name}`);
  const champHigh = winnerId === finals.highSeedId;
  assert.equal(
    summary.finalsScore,
    `${champHigh ? finals.highWins : finals.lowWins}-${champHigh ? finals.lowWins : finals.highWins}`
  );
  assert.ok(po.finalsMvp, 'the finals MVP is recorded');
  assert.equal(summary.finalsMvpName, po.finalsMvp.name);
  assert.equal(summary.finalsMvpStatsLine, po.finalsMvp.statsLine);
  assert.equal(summary.userPlayoffResult, describeSeasonResult(po, w.userTeamId));
  assert.notEqual(summary.userPlayoffResult, 'Missed the playoffs');
  assert.equal(summary.userRecord, `${w.userWins}-${82 - w.userWins}`);
  assert.equal(begun.history?.[0], summary);
  assert.equal(begun.history?.length, 1);
  assert.equal(begun.hallOfFame?.length ?? 0, 0);
  assert.ok(off.news[0].includes(`won the 2026 championship`));

  // Season goals are graded against the real bracket: wins / seed / playoffs /
  // play-in / round / title each follow the documented rule.
  assert.ok(season.seasonGoals && season.seasonGoals.length > 0);
  const goalResults = summary.goalResults ?? [];
  assert.equal(goalResults.length, season.seasonGoals.length);
  assert.equal(po.seeds[w.userTeamId], 1, 'user team finished as the West #1 seed');
  const userSeries = po.series.filter(
    (s) => s.highSeedId === w.userTeamId || s.lowSeedId === w.userTeamId
  );
  const bracketSeries = userSeries.filter((s) => s.round >= 1);
  const deepestRound = bracketSeries.reduce((m, s) => Math.max(m, s.round), 0);
  const userSeed = po.seeds[w.userTeamId];
  for (const goal of goalResults) {
    const expected =
      goal.kind === 'wins'
        ? w.userWins >= (goal.target ?? 0)
        : goal.kind === 'playoffs'
          ? bracketSeries.length > 0
          : goal.kind === 'playin'
            ? userSeries.length > 0
            : goal.kind === 'round'
              ? deepestRound >= (goal.target ?? 1)
              : goal.kind === 'title'
                ? po.championId === w.userTeamId
                : userSeed !== undefined && userSeed <= (goal.target ?? 4);
    assert.equal(goal.met, expected, `${goal.kind} goal: ${goal.text}`);
    if (goal.kind === 'wins') assert.equal(goal.resultText, `${w.userWins} wins`);
    else if (goal.kind === 'seed') {
      assert.equal(goal.resultText, `#${userSeed} seed, ${w.userWins} wins`);
    } else assert.equal(goal.resultText, `${w.userWins} wins, ${summary.userPlayoffResult}`);
  }
  // A 64-win #1 seed always meets its wins, seed and playoffs goals.
  for (const goal of goalResults) {
    if (goal.kind === 'wins' || goal.kind === 'seed' || goal.kind === 'playoffs') {
      assert.equal(goal.met, true, `${goal.kind} goal must be met by the #1 seed with ${w.userWins} wins`);
    }
  }
  assert.deepEqual(begun.seasonGoals, goalResults);

  // Every survivor aged one year, season stats stay on display through the
  // offseason, career stats accumulated, peak stored, and nobody below the
  // retirement line remains.
  const beforeById = new Map(season.players.map((p) => [p.id, p]));
  for (const p of begun.players) {
    const before = beforeById.get(p.id);
    assert.ok(before, `${p.id} existed before`);
    assert.equal(p.age, before.age + 1);
    assert.deepEqual(p.seasonStats, before.seasonStats);
    assert.equal(p.gamesMissed ?? 0, before.gamesMissed ?? 0, `${p.id} games missed stay on display`);
    assert.equal((p.careerStats?.gamesPlayed ?? 0), before.seasonStats.gamesPlayed);
    assert.equal((p.careerStats?.points ?? 0), before.seasonStats.points);
    assert.equal(
      p.peakOverall,
      Math.max(before.peakOverall ?? before.ratings.overall, before.ratings.overall, p.ratings.overall)
    );
    assert.equal(shouldRetire(p.age, p.ratings.overall), false, `${p.id} should not be retired`);
    assert.equal(
      shouldPlayerRetire(p.age, p.ratings.overall, 1),
      false,
      `${p.id} should be above the hard retirement floor`
    );
  }
  const afterReSign = playerById(begun, w.ids.reSign);
  assert.equal(afterReSign.careerStats?.gamesPlayed, w.initialReSignStats.gamesPlayed);
  assert.equal(afterReSign.careerStats?.points, w.initialReSignStats.points);
  assert.equal(afterReSign.peakOverall, 99, 'career-high peak is preserved');

  // Expiring contracts are flagged for the user. The player option is the
  // player's own call: it resolved at season wrap-up (here he opted in), so
  // it is not a user decision.
  assert.ok(off.expiringPlayerIds.includes(w.ids.reSign));
  assert.ok(off.expiringPlayerIds.includes(w.ids.release));
  assert.ok(!off.expiringPlayerIds.includes(w.ids.option));
  assert.equal(off.playerOptionIds, undefined);
  const optionPlayer = playerById(begun, w.ids.option);
  assert.equal(optionPlayer.teamId, w.userTeamId);
  assert.equal(optionPlayer.contract.yearsRemaining, 1);
  assert.equal(optionPlayer.contract.playerOption, false);
  assert.ok(
    off.news.some((line) =>
      line.includes(`${optionPlayer.firstName} ${optionPlayer.lastName} exercises his player option`)
    )
  );

  // Retirees are removed from the league, counted in the report, and listed top-first.
  const afterIds = new Set(begun.players.map((p) => p.id));
  const retiredIds = season.players.filter((p) => !afterIds.has(p.id)).map((p) => p.id);
  assert.ok(retiredIds.length > 0, 'the fixture retires at least one player');
  assert.equal(off.report.retiredCount, retiredIds.length);
  assert.equal(begun.players.length, season.players.length - retiredIds.length);
  assert.equal(off.report.retired.length, Math.min(10, retiredIds.length));
  const retiredNames = new Set(
    season.players
      .filter((p) => retiredIds.includes(p.id))
      .map((p) => `${p.firstName} ${p.lastName}`)
  );
  for (const r of off.report.retired) assert.ok(retiredNames.has(r.name), `${r.name} is a retiree`);
  for (let i = 1; i < off.report.retired.length; i++) {
    assert.ok(off.report.retired[i - 1].overall >= off.report.retired[i].overall);
  }
  assert.ok(
    off.news.some((line) => line.includes(`${retiredIds.length} player`) && line.includes('retired'))
  );
  assert.ok(off.news.some((line) => line.includes('contracts expired')));

  // The input snapshot was not mutated.
  const origReSign = season.players.find((p) => p.id === w.ids.reSign);
  assert.ok(origReSign);
  assert.equal(origReSign.age, afterReSign.age - 1);
  assert.equal(origReSign.contract.annualSalary, beforeById.get(w.ids.reSign)?.contract.annualSalary);
  assert.equal(origReSign.seasonStats.gamesPlayed, w.initialReSignStats.gamesPlayed);
  assert.equal(season.playoffs?.championId, champ.id);
});

test('beginOffseason: award news covers winners, runner-up debates, and snubs', () => {
  const base = getFixture().season;
  const sampleTeams = base.teams.slice(0, 7);
  const picks = sampleTeams.map((t) => base.players.find((p) => p.teamId === t.id));
  for (const p of picks) assert.ok(p, 'each sample team has a player');
  const [star1, star2, star3, rookie1, rookie2, defender1, defender2] = picks as Player[];
  const line = (gp: number, ppg: number, rpg: number, apg: number, spg: number, bpg: number) => ({
    gamesPlayed: gp,
    minutes: gp * 34,
    points: Math.round(ppg * gp),
    rebounds: Math.round(rpg * gp),
    assists: Math.round(apg * gp),
    steals: Math.round(spg * gp),
    blocks: Math.round(bpg * gp),
    turnovers: Math.round(gp * 1.5),
    fgMade: 0,
    fgAttempted: 0,
    threePtMade: 0,
    threePtAttempted: 0,
    ftMade: 0,
    ftAttempted: 0,
  });
  const overrides = new Map([
    [star1.id, line(72, 32, 8, 7, 1.1, 0.4)],
    [star2.id, line(72, 29.5, 9, 6, 1.0, 0.5)],
    [star3.id, line(70, 27, 5, 9, 1.2, 0.3)],
    [rookie1.id, line(68, 23, 6, 4, 1.1, 0.4)],
    [rookie2.id, line(68, 21, 5, 5, 1.0, 0.3)],
    [defender1.id, line(72, 9, 12, 3, 3.0, 3.0)],
    [defender2.id, line(72, 10, 10, 2, 2.4, 2.4)],
  ]);
  const rookieIds = new Set([rookie1.id, rookie2.id]);
  const season: LeagueSnapshot = {
    ...base,
    players: base.players.map((p) => ({
      ...p,
      seasonStats: overrides.get(p.id) ?? line(70, 10, 4, 2, 0.8, 0.3),
      ...(rookieIds.has(p.id)
        ? { careerStats: undefined, yearsPro: 0 }
        : { careerStats: line(300, 12, 5, 3, 0.8, 0.4), yearsPro: 5 }),
    })),
  };
  const { snapshot: begun, summary } = withSeededRandom(SEED + 77, () => beginOffseason(season));
  const items = begun.news ?? [];
  const news = items.map((n) => n.text);
  const po = season.playoffs as PlayoffState;
  assert.ok(po.finalsMvp, 'finals MVP exists');
  assert.ok(
    news.includes(`${po.finalsMvp.name} wins Finals MVP after averaging ${po.finalsMvp.statsLine}`)
  );
  // When the live wire already announced Finals MVP, beginOffseason does not repeat it.
  const finalsMvpLine = `${po.finalsMvp.name} wins Finals MVP after averaging ${po.finalsMvp.statsLine}`;
  const live: LeagueSnapshot = {
    ...season,
    news: [{ text: finalsMvpLine, seasonYear: 2026 }],
  };
  const again = withSeededRandom(SEED + 77, () => beginOffseason(live).snapshot);
  assert.equal(
    (again.news ?? []).filter((n) => n.text === finalsMvpLine).length,
    1,
    'Finals MVP news is not duplicated'
  );
  assert.ok(news.includes(`${summary.mvpName} wins 2026 MVP after averaging ${summary.mvpStatsLine}`));
  assert.ok(
    news.some((line) => line.startsWith('MVP debate: ') && line.includes('made a strong case with')),
    news.join(' | ')
  );
  assert.ok(summary.royName && summary.dpoyName, 'ROY and DPOY exist');
  assert.ok(
    news.includes(
      `${summary.royName} wins 2026 Rookie of the Year after averaging ${summary.royStatsLine}`
    )
  );
  assert.ok(
    news.some(
      (line) => line.startsWith('Rookie of the Year debate: ') && line.includes('made the race close')
    )
  );
  assert.ok(
    news.includes(
      `${summary.dpoyName} wins 2026 Defensive Player of the Year after averaging ${summary.dpoyStatsLine}`
    )
  );
  assert.ok(
    news.some((line) => line.startsWith('DPOY debate: ') && line.includes('had a strong case'))
  );
  assert.ok(summary.allNbaFirstTeam && summary.allNbaFirstTeam.length === 5);
  const firstTeamNames = summary.allNbaFirstTeam.map((name) => name.replace(/ \(.*\)$/, ''));
  assert.ok(news.includes(`All-NBA First Team: ${firstTeamNames.join(', ')}`), news.join(' | '));
  assert.ok(
    news.some(
      (line) => line.startsWith('All-NBA snubs: ') && line.includes('left out after strong seasons')
    )
  );
  assert.ok(
    news.some(
      (line) =>
        line.startsWith('All-Star rosters set: ') &&
        line.includes('lead the East') &&
        line.includes('lead the West')
    ),
    news.join(' | ')
  );
  assert.ok(
    news.some(
      (line) => line.startsWith('All-Star snubs: ') && line.includes('fans are debating it')
    )
  );
  // Every award item belongs to the season that just ended.
  for (const item of items) {
    if (/MVP|Rookie of the Year|Defensive Player|All-NBA|All-Star/.test(item.text)) {
      assert.equal(item.seasonYear, 2026, item.text);
    }
  }
});

test('beginOffseason: player options auto-resolve for every team (cheap star opts out, expensive veteran stays)', () => {
  const w = getFixture();
  const cpuPlayers = w.season.players
    .filter((p) => p.teamId !== null && p.teamId !== w.userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  // Cheap star (OVR >= 82 on a minimum deal): the open market pays far more.
  const optOut = cpuPlayers.find((p) => p.age <= 29 && p.ratings.overall >= 82);
  assert.ok(optOut);
  // Mid-tier veteran (OVR 75-79) paid $25M: his ask is well below the option salary.
  const exercise = cpuPlayers.find(
    (p) =>
      p.id !== optOut.id &&
      p.teamId !== optOut.teamId &&
      p.age <= 30 &&
      p.ratings.overall >= 75 &&
      p.ratings.overall <= 79
  );
  assert.ok(exercise);
  // A user-team player on a minimum deal opts out on his own too (no button).
  const userOptOut = w.season.players.find(
    (p) => p.teamId === w.userTeamId && p.id !== w.ids.option
  );
  assert.ok(userOptOut);

  const edited: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) => {
      if (p.id === optOut.id) {
        return { ...p, contract: { annualSalary: MIN_VETERAN_SALARY, yearsRemaining: 2, playerOption: true } };
      }
      if (p.id === exercise.id) {
        return { ...p, contract: { annualSalary: 25_000_000, yearsRemaining: 2, playerOption: true } };
      }
      if (p.id === userOptOut.id) {
        return { ...p, contract: { annualSalary: MIN_VETERAN_SALARY, yearsRemaining: 2, playerOption: true } };
      }
      return p;
    }),
  };
  const begun = withSeededRandom(SEED + 9, () => beginOffseason(edited).snapshot);
  const off = begun.offseason;
  assert.ok(off);

  // A star on a minimum salary asks for far more than his option salary and opts out.
  const outPlayer = playerById(begun, optOut.id);
  assert.equal(outPlayer.teamId, null);
  assert.deepEqual(outPlayer.contract, NO_CONTRACT);
  assert.ok(
    off.news.some((line) =>
      line.includes(`${optOut.firstName} ${optOut.lastName} opts out of his player option`)
    )
  );

  // A veteran paid far above his ask exercises the option for the final year.
  const stayPlayer = playerById(begun, exercise.id);
  assert.equal(stayPlayer.teamId, exercise.teamId);
  assert.equal(stayPlayer.contract.annualSalary, 25_000_000);
  assert.equal(stayPlayer.contract.yearsRemaining, 1);
  assert.equal(stayPlayer.contract.playerOption, false);
  assert.ok(
    off.news.some((line) => line.includes(`${exercise.firstName} ${exercise.lastName} exercises his player option`))
  );

  // The user-team player also decided for himself: no pending option for the user.
  const userOutPlayer = playerById(begun, userOptOut.id);
  assert.equal(userOutPlayer.teamId, null);
  assert.deepEqual(userOutPlayer.contract, NO_CONTRACT);
  assert.equal(off.playerOptionIds, undefined);
  assert.ok(
    off.news.some((line) =>
      line.includes(`${userOptOut.firstName} ${userOptOut.lastName} opts out of his player option`)
    )
  );
});

test('beginOffseason: years in the league only increase when a player played minutes', () => {
  const w = getFixture();
  const young = w.season.players.filter((p) => p.teamId !== null && p.age <= 25).slice(0, 2);
  assert.equal(young.length, 2);
  const [played, sat] = young;
  const edited: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) => {
      if (p.id === played.id) {
        return { ...p, seasonStats: { ...p.seasonStats, gamesPlayed: 60, minutes: 1500 } };
      }
      if (p.id === sat.id) {
        return { ...p, seasonStats: { ...p.seasonStats, gamesPlayed: 0, minutes: 0 } };
      }
      return p;
    }),
  };
  const begun = withSeededRandom(SEED + 17, () => beginOffseason(edited).snapshot);
  const beforePlayed = played.yearsPro ?? Math.max(0, played.age - 21);
  const beforeSat = sat.yearsPro ?? Math.max(0, sat.age - 21);
  assert.equal(playerById(begun, played.id).yearsPro, beforePlayed + 1, 'played minutes, gains a year');
  assert.equal(playerById(begun, sat.id).yearsPro, beforeSat, '0 minutes, no year gained');
});

test('beginOffseason: teams under the salary floor carry the shortfall as dead money next season', () => {
  const w = getFixture();
  const floor = getSalaryFloor(w.season.league.salaryCap);
  const payrollBefore = new Map(
    w.season.teams.map((t) => [t.id, getTeamPayroll(t.id, w.season.players, w.season.teams)])
  );
  const below = w.season.teams.filter((t) => (payrollBefore.get(t.id) ?? 0) < floor);
  assert.ok(below.length > 0, 'fixture has teams below the floor');
  const begun = withSeededRandom(SEED + 19, () => beginOffseason(w.season).snapshot);
  for (const t of w.season.teams) {
    const payroll = payrollBefore.get(t.id) ?? 0;
    const after = begun.teams.find((x) => x.id === t.id);
    assert.ok(after);
    const penalty = (after.deadMoney ?? []).find(
      (d) => d.playerId === `floor-${w.season.league.seasonYear}`
    );
    if (payroll < floor) {
      assert.ok(penalty, `${t.id} gets a floor penalty`);
      assert.equal(penalty?.annualSalary, floor - payroll);
      assert.equal(penalty?.yearsRemaining, 1, 'charged for the next season only');
    } else {
      assert.equal(penalty, undefined, `${t.id} above the floor pays no penalty`);
    }
  }
  // The user team's shortfall is reported in the offseason news.
  if ((payrollBefore.get(w.userTeamId) ?? 0) < floor) {
    assert.ok(begun.offseason?.news.some((line) => line.includes('salary floor')));
  }
});

test('beginOffseason: CPU team options auto-resolve (bargain picked up, overpay declined)', () => {
  const w = getFixture();
  const cpuPlayers = w.season.players
    .filter((p) => p.teamId !== null && p.teamId !== w.userTeamId)
    .sort((a, b) => b.ratings.overall - a.ratings.overall);
  // Cheap star (under 30, OVR >= 82) on a minimum deal: a clear bargain.
  const pickUp = cpuPlayers.find((p) => p.age <= 29 && p.ratings.overall >= 82);
  assert.ok(pickUp);
  // Mid-tier veteran (under 30, OVR 75-79) paid $25M: a clear overpay.
  const decline = cpuPlayers.find(
    (p) =>
      p.id !== pickUp.id &&
      p.teamId !== pickUp.teamId &&
      p.age <= 29 &&
      p.ratings.overall >= 75 &&
      p.ratings.overall <= 79
  );
  assert.ok(decline);

  const edited: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) => {
      if (p.id === pickUp.id) {
        return {
          ...p,
          contract: {
            annualSalary: MIN_VETERAN_SALARY,
            yearsRemaining: 2,
            playerOption: false,
            teamOption: true,
          },
        };
      }
      if (p.id === decline.id) {
        return {
          ...p,
          contract: {
            annualSalary: 25_000_000,
            yearsRemaining: 2,
            playerOption: false,
            teamOption: true,
          },
        };
      }
      return p;
    }),
  };
  const begun = withSeededRandom(SEED + 13, () => beginOffseason(edited).snapshot);
  const off = begun.offseason;
  assert.ok(off);

  const kept = playerById(begun, pickUp.id);
  assert.equal(kept.teamId, pickUp.teamId);
  assert.equal(kept.contract.annualSalary, MIN_VETERAN_SALARY);
  assert.equal(kept.contract.yearsRemaining, 1);
  assert.equal(kept.contract.teamOption, undefined);
  assert.ok(
    off.news.some((line) =>
      line.includes(`${pickUp.firstName} ${pickUp.lastName}'s team option and he stays`)
    )
  );

  const cut = playerById(begun, decline.id);
  assert.equal(cut.teamId, null);
  assert.deepEqual(cut.contract, NO_CONTRACT);
  assert.ok(
    off.news.some(
      (line) =>
        line.includes(`${decline.firstName} ${decline.lastName}'s team option`) &&
        line.includes('declines')
    )
  );
});

// ---------------------------------------------------------------------------
// Re-sign phase
// ---------------------------------------------------------------------------

test('re-sign phase: re-sign at the length-adjusted ask and release (no user option decisions)', () => {
  const w = getFixture();
  const begun = w.begun;
  const off = begun.offseason;
  assert.ok(off);

  // Only the user's expiring players are listed for decisions; the player
  // option was already decided by the player at season wrap-up.
  const expiring = getUserExpiringPlayers(begun);
  assert.deepEqual(
    expiring.map((p) => p.id).sort(),
    [w.ids.reSign, w.ids.release].sort()
  );
  assert.ok(expiring.every((p) => p.teamId === w.userTeamId));
  assert.equal(off.playerOptionIds, undefined);
  assert.equal(begun.players.some((p) => p.contract.playerOption && p.teamId === w.userTeamId), false);

  // Re-sign player: the contract is the asking price for the chosen length.
  const reSignBefore = playerById(begun, w.ids.reSign);
  const pref = getContractLengthPreference(reSignBefore);
  const altYears = pref.preferredYears === 1 ? 3 : 1;
  const reSigned = playerById(w.resigned, w.ids.reSign);
  assert.equal(reSigned.teamId, w.userTeamId);
  assert.equal(reSigned.contract.yearsRemaining, altYears);
  assert.equal(reSigned.contract.playerOption, false);
  assert.equal(
    reSigned.contract.annualSalary,
    getContractAsk(reSignBefore, capScaleFor(begun.league.salaryCap), altYears)
  );
  assert.equal(begun.offseason?.expiringPlayerIds.includes(w.ids.reSign), true);
  assert.equal(w.resigned.offseason?.expiringPlayerIds.includes(w.ids.reSign), false);
  assert.ok(w.resigned.offseason?.news.some((line) => line.startsWith('You re-signed')));

  // Released player joins free agency with no contract.
  const released = playerById(w.resigned, w.ids.release);
  assert.equal(released.teamId, null);
  assert.equal(released.rotationMinutes, 0);
  assert.deepEqual(released.contract, NO_CONTRACT);
  assert.equal(w.resigned.offseason?.expiringPlayerIds.includes(w.ids.release), false);

  // Auto-exercised player option: stays on the roster for the final year, option cleared.
  const optionPlayer = playerById(w.resigned, w.ids.option);
  assert.equal(optionPlayer.teamId, w.userTeamId);
  assert.equal(optionPlayer.contract.yearsRemaining, 1);
  assert.equal(optionPlayer.contract.playerOption, false);
  assert.deepEqual(w.resigned.offseason?.playerOptionIds ?? [], []);

  // Errors: not awaiting a decision / no pending option.
  assert.equal(
    resignPlayer(begun, w.ids.option, 2).error,
    'That player is not awaiting a contract decision.'
  );
  assert.equal(
    resignPlayer(w.resigned, w.ids.reSign, 2).error,
    'That player is not awaiting a contract decision.'
  );
  // A CPU player (not on the user roster) is rejected too.
  const cpuPlayer = begun.players.find(
    (p) => p.teamId !== null && p.teamId !== w.userTeamId && p.id !== w.ids.reSign
  );
  assert.ok(cpuPlayer);
  assert.equal(
    resignPlayer(begun, cpuPlayer.id, 2).error,
    'That player is not awaiting a contract decision.'
  );
  // Releasing the expiring player on a copy works and leaves the other snapshot intact.
  const releasedCopy = releaseExpiringPlayer(begun, w.ids.reSign);
  assert.equal(releasedCopy.ok, true);
  assert.equal(playerById(w.resigned, w.ids.option).teamId, w.userTeamId);
});

test('resignPlayer: offers below the ask are rejected; an offer at or above it signs', () => {
  const w = getFixture();
  const begun = w.begun;
  const p = playerById(begun, w.ids.reSign);
  const pref = getContractLengthPreference(p);
  const capScale = capScaleFor(begun.league.salaryCap);
  const ask = getContractAsk(p, capScale, pref.preferredYears);
  assert.ok(ask > MIN_VETERAN_SALARY, `ask ${ask}`);

  // Below the asking price: rejected, and the snapshot is unchanged.
  const low = resignPlayer(begun, p.id, pref.preferredYears, ask - 500_000);
  assert.equal(low.ok, false);
  assert.match(low.error ?? '', /rejected/i);
  assert.equal(playerById(begun, p.id).teamId, w.userTeamId);
  assert.ok(begun.offseason?.expiringPlayerIds.includes(p.id));

  // Under the veteran minimum: rejected with a clear error.
  const tiny = resignPlayer(begun, p.id, pref.preferredYears, 100);
  assert.equal(tiny.ok, false);
  assert.match(tiny.error ?? '', /veteran minimum/i);

  // Above the asking price (but not above the maximum salary): signs at the
  // offered salary and length.
  const maxSalary = Math.round((44_000_000 * capScale) / 100_000) * 100_000;
  const offer = Math.min(ask + 1_000_000, maxSalary);
  // An offer over the maximum salary is rejected.
  const overMax = resignPlayer(begun, p.id, pref.preferredYears, maxSalary + 500_000);
  assert.equal(overMax.ok, false);
  assert.match(overMax.error ?? '', /maximum salary/i);
  const high = resignPlayer(begun, p.id, pref.preferredYears, offer);
  assert.ok(high.ok && high.data, high.error);
  const signed = playerById(high.data, p.id);
  assert.equal(signed.teamId, w.userTeamId);
  assert.equal(signed.contract.annualSalary, offer);
  assert.equal(signed.contract.yearsRemaining, pref.preferredYears);
  assert.equal(high.data.offseason?.expiringPlayerIds.includes(p.id), false);
  assert.ok(high.data.offseason?.news.some((line) => line.startsWith('You re-signed')));

  // Another length has its own asking price and signs at it.
  const otherYears = pref.preferredYears === 1 ? 3 : 1;
  const otherAsk = getContractAsk(p, capScale, otherYears);
  const other = resignPlayer(begun, p.id, otherYears, otherAsk);
  assert.ok(other.ok && other.data, other.error);
  assert.equal(playerById(other.data, p.id).contract.yearsRemaining, otherYears);
  assert.equal(playerById(other.data, p.id).contract.annualSalary, otherAsk);
});

test('resignPlayer: a player with morale too low refuses to re-sign', () => {
  const w = getFixture();
  const begun = w.begun;
  const p = playerById(begun, w.ids.reSign);
  const low: LeagueSnapshot = {
    ...begun,
    players: begun.players.map((x) =>
      x.id === p.id ? { ...x, morale: MORALE_REFUSAL_THRESHOLD } : x
    ),
  };
  const refused = resignPlayer(low, p.id, 2);
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? '', /refuses to re-sign/i);
  assert.equal(playerById(low, p.id).teamId, w.userTeamId);
  assert.ok(low.offseason?.expiringPlayerIds.includes(p.id));

  // One point above the threshold he signs as usual.
  const above: LeagueSnapshot = {
    ...begun,
    players: begun.players.map((x) =>
      x.id === p.id ? { ...x, morale: MORALE_REFUSAL_THRESHOLD + 1 } : x
    ),
  };
  const ok = resignPlayer(above, p.id, 2);
  assert.ok(ok.ok && ok.data, ok.error);
});

test('free agency: low-morale players refuse offers and drift back toward baseline', () => {
  const w = getFixture();
  const room = withExtraFas(makeUserRoom(w.postFa), [
    makePlayer({ id: 'syn-low', teamId: null, ovr: 75, age: 27, pot: 75, salaryM: 0, years: 0 }),
  ]);
  const fa = playerById(room, 'syn-low');
  const pref = getContractLengthPreference(fa);
  const ask = getContractAsk(fa, capScaleFor(room.league.salaryCap), pref.preferredYears);
  const low: LeagueSnapshot = {
    ...room,
    players: room.players.map((p) =>
      p.id === fa.id ? { ...p, morale: MORALE_REFUSAL_THRESHOLD - 2 } : p
    ),
  };

  const res = submitFreeAgentOffer(low, fa.id, ask, pref.preferredYears);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /refuses to sign/i);
  assert.equal(bestRivalOffer(low, fa.id), null);

  // A pending offer already on the table is refused on the next free-agency day.
  const withOffer: LeagueSnapshot = {
    ...low,
    offseason: {
      ...(low.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: fa.id, salary: ask, years: pref.preferredYears }],
    },
  };
  const day1 = withSeededRandom(SEED + 21, () => simulateFreeAgencyDay(withOffer));
  assert.equal(playerById(day1, fa.id).teamId, null);
  assert.ok(day1.offseason?.news.some((line) => /refuses to sign/i.test(line)));
  // Free agents drift toward 70 by at most one daily step; the input is not mutated.
  assert.equal(playerById(low, fa.id).morale, MORALE_REFUSAL_THRESHOLD - 2);
  assert.equal(playerById(day1, fa.id).morale, MORALE_REFUSAL_THRESHOLD);
});

test('team options: user picks up or declines; undecided options stay open through the draft', () => {
  const w = getFixture();
  // Pick a young user-team player (no retirement roll risk under age 30).
  const target = w.season.players
    .filter(
      (p) =>
        p.teamId === w.userTeamId &&
        p.id !== w.ids.option &&
        p.id !== w.ids.reSign &&
        p.id !== w.ids.release &&
        p.age <= 29
    )
    .sort((a, b) => b.ratings.overall - a.ratings.overall)[0];
  assert.ok(target, 'a young user-team player exists');
  const edited: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) =>
      p.id === target.id
        ? {
            ...p,
            contract: {
              annualSalary: 25_000_000,
              yearsRemaining: 2,
              playerOption: false,
              teamOption: true,
            },
          }
        : p
    ),
  };
  const begun = withSeededRandom(SEED + 14, () => beginOffseason(edited).snapshot);
  const off = begun.offseason;
  assert.ok(off);

  // The option year arrived: it is a pending decision for the user, not expiring yet.
  assert.ok(off.teamOptionIds?.includes(target.id));
  assert.deepEqual(getUserTeamOptionPlayers(begun).map((p) => p.id), [target.id]);
  const pending = playerById(begun, target.id);
  assert.equal(pending.contract.yearsRemaining, 1);
  assert.equal(pending.contract.teamOption, true);
  assert.equal(off.expiringPlayerIds.includes(target.id), false);
  assert.ok(off.news.some((line) => line.includes('team option on your roster needs a decision') || line.includes('team options on your roster need a decision')));

  // Wrong phase / no pending option.
  assert.equal(exerciseTeamOption(w.season, target.id).error, 'The offseason has not started.');
  assert.equal(declineTeamOption(w.season, target.id).error, 'The offseason has not started.');
  assert.equal(exerciseTeamOption(begun, w.ids.reSign).error, 'That player has no pending team option.');
  assert.equal(declineTeamOption(begun, w.ids.reSign).error, 'That player has no pending team option.');

  // Pick it up: stays for the final year at the current salary, option cleared.
  const picked = exerciseTeamOption(begun, target.id);
  assert.ok(picked.ok && picked.data, picked.error);
  const stayed = playerById(picked.data, target.id);
  assert.equal(stayed.teamId, w.userTeamId);
  assert.equal(stayed.contract.annualSalary, 25_000_000);
  assert.equal(stayed.contract.yearsRemaining, 1);
  assert.equal(stayed.contract.teamOption, undefined);
  assert.deepEqual(picked.data.offseason?.teamOptionIds ?? [], []);
  assert.ok(picked.data.offseason?.news.some((line) => line.includes('team option')));

  // Decline: hits free agency immediately.
  const declined = declineTeamOption(begun, target.id);
  assert.ok(declined.ok && declined.data, declined.error);
  const left = playerById(declined.data, target.id);
  assert.equal(left.teamId, null);
  assert.deepEqual(left.contract, NO_CONTRACT);
  assert.deepEqual(declined.data.offseason?.teamOptionIds ?? [], []);

  // Undecided: the option stays open through the draft and free agency.
  const advanced = advanceToDraft(begun);
  assert.ok(advanced.ok && advanced.data, advanced.error);
  assert.deepEqual(advanced.data.offseason?.teamOptionIds ?? [], [target.id]);
  const stillPending = playerById(advanced.data, target.id);
  assert.equal(stillPending.teamId, w.userTeamId);
  assert.equal(stillPending.contract.teamOption, true);
  const fa = advanceToFreeAgency(advanced.data);
  assert.ok(fa.ok && fa.data, fa.error);
  assert.deepEqual(fa.data.offseason?.teamOptionIds ?? [], [target.id]);
});

// ---------------------------------------------------------------------------
// advanceToDraft + draft
// ---------------------------------------------------------------------------

test('advanceToDraft: opens the draft with a full class and a two-round order', () => {
  const w = getFixture();
  const off = w.advanced.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'draft');
  assert.equal(off.expiringPlayerIds.length, 0);
  assert.deepEqual(off.playerOptionIds ?? [], []);

  const classSize = draftClassSizeFor(TEAM_COUNT);
  assert.equal(classSize, 60);
  assert.equal(off.prospects.length, classSize);

  // Two full rounds: 18 first-round + 18 second-round picks, numbered 1..36.
  assert.equal(off.draftOrder.length, TEAM_COUNT * 2);
  assert.equal(off.draftOrder.filter((p) => p.round === 1).length, TEAM_COUNT);
  assert.equal(off.draftOrder.filter((p) => p.round === 2).length, TEAM_COUNT);
  assert.deepEqual(
    off.draftOrder.map((p) => p.pick),
    Array.from({ length: TEAM_COUNT * 2 }, (_, i) => i + 1)
  );
  assert.ok(off.draftOrder.every((p) => p.playerId === null));
  const po = w.season.playoffs as PlayoffState;
  const missed = w.season.teams.filter(
    (t) => !po.series.some((s) => s.highSeedId === t.id || s.lowSeedId === t.id)
  );
  assert.equal(missed.length, 2, 'the West 9th and 10th seeds missed the playoffs');
  assert.equal(off.lottery.length, missed.length);
  assert.deepEqual(off.lottery.map((l) => l.pick), [1, 2]);
  // One first-round pick per team; the user owns one pick in each round.
  const userPicks = off.draftOrder.filter((p) => p.teamId === w.userTeamId);
  assert.equal(userPicks.length, 2);
  assert.deepEqual(userPicks.map((p) => p.round).sort(), [1, 2]);
  assert.equal(off.draftOrder.filter((p) => p.round === 1 && p.originalTeamId === w.userTeamId).length, 1);
  assert.equal(off.draftOrder.filter((p) => p.round === 2 && p.originalTeamId === w.userTeamId).length, 1);

  // CPU expiring players were either re-signed or released to free agency.
  const resolvedIds = w.resigned.offseason?.expiringPlayerIds ?? [];
  assert.ok(resolvedIds.length > 0, 'CPU teams had expiring contracts to resolve');
  for (const id of resolvedIds) {
    const p = playerById(w.advanced, id);
    if (p.teamId !== null) {
      assert.ok(p.contract.yearsRemaining >= 1 && p.contract.annualSalary > 0, `${id} re-signed legally`);
    } else {
      assert.deepEqual(p.contract, NO_CONTRACT);
    }
  }
});

test('advanceToLottery: sets the draw and full draft order, then advanceToDraft opens the draft', () => {
  const w = getFixture();
  const lotRes = withSeededRandom(SEED + 22, () => advanceToLottery(w.begun));
  assert.ok(lotRes.ok && lotRes.data);
  const lotSnap = lotRes.data;
  const off = lotSnap.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'lottery');
  assert.deepEqual([...off.expiringPlayerIds].sort(), [w.ids.reSign, w.ids.release].sort());
  assert.equal(off.prospects.length, draftClassSizeFor(TEAM_COUNT));
  assert.equal(off.draftOrder.length, TEAM_COUNT * 2);
  assert.equal(off.draftOrder.filter((p) => p.round === 1).length, TEAM_COUNT);
  assert.equal(off.draftOrder.filter((p) => p.round === 2).length, TEAM_COUNT);
  assert.ok(off.draftOrder.every((p) => p.playerId === null));
  assert.ok(off.lottery.length > 0);
  assert.ok(off.news.some((line) => line.startsWith('Lottery: ')));

  // Opening the draft from the lottery keeps the draw, order and class.
  const draftRes = advanceToDraft(lotSnap);
  assert.ok(draftRes.ok && draftRes.data);
  const draftOff = draftRes.data.offseason;
  assert.ok(draftOff);
  assert.equal(draftOff.phase, 'draft');
  assert.deepEqual(draftOff.draftOrder, off.draftOrder);
  assert.deepEqual(draftOff.lottery, off.lottery);
  assert.deepEqual(draftOff.prospects, off.prospects);

  // The one-call path (auto-pilot and old callers) still goes straight to the draft.
  const straight = withSeededRandom(SEED + 22, () => advanceToDraft(w.begun));
  assert.ok(straight.ok && straight.data);
  assert.equal(straight.data.offseason?.phase, 'draft');
});

test('autoCompleteOffseason: starting in the lottery phase still finishes the offseason', () => {
  const w = getFixture();
  const lotRes = withSeededRandom(SEED + 23, () => advanceToLottery(w.begun));
  assert.ok(lotRes.ok && lotRes.data);
  const lotSnap = lotRes.data;
  const res = withSeededRandom(SEED + 23, () => autoCompleteOffseason(lotSnap));
  assert.equal(res.offseason, null);
  assert.equal(res.league.seasonYear, 2027);
  assert.equal(getSeasonPhase(res), 'regular');
  assert.ok((res.history ?? []).length >= 1);
});

test('runOffseasonCpuActivity: runs outside the live draft and keeps the snapshot intact', () => {
  const w = getFixture();
  // The live draft is paused for CPU offseason activity (draft-day trades run separately).
  assert.equal(runOffseasonCpuActivity(w.advanced), w.advanced);
  const base = withExtraFas(makeUserRoom(w.postFa), [
    makePlayer({ id: 'syn-offer', teamId: null, ovr: 80, age: 27, pot: 80, salaryM: 0, years: 0 }),
  ]);
  const out = withSeededRandom(SEED + 99, () =>
    runOffseasonCpuActivity(base, { maxTrades: 1, tradeChance: 1, offerChance: 1 })
  );
  assert.equal(out.offseason?.phase, 'freeAgency');
  assert.equal(out.players.length, base.players.length);
  assert.equal(out.futurePicks?.length, base.futurePicks?.length);
  assert.equal(out.teams.length, base.teams.length);
});

test('runOffseasonCpuActivity: lottery-phase CPU deals and offers add no rights to the upcoming draft', () => {
  const w = getFixture();
  const lotRes = withSeededRandom(SEED + 24, () => advanceToLottery(w.begun));
  assert.ok(lotRes.ok && lotRes.data);
  const base = lotRes.data;
  const draftYear = base.league.seasonYear + 1;
  const rightKey = (fp: { id: string; protection?: unknown; swap?: { holderTeamId: string } }) =>
    `${fp.id}:${JSON.stringify(fp.protection ?? null)}:${fp.swap?.holderTeamId ?? ''}`;
  const rightsOn = (snap: LeagueSnapshot) =>
    (snap.futurePicks ?? []).filter(
      (fp) => fp.seasonYear === draftYear && (fp.protection !== undefined || fp.swap !== undefined)
    );
  const baseRights = new Set(rightsOn(base).map(rightKey));
  for (let i = 0; i < 12; i++) {
    const out = withSeededRandom(SEED + 200 + i, () =>
      runOffseasonCpuActivity(base, { maxTrades: 1, tradeChance: 1, offerChance: 1 })
    );
    for (const fp of rightsOn(out)) {
      assert.ok(
        baseRights.has(rightKey(fp)),
        `pick ${fp.id} gained a protection or swap right after the lottery`
      );
    }
    const offer = out.pendingTradeOffer;
    if (offer) {
      const rightIds = [
        ...Object.keys(offer.pickProtections ?? {}),
        ...Object.keys(offer.pickSwaps ?? {}),
      ];
      for (const id of rightIds) {
        const fp = (out.futurePicks ?? []).find((x) => x.id === id);
        assert.notEqual(
          fp?.seasonYear,
          draftYear,
          'a CPU offer adds rights to a pick in the upcoming draft'
        );
      }
    }
  }
});

test('draft preview: the class previewed during the season is the class that gets drafted', () => {
  const w = getFixture();
  const draftYear = 2027;
  const prospects = generateDraftClass(draftYear, draftClassSizeFor(TEAM_COUNT));
  const previewed: LeagueSnapshot = {
    ...w.resigned,
    draftPreview: { draftYear, prospects },
  };
  const adv = withSeededRandom(SEED + 11, () => advanceToDraft(previewed));
  assert.ok(adv.ok && adv.data);
  const off = adv.data.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'draft');
  assert.deepEqual(
    off.prospects,
    prospects.map((p) => ({ ...p })),
    'the draft class matches the previewed prospects'
  );
  // The preview is not changed by opening the draft.
  assert.equal(previewed.draftPreview?.prospects.length, draftClassSizeFor(TEAM_COUNT));
  // No prospect was duplicated into the player pool before he is drafted.
  assert.ok(!adv.data.players.some((p) => p.id === prospects[0].id));

  // A preview for a different draft year is ignored and a fresh class is generated.
  const stale: LeagueSnapshot = {
    ...w.resigned,
    draftPreview: { draftYear: draftYear + 1, prospects: [] },
  };
  const fresh = withSeededRandom(SEED + 12, () => advanceToDraft(stale));
  assert.ok(fresh.ok && fresh.data);
  assert.equal(fresh.data.offseason?.prospects.length, draftClassSizeFor(TEAM_COUNT));
});

test('advanceToDraft: undecided user expiring players stay open; user option auto-resolves', () => {
  const w = getFixture();
  const adv = withSeededRandom(SEED + 10, () => advanceToDraft(w.begun));
  assert.ok(adv.ok && adv.data);
  const snap = adv.data;
  const off = snap.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'draft');
  assert.deepEqual([...off.expiringPlayerIds].sort(), [w.ids.reSign, w.ids.release].sort());

  // Left undecided, both expiring user players are still on the roster and can
  // be re-signed or let go in the later offseason phases.
  for (const id of [w.ids.reSign, w.ids.release]) {
    const after = playerById(snap, id);
    assert.equal(after.teamId, w.userTeamId);
    assert.equal(after.contract.yearsRemaining, 0);
  }

  // The undecided player option is resolved automatically (opt out or exercise).
  const optionBefore = playerById(w.begun, w.ids.option);
  const optionAfter = playerById(snap, w.ids.option);
  const optionName = `${optionBefore.firstName} ${optionBefore.lastName}`;
  if (optionAfter.teamId === null) {
    assert.deepEqual(optionAfter.contract, NO_CONTRACT);
    assert.ok(
      off.news.some((line) => line.includes(`${optionName} declines his player option and hits free agency`))
    );
  } else {
    assert.equal(optionAfter.teamId, w.userTeamId);
    assert.equal(optionAfter.contract.yearsRemaining, 1);
    assert.equal(optionAfter.contract.playerOption, false);
    assert.ok(off.news.some((line) => line.includes(`${optionName} exercises his player option`)));
  }
});

test('draft: user pick on the clock, validation, rookie contracts, and full completion', () => {
  const w = getFixture();
  withSeededRandom(SEED + 1, () => {
    // simulateDraft(snap, true) stops when the user is on the clock.
    const stopped = simulateDraft(w.advanced, true);
    const stoppedOff = stopped.offseason;
    assert.ok(stoppedOff);
    const clock = getOnTheClock(stoppedOff);
    assert.ok(clock, 'draft is not complete');
    assert.equal(clock.teamId, w.userTeamId);
    assert.equal(clock.playerId, null);
    assert.ok(stoppedOff.draftOrder.some((p) => p.playerId !== null));

    // On the user's clock a CPU-style step does nothing.
    const step = simulateDraftStep(stopped, true);
    assert.equal(step.progress, false);
    assert.equal(step.snapshot, stopped);

    // A prospect that is not in the class is rejected.
    const bad = draftProspect(stopped, 'not-a-prospect');
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'That prospect is no longer available.');

    // Make the user's pick.
    const best = bestAvailableProspect(stoppedOff.prospects);
    assert.ok(best);
    const picked = draftProspect(stopped, best.id);
    assert.ok(picked.ok && picked.data);
    const afterPick = picked.data;
    const slot = afterPick.offseason?.draftOrder.find((p) => p.pick === clock.pick);
    assert.ok(slot);
    assert.equal(slot.playerId, best.id);
    assert.ok(!afterPick.offseason?.prospects.some((p) => p.id === best.id));
    assert.equal(afterPick.players.length, stopped.players.length + 1);
    const rookie = playerById(afterPick, best.id);
    assert.equal(rookie.teamId, w.userTeamId);
    assert.equal(rookie.rotationMinutes, clock.pick <= 14 ? 14 : 6);
    assert.equal(rookie.contract.annualSalary, rookieSalary(clock.pick));
    assert.equal(rookie.contract.yearsRemaining, rookieContractYears(clock.pick));
    assert.equal(rookie.contract.playerOption, false);

    // Making a pick when another team is on the clock is rejected (unless the
    // user's pick was the final pick of the draft).
    const nextClock = getOnTheClock(afterPick.offseason);
    if (nextClock) {
      assert.notEqual(nextClock.teamId, w.userTeamId, 'the user has no back-to-back picks');
      const nextProspect = afterPick.offseason?.prospects[0];
      assert.ok(nextProspect);
      const early = draftProspect(afterPick, nextProspect.id);
      assert.equal(early.ok, false);
      assert.equal(early.error, 'You are not on the clock. Sim to your pick first.');
    }

    // Complete the draft: every pick is made, the rest stay undrafted prospects.
    const done = simulateDraft(afterPick, false);
    const doneOff = done.offseason;
    assert.ok(doneOff);
    assert.ok(doneOff.draftOrder.every((p) => p.playerId !== null));
    assert.equal(doneOff.prospects.length, draftClassSizeFor(TEAM_COUNT) - TEAM_COUNT * 2);
    for (const pick of doneOff.draftOrder) {
      const p = playerById(done, pick.playerId as string);
      assert.equal(p.teamId, pick.teamId);
      assert.equal(p.contract.annualSalary, rookieSalary(pick.pick));
      assert.equal(p.contract.yearsRemaining, rookieContractYears(pick.pick));
    }
  });
});

// ---------------------------------------------------------------------------
// Free agency
// ---------------------------------------------------------------------------

test('advanceToFreeAgency: undrafted prospects become free agents and offers are open', () => {
  const w = getFixture();
  const off = w.postFa.offseason;
  assert.ok(off);
  assert.equal(off.phase, 'freeAgency');
  assert.equal(off.freeAgencyDay, 0);
  assert.equal(off.freeAgencyDays, FREE_AGENCY_DAYS);
  assert.equal(off.prospects.length, 0);
  assert.deepEqual(off.userOffers, []);

  // The draft completed automatically and the undrafted prospects joined the pool.
  assert.ok(off.draftOrder.every((p) => p.playerId !== null));
  const draftedCount = off.draftOrder.length;
  const draftedIds = new Set(off.draftOrder.map((p) => p.playerId as string));
  const classIds = new Set(w.advanced.offseason?.prospects.map((p) => p.id));
  assert.equal(classIds.size, draftClassSizeFor(TEAM_COUNT));

  // Every drafted player is on a roster (with a rookie contract); the rest signed
  // as undrafted free agents with no contract.
  const draftedPlayers = w.postFa.players.filter((p) => draftedIds.has(p.id));
  assert.equal(draftedPlayers.length, draftedCount);
  for (const p of draftedPlayers) {
    assert.ok(p.teamId !== null, `${p.id} is on a roster`);
    assert.ok(p.contract.annualSalary > 0);
  }
  const undraftedOnPool = w.postFa.players.filter(
    (p) => classIds.has(p.id) && !draftedIds.has(p.id)
  );
  assert.equal(undraftedOnPool.length, draftClassSizeFor(TEAM_COUNT) - draftedCount);
  for (const p of undraftedOnPool) {
    assert.equal(p.teamId, null);
    assert.deepEqual(p.contract, NO_CONTRACT);
    assert.equal(p.rotationMinutes, 0);
  }
  assert.ok(off.news.some((line) => line.startsWith('Free agency opens:')));
});

test('negotiateFreeAgentContract: regular-season offer signs at once when it meets the ask', () => {
  const team = makeTeam('user', { wins: 30, losses: 52 });
  const fa = makePlayer({ id: 'fa-reg', teamId: null, ovr: 74, age: 27, pot: 74, salaryM: 0, years: 0 });
  const snap = makeSnapshotShell([team], [fa], { userTeamId: team.id });
  const capScale = capScaleFor(snap.league.salaryCap);
  const pref = getContractLengthPreference(fa);
  const ask = getContractAsk(fa, capScale, pref.preferredYears);

  const low = negotiateFreeAgentContract(snap, fa.id, ask - 500_000, pref.preferredYears);
  assert.equal(low.ok, false);
  assert.match(low.error ?? '', /Offer rejected\. He wants at least/);
  assert.equal(playerById(snap, fa.id).teamId, null);

  const signed = negotiateFreeAgentContract(snap, fa.id, ask, pref.preferredYears);
  assert.equal(signed.ok, true, signed.error);
  const after = playerById(signed.data!, fa.id);
  assert.equal(after.teamId, team.id);
  assert.equal(after.contract.annualSalary, ask);
  assert.equal(after.contract.yearsRemaining, pref.preferredYears);

  // Non-finite inputs never build a contract.
  assert.equal(negotiateFreeAgentContract(snap, fa.id, ask, NaN).ok, false);
  assert.equal(negotiateFreeAgentContract(snap, fa.id, NaN, pref.preferredYears).ok, false);

  const ntcLow = negotiateFreeAgentContract(snap, fa.id, ask, pref.preferredYears, { noTrade: true });
  assert.equal(ntcLow.ok, false);
  assert.match(ntcLow.error ?? '', /no-trade clause/);
  const ntcAsk = Math.min(maxSalaryFor(snap.league.salaryCap), ntcAdjustedSalary(ask));
  const ntcSigned = negotiateFreeAgentContract(snap, fa.id, ntcAsk, pref.preferredYears, {
    noTrade: true,
  });
  assert.equal(ntcSigned.ok, true, ntcSigned.error);
  const ntcAfter = playerById(ntcSigned.data!, fa.id);
  assert.equal(ntcAfter.teamId, team.id);
  assert.equal(ntcAfter.contract.noTrade, true);
});

test('submitFreeAgentOffer: validation, pending state, replace and withdraw', () => {
  const w = getFixture();
  const room = withExtraFas(makeUserRoom(w.postFa), [
    makePlayer({ id: 'syn-cheap', teamId: null, ovr: 68, age: 27, salaryM: 0, years: 0 }),
  ]);
  const fa = playerById(room, 'syn-cheap');
  const pref = getContractLengthPreference(fa);
  const ask = getContractAsk(fa, capScaleFor(room.league.salaryCap), pref.preferredYears);
  const rosterPlayer = room.players.find((p) => p.teamId === room.userTeamId);
  assert.ok(rosterPlayer);

  assert.equal(submitFreeAgentOffer(room, fa.id, ask, NaN).ok, false);
  assert.equal(submitFreeAgentOffer(room, fa.id, NaN, 2).ok, false);
  const resignStart = getFixture();
  assert.equal(resignPlayer(resignStart.begun, resignStart.ids.reSign, NaN).ok, false);
  assert.equal(resignPlayer(resignStart.begun, resignStart.ids.reSign, 2, NaN).ok, false);
  assert.equal(submitFreeAgentOffer(room, 'missing', ask, 2).error, 'Player not found.');
  assert.equal(
    submitFreeAgentOffer(room, rosterPlayer.id, ask, 2).error,
    'Player is already on a roster.'
  );
  const belowMin = submitFreeAgentOffer(room, fa.id, 1_000_000, 2);
  assert.equal(belowMin.ok, false);
  assert.match(belowMin.error ?? '', /veteran minimum/);
  const waivers = submitFreeAgentOffer(
    { ...room, players: room.players.map((p) => (p.id === fa.id ? { ...p, onWaivers: true } : p)) },
    fa.id,
    ask,
    pref.preferredYears
  );
  assert.equal(waivers.ok, false);
  assert.match(waivers.error ?? '', /waivers/);
  const ended = submitFreeAgentOffer(
    { ...room, offseason: { ...(room.offseason as NonNullable<LeagueSnapshot['offseason']>), freeAgencyDay: FREE_AGENCY_DAYS } },
    fa.id,
    ask,
    pref.preferredYears
  );
  assert.equal(ended.ok, false);
  assert.equal(ended.error, 'Free agency is over.');

  // A valid offer is only pending: the player does not sign yet.
  const sub = submitFreeAgentOffer(room, fa.id, ask, pref.preferredYears);
  assert.ok(sub.ok && sub.data);
  const pending = sub.data;
  assert.deepEqual(pending.offseason?.userOffers, [
    { playerId: fa.id, salary: ask, years: pref.preferredYears },
  ]);
  assert.equal(playerById(pending, fa.id).teamId, null);
  assert.equal(playerById(room, fa.id).teamId, null);

  // Re-submitting replaces the earlier offer for the same player.
  const otherYears = pref.preferredYears === 4 ? 3 : pref.preferredYears + 1;
  const higher = getContractAsk(fa, capScaleFor(room.league.salaryCap), otherYears);
  const replaced = submitFreeAgentOffer(pending, fa.id, higher, otherYears);
  assert.ok(replaced.ok && replaced.data);
  const offers = replaced.data.offseason?.userOffers ?? [];
  assert.equal(offers.length, 1);
  assert.deepEqual(offers[0], { playerId: fa.id, salary: higher, years: otherYears });

  // Withdraw clears it.
  const withdrawn = withdrawFreeAgentOffer(replaced.data, fa.id);
  assert.deepEqual(withdrawn.offseason?.userOffers, []);
  assert.equal(withdrawFreeAgentOffer(withdrawn, fa.id), withdrawn);
});

test('submitFreeAgentOffer: roster, cap and exception dry-runs reject offers that could not sign', () => {
  const w = getFixture();
  const base = withExtraFas(makeUserRoom(w.postFa), [
    makePlayer({ id: 'syn-mid', teamId: null, ovr: 73, age: 27, pot: 73, salaryM: 0, years: 0 }),
    makePlayer({ id: 'syn-max', teamId: null, ovr: 85, age: 27, pot: 85, salaryM: 0, years: 0 }),
  ]);
  const mid = playerById(base, 'syn-mid');
  const max = playerById(base, 'syn-max');
  const midPref = getContractLengthPreference(mid);
  const maxPref = getContractLengthPreference(max);
  const capScale = capScaleFor(base.league.salaryCap);
  const midAsk = getContractAsk(mid, capScale, midPref.preferredYears);
  const maxAsk = getContractAsk(max, capScale, maxPref.preferredYears);
  const mle = Math.round(base.league.salaryCap * 0.09);
  assert.ok(midAsk <= mle && maxAsk > mle, `asks ${midAsk} / ${maxAsk} vs MLE ${mle}`);

  const topUpUser = (snap: LeagueSnapshot, target: number): LeagueSnapshot => {
    const have = snap.players.filter((p) => p.teamId === snap.userTeamId).length;
    if (have >= target) return snap;
    return withExtraFas(
      snap,
      Array.from({ length: target - have }, (_, i) =>
        makePlayer({ id: `topup-${i}`, teamId: snap.userTeamId, ovr: 65, age: 24, salaryM: 2.1, years: 1 })
      )
    );
  };

  // Offseason rosters allow up to 20 standard players.
  const full = topUpUser(base, 15);
  assert.equal(full.players.filter((p) => p.teamId === w.userTeamId).length, 15);
  const fullRes = submitFreeAgentOffer(full, mid.id, midAsk, midPref.preferredYears);
  assert.ok(fullRes.ok && fullRes.data, fullRes.error);
  const full20 = topUpUser(base, 20);
  assert.equal(full20.players.filter((p) => p.teamId === w.userTeamId).length, 20);
  const full20Res = submitFreeAgentOffer(full20, mid.id, midAsk, midPref.preferredYears);
  assert.equal(full20Res.ok, false);
  assert.equal(full20Res.error, 'Roster full (20 max). Waive a player first.');

  // 13 players at $12.5M = $162.5M payroll: over 115% of the $140M cap, under
  // the 130% apron, no TPE, MLE unused. Clear the fixture's floor-penalty dead
  // money so the payroll is exactly $162.5M.
  const noDead: LeagueSnapshot = {
    ...base,
    teams: base.teams.map((t) => (t.id === w.userTeamId ? { ...t, deadMoney: [] } : t)),
  };
  const crowded = topUpUser(noDead, 13);
  const overApron: LeagueSnapshot = {
    ...crowded,
    teams: crowded.teams.map((t) =>
      t.id === w.userTeamId ? { ...t, tradeExceptionAmount: 0, usedMidLevelException: false } : t
    ),
    players: crowded.players.map((p) =>
      p.teamId === w.userTeamId ? { ...p, contract: { ...p.contract, annualSalary: 12_500_000 } } : p
    ),
  };
  assert.ok(13 * 12_500_000 > Math.round(base.league.salaryCap * 1.15));

  // A salary above the mid-level exception cannot be signed with no cap room.
  const tooBig = submitFreeAgentOffer(overApron, max.id, maxAsk, maxPref.preferredYears);
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error ?? '', /exceeds the mid-level exception/);
  assert.equal(tooBig.data, undefined);

  // A salary inside the MLE passes the dry-run through the MLE...
  const viaMle = submitFreeAgentOffer(overApron, mid.id, midAsk, midPref.preferredYears);
  assert.ok(viaMle.ok && viaMle.data);
  assert.deepEqual(viaMle.data.offseason?.userOffers, [
    { playerId: mid.id, salary: midAsk, years: midPref.preferredYears },
  ]);

  // ...unless the MLE is already used this season (and no TPE covers the salary).
  const mleUsed: LeagueSnapshot = {
    ...overApron,
    teams: overApron.teams.map((t) =>
      t.id === w.userTeamId ? { ...t, usedMidLevelException: true } : t
    ),
  };
  const noMle = submitFreeAgentOffer(mleUsed, mid.id, midAsk, midPref.preferredYears);
  assert.equal(noMle.ok, false);
  assert.equal(noMle.error, 'Mid-level exception already used this season.');

  // A traded-player exception that covers the salary makes the offer valid again.
  const withTpe: LeagueSnapshot = {
    ...mleUsed,
    teams: mleUsed.teams.map((t) =>
      t.id === w.userTeamId ? { ...t, tradeExceptionAmount: midAsk } : t
    ),
  };
  const viaTpe = submitFreeAgentOffer(withTpe, mid.id, midAsk, midPref.preferredYears);
  assert.ok(viaTpe.ok && viaTpe.data);
});

test('free agency day: a beating offer signs with the user at the offered terms', () => {
  const w = getFixture();
  const room = withExtraFas(makeUserRoom(w.postFa), [
    makePlayer({ id: 'syn-sign', teamId: null, ovr: 68, age: 27, salaryM: 0, years: 0 }),
  ]);
  const fa = playerById(room, 'syn-sign');
  const pref = getContractLengthPreference(fa);
  const ask = getContractAsk(fa, capScaleFor(room.league.salaryCap), pref.preferredYears);
  assert.equal(bestRivalOffer(room, fa.id), null, 'below the rival-interest threshold');

  const sub = submitFreeAgentOffer(room, fa.id, ask, pref.preferredYears);
  assert.ok(sub.ok && sub.data);
  const pending = sub.data;
  const signed = withSeededRandom(SEED + 2, () => simulateFreeAgencyDay(pending));
  const off = signed.offseason;
  assert.ok(off);
  assert.equal(off.freeAgencyDay, 1);
  assert.deepEqual(off.userOffers, []);
  const after = playerById(signed, fa.id);
  assert.equal(after.teamId, room.userTeamId);
  assert.equal(after.contract.annualSalary, ask);
  assert.equal(after.contract.yearsRemaining, pref.preferredYears);
  assert.equal(after.contract.playerOption, false);
  assert.ok(
    !off.news.some((line) => line.includes('You sign') && line.includes(fa.id)),
    'signings under 83 OVR stay off the news'
  );
});

test('free agency signing news: only players at 83 OVR or higher make the news', () => {
  const w = getFixture();
  const room = fullCpuSnapshot(makeUserRoom(w.postFa));
  const snap = withExtraFas(room, [
    makePlayer({ id: 'syn-news-82', teamId: null, ovr: 82, age: 27, pot: 82, salaryM: 0, years: 0 }),
    makePlayer({ id: 'syn-news-83', teamId: null, ovr: 83, age: 27, pot: 83, salaryM: 0, years: 0 }),
  ]);
  const low = playerById(snap, 'syn-news-82');
  const high = playerById(snap, 'syn-news-83');
  const capScale = capScaleFor(snap.league.salaryCap);
  let pending: LeagueSnapshot = snap;
  for (const fa of [low, high]) {
    const pref = getContractLengthPreference(fa);
    const ask = getContractAsk(fa, capScale, pref.preferredYears);
    const sub = submitFreeAgentOffer(pending, fa.id, ask, pref.preferredYears);
    assert.ok(sub.ok && sub.data, `${fa.id}: ${sub.error}`);
    pending = sub.data;
  }
  const out = simulateFreeAgencyDay(pending);
  assert.equal(playerById(out, low.id).teamId, snap.userTeamId);
  assert.equal(playerById(out, high.id).teamId, snap.userTeamId);
  const news = out.offseason?.news ?? [];
  assert.ok(!news.some((line) => line.includes('You sign') && line.includes(low.id)));
  assert.ok(news.some((line) => line.includes('You sign') && line.includes(high.id)));
});

test('free agency day: patience lowers the ask over time; a lowball is rejected then accepted', () => {
  const w = getFixture();
  const full = fullCpuSnapshot(makeUserRoom(w.postFa));
  const snap = withExtraFas(full, [
    makePlayer({ id: 'syn-patient', teamId: null, ovr: 75, age: 27, pot: 75, salaryM: 0, years: 0 }),
  ]);
  const fa = playerById(snap, 'syn-patient');
  const pref = getContractLengthPreference(fa);
  const ask = getContractAsk(fa, capScaleFor(snap.league.salaryCap), pref.preferredYears);
  assert.ok(ask > MIN_VETERAN_SALARY + 100_000, `ask ${ask}`);

  // Patience: acceptable salary starts at the ask and drops 1.5% per day, capped at 20%.
  assert.equal(getAcceptableSalary(fa, 1, pref.preferredYears, 0), ask);
  assert.equal(acceptsContractOffer(fa, ask, pref.preferredYears, 1, 0), true);
  const day1 = getAcceptableSalary(fa, 1, pref.preferredYears, 1);
  assert.equal(day1, Math.round((ask * 0.985) / 100_000) * 100_000);
  assert.ok(day1 < ask);
  assert.equal(
    getAcceptableSalary(fa, 1, pref.preferredYears, 100),
    Math.max(MIN_VETERAN_SALARY, Math.round((ask * 0.8) / 100_000) * 100_000)
  );

  // All CPU rosters are full: no rival offer and no CPU signing on the day.
  assert.equal(bestRivalOffer(snap, fa.id), null);

  const lowSalary = ask - 100_000;
  assert.equal(acceptsContractOffer(fa, lowSalary, pref.preferredYears, 1, 0), false);

  // Day 0: below the ask -> the player rejects and waits.
  const sub0 = submitFreeAgentOffer(snap, fa.id, lowSalary, pref.preferredYears);
  assert.ok(sub0.ok && sub0.data);
  const day0 = simulateFreeAgencyDay(sub0.data);
  assert.equal(day0.offseason?.freeAgencyDay, 1);
  assert.equal(playerById(day0, fa.id).teamId, null);
  assert.deepEqual(day0.offseason?.userOffers, []);
  assert.ok(
    day0.offseason?.news.some(
      (line) => line.includes('rejected your offer') && line.includes(fa.id)
    )
  );

  // Later (day 8, 12% patience discount): the same offer is accepted.
  const day8Input: LeagueSnapshot = {
    ...snap,
    offseason: { ...(snap.offseason as NonNullable<LeagueSnapshot['offseason']>), freeAgencyDay: 8 },
  };
  assert.equal(acceptsContractOffer(fa, lowSalary, pref.preferredYears, 1, 8), true);
  const sub8 = submitFreeAgentOffer(day8Input, fa.id, lowSalary, pref.preferredYears);
  assert.ok(sub8.ok && sub8.data);
  const day8 = simulateFreeAgencyDay(sub8.data);
  assert.equal(day8.offseason?.freeAgencyDay, 9);
  const signed = playerById(day8, fa.id);
  assert.equal(signed.teamId, snap.userTeamId);
  assert.equal(signed.contract.annualSalary, lowSalary);
  assert.equal(signed.contract.yearsRemaining, pref.preferredYears);
  assert.ok(
    !(day8.offseason?.news ?? []).some((line) => line.includes('You sign') && line.includes(fa.id)),
    'a 75 OVR signing stays off the news'
  );
});

test('free agency day: a higher rival bid takes the player at the rival terms', () => {
  const w = getFixture();
  const room = makeUserRoom(w.postFa);
  const extras: Player[] = [];
  for (let i = 0; i < 8; i++) {
    extras.push(
      makePlayer({ id: `syn-rival-${i}`, teamId: null, ovr: 75, age: 27, pot: 75, salaryM: 0, years: 0 })
    );
  }
  const snap = withExtraFas(room, extras);

  let found: { fa: Player; rival: { teamId: string; salary: number; years: number }; salary: number; pending: LeagueSnapshot } | null = null;
  for (const fa of snap.players.filter((p) => p.id.startsWith('syn-rival-'))) {
    const rival = bestRivalOffer(snap, fa.id);
    if (!rival) continue;
    const capScale = capScaleFor(snap.league.salaryCap);
    const salary = Math.max(MIN_VETERAN_SALARY, getAcceptableSalary(fa, capScale, rival.years, 0));
    if (salary >= rival.salary) continue;
    const sub = submitFreeAgentOffer(snap, fa.id, salary, rival.years);
    if (!sub.ok || !sub.data) continue;
    found = { fa, rival, salary, pending: sub.data };
    break;
  }
  assert.ok(found, 'expected a synthetic free agent with a rival offer the user can outbid');

  const out = simulateFreeAgencyDay(found.pending);
  const signed = playerById(out, found.fa.id);
  assert.notEqual(signed.teamId, snap.userTeamId);
  assert.equal(signed.teamId, found.rival.teamId);
  assert.equal(signed.contract.annualSalary, found.rival.salary);
  assert.equal(signed.contract.yearsRemaining, found.rival.years);
  assert.deepEqual(out.offseason?.userOffers, []);
  // A human offer was on the table, so the outcome is always news — even for
  // low-OVR players (CPU-only signings stay OVR-gated).
  assert.ok(
    (out.offseason?.news ?? []).some(
      (line) => line.includes('outbids you') && line.includes(found.fa.id)
    ),
    'a human-offer outbid is reported on the news'
  );
});

test('advanceToDraft: a CPU re-sign with a 5% bump stays at the maximum salary', () => {
  const star = makePlayer({
    id: 'cpu-star',
    teamId: 'CPU',
    pos: 'SF',
    ovr: 99,
    pot: 99,
    age: 27,
    salaryM: 40,
    years: 1,
  });
  const snap = makeSnapshotShell([makeTeam('ME'), makeTeam('CPU')], [star], {
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: ['cpu-star'],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  const cap = snap.league.salaryCap;
  const prefYears = getContractLengthPreference(star).preferredYears;
  assert.equal(getContractAsk(star, capScaleFor(cap), prefYears), maxSalaryFor(cap));

  // 0 -> re-sign, 0.99 -> keep preferred years, 0.99 -> max 5% raise.
  const res = withRandomSequence([0, 0.99, 0.99], () => advanceToDraft(snap));
  assert.ok(res.ok && res.data);
  const signed = playerById(res.data, 'cpu-star');
  assert.equal(signed.teamId, 'CPU');
  assert.equal(signed.contract.yearsRemaining, prefYears);
  assert.equal(signed.contract.annualSalary, maxSalaryFor(cap));
});

test('advanceToDraft: a CPU star re-signs even when the new deal crosses the second apron', () => {
  const cap = 140_000_000;
  const rolePlayers = Array.from({ length: 7 }, (_, i) =>
    makePlayer({
      id: `cpu-role-${i}`,
      teamId: 'CPU',
      pos: POSITIONS_FOR_TEST[i % 5],
      ovr: 70,
      age: 27,
      salaryM: 22,
      years: 2,
    })
  );
  const star = makePlayer({
    id: 'cpu-star',
    teamId: 'CPU',
    pos: 'SF',
    ovr: 92,
    pot: 95,
    age: 29,
    salaryM: 40,
    years: 1,
  });
  const snap = makeSnapshotShell([makeTeam('ME'), makeTeam('CPU')], [...rolePlayers, star], {
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: ['cpu-star'],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  const prefYears = getContractLengthPreference(star).preferredYears;
  assert.ok(prefYears > 1, 'the star prefers a multi-year deal');
  // 0 -> re-sign roll, 0.99 -> max 5% raise (stars skip the short-deal roll).
  const res = withRandomSequence([0, 0.99], () => advanceToDraft(snap));
  assert.ok(res.ok && res.data);
  const signed = playerById(res.data, 'cpu-star');
  assert.equal(signed.teamId, 'CPU', 'the star stays instead of testing free agency');
  assert.equal(signed.contract.yearsRemaining, prefYears);
  assert.equal(signed.contract.annualSalary, maxSalaryFor(cap));
  assert.ok(
    getTeamPayroll('CPU', res.data.players, res.data.teams) > cap * 1.3,
    'the new deal pushes the team over the second apron and is still allowed'
  );
});

test('advanceToDraft: a CPU star re-signs on a rebuilding team (high probability)', () => {
  const star = makePlayer({
    id: 'rebuild-star',
    teamId: 'CPU',
    pos: 'SG',
    ovr: 90,
    pot: 93,
    age: 29,
    salaryM: 40,
    years: 1,
  });
  const rolePlayers = Array.from({ length: 5 }, (_, i) =>
    makePlayer({
      id: `cpu-role-${i}`,
      teamId: 'CPU',
      pos: POSITIONS_FOR_TEST[i % 5],
      ovr: 70,
      age: 26,
      salaryM: 2,
      years: 2,
    })
  );
  const rebuilding = { ...makeTeam('CPU'), franchisePlan: { direction: 'rebuilding' as const } };
  const snap = makeSnapshotShell([makeTeam('ME'), rebuilding], [...rolePlayers, star], {
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: ['rebuild-star'],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  const prefYears = getContractLengthPreference(star).preferredYears;
  // 0.9 stays under the star's odds (0.93) but was far above the old
  // rebuilding-team odds (~0.55) that let him walk.
  const res = withRandomSequence([0.9, 0.99], () => advanceToDraft(snap));
  assert.ok(res.ok && res.data);
  const signed = playerById(res.data, 'rebuild-star');
  assert.equal(signed.teamId, 'CPU', 'the rebuilding team keeps its star');
  assert.equal(signed.contract.yearsRemaining, prefYears);
});

test('advanceToDraft: a CPU role player walks when the team is over the second apron', () => {
  const cap = 140_000_000;
  const payrollPlayers = Array.from({ length: 9 }, (_, i) =>
    makePlayer({
      id: `cpu-pay-${i}`,
      teamId: 'CPU',
      pos: POSITIONS_FOR_TEST[i % 5],
      ovr: 70,
      age: 27,
      salaryM: 21,
      years: 2,
    })
  );
  const role = makePlayer({
    id: 'cpu-role',
    teamId: 'CPU',
    pos: 'SF',
    ovr: 78,
    pot: 80,
    age: 27,
    salaryM: 8,
    years: 1,
  });
  const snap = makeSnapshotShell([makeTeam('ME'), makeTeam('CPU')], [...payrollPlayers, role], {
    offseason: {
      seasonYear: 2026,
      phase: 'resign',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: ['cpu-role'],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      news: [],
    },
  });
  assert.ok(getTeamPayroll('CPU', snap.players, snap.teams) > cap * 1.3, 'already over the second apron');
  const prefYears = getContractLengthPreference(role).preferredYears;
  assert.ok(prefYears > 1, 'the role player prefers a multi-year deal');
  // 0 -> re-sign roll, 0.99 -> keep preferred years, 0.99 -> max 5% raise.
  const res = withRandomSequence([0, 0.99, 0.99], () => advanceToDraft(snap));
  assert.ok(res.ok && res.data);
  const walked = playerById(res.data, 'cpu-role');
  assert.equal(walked.teamId, null, 'the role player is not re-signed over the apron');
  assert.deepEqual(walked.contract, NO_CONTRACT);
});

test('free agency: a CPU team over the second apron cannot offer above a minimum salary', () => {
  const fa = makePlayer({
    id: 'fa-wanted',
    teamId: null,
    pos: 'SG',
    ovr: 80,
    pot: 82,
    age: 26,
    salaryM: 0,
    years: 0,
  });
  const budgetPlayers = (rich: boolean) => [
    ...Array.from({ length: 9 }, (_, i) =>
      makePlayer({
        id: `cpu-${i}`,
        teamId: 'CPU',
        pos: POSITIONS_FOR_TEST[i % 5],
        ovr: 70,
        age: 27,
        salaryM: 2,
        years: 2,
      })
    ),
    // Same ids and roster count in both variants; only the payroll differs.
    makePlayer({
      id: 'cpu-big',
      teamId: 'CPU',
      pos: 'C',
      ovr: 70,
      age: 27,
      salaryM: rich ? 172 : 2,
      years: 2,
    }),
  ];
  const shell = (rich: boolean): LeagueSnapshot =>
    makeSnapshotShell([makeTeam('ME'), makeTeam('CPU')], [...budgetPlayers(rich), fa], {
      offseason: {
        seasonYear: 2026,
        phase: 'freeAgency',
        report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
        expiringPlayerIds: [],
        prospects: [],
        draftOrder: [],
        lottery: [],
        freeAgencyDay: 0,
        freeAgencyDays: 14,
        news: [],
      },
    });

  // Find a day whose interest roll gives the under-cap CPU team an offer.
  let offerDay = -1;
  for (let day = 0; day < 40 && offerDay === -1; day++) {
    const base = shell(false);
    const snap = { ...base, offseason: { ...(base.offseason as NonNullable<LeagueSnapshot['offseason']>), freeAgencyDay: day } };
    if (bestRivalOffer(snap, fa.id)) offerDay = day;
  }
  assert.ok(offerDay >= 0, 'the under-cap team makes an offer');

  // The over-apron team has the same ids/roster count (same interest rolls) but
  // cannot use cap room, the MLE or a TPE, so it makes no offer.
  const rich = shell(true);
  const richSnap = {
    ...rich,
    offseason: { ...(rich.offseason as NonNullable<LeagueSnapshot['offseason']>), freeAgencyDay: offerDay },
  };
  assert.ok(getTeamPayroll('CPU', richSnap.players, richSnap.teams) > richSnap.league.salaryCap * 1.3);
  assert.equal(bestRivalOffer(richSnap, fa.id), null);
});

test('free agency day: a CPU team over the second apron only signs minimum deals', () => {
  const fa = makePlayer({
    id: 'fa-mid',
    teamId: null,
    pos: 'SF',
    ovr: 80,
    pot: 82,
    age: 27,
    salaryM: 0,
    years: 0,
  });
  const makeRoster = (rich: boolean) =>
    Array.from({ length: 12 }, (_, i) =>
      makePlayer({
        id: `cpu-${i}`,
        teamId: 'CPU',
        pos: POSITIONS_FOR_TEST[i % 5],
        ovr: 70,
        age: 27,
        salaryM: rich && i === 0 ? 172 : 1,
        years: 2,
      })
    );
  const build = (rich: boolean): LeagueSnapshot =>
    makeSnapshotShell([makeTeam('ME'), makeTeam('CPU')], [...makeRoster(rich), fa], {
      offseason: {
        seasonYear: 2026,
        phase: 'freeAgency',
        report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
        expiringPlayerIds: [],
        prospects: [],
        draftOrder: [],
        lottery: [],
        freeAgencyDay: 0,
        freeAgencyDays: 14,
        news: [],
      },
    });

  // Fixed roll 0: the CPU team's signing chance passes and a cap-room team
  // signs him at his ask; the over-apron team cannot (cap room needs a
  // minimum deal, and it has no MLE/TPE available).
  const room = withFixedRandom(0, () => simulateFreeAgencyDay(build(false)));
  assert.equal(playerById(room, fa.id).teamId, 'CPU', 'the under-cap team signs him');
  const rich = build(true);
  assert.ok(getTeamPayroll('CPU', rich.players, rich.teams) > rich.league.salaryCap * 1.3);
  const blocked = withFixedRandom(0, () => simulateFreeAgencyDay(rich));
  assert.equal(playerById(blocked, fa.id).teamId, null, 'the over-apron team cannot sign him');
});

test('free agency day: a CPU signing offers the player ask (not the base estimate)', () => {
  const me = makeTeam('ME');
  const cpu = makeTeam('CPU');
  const players: Player[] = [];
  for (let i = 0; i < 5; i++) {
    players.push(makePlayer({ id: `me-${i}`, teamId: 'ME', ovr: 68, age: 27, salaryM: 2.1, years: 2 }));
    players.push(makePlayer({ id: `cpu-${i}`, teamId: 'CPU', ovr: 68, age: 27, salaryM: 2.1, years: 2 }));
  }
  const fa = makePlayer({
    id: 'young-upside',
    teamId: null,
    ovr: 80,
    pot: 95,
    age: 23,
    salaryM: 0,
    years: 0,
  });
  const snap = makeSnapshotShell([me, cpu], [...players, fa], {
    userTeamId: 'ME',
    offseason: {
      seasonYear: 2026,
      phase: 'freeAgency',
      report: { risers: [], fallers: [], userTeam: [], retired: [], retiredCount: 0 },
      expiringPlayerIds: [],
      prospects: [],
      draftOrder: [],
      lottery: [],
      freeAgencyDay: 0,
      freeAgencyDays: 14,
      userOffers: [],
      news: [],
    },
  });

  let signed: Player | undefined;
  for (let seed = 1; seed <= 30 && !signed; seed++) {
    const out = withSeededRandom(seed, () => simulateFreeAgencyDay(snap));
    const after = out.players.find((p) => p.id === fa.id);
    if (after?.teamId === 'CPU') signed = after;
  }
  assert.ok(signed, 'expected the CPU team to sign the young free agent');
  assert.equal(signed.teamId, 'CPU');
  const expectedAsk = getContractAsk(
    fa,
    capScaleFor(snap.league.salaryCap),
    signed.contract.yearsRemaining
  );
  assert.equal(signed.contract.annualSalary, expectedAsk);
});

// ---------------------------------------------------------------------------
// startNextSeason
// ---------------------------------------------------------------------------

test('validateUserRosterForSeason: blocks rosters over 15 or under 8', () => {
  const w = getFixture();
  const room = makeUserRoom(w.postFa);
  const count = room.players.filter((p) => p.teamId === w.userTeamId).length;
  assert.equal(validateUserRosterForSeason(room), null);

  const over: LeagueSnapshot = {
    ...room,
    players: [
      ...room.players,
      ...Array.from({ length: 16 - count }, (_, i) =>
        makePlayer({ id: `over-${i}`, teamId: w.userTeamId, ovr: 65, age: 24, salaryM: 2.1, years: 1 })
      ),
    ],
  };
  assert.equal(
    validateUserRosterForSeason(over),
    'Your roster has 16 players (max 15, not counting two-way deals). Waive 1 before starting the season.'
  );

  // Two-way deals live outside the 15-man limit: 14 standard + 2 two-way is fine.
  let markedTwoWay = 0;
  const overWithTwoWay: LeagueSnapshot = {
    ...over,
    players: over.players.map((p) => {
      if (p.teamId === w.userTeamId && markedTwoWay < 2) {
        markedTwoWay += 1;
        return { ...p, contract: { ...p.contract, twoWay: true } };
      }
      return p;
    }),
  };
  assert.equal(overWithTwoWay.players.filter((p) => p.teamId === w.userTeamId).length, 16);
  assert.equal(validateUserRosterForSeason(overWithTwoWay), null);

  const releasedIds = new Set(
    room.players.filter((p) => p.teamId === w.userTeamId).slice(7).map((p) => p.id)
  );
  const under: LeagueSnapshot = {
    ...room,
    players: room.players.map((p) =>
      releasedIds.has(p.id) ? { ...p, teamId: null } : p
    ),
  };
  assert.equal(
    validateUserRosterForSeason(under),
    'Your roster has 7 players (min 8). Sign 1 more before starting the season.'
  );

  // Two-way players do not count toward the minimum: 7 standard + 1 two-way is short.
  const extraTwoWay = makePlayer({
    id: 'uw-two',
    teamId: w.userTeamId,
    ovr: 68,
    age: 21,
    yearsPro: 0,
    salaryM: 0.5,
    years: 1,
  });
  const underWithTwoWay: LeagueSnapshot = {
    ...under,
    players: [
      ...under.players,
      { ...extraTwoWay, contract: { ...extraTwoWay.contract, twoWay: true } },
    ],
  };
  assert.equal(
    validateUserRosterForSeason(underWithTwoWay),
    'Your roster has 7 players (min 8). Sign 1 more before starting the season.'
  );
});

test('beginOffseason: contract rebuild keeps two-way status and the new-deal marker', () => {
  const w = getFixture();
  const target = w.season.players.find(
    (p) => p.teamId === w.userTeamId && p.age <= 30 && p.contract.yearsRemaining > 0
  );
  assert.ok(target);
  const season: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) =>
      p.id === target.id
        ? {
            ...p,
            contract: { ...p.contract, twoWay: true, signedThisOffseason: true },
          }
        : p
    ),
  };
  const { snapshot: begun } = withSeededRandom(SEED + 9, () => beginOffseason(season));
  const after = begun.players.find((p) => p.id === target.id);
  assert.ok(after, 'the player did not retire');
  assert.equal(after.contract.twoWay, true);
  assert.equal(after.contract.signedThisOffseason, true);
});

test('startNextSeason: new deals play at the agreed salary; older deals get the 3% escalator', () => {
  const w = getFixture();
  const base = makeUserRoom(w.postFa);
  const eligible = base.players.filter((p) => p.teamId === w.userTeamId);
  assert.ok(eligible.length >= 3, 'fixture has three user players');
  const fresh = eligible[0];
  const continuing = eligible[1];
  const lowPaid = eligible[2];
  const freshSalary = 8_000_000;
  const continuingSalary = 6_000_000;
  const belowMinimumSalary = 1_300_000;
  const room: LeagueSnapshot = {
    ...base,
    players: base.players.map((p) => {
      if (p.id === fresh.id) {
        return {
          ...p,
          contract: {
            annualSalary: freshSalary,
            yearsRemaining: 2,
            playerOption: false,
            signedThisOffseason: true,
          },
        };
      }
      if (p.id === continuing.id) {
        return {
          ...p,
          contract: { annualSalary: continuingSalary, yearsRemaining: 2, playerOption: false },
        };
      }
      if (p.id === lowPaid.id) {
        return {
          ...p,
          age: 27,
          yearsPro: 3,
          contract: { annualSalary: belowMinimumSalary, yearsRemaining: 2, playerOption: false },
        };
      }
      return p;
    }),
  };
  const res = withSeededRandom(SEED + 3, () => startNextSeason(room));
  assert.ok(res.ok && res.data);
  const nextFresh = res.data.players.find((p) => p.id === fresh.id);
  const nextContinuing = res.data.players.find((p) => p.id === continuing.id);
  const nextLowPaid = res.data.players.find((p) => p.id === lowPaid.id);
  assert.ok(nextFresh && nextContinuing && nextLowPaid, 'all three players stay in the league');
  assert.equal(nextFresh.contract.annualSalary, freshSalary);
  assert.equal(nextFresh.contract.signedThisOffseason, undefined);
  assert.equal(
    nextContinuing.contract.annualSalary,
    Math.round((continuingSalary * 1.03) / 10_000) * 10_000
  );
  // Three years of service raises the minimum salary from $1M to $2.1M.
  assert.equal(nextLowPaid.contract.annualSalary, 2_100_000);
});

test('startNextSeason: CPU roster trims keep waived salary as dead money', () => {
  const w = getFixture();
  const base = makeUserRoom(w.postFa);
  const cpuTeam = base.teams.find((t) => t.id !== base.userTeamId);
  assert.ok(cpuTeam);
  const others = base.players.filter((p) => p.teamId !== cpuTeam.id);
  const roster: Player[] = [];
  for (let i = 0; i < 16; i++) {
    roster.push(
      makePlayer({
        id: `trim-${i}`,
        teamId: cpuTeam.id,
        pos: POSITIONS_FOR_TEST[0],
        ovr: i === 15 ? 55 : 72,
        age: 27,
        salaryM: i === 15 ? 10 : 2,
        years: i === 15 ? 2 : 1,
      })
    );
  }
  const off = base.offseason as NonNullable<LeagueSnapshot['offseason']>;
  const room: LeagueSnapshot = {
    ...base,
    players: [...others, ...roster],
    teams: base.teams.map((t) =>
      t.id === cpuTeam.id ? { ...t, startingLineupIds: [] } : t
    ),
    offseason: { ...off, freeAgencyDay: off.freeAgencyDays },
  };
  const res = withSeededRandom(SEED + 3, () => startNextSeason(room));
  assert.ok(res.ok && res.data, res.error);
  const dead = res.data.teams.find((t) => t.id === cpuTeam.id)?.deadMoney ?? [];
  const entry = dead.find((d) => d.playerId === 'trim-15');
  assert.ok(entry, 'waived guaranteed salary becomes dead money');
  assert.equal(entry.annualSalary, 10_000_000);
});

test('startNextSeason: an undecided expiring player traded to a CPU team cannot keep a 0-year deal', () => {
  const w = getFixture();
  const base = makeUserRoom(w.postFa);
  const cpuPlayer = base.players.find((p) => p.teamId && p.teamId !== base.userTeamId);
  assert.ok(cpuPlayer);
  const originalTeamId = cpuPlayer.teamId;
  const off = base.offseason as NonNullable<LeagueSnapshot['offseason']>;
  const room: LeagueSnapshot = {
    ...base,
    players: base.players.map((p) =>
      p.id === cpuPlayer.id
        ? {
            ...p,
            contract: { annualSalary: 2_100_000, yearsRemaining: 0, playerOption: false },
          }
        : p
    ),
    offseason: {
      ...off,
      expiringPlayerIds: [
        ...off.expiringPlayerIds.filter((id) => id !== cpuPlayer.id),
        cpuPlayer.id,
      ],
      freeAgencyDay: off.freeAgencyDays,
    },
  };
  const res = withSeededRandom(SEED + 3, () => startNextSeason(room));
  assert.ok(res.ok && res.data, res.error);
  const after = res.data.players.find((p) => p.id === cpuPlayer.id);
  assert.ok(
    !after || after.teamId !== originalTeamId || after.contract.yearsRemaining > 0,
    'expired player cannot stay on the CPU roster with a 0-year contract'
  );
});

test('startNextSeason: per-year salary schedule keeps exact amounts and does not escalate', () => {
  const w = getFixture();
  const base = makeUserRoom(w.postFa);
  const scheduled = base.players.find((p) => p.teamId === w.userTeamId);
  assert.ok(scheduled);
  const schedule = [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000];
  const room: LeagueSnapshot = {
    ...base,
    players: base.players.map((p) =>
      p.id === scheduled.id
        ? {
            ...p,
            contract: {
              annualSalary: schedule[0],
              yearsRemaining: schedule.length,
              playerOption: false,
              signedThisOffseason: true,
              salaryByYear: schedule,
            },
          }
        : p
    ),
  };
  const res = withSeededRandom(SEED + 3, () => startNextSeason(room));
  assert.ok(res.ok && res.data);
  const next = res.data.players.find((p) => p.id === scheduled.id);
  assert.ok(next);
  assert.equal(next.contract.annualSalary, 5_000_000);
  assert.deepEqual(next.contract.salaryByYear, schedule);
  assert.equal(next.contract.signedThisOffseason, undefined);
});

test('beginOffseason: progression is decided from start-of-season ratings and keeps in-season training gains', () => {
  const SKILLS = [
    'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow',
    'passing', 'ballHandling', 'offensiveRebounding', 'offenseIQ',
    'perimeterDefense', 'interiorDefense', 'steals', 'blocks',
    'defensiveRebounding', 'defenseIQ', 'speed', 'strength',
    'vertical', 'hustle', 'stamina', 'durability',
  ] as const;

  const build = (prospect: Player): LeagueSnapshot => {
    const teams = [
      makeTeam('EA', { conference: 'East', wins: 1, losses: 0 }),
      makeTeam('WE', { conference: 'West', wins: 0, losses: 1 }),
    ];
    const fillers: Player[] = [];
    for (let i = 0; i < 5; i++) {
      fillers.push(makePlayer({ id: `ea-fill-${i}`, teamId: 'EA', ovr: 75, age: 27, salaryM: 8, years: 2 }));
      fillers.push(makePlayer({ id: `we-fill-${i}`, teamId: 'WE', ovr: 75, age: 27, salaryM: 8, years: 2 }));
    }
    return makeSnapshotShell(teams, [prospect, ...fillers], { hallOfFame: [] });
  };

  // A prospect with start-of-season ratings (startOvr, potential 90) whose
  // current ratings have moved to currentOvr (in-season training).
  const prospect = (age: number, startOvr: number, currentOvr: number, snapshot: boolean): Player => {
    const base = makePlayer({
      id: 'p1',
      teamId: 'EA',
      ovr: startOvr,
      pot: 90,
      age,
      salaryM: 5,
      years: 2,
    });
    return {
      ...base,
      seasonStats: { ...base.seasonStats, gamesPlayed: 70, minutes: 2100 },
      ratings: makeRatings(currentOvr, 90, currentOvr),
      ...(snapshot ? { seasonStartRatings: makeRatings(startOvr, 90, startOvr) } : {}),
    };
  };

  const run = (snap: LeagueSnapshot) =>
    playerById(withSeededRandom(SEED + 41, () => beginOffseason(snap).snapshot), 'p1');

  // Same start-of-season ratings (70 OVR, potential 90): one prospect trained
  // up to 74 during the season, the other did not. Both get the same growth
  // roll, and the trained prospect keeps his +4 training gain on every skill.
  const untrained = run(build(prospect(21, 70, 70, true)));
  const trained = run(build(prospect(21, 70, 74, true)));
  for (const key of SKILLS) {
    assert.equal(
      trained.ratings[key],
      Math.min(99, untrained.ratings[key] + 4),
      `${key}: in-season training gain is kept`
    );
  }
  assert.equal(trained.ratings.potential, untrained.ratings.potential, 'same ceiling growth');
  assert.ok(
    trained.ratings.overall >= untrained.ratings.overall + 3,
    'the trained prospect keeps his overall gain'
  );
  assert.equal(trained.seasonStartRatings, undefined, 'the old snapshot is cleared in the offseason');
  // The progression report shows the start-of-season overall on the left and
  // the overall after training plus offseason progression on the right.
  const trainedEntry = withSeededRandom(SEED + 41, () =>
    beginOffseason(build(prospect(21, 70, 74, true))).snapshot
  ).offseason?.report.userTeam.find((e) => e.playerId === 'p1');
  assert.ok(trainedEntry, 'prospect is in the progression report');
  assert.equal(trainedEntry.before, 70, 'left number is the start-of-season overall');
  assert.equal(trainedEntry.after, trained.ratings.overall, 'right number includes training and progression');

  // No snapshot (old save or a player added mid-season): progression falls
  // back to the current ratings, so a player already at 86 has a smaller gap
  // to 90 than the same player measured from his start-of-season 70.
  const runFixed = (snap: LeagueSnapshot) =>
    playerById(withFixedRandom(0.35, () => beginOffseason(snap).snapshot), 'p1');
  const noSnapshot = runFixed(build(prospect(25, 70, 86, false)));
  const fromStart = runFixed(build(prospect(25, 70, 86, true)));
  let grewMore = false;
  for (const key of SKILLS) {
    assert.ok(
      noSnapshot.ratings[key] <= fromStart.ratings[key],
      `${key}: fallback growth is no larger than start-based growth`
    );
    if (noSnapshot.ratings[key] < fromStart.ratings[key]) grewMore = true;
  }
  assert.ok(grewMore, 'start-of-season ratings drive growth when the snapshot exists');
});

test('startNextSeason: simulates the remaining FA days and resets for the new season', () => {
  const w = getFixture();
  const room = withExtraFas(makeUserRoom(w.postFa), [
    // A star free agent: 83+ OVR signings are the ones that make FA-day news.
    makePlayer({ id: 'syn-carry', teamId: null, ovr: 88, age: 27, pot: 88, salaryM: 0, years: 0 }),
  ]);
  assert.ok(room.players.filter((p) => p.teamId === w.userTeamId).length >= 8);
  const carry = playerById(room, 'syn-carry');
  const carryPref = getContractLengthPreference(carry);
  const carryAsk = getContractAsk(carry, capScaleFor(room.league.salaryCap), carryPref.preferredYears);
  const withOffer: LeagueSnapshot = {
    ...room,
    offseason: {
      ...(room.offseason as NonNullable<LeagueSnapshot['offseason']>),
      userOffers: [{ playerId: carry.id, salary: carryAsk, years: carryPref.preferredYears }],
    },
    // Stale proposals from the old league year must not carry into the new one.
    pendingTradeOffer: { id: 'old-cpu' } as never,
    pendingTradeOffers: [{ id: 'old-cpu' } as never],
    pendingCpuTrades: [{ id: 'old-cpu' } as never],
    pendingUserTrades: [{ id: 'old-gm' } as never],
    pendingThreeTeamTrades: [{ id: 'old-3' } as never],
  };
  const res = withSeededRandom(SEED + 3, () => startNextSeason(withOffer));
  assert.ok(res.ok && res.data);
  const next = res.data;

  assert.equal(next.league.seasonYear, 2027);
  assert.equal(next.league.currentGameDay, 1);
  assert.equal(next.league.salaryCap, Math.round(CAP * 1.03));
  assert.equal(next.offseason, null);
  assert.equal(next.playoffs, null);
  assert.equal(next.pendingTradeOffer, null);
  assert.deepEqual(next.pendingTradeOffers, []);
  assert.deepEqual(next.pendingCpuTrades, []);
  assert.deepEqual(next.pendingUserTrades, []);
  assert.deepEqual(next.pendingThreeTeamTrades, []);
  assert.equal(getSeasonPhase(next), 'regular');
  assert.equal(next.userTeamId, w.userTeamId);
  assert.deepEqual(next.history, room.history);
  // Leftover unsigned free agents must keep an empty contract after rollover.
  for (const p of next.players) {
    if (p.teamId === null) {
      assert.deepEqual(p.contract, NO_CONTRACT, `${p.id} unsigned free agent keeps NO_CONTRACT`);
    }
  }

  // Teams reset records and exception flags; every team fields a valid starting five.
  assert.equal(next.teams.length, TEAM_COUNT);
  for (const t of next.teams) {
    assert.equal(t.wins, 0);
    assert.equal(t.losses, 0);
    assert.equal(t.usedMidLevelException, false);
    // Stale exceptions are cleared; a CPU trade made while the new season starts
    // can hand out a fresh traded-player exception.
    const tpe = t.tradeExceptionAmount ?? 0;
    assert.ok(tpe >= 0, `${t.id} TPE ${tpe}`);
    if (tpe > 0) {
      assert.ok(
        next.news?.some((n) => n.seasonYear === 2027 && n.text.startsWith('TRADE:')),
        `${t.id} TPE comes from a new CPU trade`
      );
    }
    const rosterIds = new Set(next.players.filter((p) => p.teamId === t.id).map((p) => p.id));
    assert.ok(t.startingLineupIds.length >= 5, `${t.id} has 5 starters`);
    for (const id of t.startingLineupIds) assert.ok(rosterIds.has(id), `${id} is on ${t.id}`);
  }

  // Every player starts the new season with a fresh start-of-season snapshot
  // and an empty stats line now that the new season officially starts.
  for (const p of next.players) {
    assert.deepEqual(p.seasonStartRatings, p.ratings, `${p.id} captures start-of-season ratings`);
    assert.equal(p.seasonStats.gamesPlayed, 0, `${p.id} starts with 0 games played`);
    assert.equal(p.seasonStats.points, 0, `${p.id} starts with 0 points`);
    assert.equal(p.seasonStats.minutes, 0, `${p.id} starts with 0 minutes`);
    assert.equal(p.gamesMissed ?? 0, 0, `${p.id} starts with 0 games missed`);
  }

  // New 82-game schedule for 2027.
  assert.ok(next.schedule.length > 0);
  const gamesByTeam = new Map<string, number>();
  for (const g of next.schedule) {
    assert.ok(g.id.startsWith('g-2027-'));
    assert.equal(g.played, false);
    gamesByTeam.set(g.homeTeamId, (gamesByTeam.get(g.homeTeamId) ?? 0) + 1);
    gamesByTeam.set(g.awayTeamId, (gamesByTeam.get(g.awayTeamId) ?? 0) + 1);
  }
  for (const t of next.teams) assert.equal(gamesByTeam.get(t.id), 82, `${t.id} plays 82 games`);

  // Future picks roll forward: 2027 picks are gone, 2028-2034 are present.
  const picks = next.futurePicks ?? [];
  assert.equal(picks.length, TEAM_COUNT * 2 * 7);
  for (const fp of picks) assert.ok(fp.seasonYear >= 2028 && fp.seasonYear <= 2034);
  for (const t of next.teams) {
    assert.ok(picks.some((fp) => fp.id === `pick-2034-r1-${t.id}`));
    assert.ok(picks.some((fp) => fp.id === `pick-2034-r2-${t.id}`));
  }

  // The next draft class is previewed for 2028 (the season that just started
  // drafts in 2028).
  assert.equal(next.draftPreview?.draftYear, 2028);
  assert.equal(next.draftPreview?.prospects.length, draftClassSizeFor(TEAM_COUNT));
  for (const p of next.draftPreview?.prospects ?? []) {
    assert.equal(p.teamId, null);
    assert.ok(p.age >= 19 && p.age <= 22, `prospect age ${p.age}`);
  }

  // Fresh season goals for the new year.
  assert.ok(next.seasonGoals && next.seasonGoals.length > 0);
  for (const goal of next.seasonGoals) {
    assert.ok(goal.id.startsWith('2027-'));
    assert.ok(goal.text.length > 0);
    assert.equal(goal.met, undefined);
  }

  // Offseason transaction news carried into the ticker; inputs not mutated.
  // Carried moves are dated to the new season so the default news feed shows
  // them (the old season's feed would hide them until the season filter changes).
  assert.ok((next.news ?? []).length > 0);
  assert.ok(next.news?.some((n) => n.seasonYear === 2027));
  // News from the free-agency days simulated inside startNextSeason is carried
  // over too (not just the pre-start offseason report).
  const beforeNews = new Set([
    ...(room.news ?? []).map((n) => n.text),
    ...(room.offseason?.news ?? []),
  ]);
  const faDayNews = (next.news ?? []).filter(
    (n) => n.seasonYear === 2027 && !beforeNews.has(n.text)
  );
  assert.ok(faDayNews.length > 0, 'FA-day news from the simulated days is kept');
  assert.ok(room.offseason);
  assert.equal(room.offseason.phase, 'freeAgency');
  assert.equal(playerById(room, w.ids.release).teamId, null);
});

// ---------------------------------------------------------------------------
// Auto-pilot
// ---------------------------------------------------------------------------

test('autoCompleteOffseason: plays the whole offseason on auto-pilot', () => {
  const w = getFixture();
  const auto = withSeededRandom(SEED + 4, () => autoCompleteOffseason(w.season));
  assert.equal(auto.offseason, null);
  assert.equal(auto.playoffs, null);
  assert.equal(auto.league.seasonYear, 2027);
  assert.equal(getSeasonPhase(auto), 'regular');
  // A champion was recorded for 2026.
  const history = auto.history ?? [];
  assert.ok(history.some((h) => h.seasonYear === 2026 && h.championTeamId === (w.season.playoffs as PlayoffState).championId));
});

test('autoCompleteOffseason: auto-fill signs at most one player with the mid-level exception', () => {
  const w = getFixture();
  const base = makeUserRoom(w.postFa);
  assert.ok(base.offseason);
  const userAll = base.players.filter((p) => p.teamId === w.userTeamId);
  const keep = new Set(userAll.slice(0, 7).map((p) => p.id));
  const extras: Player[] = Array.from({ length: 6 }, (_, i) =>
    makePlayer({
      id: `mle-fa-${i}`,
      teamId: null,
      pos: POSITIONS_FOR_TEST[i % 5],
      ovr: 72,
      age: 27,
      salaryM: 0,
      years: 0,
    })
  );
  const room: LeagueSnapshot = {
    ...base,
    // Free agency is over: go straight to the auto-pilot roster fill.
    offseason: {
      ...base.offseason,
      phase: 'freeAgency',
      freeAgencyDay: base.offseason.freeAgencyDays,
    },
    teams: base.teams.map((t) =>
      t.id === w.userTeamId
        ? { ...t, usedMidLevelException: false, tradeExceptionAmount: 0 }
        : t
    ),
    players: [
      ...base.players.map((p) => {
        if (p.teamId !== w.userTeamId) return p;
        if (!keep.has(p.id)) {
          return { ...p, teamId: null, rotationMinutes: 0, contract: { ...NO_CONTRACT } };
        }
        // Seven standard players at $24M: $168M payroll, over the first apron
        // ($161M) and under the second apron ($182M), so only the MLE fits.
        return {
          ...p,
          contract: { annualSalary: 24_000_000, yearsRemaining: 2, playerOption: false },
        };
      }),
      ...extras,
    ],
  };
  const res = withSeededRandom(SEED + 12, () => autoCompleteOffseason(room));
  const added = res.players.filter(
    (p) => p.teamId === w.userTeamId && !keep.has(p.id)
  );
  assert.ok(added.length > 0, 'the auto-pilot fills the open roster spots');
  const aboveMinimum = added.filter((p) => p.contract.annualSalary > MIN_VETERAN_SALARY);
  assert.equal(
    aboveMinimum.length,
    1,
    `only one MLE-level signing is allowed, got ${aboveMinimum.length}`
  );
  assert.equal(res.league.seasonYear, 2027);
});

test('autoCompleteOffseasonSteps: yields a label for each step and returns the new season', () => {
  const w = getFixture();
  const labels: string[] = [];
  const final = withSeededRandom(SEED + 5, () => {
    const gen = autoCompleteOffseasonSteps(w.season);
    let step = gen.next();
    while (!step.done) {
      labels.push(step.value.label);
      assert.ok(step.value.snapshot.league.seasonYear === 2026 || step.value.snapshot.league.seasonYear === 2027);
      step = gen.next();
    }
    return step.value;
  });

  assert.equal(final.offseason, null);
  assert.equal(final.league.seasonYear, 2027);
  assert.ok(labels[0].includes('awards and season recap'), labels[0]);
  assert.ok(labels.some((l) => l.includes('re-sign decisions')));
  assert.ok(labels.some((l) => l.includes('draft lottery')));
  assert.ok(labels.some((l) => l.includes('running the draft')));
  assert.equal(labels.filter((l) => l.startsWith('Free agency: day ')).length, FREE_AGENCY_DAYS);
  assert.ok(labels.includes(`Free agency: day 1 of ${FREE_AGENCY_DAYS}...`));
  assert.ok(labels.includes(`Free agency: day ${FREE_AGENCY_DAYS} of ${FREE_AGENCY_DAYS}...`));
  assert.ok(labels.some((l) => l.includes('Setting your roster')));
  assert.ok(labels.some((l) => l.includes('Setting CPU rosters')));
  assert.ok(labels.some((l) => l.includes('Building the new season schedule')));
  assert.ok(labels.some((l) => l.includes('Running CPU trades')));
  assert.ok(labels.every((l) => typeof l === 'string' && l.length > 0));
});

test('beginOffseason: dead money ticks down one year and expires', () => {
  const w = getFixture();
  const deadTeamId = w.season.teams[0].id;
  // Put every roster well over the salary floor so no floor penalty is added.
  const aboveFloor: LeagueSnapshot = {
    ...w.season,
    players: w.season.players.map((p) =>
      p.teamId !== null ? { ...p, contract: { ...p.contract, annualSalary: 20_000_000 } } : p
    ),
  };
  const edited: LeagueSnapshot = {
    ...aboveFloor,
    teams: aboveFloor.teams.map((t) =>
      t.id === deadTeamId
        ? {
            ...t,
            deadMoney: [
              { playerId: 'dead-2', annualSalary: 5_000_000, yearsRemaining: 2 },
              { playerId: 'dead-1', annualSalary: 3_000_000, yearsRemaining: 1 },
            ],
          }
        : t
    ),
  };
  const begun = withSeededRandom(SEED + 11, () => beginOffseason(edited).snapshot);
  const team = begun.teams.find((t) => t.id === deadTeamId);
  assert.deepEqual(team?.deadMoney, [
    { playerId: 'dead-2', annualSalary: 5_000_000, yearsRemaining: 1 },
  ]);
  // Teams without dead money do not gain the field; inputs stay untouched.
  assert.equal(begun.teams[1].deadMoney, undefined);
  assert.equal(w.season.teams[0].deadMoney, undefined);
});

test('beginOffseason: healthy veterans retire only on the yearly roll, not at a fixed age', () => {
  const vetAId = 'vet-roll-a';
  const vetBId = 'vet-roll-b';
  const hardId = 'vet-hard-floor';
  const vetA = makePlayer({ id: vetAId, teamId: 'EA', ovr: 90, age: 40, salaryM: 20, years: 1 });
  const vetB = makePlayer({ id: vetBId, teamId: 'WE', ovr: 90, age: 40, salaryM: 20, years: 1 });
  // Age 38 with 70 OVR is below the hard rating floor (78 for age 38+).
  const hardFloor = makePlayer({ id: hardId, teamId: 'WE', pos: 'SF', ovr: 70, age: 38, salaryM: 2, years: 1 });
  const fillers: Player[] = [];
  for (let i = 0; i < 5; i++) {
    fillers.push(makePlayer({ id: `ea-fill-${i}`, teamId: 'EA', pos: POSITIONS_FOR_TEST[i % 5], ovr: 75, age: 27, salaryM: 8, years: 2 }));
    fillers.push(makePlayer({ id: `we-fill-${i}`, teamId: 'WE', pos: POSITIONS_FOR_TEST[i % 5], ovr: 75, age: 27, salaryM: 8, years: 2 }));
  }
  const teams = [
    makeTeam('EA', { conference: 'East', wins: 1, losses: 0 }),
    makeTeam('WE', { conference: 'West', wins: 0, losses: 1 }),
  ];
  const snap = makeSnapshotShell(teams, [vetA, vetB, hardFloor, ...fillers], {
    schedule: [
      {
        id: 'g-1',
        gameDay: 1,
        homeTeamId: 'EA',
        awayTeamId: 'WE',
        played: true,
        homeScore: 100,
        awayScore: 90,
      },
    ],
    hallOfFame: [],
  });

  // A high roll: healthy 40-year-olds stay; the hard-floor player still retires.
  const staySnap = withFixedRandom(0.999999, () => beginOffseason(snap).snapshot);
  const stayIds = new Set(staySnap.players.map((p) => p.id));
  assert.ok(stayIds.has(vetAId) && stayIds.has(vetBId), 'healthy 40-year-olds stay when the roll fails');
  assert.equal(stayIds.has(hardId), false, 'the hard rating floor retires regardless of the roll');

  // A low roll: the same healthy 40-year-olds retire this offseason.
  const retireSnap = withFixedRandom(0, () => beginOffseason(snap).snapshot);
  const retireIds = new Set(retireSnap.players.map((p) => p.id));
  assert.equal(retireIds.has(vetAId), false, 'a healthy 40-year-old can retire on a low roll');
  assert.equal(retireIds.has(vetBId), false, 'the same age can retire differently across saves');
  assert.ok(
    retireSnap.offseason?.report.retired.some((r) => r.name === `${vetAId} Tester`),
    'the voluntary retiree is in the retirement report'
  );
});

test('beginOffseason: calling it again after the offseason started is a no-op', () => {
  const w = getFixture();
  const begun = w.begun;
  const again = beginOffseason(begun);
  assert.equal(again.snapshot, begun, 'the snapshot is returned unchanged');
  assert.equal(again.snapshot.offseason?.report.retired.length, begun.offseason?.report.retired.length);
});

// ---------------------------------------------------------------------------
// Server-clock offseason step (multiplayer prep)
// ---------------------------------------------------------------------------

test('offseason clock: finishes into the offseason, resign -> lottery, draft pauses', () => {
  const w = getFixture();

  const fromFinished = advanceOffseasonClock(w.season, false);
  assert.equal(fromFinished.simulated, true);
  assert.equal(fromFinished.snapshot.offseason?.phase, 'resign');

  const toLottery = advanceOffseasonClock(w.begun, false);
  assert.equal(toLottery.simulated, true);
  assert.equal(toLottery.snapshot.offseason?.phase, 'lottery');

  const toDraft = advanceOffseasonClock(toLottery.snapshot, false);
  assert.equal(toDraft.simulated, true);
  assert.equal(toDraft.snapshot.offseason?.phase, 'draft');

  // The draft is live: the clock pauses and returns the snapshot unchanged.
  const paused = advanceOffseasonClock(toDraft.snapshot, false);
  assert.equal(paused.simulated, false);
  assert.equal(paused.snapshot, toDraft.snapshot);
});

test('offseason clock: free-agency days tick by and the next season starts', () => {
  const w = getFixture();
  let snap = w.postFa;
  assert.equal(snap.offseason?.phase, 'freeAgency');

  const first = withSeededRandom(11, () => advanceOffseasonClock(snap, false));
  assert.equal(first.simulated, true);
  assert.equal(first.snapshot.offseason?.freeAgencyDay, 1);
  snap = first.snapshot;

  let guard = 0;
  while (snap.offseason?.phase === 'freeAgency' && guard < 25) {
    snap = withSeededRandom(100 + guard, () => advanceOffseasonClock(snap, false)).snapshot;
    guard++;
  }
  assert.ok(guard <= 25, 'the offseason finishes within the free-agency days');
  assert.equal(getSeasonPhase(snap), 'regular');
  assert.equal(snap.league.seasonYear, w.begun.league.seasonYear + 1);
});

test('offseason clock: offseason steps tick hourly, the new season uses simIntervalHours', () => {
  const w = getFixture();

  const before = Date.now();
  const toLottery = advanceOffseasonClock(w.begun, true);
  const elapsed = Date.parse(toLottery.snapshot.league.nextSimTimestamp) - before;
  assert.ok(elapsed > 55 * 60 * 1000 && elapsed < 65 * 60 * 1000, `offseason step interval ~1h, got ${elapsed}ms`);

  // Once the new season starts the regular-season interval applies again.
  let snap = w.postFa;
  let guard = 0;
  while (snap.offseason?.phase === 'freeAgency' && guard < 25) {
    snap = withSeededRandom(200 + guard, () => advanceOffseasonClock(snap, true)).snapshot;
    guard++;
  }
  assert.equal(getSeasonPhase(snap), 'regular');
  const seasonStart = Date.parse(snap.league.nextSimTimestamp) - Date.now();
  assert.ok(
    seasonStart > 23 * 60 * 60 * 1000 && seasonStart < 25 * 60 * 60 * 1000,
    `new-season interval ~24h, got ${seasonStart}ms`
  );
});

test('beginOffseason: free agents lose stale contracts and the waiver wire clears', () => {
  const w = getFixture();
  const stuck = {
    ...makePlayer({ id: 'fa-stuck', teamId: null, ovr: 98, age: 27, salaryM: 0, years: 0 }),
    contract: { annualSalary: 3_600_000, yearsRemaining: 0, playerOption: false },
    onWaivers: false,
  };
  const wire = {
    ...makePlayer({ id: 'fa-wire', teamId: null, ovr: 97, age: 26, salaryM: 0, years: 0 }),
    contract: { annualSalary: 2_100_000, yearsRemaining: 2, playerOption: false },
    onWaivers: true,
  };
  const edited: LeagueSnapshot = {
    ...w.season,
    players: [...w.season.players, stuck, wire],
    waivers: [
      { playerId: 'fa-wire', formerTeamId: w.userTeamId, waivedGameDay: 90, expiresGameDay: 93 },
    ],
  };
  const begun = withSeededRandom(SEED + 51, () => beginOffseason(edited).snapshot);
  assert.deepEqual(begun.waivers, [], 'waiver wire is empty in the offseason');
  for (const id of ['fa-stuck', 'fa-wire']) {
    const player = playerById(begun, id);
    assert.equal(player.onWaivers, false, `${id} is not on waivers`);
    assert.deepEqual(player.contract, NO_CONTRACT, `${id} becomes an unsigned free agent`);
  }
});

test('beginOffseason: peakOverall records the progression result', () => {
  const w = getFixture();
  const beforeById = new Map(w.season.players.map((p) => [p.id, p]));
  const begun = withSeededRandom(SEED + 53, () => beginOffseason(w.season).snapshot);
  let roseAbovePeak = 0;
  for (const p of begun.players) {
    if (p.peakOverall === undefined) continue;
    assert.ok(
      p.peakOverall >= p.ratings.overall,
      `${p.id}: peak ${p.peakOverall} >= overall ${p.ratings.overall}`
    );
    const before = beforeById.get(p.id);
    if (
      before &&
      p.ratings.overall > Math.max(before.peakOverall ?? before.ratings.overall, before.ratings.overall)
    ) {
      roseAbovePeak += 1;
    }
  }
  assert.ok(roseAbovePeak > 0, 'fixture has at least one player whose progression sets a new peak');
});
