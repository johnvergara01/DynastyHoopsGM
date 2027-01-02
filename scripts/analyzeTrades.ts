/**
 * Trade logic diagnostic: deterministic scenario checks for the valuation and
 * acceptance rules, plus seeded CPU-trade sweeps.
 *
 * Run: npx tsx scripts/analyzeTrades.ts
 */
import { generateCpuTradeOffer, runCpuRosterManagement, runCpuTrades } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import {
  buildTradeContext,
  draftPickTradeValueForTeam,
  evaluateDraftPickTradeValue,
  evaluateTradeAcceptance,
  executeTrade,
  getTeamDirection,
  playerTradeValue,
  playerTradeValueForTeam,
  TRADE_STAR_OVR,
} from '../src/engine/gmActions';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { isRegularSeasonComplete } from '../src/engine/offseason';
import { generateSeasonSchedule } from '../src/engine/schedule';
import {
  FutureDraftPick,
  InjuryHistoryEntry,
  LeagueSnapshot,
  Player,
  PlayerInjury,
  PlayerRatings,
  Position,
  Team,
} from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

let failures = 0;
function check(label: string, cond: boolean, detail = '') {
  if (!cond) failures += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

function zeroStats() {
  return {
    gamesPlayed: 0,
    minutes: 0,
    points: 0,
    rebounds: 0,
    assists: 0,
    steals: 0,
    blocks: 0,
    turnovers: 0,
    fgMade: 0,
    fgAttempted: 0,
    threePtMade: 0,
    threePtAttempted: 0,
    ftMade: 0,
    ftAttempted: 0,
  };
}

function makeRatings(ovr: number, pot: number, durability = 72): PlayerRatings {
  return {
    overall: ovr,
    potential: pot,
    finishing: ovr,
    closeRange: ovr,
    midRange: ovr,
    threePoint: ovr,
    freeThrow: ovr,
    passing: ovr,
    ballHandling: ovr,
    offensiveRebounding: ovr,
    offenseIQ: ovr,
    perimeterDefense: ovr,
    interiorDefense: ovr,
    steals: ovr,
    blocks: ovr,
    defensiveRebounding: ovr,
    defenseIQ: ovr,
    speed: ovr,
    strength: ovr,
    vertical: ovr,
    hustle: ovr,
    stamina: ovr,
    durability,
  };
}

function makePlayer(o: {
  id: string;
  teamId: string | null;
  pos: Position;
  ovr: number;
  age?: number;
  pot?: number;
  salaryM?: number;
  years?: number;
  option?: boolean;
  durability?: number;
  secPos?: Position | null;
  injury?: PlayerInjury | null;
  history?: InjuryHistoryEntry[];
}): Player {
  return {
    id: o.id,
    teamId: o.teamId,
    firstName: o.id,
    lastName: 'Tester',
    position: o.pos,
    secondaryPosition: o.secPos ?? null,
    age: o.age ?? 27,
    heightInches: 78,
    jerseyNumber: 1,
    fatigue: 0,
    rotationMinutes: 30,
    ratings: makeRatings(o.ovr, o.pot ?? o.ovr, o.durability ?? 72),
    contract: {
      annualSalary: (o.salaryM ?? 10) * 1_000_000,
      yearsRemaining: o.years ?? 2,
      playerOption: o.option ?? false,
    },
    seasonStats: zeroStats(),
    injury: o.injury ?? null,
    injuryHistory: o.history ?? [],
  };
}

function makeTeam(id: string, wins: number, losses: number): Team {
  return {
    id,
    ownerUserId: null,
    city: id,
    name: 'Club',
    abbreviation: id.slice(0, 3).toUpperCase(),
    conference: 'East',
    wins,
    losses,
    logo: {
      primaryColor: '#000000',
      secondaryColor: '#ffffff',
      shape: 'circle',
      monogram: id.slice(0, 2).toUpperCase(),
    },
    startingLineupIds: [],
  };
}

function makePick(
  id: string,
  seasonYear: number,
  round: 1 | 2,
  originalTeamId: string,
  ownerTeamId = originalTeamId
): FutureDraftPick {
  return { id, seasonYear, round, originalTeamId, ownerTeamId };
}

/** Synthetic league for deterministic scenario checks. */
function buildScenarioWorld() {
  const teams = [
    makeTeam('MIN', 20, 10), // contender
    makeTeam('ING', 14, 16), // bubble
    makeTeam('REB', 5, 25), // rebuilding
    makeTeam('BOT', 22, 8), // contender / title
  ];

  const players: Player[] = [
    // MIN: 90 OVR core center on a below-market deal + core rotation
    makePlayer({ id: 'stevens', teamId: 'MIN', pos: 'C', ovr: 90, age: 28, salaryM: 23.7, years: 3 }),
    makePlayer({ id: 'min2', teamId: 'MIN', pos: 'PG', ovr: 82, age: 28, salaryM: 30, years: 3 }),
    makePlayer({ id: 'min3', teamId: 'MIN', pos: 'SG', ovr: 80, age: 27, salaryM: 26, years: 3 }),
    makePlayer({ id: 'min4', teamId: 'MIN', pos: 'SF', ovr: 79, age: 29, salaryM: 22, years: 2 }),
    makePlayer({ id: 'min5', teamId: 'MIN', pos: 'PF', ovr: 78, age: 26, salaryM: 20, years: 3 }),
    makePlayer({ id: 'min6', teamId: 'MIN', pos: 'SG', ovr: 77, age: 30, salaryM: 15, years: 2 }),
    makePlayer({ id: 'min7', teamId: 'MIN', pos: 'C', ovr: 76, age: 25, salaryM: 8, years: 2 }),
    makePlayer({ id: 'min8', teamId: 'MIN', pos: 'PF', ovr: 74, age: 24, salaryM: 5, years: 2 }),
    makePlayer({ id: 'min9', teamId: 'MIN', pos: 'PG', ovr: 72, age: 23, salaryM: 3, years: 2 }),
    makePlayer({ id: 'min10', teamId: 'MIN', pos: 'SF', ovr: 70, age: 31, salaryM: 2.5, years: 1 }),
    makePlayer({ id: 'min11', teamId: 'MIN', pos: 'SG', ovr: 68, age: 20, salaryM: 2.1, years: 2 }),

    // ING (user team in the screenshot case)
    makePlayer({ id: 'kendrick', teamId: 'ING', pos: 'C', ovr: 76, age: 30, salaryM: 14.1, years: 1 }),
    makePlayer({ id: 'kovac', teamId: 'ING', pos: 'SF', ovr: 74, age: 27, salaryM: 10.1, years: 2 }),
    makePlayer({ id: 'ing3', teamId: 'ING', pos: 'PG', ovr: 82, age: 27, salaryM: 20, years: 3 }),
    makePlayer({ id: 'ing4', teamId: 'ING', pos: 'SG', ovr: 80, age: 26, salaryM: 16, years: 3 }),
    makePlayer({ id: 'ing5', teamId: 'ING', pos: 'PF', ovr: 78, age: 28, salaryM: 12, years: 2 }),
    makePlayer({ id: 'ing6', teamId: 'ING', pos: 'SG', ovr: 76, age: 25, salaryM: 8, years: 2 }),
    makePlayer({ id: 'ing7', teamId: 'ING', pos: 'PG', ovr: 72, age: 24, salaryM: 5, years: 2 }),
    makePlayer({ id: 'ing8', teamId: 'ING', pos: 'PF', ovr: 70, age: 23, salaryM: 3, years: 2 }),
    makePlayer({ id: 'ing9', teamId: 'ING', pos: 'C', ovr: 68, age: 21, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'ing10', teamId: 'ING', pos: 'SF', ovr: 66, age: 20, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'ing11', teamId: 'ING', pos: 'SG', ovr: 64, age: 32, salaryM: 2.1, years: 1 }),

    // REB: rebuilding, star wing (27) + vet PG + thin front court
    makePlayer({ id: 'rebstar', teamId: 'REB', pos: 'SF', ovr: 89, age: 27, salaryM: 30, years: 3 }),
    makePlayer({ id: 'rebvet', teamId: 'REB', pos: 'PG', ovr: 80, age: 31, salaryM: 20, years: 2 }),
    makePlayer({ id: 'reb3', teamId: 'REB', pos: 'SG', ovr: 72, age: 25, salaryM: 6, years: 2 }),
    makePlayer({ id: 'reb4', teamId: 'REB', pos: 'PF', ovr: 70, age: 24, salaryM: 4, years: 3 }),
    makePlayer({ id: 'reb5', teamId: 'REB', pos: 'C', ovr: 68, age: 23, salaryM: 3, years: 3 }),
    makePlayer({ id: 'reb6', teamId: 'REB', pos: 'SG', ovr: 65, age: 21, salaryM: 2.1, years: 3 }),
    makePlayer({ id: 'reb7', teamId: 'REB', pos: 'PG', ovr: 62, age: 20, salaryM: 2.1, years: 3 }),
    makePlayer({ id: 'reb8', teamId: 'REB', pos: 'C', ovr: 60, age: 19, salaryM: 2.1, years: 3 }),

    // BOT: title team; blue-chip young PF is 6th (not a starter)
    makePlayer({ id: 'bot1', teamId: 'BOT', pos: 'PG', ovr: 86, age: 28, salaryM: 10, years: 3 }),
    makePlayer({ id: 'bot2', teamId: 'BOT', pos: 'SG', ovr: 85, age: 27, salaryM: 9, years: 3 }),
    makePlayer({ id: 'bot3', teamId: 'BOT', pos: 'SF', ovr: 84, age: 28, salaryM: 8, years: 3 }),
    makePlayer({ id: 'bot4', teamId: 'BOT', pos: 'PF', ovr: 83, age: 29, salaryM: 7, years: 2 }),
    makePlayer({ id: 'bot5', teamId: 'BOT', pos: 'C', ovr: 82, age: 26, salaryM: 6, years: 3 }),
    makePlayer({ id: 'bluechip', teamId: 'BOT', pos: 'PF', ovr: 78, age: 22, pot: 88, salaryM: 9, years: 4 }),
    makePlayer({ id: 'bot7', teamId: 'BOT', pos: 'SF', ovr: 76, age: 25, salaryM: 4, years: 2 }),
    makePlayer({ id: 'bot8', teamId: 'BOT', pos: 'SG', ovr: 74, age: 24, salaryM: 3, years: 2 }),
    makePlayer({ id: 'bot9', teamId: 'BOT', pos: 'PG', ovr: 72, age: 23, salaryM: 2.5, years: 2 }),
    makePlayer({ id: 'bot10', teamId: 'BOT', pos: 'C', ovr: 70, age: 22, salaryM: 2.1, years: 2 }),
    makePlayer({ id: 'bot11', teamId: 'BOT', pos: 'PF', ovr: 68, age: 21, salaryM: 2.1, years: 2 }),
  ];

  // Set starting lineups (best five at each position, simple fill).
  for (const t of teams) {
    t.startingLineupIds = players
      .filter((p) => p.teamId === t.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall)
      .slice(0, 5)
      .map((p) => p.id);
  }

  // Every team owns its picks for 2027-2031 (both rounds), like a real league
  // snapshot — the Stepien rule needs each future year represented.
  const picks: FutureDraftPick[] = [];
  for (const t of teams) {
    for (let year = 2027; year <= 2031; year++) {
      picks.push(makePick(`${t.id.toLowerCase()}-${year}-1`, year, 1, t.id));
      picks.push(makePick(`${t.id.toLowerCase()}-${year}-2`, year, 2, t.id));
    }
  }

  return { teams, players, picks, seasonYear: 2026, salaryCap: 140_000_000 };
}

function scenarioChecks() {
  const world = buildScenarioWorld();
  const { teams, players, picks, seasonYear, salaryCap } = world;
  const ctx = buildTradeContext(teams, players, picks, seasonYear, salaryCap);
  const byId = (id: string) => players.find((p) => p.id === id)!;

  console.log('\n=== Scenario checks ===');

  // Team direction: MIN is a contender from roster strength + record; REB is rebuilding.
  const minDir = getTeamDirection('MIN', teams, players)!;
  const rebDir = getTeamDirection('REB', teams, players)!;
  check('MIN is a win-now team', minDir.winNowWeight >= 0.6, `${minDir.tier} ${minDir.blendedPct.toFixed(2)}`);
  check('REB is rebuilding', rebDir.winNowWeight <= 0.3, `${rebDir.tier} ${rebDir.blendedPct.toFixed(2)}`);
  check('MIN protects Stevens', minDir.untouchableIds.includes('stevens'));

  // Star curve calibration.
  check('90 OVR base value is in the star tier', playerTradeValue(byId('stevens')) >= 125 && playerTradeValue(byId('stevens')) <= 145, `${playerTradeValue(byId('stevens')).toFixed(1)}`);

  // --- Screenshot case: ING offers Kendrick + Kovac + 2027 1st for Stevens.
  const screenshot = evaluateTradeAcceptance(
    'MIN',
    ['kendrick', 'kovac'],
    ['ing-2027-1'],
    ['stevens'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('screenshot trade is declined by MIN', !screenshot.accepted, `get ${screenshot.incoming.toFixed(0)} / give ${screenshot.outgoing.toFixed(0)}; ${screenshot.reasons.join(' | ')}`);
  check('screenshot decline names core/star or value', screenshot.reasons.some((r) => /core piece|star|more value/.test(r)));

  const exec = executeTrade(
    'ING',
    'MIN',
    ['kendrick', 'kovac'],
    ['stevens'],
    players,
    teams,
    picks,
    ['ing-2027-1'],
    [],
    seasonYear,
    salaryCap
  );
  check('executeTrade rejects the screenshot trade', !exec.ok, exec.error ?? '');
  check('executeTrade error is a decline with a reason', !exec.ok && /declined: /.test(exec.error ?? ''));

  // --- Rebuilder sells star: a real star package is accepted; a lowball is not.
  const starPackage = evaluateTradeAcceptance(
    'REB',
    ['bluechip'],
    ['bot-2027-1', 'bot-2029-1', 'bot-2031-1'],
    ['rebstar'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('rebuilder accepts a 3-first + blue-chip package for a star', starPackage.accepted, `get ${starPackage.incoming.toFixed(0)} / give ${starPackage.outgoing.toFixed(0)}; ${starPackage.reasons.join(' | ')}`);

  const lowball = evaluateTradeAcceptance(
    'REB',
    ['min2'],
    ['ing-2027-1'],
    ['rebstar'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('rebuilder declines a 1-first + vet package for a star', !lowball.accepted, `get ${lowball.incoming.toFixed(0)} / give ${lowball.outgoing.toFixed(0)}; ${lowball.reasons.join(' | ')}`);

  // Star for a young role player + only one first must fail the best-player premium.
  const starPlusOneFirst = evaluateTradeAcceptance(
    'REB',
    ['bot8'],
    ['bot-2027-1'],
    ['rebstar'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('rebuilder declines a star for a young role player + only one first', !starPlusOneFirst.accepted, `get ${starPlusOneFirst.incoming.toFixed(0)} / give ${starPlusOneFirst.outgoing.toFixed(0)}; ${starPlusOneFirst.reasons.join(' | ')}`);

  // --- Win-now team will not move a core rotation player for picks only.
  const contenderForPicks = evaluateTradeAcceptance(
    'MIN',
    [],
    ['ing-2027-1', 'ing-2029-1'],
    ['min4'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('contender declines selling a rotation starter for picks only', !contenderForPicks.accepted, `get ${contenderForPicks.incoming.toFixed(0)} / give ${contenderForPicks.outgoing.toFixed(0)}; ${contenderForPicks.reasons.join(' | ')}`);
  check('contender decline names the win-now rule', contenderForPicks.reasons.some((r) => /trying to win now/.test(r)), contenderForPicks.reasons.join(' | '));

  // --- Rebuilder wants future assets: vet-for-vet swap with no pick/youth is declined.
  const vetSwap = evaluateTradeAcceptance(
    'REB',
    ['min6'],
    [],
    ['rebvet'],
    [],
    players,
    teams,
    picks,
    seasonYear,
    salaryCap
  );
  check('rebuilder declines a vet-for-vet swap with no picks/youth', !vetSwap.accepted, `get ${vetSwap.incoming.toFixed(0)} / give ${vetSwap.outgoing.toFixed(0)}; ${vetSwap.reasons.join(' | ')}`);

  // --- Contract, age and injury effects.
  const value = (p: Player, teamId: string) =>
    playerTradeValueForTeam(p, teamId, players, teams, salaryCap, ctx);
  const baseYoung = makePlayer({ id: 'cv1', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 16, years: 3 });
  const bargain = makePlayer({ id: 'cv2', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 8, years: 3 });
  const overpay1 = makePlayer({ id: 'cv3', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 34, years: 1 });
  const overpay3 = makePlayer({ id: 'cv4', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 34, years: 3 });
  const option3 = makePlayer({ id: 'cv5', teamId: 'MIN', pos: 'SG', ovr: 82, age: 27, salaryM: 16, years: 3, option: true });
  const oldStar = makePlayer({ id: 'cv6', teamId: 'MIN', pos: 'SG', ovr: 82, age: 34, salaryM: 16, years: 3 });
  const injured = makePlayer({
    id: 'cv7',
    teamId: 'MIN',
    pos: 'SG',
    ovr: 82,
    age: 27,
    salaryM: 16,
    years: 3,
    injury: { description: 'Torn ACL', daysRemaining: 200, seasonEnding: true },
  });
  const fragile = makePlayer({
    id: 'cv8',
    teamId: 'MIN',
    pos: 'SG',
    ovr: 82,
    age: 27,
    salaryM: 16,
    years: 3,
    history: [
      { description: 'Hamstring', daysOut: 30, seasonYear: 2024 },
      { description: 'Ankle', daysOut: 12, seasonYear: 2025 },
    ],
  });
  check('bargain contract adds value', value(bargain, 'MIN') > value(baseYoung, 'MIN'));
  check('multi-year overpay costs more than a one-year overpay', value(overpay3, 'MIN') < value(overpay1, 'MIN') && value(overpay1, 'MIN') < value(baseYoung, 'MIN'));
  check('player option lowers value', value(option3, 'MIN') < value(baseYoung, 'MIN'));
  check('age 34 is worth less than age 27 at the same OVR', value(oldStar, 'MIN') < value(baseYoung, 'MIN'));
  check('current major injury lowers value', value(injured, 'MIN') < value(baseYoung, 'MIN'));
  check('injury history lowers value', value(fragile, 'MIN') < value(baseYoung, 'MIN'));

  // --- Pick projection blends roster strength, so 0-0 teams do not all price picks at .500.
  const zeroTeams = [
    makeTeam('STR', 0, 0),
    makeTeam('WEA', 0, 0),
  ];
  const zPlayers: Player[] = [];
  for (let i = 0; i < 10; i++) {
    zPlayers.push(makePlayer({ id: `str${i}`, teamId: 'STR', pos: 'PG', ovr: 84 - i, salaryM: 8, years: 3 }));
    zPlayers.push(makePlayer({ id: `wea${i}`, teamId: 'WEA', pos: 'PG', ovr: 72 - i, salaryM: 8, years: 3 }));
  }
  const strongPick = evaluateDraftPickTradeValue(makePick('sp', 2027, 1, 'STR'), zeroTeams, 2026, zPlayers);
  const weakPick = evaluateDraftPickTradeValue(makePick('wp', 2027, 1, 'WEA'), zeroTeams, 2026, zPlayers);
  check('projected-weak team pick beats projected-strong team pick at 0-0', weakPick > strongPick + 3, `${weakPick.toFixed(1)} vs ${strongPick.toFixed(1)}`);
  check('rebuilding team values a pick more than a title team', draftPickTradeValueForTeam(makePick('x', 2027, 1, 'REB'), 'REB', players, teams, seasonYear, salaryCap, ctx) > draftPickTradeValueForTeam(makePick('x', 2027, 1, 'REB'), 'BOT', players, teams, seasonYear, salaryCap, ctx));

  // --- Roster sanity: executeTrade still allows a fair pick swap.
  const pickSwap = executeTrade(
    'MIN',
    'BOT',
    [],
    [],
    players,
    teams,
    picks,
    ['min-2027-1'],
    ['bot-2027-1'],
    seasonYear,
    salaryCap
  );
  check('pick-only swap is still allowed', pickSwap.ok, pickSwap.error ?? '');
}

function seededSweeps() {
  console.log('\n=== Seeded CPU trade / offer sweeps ===');
  const seeds = [20261218, 20261219, 20261220];
  let totalTrades = 0;
  let totalStarTrades = 0;
  let totalRoleTrades = 0;
  let totalDumps = 0;
  let totalOffers = 0;
  for (const seed of seeds) {
    withSeededRandom(seed, () => {
      const gen = generateBellCurveLeague(30, 14, 50);
      const ai = runCpuRosterManagement(
        gen.teams.map((t) => ({ ...t, ownerUserId: null })),
        gen.players,
        140_000_000,
        '__none__'
      );
      const picks = generateFutureDraftPicks(ai.teams, 2026, 5);
      const userTeamId = ai.teams[0].id;
      const out = runCpuTrades(ai.teams, ai.players, picks, userTeamId, 2026, 6, 140_000_000);
      totalTrades += out.trades.length;
      totalDumps += out.trades.filter((t) => t.includes(' absorbs ')).length;
      const moved = new Set(
        out.trades
          .map((t) => (t.match(/acquires? ([A-Z][a-z]+ [A-Z][a-z]+)/) ?? [])[1])
          .filter(Boolean)
      );
      const starsBefore = new Set(
        gen.players
          .filter((p) => p.ratings.overall >= TRADE_STAR_OVR)
          .map((p) => `${p.firstName} ${p.lastName}`)
      );
      let starMoves = 0;
      for (const name of moved) if (starsBefore.has(name)) starMoves += 1;
      const roleMoves = moved.size - starMoves;
      totalStarTrades += starMoves;
      totalRoleTrades += roleMoves;
      check(
        `seed ${seed}: at most one star deal per trade window`,
        starMoves <= 1,
        `${starMoves} star deals`
      );
      if (out.trades.length > 0) {
        console.log(`  seed ${seed}: ${out.trades.length} CPU trades (${starMoves} star deals)`);
        for (const line of out.trades.slice(0, 2)) console.log(`    ${line}`);
      } else {
        console.log(`  seed ${seed}: 0 CPU trades`);
      }
      let offers = 0;
      for (let i = 0; i < 60; i++) {
        const offer = generateCpuTradeOffer(ai.teams, ai.players, picks, userTeamId, 2026, i + 1, 140_000_000);
        if (offer) offers += 1;
      }
      totalOffers += offers;
      console.log(`  seed ${seed}: ${offers}/60 CPU offers generated`);
      // Every generated offer must be accepted by the CPU's own rule.
      let badOffer = 0;
      for (let i = 0; i < 60; i++) {
        const offer = generateCpuTradeOffer(ai.teams, ai.players, picks, userTeamId, 2026, i + 1, 140_000_000);
        if (!offer) continue;
        const offerPicks =
          offer.pickProtections || offer.pickSwaps
            ? picks.map((fp) => {
                if (offer.pickProtections?.[fp.id]) {
                  return { ...fp, protection: { ...offer.pickProtections[fp.id] } };
                }
                const swapHolder = offer.pickSwaps?.[fp.id];
                if (swapHolder) return { ...fp, swap: { holderTeamId: swapHolder } };
                return fp;
              })
            : picks;
        const acc = evaluateTradeAcceptance(
          offer.fromTeamId,
          offer.userPlayerIds,
          offer.userPickIds,
          offer.cpuPlayerIds,
          offer.cpuPickIds,
          ai.players,
          ai.teams,
          offerPicks,
          2026,
          140_000_000,
          undefined,
          offer.pickSwaps ?? {}
        );
        if (!acc.accepted) badOffer += 1;
      }
      check(`seed ${seed}: generated CPU offers pass the CPU acceptance rule`, badOffer === 0, `${badOffer} failed`);
    });
  }
  check('CPU trades still happen', totalTrades > 0, `${totalTrades} trades across ${seeds.length} leagues`);
  check('CPU star trades still happen', totalStarTrades > 0, `${totalStarTrades} star deals`);
  check(
    'CPU role-player deals outnumber star deals',
    totalRoleTrades > totalStarTrades,
    `${totalRoleTrades} role deals vs ${totalStarTrades} star deals`
  );
  check('CPU salary-dump trades still happen', totalDumps > 0, `${totalDumps} salary dumps`);
  check('CPU offers still happen', totalOffers > 0, `${totalOffers} offers across ${seeds.length} leagues`);
  console.log(
    `  totals: ${totalTrades} CPU trades (${totalStarTrades} star deals, ${totalDumps} salary dumps), ${totalOffers} offers`
  );
}

function seasonSweep() {
  console.log('\n=== Seeded seasons: user offers + news ===');
  // One season can miss a rare CPU trade type (seller add-ons); pool three
  // seeded seasons so the news-format checks cover all trade flavours.
  const seasonSeeds = [20261218, 20261219, 20261220];
  const seenNews = new Set<string>();
  const starNames = new Set<string>();
  let completedSeasons = 0;
  for (const seed of seasonSeeds) {
    withSeededRandom(seed, () => {
      const gen = generateBellCurveLeague(30, 14, 50);
      const ai = runCpuRosterManagement(
        gen.teams.map((t) => ({ ...t, ownerUserId: null })),
        gen.players,
        140_000_000,
        '__none__'
      );
      for (const p of gen.players) {
        if (p.ratings.overall >= TRADE_STAR_OVR) {
          starNames.add(`${p.firstName} ${p.lastName}`);
        }
      }
      const snapshot: LeagueSnapshot = {
        league: {
          id: 'trade-sweep',
          name: 'Trade Sweep',
          seasonYear: 2026,
          currentGameDay: 1,
          nextSimTimestamp: new Date().toISOString(),
          simIntervalHours: 24,
          salaryCap: 140_000_000,
        },
        teams: ai.teams,
        players: ai.players,
        schedule: generateSeasonSchedule(ai.teams, 82, 2026),
        futurePicks: generateFutureDraftPicks(ai.teams, 2026, 5),
        userTeamId: ai.teams[0].id,
        lastSyncedAt: new Date().toISOString(),
        history: [],
      };
      let snap = snapshot;
      let guard = 0;
      // The ticker only keeps the latest 100 items, so collect news day by day.
      while (!isRegularSeasonComplete(snap.schedule) && guard < 250) {
        snap = simulateLeagueDay(snap).snapshot;
        for (const n of snap.news ?? []) seenNews.add(n.text);
        guard += 1;
      }
      if (isRegularSeasonComplete(snap.schedule)) completedSeasons += 1;
    });
  }
  const allNews = [...seenNews];
  const tradeNews = allNews.filter((t) => /^TRADE:/.test(t));
  const offerNews = allNews.filter((t) => /^TRADE OFFER:/.test(t));
  const talkNews = allNews.filter((t) => /^TRADE TALKS:/.test(t));
  const dumpNews = tradeNews.filter((t) => t.includes(' absorbs '));
  const sellerAddNews = tradeNews.filter((t) => t.includes(' also send '));
  const swapNews = tradeNews.filter((t) => /^TRADE: .+ sends .+ to .+ for/.test(t));
  const starNews = tradeNews.filter((t) => {
    const acquired = t.match(/^TRADE: .+? acquires (.+?) from /);
    return acquired ? starNames.has(acquired[1]) : false;
  });
  check(
    'season completes',
    completedSeasons === seasonSeeds.length,
    `${completedSeasons}/${seasonSeeds.length} seasons`
  );
  check('CPU trades land in the news ticker', tradeNews.length > 0, `${tradeNews.length} trades, ${offerNews.length} offers`);
  check(
    'CPU star deals stay a minority of trades',
    starNews.length * 2 <= tradeNews.length,
    `${starNews.length} of ${tradeNews.length} trades`
  );
  check('CPU even swaps land in the news ticker', swapNews.length > 0, `${swapNews.length} swaps`);
  check('trade talks land in the news ticker', talkNews.length > 0, `${talkNews.length} items`);
  check('salary-dump trades land in the news ticker', dumpNews.length > 0, `${dumpNews.length} deals`);
  check('seller add-ons land in the news ticker', sellerAddNews.length > 0, `${sellerAddNews.length} deals`);
  for (const line of tradeNews.slice(0, 4)) console.log(`    ${line}`);
  // Every CPU trade line must name the players, both teams and the return:
  // acquires/absorbs (dump or chip deal), even swap, or a three-team leg list.
  const tradeLineOk = (t: string) =>
    /^TRADE: .+ (acquires|absorbs) .+ for .+/.test(t) ||
    /^TRADE: .+ sends .+ to .+ for .+/.test(t) ||
    /^TRADE: three-team deal — .+ sends .+ to .+; .+ sends .+ to .+/.test(t);
  check(
    'trade lines name both sides and the return',
    tradeNews.every(tradeLineOk),
    `${tradeNews.filter((t) => !tradeLineOk(t)).length} bad lines`
  );
}

function main() {
  scenarioChecks();
  seededSweeps();
  seasonSweep();
  console.log(failures === 0 ? '\nAll trade checks passed.' : `\n${failures} trade check(s) FAILED.`);
  if (failures > 0) process.exitCode = 1;
}

main();
