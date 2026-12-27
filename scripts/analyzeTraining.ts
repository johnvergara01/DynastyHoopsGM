/**
 * Training balance diagnostics (not a pass/fail check).
 *
 * 1. Training-only table: how each intensity develops players at different
 *    overall-to-potential gaps (17 blocks ≈ one regular season).
 * 2. Full regular-season sims with all 30 CPU teams on one intensity
 *    (Rest / Low / Medium / High): development, fatigue, injuries, scoring.
 * 3. Role-based plan: Low for the top 10 teams, Medium for the middle 10,
 *    High for the bottom 10 (by roster quality and by roster age), compared
 *    with all-Medium groups.
 * 4. Mixed league: every team uses Low, Medium or High with equal roster
 *    strength per plan. Wins and point differential are adjusted for start
 *    roster strength so the on-court cost of fatigue shows up.
 *
 * Usage: npx tsx scripts/analyzeTraining.ts [seeds=3]
 */
import { runCpuRosterManagement } from '../src/engine/cpuAI';
import { generateFutureDraftPicks } from '../src/engine/draft';
import { generateBellCurveLeague } from '../src/engine/generateLeague';
import { simulateLeagueDay } from '../src/engine/leagueDay';
import { generateSeasonSchedule, isRegularSeasonComplete } from '../src/engine/schedule';
import {
  applyTrainingProgress,
  TRAINING_FOCUS_RATINGS,
  TRAINING_INTENSITY_CONFIG,
} from '../src/engine/training';
import type {
  LeagueSnapshot,
  Player,
  PlayerRatings,
  Team,
  TrainingFocus,
  TrainingIntensity,
} from '../src/engine/types';
import { withSeededRandom } from './seededRandom';

const SEED_COUNT = Math.max(1, Number(process.argv[2] ?? 3));
const SEEDS = Array.from({ length: SEED_COUNT }, (_, i) => 20261224 + i);
const FOCUS_CYCLE: TrainingFocus[] = ['offense', 'defense', 'athleticism'];
const RATING_KEYS: (keyof PlayerRatings)[] = [
  'finishing', 'closeRange', 'midRange', 'threePoint', 'freeThrow',
  'passing', 'ballHandling', 'offensiveRebounding', 'offenseIQ',
  'perimeterDefense', 'interiorDefense', 'steals', 'blocks',
  'defensiveRebounding', 'defenseIQ', 'speed', 'strength', 'vertical',
  'hustle', 'stamina', 'durability',
];

function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}
function pct(part: number, total: number, digits = 1): string {
  return total > 0 ? `${fmt((part / total) * 100, digits)}%` : 'n/a';
}
function pad(s: string, width: number): string {
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}
function mean(values: number[]): number {
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

// ---------------------------------------------------------------------------
// Snapshot builder
// ---------------------------------------------------------------------------

function createSnapshot(): LeagueSnapshot {
  const gen = generateBellCurveLeague(30, 14, 50);
  const ai = runCpuRosterManagement(
    gen.teams.map((t) => ({ ...t, ownerUserId: null })),
    gen.players,
    140_000_000,
    '__none__'
  );
  return {
    league: {
      id: 'training-analysis',
      name: 'Training Analysis',
      seasonYear: 2026,
      currentGameDay: 1,
      nextSimTimestamp: new Date(0).toISOString(),
      simIntervalHours: 24,
      salaryCap: 140_000_000,
    },
    teams: ai.teams.map((t) => ({ ...t, ownerUserId: null })),
    players: ai.players,
    schedule: generateSeasonSchedule(ai.teams, 82, 2026),
    futurePicks: generateFutureDraftPicks(ai.teams, 2026, 3),
    userTeamId: '__none__',
    lastSyncedAt: new Date(0).toISOString(),
    history: [],
  };
}

// ---------------------------------------------------------------------------
// Section 1: training-only archetype table
// ---------------------------------------------------------------------------

function uniformRatings(ovr: number, pot: number): PlayerRatings {
  const r = {
    overall: ovr,
    potential: pot,
    finishing: ovr, closeRange: ovr, midRange: ovr, threePoint: ovr, freeThrow: ovr,
    passing: ovr, ballHandling: ovr, offensiveRebounding: ovr, offenseIQ: ovr,
    perimeterDefense: ovr, interiorDefense: ovr, steals: ovr, blocks: ovr,
    defensiveRebounding: ovr, defenseIQ: ovr, speed: ovr, strength: ovr,
    vertical: ovr, hustle: ovr, stamina: ovr, durability: 72,
  } satisfies PlayerRatings;
  return r;
}

function runArchetype(ovr: number, gap: number, intensity: TrainingIntensity, blocks: number) {
  const template = createSnapshot();
  const team: Team = {
    ...template.teams[0],
    id: 'ARCH',
    trainingFocus: 'offense',
    trainingIntensity: intensity,
  };
  const player: Player = {
    ...template.players[0],
    id: 'arch-1',
    teamId: 'ARCH',
    age: 24,
    fatigue: 0,
    injury: null,
    rotationMinutes: 30,
    ratings: uniformRatings(ovr, ovr + gap),
  };
  const snap: LeagueSnapshot = {
    ...template,
    teams: [team],
    players: [player],
    schedule: [],
    futurePicks: [],
    userTeamId: 'ARCH',
  };
  let cur = snap;
  let subPoints = 0;
  let fatigueAdded = 0;
  let gainBlocks = 0;
  for (let b = 1; b <= blocks; b++) {
    const before = cur.players[0];
    const next = applyTrainingProgress({
      ...cur,
      league: { ...cur.league, currentGameDay: b * 10 },
    });
    const after = next.players[0];
    let gained = 0;
    for (const key of RATING_KEYS) gained += after.ratings[key] - before.ratings[key];
    if (gained > 0) gainBlocks++;
    subPoints += gained;
    fatigueAdded += after.fatigue - before.fatigue;
    // Reset fatigue so the 100 cap does not hide the training cost.
    cur = { ...next, players: [{ ...after, fatigue: 0 }] };
  }
  return {
    subPoints,
    overallDelta: cur.players[0].ratings.overall - ovr,
    gainBlocks,
    fatiguePerBlock: fatigueAdded / blocks,
  };
}

function sectionArchetypes() {
  console.log('\n=== 1. TRAINING ONLY (one season = 17 blocks, focus = Offense, OVR 70) ===');
  const blocks = 17;
  console.log('Age does not change training results (only overall < potential matters).');
  console.log('Gap = potential - overall. Chance falls from 100% (gap >= 12) to 20% (gap 1); gain cap = ceil(gap / 2).');
  console.log('Every block adds the full fatigue cost to every rostered player, even at gap 0.');
  for (const intensity of ['low', 'medium', 'high'] as const) {
    const cfg = TRAINING_INTENSITY_CONFIG[intensity];
    console.log(
      `\n${intensity.toUpperCase()} — chance ${cfg.chancePercent}% (before gap scaling), max +${cfg.maxGain}/block, fatigue +${cfg.fatigueCost} to every player`
    );
    console.log('  Gap  | Blocks gained | Sub-rating pts | Overall gain | Fatigue/block (before rest)');
    for (const gap of [0, 1, 2, 6, 12, 20]) {
      const r = runArchetype(70, gap, intensity, blocks);
      console.log(
        `  ${pad(String(gap), 4)} | ${pad(`${r.gainBlocks} / ${blocks}`, 13)} | ${pad(String(r.subPoints), 14)} | ${pad(fmt(r.overallDelta, 2), 12)} | +${fmt(r.fatiguePerBlock, 1)}`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Full-season league runs
// ---------------------------------------------------------------------------

type Strategy = 'rest' | 'low' | 'medium' | 'high' | 'role' | 'roleAge' | 'mixed';
type Plan = 'rest' | 'low' | 'medium' | 'high';
type Group = 'top' | 'mid' | 'bottom';

interface TeamAcc {
  wins: number;
  fatigueSum: number;
  playerDays: number;
  coreSamples: number;
  coreOver40: number;
  coreOver60: number;
  benchSamples: number;
  benchOver40: number;
  riskSum: number;
  riskPlayerGames: number;
}

interface TeamGainAcc {
  subPoints: number;
  overallGain: number;
  players: number;
  eligible: number;
}

interface BucketAcc {
  players: number;
  subPoints: number;
  overallGain: number;
}

interface RunResult {
  label: string;
  seed: number;
  blocks: number;
  games: number;
  points: number;
  fgm: number;
  fga: number;
  totalSubPoints: number;
  totalOverallGain: number;
  players: number;
  eligible: number;
  gainedPlayers: number;
  reachedPotential: number;
  buckets: Map<string, BucketAcc>;
  teams: Map<string, TeamAcc>;
  teamGains: Map<string, TeamGainAcc>;
  teamPointDiff: Map<string, number>;
  teamGroup: Map<string, Group>;
  teamPlan: Map<string, Plan>;
  teamInfo: Map<string, { startAgeAvg: number; startOvrAvg: number; starterCount: number }>;
  injuries: number;
  injuryDays: number;
  seasonEnding: number;
  injuriesByTeam: Map<string, number>;
  injuryDaysByTeam: Map<string, number>;
  riskMultSum: number;
  riskPlayerGames: number;
}

function gapBucket(gap: number): string {
  if (gap <= 0) return '0';
  if (gap <= 4) return '1-4';
  if (gap <= 9) return '5-9';
  if (gap <= 19) return '10-19';
  return '20+';
}

function rankTeamsByTop8(snap: LeagueSnapshot): string[] {
  const totals = new Map<string, number>();
  for (const t of snap.teams) {
    const roster = snap.players
      .filter((p) => p.teamId === t.id)
      .sort((a, b) => b.ratings.overall - a.ratings.overall)
      .slice(0, 8);
    totals.set(t.id, roster.reduce((s, p) => s + p.ratings.overall, 0));
  }
  return [...snap.teams]
    .sort((a, b) => (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0))
    .map((t) => t.id);
}

interface RunSetup {
  strategy: Strategy;
  seed: number;
}

function runLeague(setup: RunSetup, label: string): RunResult {
  return withSeededRandom(setup.seed, () => {
    let snap = createSnapshot();
    const teamGroup = new Map<string, Group>();
    const teamPlan = new Map<string, Plan>();
    const mixedPlan = new Map<string, 'low' | 'medium' | 'high'>();

    if (setup.strategy === 'role') {
      const ranked = rankTeamsByTop8(snap);
      ranked.forEach((id, i) => {
        const group: Group = i < 10 ? 'top' : i < 20 ? 'mid' : 'bottom';
        teamGroup.set(id, group);
        teamPlan.set(id, group === 'top' ? 'low' : group === 'bottom' ? 'high' : 'medium');
      });
    } else if (setup.strategy === 'roleAge') {
      const ageByTeam = new Map<string, number>();
      for (const t of snap.teams) {
        const rotation = snap.players.filter((p) => p.teamId === t.id && p.rotationMinutes >= 10);
        const pool = rotation.length > 0 ? rotation : snap.players.filter((p) => p.teamId === t.id);
        ageByTeam.set(t.id, pool.reduce((s, p) => s + p.age, 0) / Math.max(1, pool.length));
      }
      [...snap.teams]
        .sort((a, b) => (ageByTeam.get(b.id) ?? 0) - (ageByTeam.get(a.id) ?? 0))
        .forEach((t, i) => {
          const group: Group = i < 10 ? 'top' : i < 20 ? 'mid' : 'bottom';
          teamGroup.set(t.id, group);
          teamPlan.set(t.id, group === 'top' ? 'low' : group === 'bottom' ? 'high' : 'medium');
        });
    } else if (setup.strategy === 'mixed') {
      // Snake assignment across strength ranks: each plan gets the same
      // average roster strength (ranks 0/5, 1/4 and 2/3, then 6/11, ...).
      const ranked = rankTeamsByTop8(snap);
      const cycle: ('low' | 'medium' | 'high')[] = ['low', 'medium', 'high'];
      ranked.forEach((id, i) => {
        const triple = Math.floor(i / 3);
        const pos = i % 3;
        const plan = cycle[triple % 2 === 0 ? pos : 2 - pos];
        mixedPlan.set(id, plan);
        teamPlan.set(id, plan);
      });
    } else if (setup.strategy === 'rest') {
      for (const t of snap.teams) teamPlan.set(t.id, 'rest');
    } else {
      for (const t of snap.teams) teamPlan.set(t.id, setup.strategy);
    }

    snap = {
      ...snap,
      teams: snap.teams.map((t, i) => {
        const focus = FOCUS_CYCLE[i % FOCUS_CYCLE.length];
        if (setup.strategy === 'rest') {
          return { ...t, trainingFocus: focus, trainingIntensity: 'rest' as const };
        }
        if (setup.strategy === 'role' || setup.strategy === 'roleAge') {
          const plan = teamPlan.get(t.id) ?? 'medium';
          return { ...t, trainingFocus: focus, trainingIntensity: plan as TrainingIntensity };
        }
        if (setup.strategy === 'mixed') {
          return { ...t, trainingFocus: focus, trainingIntensity: mixedPlan.get(t.id) ?? 'medium' };
        }
        return { ...t, trainingFocus: focus, trainingIntensity: setup.strategy };
      }),
    };

    const start = new Map(
      snap.players.map((p) => [
        p.id,
        { ratings: p.ratings, age: p.age, teamId: p.teamId },
      ])
    );

    const teamInfo = new Map<string, { startAgeAvg: number; startOvrAvg: number; starterCount: number }>();
    const teamGains = new Map<string, TeamGainAcc>();
    const teams = new Map<string, TeamAcc>();
    const teamPointDiff = new Map<string, number>();
    const injuriesByTeam = new Map<string, number>();
    const injuryDaysByTeam = new Map<string, number>();
    for (const t of snap.teams) {
      const rotation = snap.players.filter((p) => p.teamId === t.id && p.rotationMinutes >= 10);
      const pool = rotation.length > 0 ? rotation : snap.players.filter((p) => p.teamId === t.id);
      teamInfo.set(t.id, {
        startAgeAvg: pool.reduce((s, p) => s + p.age, 0) / Math.max(1, pool.length),
        startOvrAvg: pool.reduce((s, p) => s + p.ratings.overall, 0) / Math.max(1, pool.length),
        starterCount: pool.length,
      });
      teamGains.set(t.id, { subPoints: 0, overallGain: 0, players: 0, eligible: 0 });
      teams.set(t.id, {
        wins: 0,
        fatigueSum: 0,
        playerDays: 0,
        coreSamples: 0,
        coreOver40: 0,
        coreOver60: 0,
        benchSamples: 0,
        benchOver40: 0,
        riskSum: 0,
        riskPlayerGames: 0,
      });
      teamPointDiff.set(t.id, 0);
      injuriesByTeam.set(t.id, 0);
      injuryDaysByTeam.set(t.id, 0);
    }

    let blocks = 0;
    let games = 0;
    let points = 0;
    let fgm = 0;
    let fga = 0;
    let injuries = 0;
    let injuryDays = 0;
    let seasonEnding = 0;
    let riskMultSum = 0;
    let riskPlayerGames = 0;
    let guard = 0;

    while (!isRegularSeasonComplete(snap.schedule) && guard < 300) {
      // Pregame fatigue sample (what players carry into the day's game).
      for (const p of snap.players) {
        if (!p.teamId) continue;
        const acc = teams.get(p.teamId);
        if (!acc) continue;
        const f = p.fatigue ?? 0;
        acc.fatigueSum += f;
        acc.playerDays++;
        if (p.rotationMinutes >= 20) {
          acc.coreSamples++;
          if (f > 40) acc.coreOver40++;
          if (f > 60) acc.coreOver60++;
        } else if (p.rotationMinutes < 10) {
          acc.benchSamples++;
          if (f > 40) acc.benchOver40++;
        }
      }

      const pregameFatigue = new Map<string, number>();
      for (const p of snap.players) {
        if (p.teamId) pregameFatigue.set(p.id, p.fatigue ?? 0);
      }
      const day = snap.league.currentGameDay;
      // Keep the forced training plans: simulateLeagueDay normally replaces
      // CPU plans with AUTO suggestions every 10th day, which would make every
      // intensity strategy identical.
      const dayRes = simulateLeagueDay(snap, true, { keepTrainingPlans: true });
      if (!dayRes.simulated) break;
      snap = dayRes.snapshot;
      if (day % 10 === 0 && setup.strategy !== 'rest') blocks++;

      const teamIdByPlayer = new Map(snap.players.map((p) => [p.id, p.teamId]));
      for (const res of Object.values(dayRes.results)) {
        games++;
        points += res.homeScore + res.awayScore;
        const homeDiff = res.homeScore - res.awayScore;
        teamPointDiff.set(res.homeTeamId, (teamPointDiff.get(res.homeTeamId) ?? 0) + homeDiff);
        teamPointDiff.set(res.awayTeamId, (teamPointDiff.get(res.awayTeamId) ?? 0) - homeDiff);
        for (const bs of Object.values(res.boxScores)) {
          fgm += bs.fgMade;
          fga += bs.fgAttempted;
          if (bs.minutes > 0) {
            const endF = Math.max(pregameFatigue.get(bs.playerId) ?? 0, bs.fatigueEnd);
            const frac = Math.max(0, Math.min(1, (endF - 40) / 60));
            const mult = 1 + frac * 0.4;
            riskMultSum += mult;
            riskPlayerGames++;
            const teamAcc = teams.get(bs.teamId);
            if (teamAcc) {
              teamAcc.riskSum += mult;
              teamAcc.riskPlayerGames++;
            }
          }
        }
        for (const inj of res.injuries ?? []) {
          injuries++;
          injuryDays += inj.daysRemaining;
          if (inj.seasonEnding) seasonEnding++;
          const teamId = teamIdByPlayer.get(inj.playerId);
          if (teamId) {
            injuriesByTeam.set(teamId, (injuriesByTeam.get(teamId) ?? 0) + 1);
            injuryDaysByTeam.set(teamId, (injuryDaysByTeam.get(teamId) ?? 0) + inj.daysRemaining);
          }
        }
      }
      guard++;
    }

    for (const t of snap.teams) {
      const acc = teams.get(t.id);
      if (acc) acc.wins = t.wins;
    }

    let totalSubPoints = 0;
    let totalOverallGain = 0;
    let players = 0;
    let eligible = 0;
    let gainedPlayers = 0;
    let reachedPotential = 0;
    const buckets = new Map<string, BucketAcc>();

    for (const p of snap.players) {
      const st = start.get(p.id);
      // Free agents do not train; measure development only for players who
      // started the season on a roster.
      if (!st || !st.teamId) continue;
      let sub = 0;
      for (const key of RATING_KEYS) sub += p.ratings[key] - st.ratings[key];
      const ovrGain = p.ratings.overall - st.ratings.overall;
      const gap = Math.max(0, st.ratings.potential - st.ratings.overall);
      players++;
      totalSubPoints += sub;
      totalOverallGain += ovrGain;
      if (gap > 0) eligible++;
      if (sub > 0) gainedPlayers++;
      if (gap > 0 && p.ratings.overall >= p.ratings.potential) reachedPotential++;

      const bucket = buckets.get(gapBucket(gap)) ?? { players: 0, subPoints: 0, overallGain: 0 };
      bucket.players++;
      bucket.subPoints += sub;
      bucket.overallGain += ovrGain;
      buckets.set(gapBucket(gap), bucket);

      const tg = teamGains.get(st.teamId);
      if (tg) {
        tg.subPoints += sub;
        tg.overallGain += ovrGain;
        tg.players++;
        if (gap > 0) tg.eligible++;
      }
    }

    return {
      label,
      seed: setup.seed,
      blocks,
      games,
      points,
      fgm,
      fga,
      totalSubPoints,
      totalOverallGain,
      players,
      eligible,
      gainedPlayers,
      reachedPotential,
      buckets,
      teams,
      teamGains,
      teamPointDiff,
      teamGroup,
      teamPlan,
      teamInfo,
      injuries,
      injuryDays,
      seasonEnding,
      injuriesByTeam,
      injuryDaysByTeam,
      riskMultSum,
      riskPlayerGames,
    };
  });
}

function aggregate(results: RunResult[]) {
  const n = Math.max(1, results.length);
  const sum = (fn: (r: RunResult) => number) => results.reduce((s, r) => s + fn(r), 0) / n;
  const acc = (kind: keyof TeamAcc) => {
    let total = 0;
    for (const r of results) for (const t of r.teams.values()) total += t[kind];
    return total;
  };
  const games = sum((r) => r.games);
  return {
    runs: n,
    blocks: sum((r) => r.blocks),
    subPointsPerTeam: sum((r) => r.totalSubPoints) / 30,
    eligibleOvrGain: sum((r) => r.totalOverallGain) / Math.max(1, sum((r) => r.eligible)),
    gainedShare: sum((r) => r.gainedPlayers) / Math.max(1, sum((r) => r.eligible)),
    reachedPotShare: sum((r) => r.reachedPotential) / Math.max(1, sum((r) => r.eligible)),
    avgFatigue: acc('fatigueSum') / Math.max(1, acc('playerDays')),
    coreOver40: acc('coreOver40') / Math.max(1, acc('coreSamples')),
    coreOver60: acc('coreOver60') / Math.max(1, acc('coreSamples')),
    benchOver40: acc('benchOver40') / Math.max(1, acc('benchSamples')),
    riskMult: acc('riskSum') / Math.max(1, acc('riskPlayerGames')),
    injuriesPerTeam: sum((r) => r.injuries) / 30,
    injuryDaysPerTeam: sum((r) => r.injuryDays) / 30,
    ppg: sum((r) => r.points) / Math.max(1, games * 2),
    fgPct: sum((r) => r.fgm) / Math.max(1, sum((r) => r.fga)),
    bucketSub: (bucket: string) => {
      let pts = 0;
      let pl = 0;
      for (const r of results) {
        const b = r.buckets.get(bucket);
        if (b) {
          pts += b.subPoints;
          pl += b.players;
        }
      }
      return pl > 0 ? pts / pl : 0;
    },
    bucketShare: (bucket: string) => {
      let cnt = 0;
      let total = 0;
      for (const r of results) {
        const b = r.buckets.get(bucket);
        if (b) cnt += b.players;
        for (const x of r.buckets.values()) total += x.players;
      }
      return total > 0 ? cnt / total : 0;
    },
  };
}

function sectionAllIntensities(mainRuns: Map<string, RunResult[]>) {
  console.log(`\n=== 2. FULL REGULAR SEASON — ALL 30 TEAMS ON ONE INTENSITY (${SEEDS.length} seeds) ===`);
  console.log('Fatigue is sampled before each day. Core = rotation >= 20 min; bench = rotation < 10 min.');
  console.log('RiskMult = average multiplier on the injury roll from fatigue. Reach pot = share of eligible players who hit potential in-season.');
  console.log('Avg blocks per season: ' + fmt(aggregate(mainRuns.get('low') ?? []).blocks, 1));
  const header =
    pad('Strategy', 9) +
    pad('SubPts/team', 12) +
    pad('OvrGain/elig', 13) +
    pad('%elig gained', 14) +
    pad('Reach pot', 10) +
    pad('PreFat', 7) +
    pad('Core>40', 8) +
    pad('Core>60', 8) +
    pad('Bench>40', 9) +
    pad('Inj/team', 9) +
    pad('InjDays', 8) +
    pad('RiskMult', 9) +
    pad('PPG', 6) +
    'FG%';
  console.log(header);
  for (const strategy of ['rest', 'low', 'medium', 'high'] as const) {
    const a = aggregate(mainRuns.get(strategy) ?? []);
    console.log(
      pad(strategy, 9) +
        pad(fmt(a.subPointsPerTeam), 12) +
        pad(fmt(a.eligibleOvrGain, 2), 13) +
        pad(pct(a.gainedShare, 1, 0), 14) +
        pad(pct(a.reachedPotShare, 1, 0), 10) +
        pad(fmt(a.avgFatigue), 7) +
        pad(pct(a.coreOver40, 1), 8) +
        pad(pct(a.coreOver60, 1), 8) +
        pad(pct(a.benchOver40, 1), 9) +
        pad(fmt(a.injuriesPerTeam, 1), 9) +
        pad(fmt(a.injuryDaysPerTeam, 0), 8) +
        pad(fmt(a.riskMult, 3), 9) +
        pad(fmt(a.ppg), 6) +
        fmt(a.fgPct * 100, 1) + '%'
    );
  }
  const roster = aggregate(mainRuns.get('rest') ?? []);
  console.log(
    'Rostered players by starting gap: ' +
      ['0', '1-4', '5-9', '10-19', '20+']
        .map((b) => `${b} ${pct(roster.bucketShare(b), 1, 1)}`)
        .join(', ')
  );
  console.log('\nSub-rating points per player by starting gap (potential - overall):');
  console.log(pad('Strategy', 9) + pad('gap 1-4', 10) + pad('gap 5-9', 10) + pad('gap 10-19', 10) + 'gap 20+');
  for (const strategy of ['rest', 'low', 'medium', 'high'] as const) {
    const a = aggregate(mainRuns.get(strategy) ?? []);
    console.log(
      pad(strategy, 9) +
        pad(fmt(a.bucketSub('1-4'), 2), 10) +
        pad(fmt(a.bucketSub('5-9'), 2), 10) +
        pad(fmt(a.bucketSub('10-19'), 2), 10) +
        fmt(a.bucketSub('20+'), 2)
    );
  }
}

function groupAggregate(results: RunResult[], group: Group) {
  let wins = 0;
  let sub = 0;
  let ovr = 0;
  let pl = 0;
  let elig = 0;
  let inj = 0;
  let injDays = 0;
  let age = 0;
  let ageN = 0;
  let startOvr = 0;
  let startOvrN = 0;
  let coreSamples = 0;
  let coreOver40 = 0;
  let teamCount = 0;

  for (const r of results) {
    for (const t of r.teams.keys()) {
      if ((r.teamGroup.get(t) ?? 'mid') !== group) continue;
      teamCount++;
      wins += r.teams.get(t)?.wins ?? 0;
      inj += r.injuriesByTeam.get(t) ?? 0;
      injDays += r.injuryDaysByTeam.get(t) ?? 0;
      const acc = r.teams.get(t);
      if (acc) {
        coreSamples += acc.coreSamples;
        coreOver40 += acc.coreOver40;
      }
      const info = r.teamInfo.get(t);
      if (info) {
        age += info.startAgeAvg * info.starterCount;
        ageN += info.starterCount;
        startOvr += info.startOvrAvg * info.starterCount;
        startOvrN += info.starterCount;
      }
    }
    // Player gains are credited to the player's start-of-season team group.
    for (const [id, tg] of r.teamGains) {
      if ((r.teamGroup.get(id) ?? 'mid') !== group) continue;
      sub += tg.subPoints;
      ovr += tg.overallGain;
      pl += tg.players;
      elig += tg.eligible;
    }
  }
  const teamSeasons = 10 * results.length;
  return {
    wins: wins / Math.max(1, teamSeasons),
    subPerPlayer: pl > 0 ? sub / pl : 0,
    ovrPerEligible: elig > 0 ? ovr / elig : 0,
    injPerTeam: inj / Math.max(1, teamSeasons),
    injDaysPerTeam: injDays / Math.max(1, teamSeasons),
    age: ageN > 0 ? age / ageN : 0,
    startOvr: startOvrN > 0 ? startOvr / startOvrN : 0,
    coreOver40: coreSamples > 0 ? coreOver40 / coreSamples : 0,
    teamCount,
  };
}

function printRoleTable(
  title: string,
  labels: [string, string, string],
  roleRuns: RunResult[],
  allMediumRuns: RunResult[]
) {
  console.log(`\n-- ${title} --`);
  console.log(
    pad('Group', 18) +
      pad('Age', 6) +
      pad('Ovr', 6) +
      pad('Wins role', 10) +
      pad('allMed', 8) +
      pad('Dev/pl role', 13) +
      pad('allMed', 8) +
      pad('OvrGain role', 13) +
      pad('allMed', 8) +
      pad('Inj/team role', 15) +
      pad('allMed', 8) +
      pad('Core>40 role', 14) +
      'allMed'
  );
  const groups = ['top', 'mid', 'bottom'] as const;
  groups.forEach((group, i) => {
    const a = groupAggregate(roleRuns, group);
    const b = groupAggregate(allMediumRuns, group);
    console.log(
      pad(labels[i], 18) +
        pad(fmt(a.age), 6) +
        pad(fmt(a.startOvr), 6) +
        pad(fmt(a.wins), 10) +
        pad(fmt(b.wins), 8) +
        pad(fmt(a.subPerPlayer, 2), 13) +
        pad(fmt(b.subPerPlayer, 2), 8) +
        pad(fmt(a.ovrPerEligible, 2), 13) +
        pad(fmt(b.ovrPerEligible, 2), 8) +
        pad(fmt(a.injPerTeam, 1), 15) +
        pad(fmt(b.injPerTeam, 1), 8) +
        pad(pct(a.coreOver40, 1), 14) +
        pct(b.coreOver40, 1)
    );
  });
}

function sectionRolePlan(
  qualityRuns: RunResult[],
  qualityMediumRuns: RunResult[],
  ageRuns: RunResult[],
  ageMediumRuns: RunResult[]
) {
  console.log(`\n=== 3. ROLE-BASED PLAN (${SEEDS.length} seeds) — compared with all-Medium ===`);
  console.log('Compare: role plan vs all-Medium (same seeds and same team groups). Dev = sub-rating points per rostered player.');
  printRoleTable(
    'By roster quality at season start: Low = top 10 (top 8 OVR), Medium = middle 10, High = bottom 10',
    ['top (Low)', 'mid (Medium)', 'bottom (High)'],
    qualityRuns,
    qualityMediumRuns
  );
  printRoleTable(
    'By roster age at season start: Low = oldest 10, Medium = middle 10, High = youngest 10',
    ['oldest (Low)', 'mid (Medium)', 'youngest (High)'],
    ageRuns,
    ageMediumRuns
  );
}

// ---------------------------------------------------------------------------
// Section 4: mixed league — on-court impact of each plan
// ---------------------------------------------------------------------------

function residualByPlan(
  runs: RunResult[],
  metric: (r: RunResult, teamId: string) => number
): Record<'low' | 'medium' | 'high', number[]> {
  const out: Record<'low' | 'medium' | 'high', number[]> = { low: [], medium: [], high: [] };
  for (const r of runs) {
    const xs: number[] = [];
    const ys: number[] = [];
    const ids: string[] = [];
    for (const t of r.teams.keys()) {
      const info = r.teamInfo.get(t);
      if (!info) continue;
      xs.push(info.startOvrAvg);
      ys.push(metric(r, t));
      ids.push(t);
    }
    if (xs.length < 3) continue;
    const mx = mean(xs);
    const my = mean(ys);
    let cov = 0;
    let vx = 0;
    for (let i = 0; i < xs.length; i++) {
      cov += (xs[i] - mx) * (ys[i] - my);
      vx += (xs[i] - mx) * (xs[i] - mx);
    }
    const slope = vx > 0 ? cov / vx : 0;
    for (let i = 0; i < xs.length; i++) {
      const plan = r.teamPlan.get(ids[i]);
      if (plan !== 'low' && plan !== 'medium' && plan !== 'high') continue;
      out[plan].push(ys[i] - (my + slope * (xs[i] - mx)));
    }
  }
  return out;
}

function sectionMixedLeague(runs: RunResult[]) {
  console.log(`\n=== 4. MIXED LEAGUE — Low/Medium/High teams in the same league, equal roster strength (${SEEDS.length} seeds) ===`);
  console.log('AdjWins / AdjPtsDiff = residual after controlling for start roster strength; 0 = expected for that roster.');
  const winRes = residualByPlan(runs, (r, t) => r.teams.get(t)?.wins ?? 0);
  const pdRes = residualByPlan(runs, (r, t) => r.teamPointDiff.get(t) ?? 0);
  console.log(
    pad('Plan', 8) +
      pad('Teams', 6) +
      pad('RawWins', 8) +
      pad('AdjWins', 8) +
      pad('RawPtsDiff', 11) +
      pad('AdjPtsDiff', 11) +
      pad('Dev/pl', 8) +
      pad('OvrGain/elig', 13) +
      pad('PreFat', 7) +
      pad('Core>40', 8) +
      pad('RiskMult', 9) +
      pad('Inj/team', 9) +
      'InjDays'
  );
  for (const plan of ['low', 'medium', 'high'] as const) {
    let teamCount = 0;
    let rawWins = 0;
    let rawPtsDiff = 0;
    let winAdj = 0;
    let pdAdj = 0;
    let sub = 0;
    let ovr = 0;
    let pl = 0;
    let elig = 0;
    let fatigueSum = 0;
    let playerDays = 0;
    let coreSamples = 0;
    let coreOver40 = 0;
    let riskSum = 0;
    let riskGames = 0;
    let inj = 0;
    let injDays = 0;
    for (const r of runs) {
      for (const [id, acc] of r.teams) {
        if (r.teamPlan.get(id) !== plan) continue;
        teamCount++;
        rawWins += acc.wins;
        rawPtsDiff += r.teamPointDiff.get(id) ?? 0;
        fatigueSum += acc.fatigueSum;
        playerDays += acc.playerDays;
        coreSamples += acc.coreSamples;
        coreOver40 += acc.coreOver40;
        riskSum += acc.riskSum;
        riskGames += acc.riskPlayerGames;
        inj += r.injuriesByTeam.get(id) ?? 0;
        injDays += r.injuryDaysByTeam.get(id) ?? 0;
      }
      for (const [id, tg] of r.teamGains) {
        if (r.teamPlan.get(id) !== plan) continue;
        sub += tg.subPoints;
        ovr += tg.overallGain;
        pl += tg.players;
        elig += tg.eligible;
      }
    }
    winAdj = mean(winRes[plan]);
    pdAdj = mean(pdRes[plan]);
    console.log(
      pad(plan, 8) +
        pad(String(teamCount), 6) +
        pad(fmt(rawWins / Math.max(1, teamCount)), 8) +
        pad(fmt(winAdj, 2), 8) +
        pad(fmt(rawPtsDiff / Math.max(1, teamCount), 1), 11) +
        pad(fmt(pdAdj, 1), 11) +
        pad(fmt(pl > 0 ? sub / pl : 0, 2), 8) +
        pad(fmt(elig > 0 ? ovr / elig : 0, 2), 13) +
        pad(fmt(playerDays > 0 ? fatigueSum / playerDays : 0), 7) +
        pad(pct(coreOver40, coreSamples, 1), 8) +
        pad(fmt(riskGames > 0 ? riskSum / riskGames : 0, 3), 9) +
        pad(fmt(inj / Math.max(1, teamCount), 1), 9) +
        fmt(injDays / Math.max(1, teamCount), 0)
    );
  }
}

function main() {
  console.log(`Training balance analysis — seeds ${SEEDS.join(', ')}`);
  sectionArchetypes();

  const mainRuns = new Map<string, RunResult[]>();
  for (const strategy of ['rest', 'low', 'medium', 'high'] as const) {
    mainRuns.set(
      strategy,
      SEEDS.map((seed) => runLeague({ strategy, seed }, `${strategy}-${seed}`))
    );
  }
  sectionAllIntensities(mainRuns);

  const qualityRuns: RunResult[] = [];
  const qualityMediumRuns: RunResult[] = [];
  const ageRuns: RunResult[] = [];
  const ageMediumRuns: RunResult[] = [];
  for (const seed of SEEDS) {
    const medium = runLeague({ strategy: 'medium', seed }, `medium-grouped-${seed}`);
    const quality = runLeague({ strategy: 'role', seed }, `role-quality-${seed}`);
    const qualityLabels = new Map(quality.teamGroup);
    qualityRuns.push(quality);
    qualityMediumRuns.push({ ...medium, teamGroup: qualityLabels });

    const age = runLeague({ strategy: 'roleAge', seed }, `role-age-${seed}`);
    const ageLabels = new Map(age.teamGroup);
    ageRuns.push(age);
    ageMediumRuns.push({ ...medium, teamGroup: ageLabels });
  }
  sectionRolePlan(qualityRuns, qualityMediumRuns, ageRuns, ageMediumRuns);

  const mixedRuns = SEEDS.map((seed) => runLeague({ strategy: 'mixed', seed }, `mixed-${seed}`));
  sectionMixedLeague(mixedRuns);
}

main();
