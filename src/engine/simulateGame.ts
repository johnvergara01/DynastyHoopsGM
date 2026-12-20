import { DefensiveSchemeStyle, Player, Team } from './types';
import {
  adjustedSkill,
  OffStyle,
  offStyleOf,
  paceFit,
  profileForRoster,
  RosterSkill,
  skillFit,
  TeamStyleProfile,
} from './teamStyle';

export interface PlayerBoxScore {
  playerId: string;
  teamId: string;
  name: string;
  position: string;
  minutes: number;
  points: number;
  rebounds: number;
  offensiveRebounds: number;
  defensiveRebounds: number;
  assists: number;
  steals: number;
  blocks: number;
  turnovers: number;
  fgMade: number;
  fgAttempted: number;
  threePtMade: number;
  threePtAttempted: number;
  ftMade: number;
  ftAttempted: number;
  /** Personal fouls committed (optional for legacy stored box scores) */
  fouls?: number;
  fatigueEnd: number;
}

export interface GameInjuryEvent {
  playerId: string;
  description: string;
  daysRemaining: number;
  seasonEnding?: boolean;
}

export interface GameSimulationResult {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  possessions: number;
  /** Number of overtime periods played (0 for a regulation game) */
  overtimes?: number;
  boxScores: Record<string, PlayerBoxScore>;
  playByPlay: string[];
  injuries?: GameInjuryEvent[];
}

type ShotZone = 'inside' | 'close' | 'mid' | 'three';

interface ReboundOutcome {
  player: Player;
  isOffensive: boolean;
}

const clamp = (val: number, min: number, max: number) =>
  Math.max(min, Math.min(max, val));

export const DEFAULT_SHOT_RATING_COEFFICIENT = 0.0045;

const weightedPick = <T>(items: { item: T; weight: number }[]): T => {
  const total = items.reduce((sum, entry) => sum + Math.max(0.0001, entry.weight), 0);
  let roll = Math.random() * total;
  for (const entry of items) {
    roll -= Math.max(0.0001, entry.weight);
    if (roll <= 0) return entry.item;
  }
  return items[items.length - 1].item;
};

function rollGamePossessions(homeRoster: Player[], awayRoster: Player[]): number {
  const all = [...homeRoster, ...awayRoster];
  const avgSpeed =
    all.reduce((sum, p) => sum + p.ratings.speed, 0) / Math.max(1, all.length);
  const speedShift = (avgSpeed - 78) * 0.15;
  const perTeam = Math.round(clamp(102 + (Math.random() * 8 - 4) + speedShift, 96, 110));
  return perTeam * 2;
}

function createEmptyBoxScore(player: Player): PlayerBoxScore {
  return {
    playerId: player.id,
    teamId: player.teamId ?? '',
    name: `${player.firstName} ${player.lastName}`,
    position: player.position,
    minutes: 0,
    points: 0,
    rebounds: 0,
    offensiveRebounds: 0,
    defensiveRebounds: 0,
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
    fouls: 0,
    fatigueEnd: player.fatigue,
  };
}

/**
 * Computes effective rating after fatigue and IQ consistency.
 * High fatigue reduces output; high IQ stabilizes consistency.
 */
function effectiveRating(base: number, iq: number, fatigue: number): number {
  const fatiguePenalty = (fatigue / 100) * 18;
  const iqConsistencyBonus = ((iq - 70) / 100) * 4;
  return clamp(base - fatiguePenalty + iqConsistencyBonus, 25, 99);
}

function selectActiveLineup(
  roster: Player[],
  startingIds: string[],
  boxScores: Record<string, PlayerBoxScore>,
  garbageTime = false
): Player[] {
  const healthy = roster.filter((p) => !p.injury || p.injury.daysRemaining <= 0);
  // Foul-out rule: 6 personal fouls removes a player for the rest of the game
  const notFouledOut = healthy.filter((p) => (boxScores[p.id]?.fouls ?? 0) < 6);
  const availableRoster =
    notFouledOut.length >= 5 ? notFouledOut : healthy.length >= 5 ? healthy : roster;
  const rotationPool = availableRoster.filter((p) => p.rotationMinutes > 0);
  // In garbage time the whole bench is eligible so starters can rest and
  // deep-bench players (0 rotation minutes) actually get on the floor.
  const eligible = garbageTime
    ? availableRoster
    : rotationPool.length >= 5
      ? rotationPool
      : availableRoster;
  const sortedByTarget = [...eligible].sort((a, b) => b.rotationMinutes - a.rotationMinutes);
  const starters = eligible.filter((p) => startingIds.includes(p.id));
  const pool = starters.length >= 5 ? starters : sortedByTarget.slice(0, 5);

  const scored: { item: Player; weight: number }[] = sortedByTarget.map((p) => {
    const minsPlayed = boxScores[p.id]?.minutes ?? 0;
    // Garbage time inverts the target: deep-bench minutes are favored so
    // starters can rest in decided games.
    const target = garbageTime ? 42 - p.rotationMinutes : p.rotationMinutes;
    const deficit = target - minsPlayed;
    const starterBoost =
      !garbageTime && pool.some((s) => s.id === p.id) && minsPlayed < p.rotationMinutes
        ? 4
        : 0;
    const fatiguePenalty = (boxScores[p.id]?.fatigueEnd ?? p.fatigue) * 0.12;
    const weight =
      deficit <= -3
        ? 0.05
        : Math.max(0.25, deficit * 2.4 + starterBoost - fatiguePenalty);
    return {
      item: p,
      weight,
    };
  });

  const chosen: Player[] = [];
  const available = [...scored];
  while (chosen.length < 5 && available.length > 0) {
    // Positional fit: strongly prefer covering all five positions. A player who
    // duplicates an already-chosen position is still eligible (injury
    // emergencies and thin positional pools must always field a lineup) but at
    // a big discount.
    const adjusted = available.map((entry) => ({
      item: entry.item,
      weight:
        entry.weight *
        (chosen.some((c) => c.position === entry.item.position) ? 0.35 : 1),
    }));
    const picked: Player = weightedPick<Player>(adjusted);
    chosen.push(picked);
    const idx = available.findIndex((entry) => entry.item.id === picked.id);
    if (idx !== -1) available.splice(idx, 1);
  }
  return chosen;
}

function chooseShotZone(
  shooter: Player,
  fatigue: number,
  threeMult = 1,
  insideMult = 1
): ShotZone {
  const r = shooter.ratings;
  const insideW =
    Math.pow(effectiveRating(r.finishing, r.offenseIQ, fatigue) / 50, 2.2) *
    (r.vertical / 75) *
    insideMult;
  const closeW =
    Math.pow(effectiveRating(r.closeRange, r.offenseIQ, fatigue) / 50, 2.0) *
    (r.strength / 75) *
    insideMult;
  const midW =
    Math.pow(effectiveRating(r.midRange, r.offenseIQ, fatigue) / 50, 1.8) * insideMult;
  // Team system nudges the shot diet toward (or away from) the arc
  const threeW =
    Math.pow(effectiveRating(r.threePoint, r.offenseIQ, fatigue) / 50, 2.1) * threeMult;

  return weightedPick<ShotZone>([
    { item: 'inside', weight: insideW },
    { item: 'close', weight: closeW },
    { item: 'mid', weight: midW },
    { item: 'three', weight: threeW },
  ]);
}

function defenderZoneBase(defender: Player, zone: ShotZone): number {
  const dr = defender.ratings;
  if (zone === 'three') return dr.perimeterDefense * 0.75 + dr.defenseIQ * 0.25;
  if (zone === 'mid') {
    return dr.perimeterDefense * 0.5 + dr.interiorDefense * 0.25 + dr.defenseIQ * 0.25;
  }
  return dr.interiorDefense * 0.7 + dr.strength * 0.15 + dr.defenseIQ * 0.15;
}

function baseMakeProbability(
  shooter: Player,
  defender: Player,
  zone: ShotZone,
  fatigue: number,
  defenderFouls = 0,
  zoneLineupAvgDef?: number,
  shotRatingCoefficient = DEFAULT_SHOT_RATING_COEFFICIENT,
  zoneBlend = 0.5
): number {
  const sr = shooter.ratings;
  const dr = defender.ratings;

  const offEff = effectiveRating(
    zone === 'inside'
      ? sr.finishing
      : zone === 'close'
        ? sr.closeRange
        : zone === 'mid'
          ? sr.midRange
          : sr.threePoint,
    sr.offenseIQ,
    fatigue
  );

  const rawDefBase = defenderZoneBase(defender, zone);
  const defBase =
    zoneLineupAvgDef !== undefined
      ? rawDefBase * (1 - zoneBlend) + zoneLineupAvgDef * zoneBlend
      : rawDefBase;

  // Foul trouble (5+) makes a defender less effective — they play tentatively
  const defFatigue = fatigue + (defenderFouls >= 5 ? 22 : 0);
  const defEff = effectiveRating(defBase, dr.defenseIQ, defFatigue);
  const diff = (offEff - defEff) * shotRatingCoefficient;

  const baselineByZone: Record<ShotZone, number> = {
    inside: 0.592,
    close: 0.479,
    mid: 0.414,
    three: 0.348,
  };

  return clamp(baselineByZone[zone] + diff, 0.18, 0.78);
}

function resolveRebound(
  offense: Player[],
  defense: Player[],
  boxScores: Record<string, PlayerBoxScore>,
  playByPlay: string[],
  offRebMult = 1
): { rebounder: Player; isOffensive: boolean } {
  const offCandidates: { item: ReboundOutcome; weight: number }[] = offense.map((p) => {
    const r = p.ratings;
    const heightFactor = (p.heightInches - 70) * 1.4;
    const score =
      r.offensiveRebounding * 0.5 +
      r.vertical * 0.2 +
      r.hustle * 0.2 +
      r.strength * 0.1 +
      heightFactor;
    return {
      item: { player: p, isOffensive: true },
      weight: Math.max(2, score * 0.4 * offRebMult),
    };
  });

  const defCandidates: { item: ReboundOutcome; weight: number }[] = defense.map((p) => {
    const r = p.ratings;
    const heightFactor = (p.heightInches - 70) * 1.4;
    const score =
      r.defensiveRebounding * 0.52 +
      r.strength * 0.18 +
      r.vertical * 0.15 +
      r.hustle * 0.15 +
      heightFactor;
    return { item: { player: p, isOffensive: false }, weight: Math.max(4, score) };
  });

  const winner: ReboundOutcome = weightedPick<ReboundOutcome>([...offCandidates, ...defCandidates]);
  const bs = boxScores[winner.player.id];
  bs.rebounds += 1;
  if (winner.isOffensive) {
    bs.offensiveRebounds += 1;
    playByPlay.push(`${winner.player.lastName} grabs an offensive rebound.`);
  } else {
    bs.defensiveRebounds += 1;
  }

  return {
    rebounder: winner.player,
    isOffensive: winner.isOffensive,
  };
}

/** Everything the sim needs to know about how a team plays this game. */
interface TeamPlan {
  offStyle: OffStyle;
  defStyle?: DefensiveSchemeStyle;
  /** Talent-adjusted style-fit inputs (see adjustedSkill) */
  avgOffIQ: number;
  avgDefIQ: number;
  avgPassing: number;
  /** Defense's perimeter-defense skill, 0..1 */
  perimDefFit: number;
  /** How well this roster holds up when switching every action, 0..1 */
  switchVersatility: number;
  /** How much a zone hides weak individual defenders, 0..1 */
  zoneBlend: number;
  /** Heliocentric creator concentration, 0..1 (0 = not Heliocentric) */
  helioConc: number;
  /** Extra Blitz turnover pressure vs Heliocentric, scaled by both rosters */
  blitzVsHelioPressure: number;
  /** Handler pass tendency, scaled by roster skills */
  passScale: number;
  /** Roster-adjusted pace (deviation from 50 amplified/dampened by fit) */
  pace: number;
  /** How well the roster handles its chosen pace (1 = neutral) */
  fit: number;
  /** Shot-zone weight multipliers for this team's own offense */
  threeWMult: number;
  insideWMult: number;
  /** Make-probability multiplier for this team's own shots */
  makeMult: number;
  /** Opponent shot-weight modifiers imposed by this team's defense */
  funnelThree: number;
  funnelInside: number;
  /** Make-probability modifier this defense applies per shot zone */
  makeMod: (zone: ShotZone) => number;
  /** Multiplier on opponent offensive rebounding (switch/zone give up boards) */
  offRebAllowedMult: number;
  /** Added to the opponent's turnover probability (perimeter pressure) */
  tovPressure: number;
  /** Added to this team's own turnover probability when over-pacing */
  paceRisk: number;
}

/** Reads the defensive scheme, tolerating pre-rename saves (defensivePressure). */
function schemeValue(team: Team): number {
  const s = team.strategy as
    | (Team['strategy'] & { defensivePressure?: number })
    | undefined;
  return s?.defensiveScheme ?? s?.defensivePressure ?? 50;
}

const starFactor = (prof: TeamStyleProfile) =>
  clamp((prof.starGap - 10) / 10, 0, 1);

function buildTeamPlan(
  team: Team,
  prof: TeamStyleProfile,
  oppProf: TeamStyleProfile,
  oppTeam: Team
): TeamPlan {
  const fit = paceFit(prof);
  const rawPace = team.strategy?.pace ?? 50;
  // Roster fit amplifies or dampens the pace dial: a fast young team at
  // pace 75 plays faster than a slow old team at pace 75.
  const pace = 50 + (rawPace - 50) * (0.6 + 0.8 * fit);
  const threeRate = team.strategy?.threePointRate ?? 50;
  const scheme = schemeValue(team);

  // Fit inputs use talent-adjusted skills: raw ratings rise ~1:1 with roster
  // overall, so using them directly would pay for overall talent twice (on top
  // of the shot model) and steepen mismatches. Talent adjustment keeps the
  // style fit signal (roster strengths relative to its overall level).
  const rel = (skill: RosterSkill) => adjustedSkill(prof, skill);
  const oppRel = (skill: RosterSkill) => adjustedSkill(oppProf, skill);
  const perimFit = skillFit(rel('perimeterOff'));
  const insideFit = skillFit(rel('interiorOff'));
  const perD = skillFit(rel('perimeterDef'));
  const intD = skillFit(rel('interiorDef'));
  const spdFit = skillFit(rel('avgSpeed'));
  const stmFit = skillFit(rel('avgStamina'));
  const stlFit = skillFit(rel('avgSteals'));
  const blkFit = skillFit(rel('avgBlocks'));
  const rebFit = skillFit(rel('avgRebounding'));
  const passFit = skillFit(rel('avgPassing'));
  const offIqFit = skillFit(rel('avgOffIQ'));
  const ownStar = starFactor(prof);

  // Opponent fits: every style effect scales with who is on the other side.
  const oppPerimFit = skillFit(oppRel('perimeterOff'));
  const oppInsideFit = skillFit(oppRel('interiorOff'));
  const oppRebFit = skillFit(oppRel('avgRebounding'));
  const oppHandleFit = skillFit(oppRel('avgBallHandling'));
  const oppPassFit = skillFit(oppRel('avgPassing'));
  const oppStar = starFactor(oppProf);
  const oppOffStyle = offStyleOf(oppTeam.strategy);
  const oppThreeRate = oppTeam.strategy?.threePointRate ?? 50;

  const offStyle = offStyleOf(team.strategy);
  const defStyle = team.strategy?.defStyle;

  // Switch Everything needs defenders who can guard the arc and the paint.
  const switchVersatility =
    Math.min(perD, intD) * 0.65 + ((perD + intD) / 2) * 0.35;
  // Rim protection (interior defense + shot blocking) drives Drop's value.
  const rimFit = 0.5 * intD + 0.5 * blkFit;
  // A zone hides weak links more when the roster lacks two-way defenders.
  const zoneBlend = 0.35 + 0.35 * (1 - Math.min(perD, intD));
  // Heliocentric concentration grows with the gap between star and roster.
  const helioConc = offStyle === 'heliocentric' ? 0.4 + 0.6 * ownStar : 0;

  // Offense: shot diet follows the dial, scaled by whether the roster can
  // actually shoot it. Mismatched styles lose efficiency at make time.
  const dietFit =
    1 + ((threeRate - 50) / 100) * (perimFit - insideFit) * 0.45;
  // Fast teams get a small transition efficiency edge only if the roster fits;
  // most of the pace value is extra possessions, not a better half-court shot.
  // Pace & Space fit: pace fit plus centered speed, stamina and perimeter
  // shooting terms (league means 0.47 / 0.52 / 0.458) so legs and shooting
  // decide who benefits, not just the pace dial.
  const paceBonus =
    offStyle === 'pace-space'
      ? Math.max(0, (pace - 62) / 38) * fit * 0.018 +
        0.15 * (spdFit - 0.47) +
        0.1 * (stmFit - 0.52) +
        0.15 * (perimFit - 0.458)
      : 0;
  const iqBoost =
    offStyle === 'motion'
      ? clamp(
          1.017 +
            (rel('avgOffIQ') - 73) * 0.012 +
            (rel('avgPassing') - 72) * 0.02,
          0.85,
          1.25
        )
      : 1;
  // PnR needs a handler and a finisher. Centered near the league mean combo
  // (~0.52) so the average scheme stays neutral while specialist rosters gain.
  const pnrCombo = 0.45 * skillFit(rel('avgBallHandling')) + 0.55 * insideFit;
  const pnrBoost = offStyle === 'pnr' ? 1.02 + 0.25 * (pnrCombo - 0.52) : 1;
  const helioBoost =
    offStyle === 'heliocentric'
      ? 1 + 0.008 + clamp((prof.starGap - 10) * 0.006, 0, 0.08)
      : 1;
  const threeWMult = 1 + ((threeRate - 50) / 100) * (0.5 + perimFit * 1.1);
  const insideWMult = 1 + ((50 - threeRate) / 100) * (0.5 + insideFit * 1.1);

  // Pass tendency scales with the roster's passing/IQ instead of a flat boost.
  let passScale = 1;
  if (offStyle === 'motion') {
    passScale = 1 + 0.4 * passFit * (0.5 + 0.5 * offIqFit);
  } else if (offStyle === 'heliocentric') {
    passScale = 1 - 0.22 * helioConc;
  } else if (offStyle === 'pnr') {
    passScale = 0.9 + 0.08 * passFit;
  }

  // Defense: low scheme protects the paint, high protects the perimeter.
  // Quality scales with the roster's relevant defensive ratings.
  const paintProtect = scheme < 50 ? (50 - scheme) / 50 : 0;
  const perimProtect = scheme > 50 ? (scheme - 50) / 50 : 0;
  const paintQ = paintProtect * (0.4 + 0.6 * intD);
  const perimQ = perimProtect * (0.4 + 0.6 * perD);

  // Named scheme flavor on top of the dial magnitude (legacy saves without
  // defStyle get the neutral continuum behavior). Each modifier is scaled by
  // the roster's own skill and the opponent's skill, not a flat constant.
  let tovMult = 1;
  let funnelThreeAdj = 0;
  let funnelInsideAdj = 0;
  let makeModAdjThree = 0;
  let makeModAdjInside = 0;
  let offRebAllowedMult = 1;
  // Fast, 3-heavy offense leaves the defense exposed in transition after long
  // misses and live-ball turnovers (real-world pace-and-space trade-off).
  const transitionDefAdj =
    offStyle === 'pace-space'
      ? 0.043 * (0.35 + 0.65 * oppInsideFit) * (1.15 - 0.35 * spdFit)
      : 0;
  if (defStyle === 'zone') {
    // Sagging zone: protects the paint (own interior defenders), concedes
    // threes (more vs 3-heavy/good-shooting opponents), gives up boards.
    tovMult = 0.15 + 0.45 * stlFit;
    funnelThreeAdj =
      0.095 * clamp(oppThreeRate / 70, 0.3, 1.25);
    makeModAdjInside = -0.062 * (0.35 + 0.65 * intD);
    makeModAdjThree = 0.02 * (0.35 + 0.65 * oppPerimFit);
    offRebAllowedMult =
      1 + 0.11 * (0.4 + 0.6 * oppRebFit) * (1 - 0.35 * rebFit);
  } else if (defStyle === 'blitz') {
    // Trap pressure forces turnovers but leaves the paint open; the cost grows
    // with the opponent's interior scoring and falls with own perimeter defense.
    tovMult = 1.2 + 0.9 * stlFit;
    funnelInsideAdj =
      0.143 * (0.35 + 0.65 * oppInsideFit) * (1.15 - 0.35 * perD);
  } else if (defStyle === 'switch') {
    // Switching denies clean perimeter looks and keeps the ball in front with
    // versatile defenders, but gives up boards; weak/one-way defenders get
    // hunted by mismatches.
    tovMult = 0.55 + 0.6 * stlFit;
    // Versatility is centered near the league mean (~0.49) so the average
    // scheme stays balanced while versatile rosters gain and one-way rosters lose.
    makeModAdjThree =
      -0.055 *
        (0.3 + 0.7 * switchVersatility) *
        (0.65 + 0.35 * oppPerimFit) -
      0.08 * (switchVersatility - 0.49);
    makeModAdjInside = -0.018 - 0.4 * (switchVersatility - 0.49);
    offRebAllowedMult =
      1 + 0.13 * (0.4 + 0.6 * oppRebFit) * (1 - 0.3 * rebFit);
  } else if (defStyle === 'drop') {
    // Drop anchors the big in the paint but concedes pull-up threes; value
    // grows with own interior/blocking and the opponent's outside shooting.
    // Rim fit is centered near the league mean (~0.465): good rim protectors
    // get a real edge from Drop, poor ones get almost nothing.
    makeModAdjInside = -0.03 - 0.46 * (rimFit - 0.465);
    makeModAdjThree = 0.04 * (0.4 + 0.6 * oppPerimFit);
  }

  const blitzPressure =
    defStyle === 'blitz'
      ? 0.02 *
        (0.35 + 0.65 * stlFit) *
        (0.6 + 0.4 * perD) *
        (0.55 + 0.45 * (1 - oppHandleFit)) *
        clamp(1 + 14 * (stlFit - 0.54), 0.4, 1.9)
      : 0;
  const blitzVsHelioPressure =
    defStyle === 'blitz' && oppOffStyle === 'heliocentric'
      ? 0.07 *
        (0.4 + 0.6 * stlFit) *
        (0.6 + 0.4 * perD) *
        (0.5 + 0.5 * oppStar) *
        (1.15 - 0.45 * oppPassFit)
      : 0;

  return {
    offStyle,
    defStyle,
    avgOffIQ: rel('avgOffIQ'),
    avgDefIQ: rel('avgDefIQ'),
    avgPassing: rel('avgPassing'),
    perimDefFit: perD,
    switchVersatility,
    zoneBlend,
    helioConc,
    blitzVsHelioPressure,
    passScale,
    pace,
    fit,
    threeWMult,
    insideWMult,
    makeMult: dietFit * (1 + paceBonus) * iqBoost * pnrBoost * helioBoost,
    funnelThree: 1 + paintQ * 0.55 - perimQ * 0.45 + funnelThreeAdj,
    funnelInside: 1 - paintQ * 0.3 + perimQ * 0.18 + funnelInsideAdj,
    makeMod: (zone) =>
      zone === 'three'
        ? 1 + paintQ * 0.1 - perimQ * 0.12 + makeModAdjThree
        : 1 -
          paintQ * 0.12 +
          perimQ * 0.02 +
          makeModAdjInside +
          (zone === 'inside' || zone === 'close' ? transitionDefAdj : 0),
    offRebAllowedMult,
    tovPressure:
      ((scheme - 50) / 100) * 0.008 * tovMult + blitzPressure,
    // Pace & Space gets a smaller extra turnover charge than before (§86): its
    // turnover rate was ~3/g above every other style; the make% bonus and
    // transition defense were eased to keep the offense near its old strength.
    paceRisk:
      ((pace - 50) / 100) * (1.3 - fit) * 0.06 +
      (offStyle === 'pace-space'
        ? 0.035 * ((pace - 50) / 100) * (1.15 - 0.5 * fit)
        : 0),
  };
}

export function simulateGame(
  homeTeam: Team,
  awayTeam: Team,
  homeRoster: Player[],
  awayRoster: Player[],
  totalPossessions?: number,
  shotRatingCoefficient = DEFAULT_SHOT_RATING_COEFFICIENT,
  balancedPossessionAllocation = true
): GameSimulationResult {
  const homeProfile = profileForRoster(homeRoster);
  const awayProfile = profileForRoster(awayRoster);
  const homePlan = buildTeamPlan(homeTeam, homeProfile, awayProfile, awayTeam);
  const awayPlan = buildTeamPlan(awayTeam, awayProfile, homeProfile, homeTeam);

  // Pace is now team-relative: each side's effective pace (roster-fit adjusted)
  // sets the game tempo AND their share of possessions.
  const avgPace = (homePlan.pace + awayPlan.pace) / 2;
  const paceFactor = 1 + ((avgPace - 50) / 100) * 0.25;
  const gamePossessions =
    totalPossessions ??
    Math.round(rollGamePossessions(homeRoster, awayRoster) * paceFactor);
  // Possession share follows pace differentials with diminishing returns.
  // Real games converge to a shared tempo, so the edge is small: tanh saturates
  // near ±1.4% (~51.4/48.6 split) even at extreme mismatches.
  const paceDiff = homePlan.pace - awayPlan.pace;
  const homeBallProb = clamp(0.5 + 0.014 * Math.tanh(paceDiff / 30), 0.475, 0.525);
  const boxScores: Record<string, PlayerBoxScore> = {};
  for (const p of [...homeRoster, ...awayRoster]) {
    boxScores[p.id] = createEmptyBoxScore(p);
  }

  const playByPlay: string[] = [];
  let homeScore = 0;
  let awayScore = 0;

  // Each possession advances 48 game minutes / total possessions across both teams
  const minsPerPossession = 48 / gamePossessions;

  // A 5-minute overtime is ~5/48 of a regulation game. Keep it even so each side
  // gets the same number of possessions.
  const otPossessions = Math.max(2, 2 * Math.round((gamePossessions * 5) / 48 / 2));
  const MAX_OVERTIMES = 8;
  let possessionsToPlay = gamePossessions;
  // The game length is already fixed; allocate that total by the pace-based
  // share without adding a second binomial source of team-level variance.
  let allocationsRemaining = gamePossessions;
  const expectedHomePossessions = gamePossessions * homeBallProb;
  let homePossessionsRemaining = balancedPossessionAllocation
    ? Math.floor(expectedHomePossessions) +
      (Math.random() < expectedHomePossessions % 1 ? 1 : 0)
    : 0;
  let overtimes = 0;
  let poss = 0;

  const regulationPossessions = gamePossessions;
  const quarterMarks = [1, 2, 3].map((q) =>
    Math.floor((regulationPossessions * q) / 4)
  );
  const quarterLabels = ['2nd Quarter', '3rd Quarter', '4th Quarter'];
  let quarterIdx = 0;

  while (true) {
    if (poss >= possessionsToPlay) {
      if (homeScore !== awayScore) break;
      if (overtimes >= MAX_OVERTIMES) {
        // Absurdly long game: settle it with a last-second free throw
        if (Math.random() < 0.5) homeScore += 1;
        else awayScore += 1;
        break;
      }
      overtimes += 1;
      possessionsToPlay += otPossessions;
      if (balancedPossessionAllocation) {
        allocationsRemaining += otPossessions;
        homePossessionsRemaining += otPossessions / 2;
      }
      playByPlay.push(`--- ${overtimes === 1 ? 'Overtime' : `Overtime ${overtimes}`} ---`);
    }

    // Quarter markers during regulation only
    if (
      quarterIdx < 3 &&
      poss < regulationPossessions &&
      poss >= quarterMarks[quarterIdx]
    ) {
      playByPlay.push(`--- ${quarterLabels[quarterIdx]} ---`);
      quarterIdx += 1;
    }

    // Possession share follows each team's effective pace (fast teams get
    // more of the ball, not just a faster game for everyone)
    const homeHasBall = balancedPossessionAllocation
      ? Math.random() < homePossessionsRemaining / Math.max(1, allocationsRemaining)
      : Math.random() < homeBallProb;
    if (balancedPossessionAllocation) {
      allocationsRemaining--;
      if (homeHasBall) homePossessionsRemaining--;
    }
    poss += 1;
    const offenseTeam = homeHasBall ? homeTeam : awayTeam;
    const defenseTeam = homeHasBall ? awayTeam : homeTeam;
    const offenseRoster = homeHasBall ? homeRoster : awayRoster;
    const defenseRoster = homeHasBall ? awayRoster : homeRoster;

    // Garbage time: decided game late in regulation -> deep bench plays
    const garbageTime =
      poss > regulationPossessions * 0.82 && Math.abs(homeScore - awayScore) > 14;

    const offLineup = selectActiveLineup(
      offenseRoster,
      offenseTeam.startingLineupIds,
      boxScores,
      garbageTime
    );
    const defLineup = selectActiveLineup(
      defenseRoster,
      defenseTeam.startingLineupIds,
      boxScores,
      garbageTime
    );

    const onCourtIds = new Set([...offLineup, ...defLineup].map((p) => p.id));
    for (const p of [...offenseRoster, ...defenseRoster]) {
      if (onCourtIds.has(p.id)) {
        boxScores[p.id].minutes += minsPerPossession;
        const staminaFactor = (115 - p.ratings.stamina) / 100;
        const hustleFactor = (p.ratings.hustle / 100) * 0.35;
        const gain = clamp(minsPerPossession * (0.45 + staminaFactor + hustleFactor), 0.08, 0.65);
        boxScores[p.id].fatigueEnd = clamp(boxScores[p.id].fatigueEnd + gain, 0, 100);
      } else {
        const recovery = minsPerPossession * (0.35 + (p.ratings.stamina / 100) * 0.25);
        boxScores[p.id].fatigueEnd = clamp(boxScores[p.id].fatigueEnd - recovery, 0, 100);
      }
    }

    const offPlan = homeHasBall ? homePlan : awayPlan;
    const defPlan = homeHasBall ? awayPlan : homePlan;

    // 1. Choose ball handler / primary creator (Heliocentric concentrates on top creator)
    const handler = weightedPick<Player>(
      offLineup.map((p) => {
        const base = p.ratings.ballHandling * 0.6 + p.ratings.passing * 0.4;
        return {
          item: p,
          weight:
            offPlan.offStyle === 'heliocentric'
              ? Math.pow(base / 40, 1 + 1.8 * offPlan.helioConc) * 40
              : base,
        };
      })
    );
    if (offPlan.offStyle === 'heliocentric') {
      const staminaCost = clamp(1.2 - handler.ratings.stamina / 100, 0.35, 1.1);
      boxScores[handler.id].fatigueEnd = clamp(
        boxScores[handler.id].fatigueEnd + 0.08 * offPlan.helioConc * staminaCost,
        0,
        100
      );
    }
    const primaryDefender = weightedPick<Player>(
      defLineup.map((p) => ({
        item: p,
        weight: p.ratings.perimeterDefense * 0.6 + p.ratings.steals * 0.4,
      }))
    );

    // 2. Check for turnover / steal (Blitz/Trap specifically pressures Heliocentric)
    const handlerFatigue = boxScores[handler.id].fatigueEnd;
    const handleEff = effectiveRating(
      handler.ratings.ballHandling,
      handler.ratings.offenseIQ,
      handlerFatigue
    );
    const stealEff = effectiveRating(
      primaryDefender.ratings.steals,
      primaryDefender.ratings.defenseIQ,
      boxScores[primaryDefender.id].fatigueEnd
    );
    const blitzVsHelio = defPlan.blitzVsHelioPressure;
    const tovProb = clamp(
      0.125 +
        (stealEff - handleEff) * 0.002 +
        offPlan.paceRisk +
        defPlan.tovPressure +
        blitzVsHelio,
      0.055,
      0.28
    );

    if (Math.random() < tovProb) {
      boxScores[handler.id].turnovers += 1;
      if (Math.random() < 0.55) {
        boxScores[primaryDefender.id].steals += 1;
        playByPlay.push(`${primaryDefender.lastName} steals the ball from ${handler.lastName}!`);
      } else {
        playByPlay.push(`${handler.lastName} commits a turnover.`);
      }
      continue;
    }

    // 3. Decide if handler passes to a teammate for an assist opportunity
    let shooter = handler;
    let passer: Player | null = null;
    const passScale = offPlan.passScale;
    const passWeight = clamp((handler.ratings.passing / 100) * 0.58 * passScale, 0.15, 0.82);
    if (Math.random() < passWeight) {
      const teammates = offLineup.filter((p) => p.id !== handler.id);
      shooter = weightedPick<Player>(
        teammates.map((p) => ({
          item: p,
          weight:
            p.ratings.offenseIQ * 0.4 + p.ratings.threePoint * 0.3 + p.ratings.finishing * 0.3,
        }))
      );
      passer = handler;
    }

    // Matchup defender: PnR hunts weak defenders (scaled by handler skill);
    // Switch gives clean matchups only with versatile defenders, otherwise the
    // offense hunts the weak link. Zone hides weak individuals (50/50 blend).
    const matchupDefender =
      offPlan.offStyle === 'pnr' || defPlan.defStyle === 'switch'
        ? weightedPick<Player>(
            defLineup.map((d) => {
              const defScore = (d.ratings.perimeterDefense + d.ratings.interiorDefense) / 2;
              const huntSkill = skillFit(
                (handler.ratings.ballHandling + handler.ratings.offenseIQ) / 2
              );
              const pnrW = Math.max(8, (120 - defScore) * (0.65 + 0.7 * huntSkill));
              const switchW =
                50 + (1 - defPlan.switchVersatility) * 2 * (70 - defScore);
              const mismatchW =
                offPlan.offStyle === 'pnr' ? pnrW : Math.max(8, switchW);
              return { item: d, weight: mismatchW };
            })
          )
        : defLineup.find(
            (d) =>
              d.position === shooter.position ||
              d.secondaryPosition === shooter.position
          ) ??
          weightedPick<Player>(
            defLineup.map((d) => ({ item: d, weight: d.ratings.defenseIQ }))
          );

    // 4. Select shot zone & resolve shot attempt. The offense's style dial
    // and the defense's funnel both reshape the shot distribution.
    const zone = chooseShotZone(
      shooter,
      boxScores[shooter.id].fatigueEnd,
      offPlan.threeWMult * defPlan.funnelThree,
      offPlan.insideWMult * defPlan.funnelInside
    );
    const pointsValue = zone === 'three' ? 3 : 2;

    // Tactical matchup counters, all relative to both rosters' ratings:
    // - Switch counters Motion (scaled by switch versatility and motion passing)
    // - Smarter defense reads PnR better than the offense runs it
    // - Good passers punish Blitz traps (scaled by passer and trap defense)
    // - High-IQ/passing offense dissects Zone (scaled by defense discipline)
    let matchupMod = 1;
    if (offPlan.offStyle === 'motion' && defPlan.defStyle === 'switch') {
      const motionPassFit = skillFit(offPlan.avgPassing);
      matchupMod -=
        0.12 *
        defPlan.switchVersatility *
        (0.55 + 0.45 * motionPassFit);
    }
    if (offPlan.offStyle === 'pnr') {
      matchupMod -= clamp(
        (defPlan.avgDefIQ - offPlan.avgOffIQ) * 0.005,
        0,
        0.05
      );
    }
    if (defPlan.defStyle === 'blitz' && passer) {
      matchupMod +=
        0.075 *
        skillFit(passer.ratings.passing) *
        (1 - 0.35 * defPlan.perimDefFit) *
        (1 - 0.4 * skillFit(defPlan.avgDefIQ));
    }
    if (defPlan.defStyle === 'zone') {
      const iqEdge =
        (offPlan.avgOffIQ - 74) * 0.004 +
        (offPlan.avgPassing - 72) * 0.002;
      const defenseMitigation = 1.15 - 0.35 * skillFit(defPlan.avgDefIQ);
      matchupMod += clamp(iqEdge * defenseMitigation, 0, 0.06);
    }

    // Zone masks weak individual defenders by blending toward the 5-man lineup avg
    const zoneLineupAvgDef =
      defPlan.defStyle === 'zone'
        ? defLineup.reduce((s, d) => s + defenderZoneBase(d, zone), 0) /
          Math.max(1, defLineup.length)
        : undefined;

    const makeProb = clamp(
      baseMakeProbability(
        shooter,
        matchupDefender,
        zone,
        boxScores[shooter.id].fatigueEnd,
        boxScores[matchupDefender.id]?.fouls ?? 0,
        zoneLineupAvgDef,
        shotRatingCoefficient,
        defPlan.zoneBlend
      ) *
        offPlan.makeMult *
        defPlan.makeMod(zone) *
        matchupMod,
      0.05,
      0.92
    );

    // Shooting foul check — committed by the matchup defender. A fouled miss
    // does not count as a field-goal attempt; a small share of fouls are
    // and-1s where the shot goes in and the shooter gets one free throw.
    const foulProb = zone === 'inside' || zone === 'close' ? 0.19 : 0.07;
    if (Math.random() < foulProb) {
      const madeAndOne = Math.random() < clamp(makeProb * 0.22, 0.03, 0.18);
      if (madeAndOne) {
        boxScores[shooter.id].fgAttempted += 1;
        boxScores[shooter.id].fgMade += 1;
        if (zone === 'three') {
          boxScores[shooter.id].threePtAttempted += 1;
          boxScores[shooter.id].threePtMade += 1;
        }
        boxScores[shooter.id].points += pointsValue;
        if (homeHasBall) homeScore += pointsValue;
        else awayScore += pointsValue;
      }
      const freeThrows = madeAndOne ? 1 : zone === 'three' ? 3 : 2;
      const ftPct = clamp(shooter.ratings.freeThrow / 100, 0.45, 0.96);
      let madeFTs = 0;
      for (let i = 0; i < freeThrows; i++) {
        boxScores[shooter.id].ftAttempted += 1;
        if (Math.random() < ftPct) {
          boxScores[shooter.id].ftMade += 1;
          boxScores[shooter.id].points += 1;
          madeFTs += 1;
        }
      }
      const defenderFouls = (boxScores[matchupDefender.id].fouls ?? 0) + 1;
      boxScores[matchupDefender.id].fouls = defenderFouls;
      if (homeHasBall) homeScore += madeFTs;
      else awayScore += madeFTs;
      if (defenderFouls >= 6) {
        playByPlay.push(
          `${shooter.lastName} draws a foul — ${matchupDefender.lastName} fouls out!`
        );
      } else if (madeAndOne) {
        playByPlay.push(
          `${shooter.lastName} scores ${pointsValue} and draws the foul (and-1), ${madeFTs}/${freeThrows} FT.`
        );
      } else {
        playByPlay.push(`${shooter.lastName} draws a foul and makes ${madeFTs}/${freeThrows} FTs.`);
      }
      continue;
    }

    boxScores[shooter.id].fgAttempted += 1;
    if (zone === 'three') {
      boxScores[shooter.id].threePtAttempted += 1;
    }

    // Block check on non-three shots
    if (zone !== 'three') {
      const shotBlocker = weightedPick<Player>(
        defLineup.map((d) => ({
          item: d,
          weight: d.ratings.blocks * 0.65 + d.ratings.vertical * 0.35,
        }))
      );
      const blockProb = clamp((shotBlocker.ratings.blocks - 50) * 0.0018, 0.01, 0.14);
      if (Math.random() < blockProb) {
        boxScores[shotBlocker.id].blocks += 1;
        playByPlay.push(`${shotBlocker.lastName} blocks ${shooter.lastName}'s ${zone} shot!`);
        resolveRebound(offLineup, defLineup, boxScores, playByPlay, defPlan.offRebAllowedMult);
        continue;
      }
    }

    if (Math.random() < makeProb) {
      boxScores[shooter.id].fgMade += 1;
      if (zone === 'three') boxScores[shooter.id].threePtMade += 1;
      boxScores[shooter.id].points += pointsValue;

      if (homeHasBall) homeScore += pointsValue;
      else awayScore += pointsValue;

      if (passer && Math.random() < clamp(passer.ratings.passing / 115, 0.25, 0.85)) {
        boxScores[passer.id].assists += 1;
        playByPlay.push(
          `${shooter.lastName} hits a ${zone} bucket (${pointsValue} pts), assisted by ${passer.lastName}.`
        );
      } else {
        playByPlay.push(`${shooter.lastName} scores ${pointsValue} on a ${zone} attempt.`);
      }
    } else {
      playByPlay.push(`${shooter.lastName} misses a ${zone} shot.`);
      const reb = resolveRebound(
        offLineup,
        defLineup,
        boxScores,
        playByPlay,
        defPlan.offRebAllowedMult
      );
      if (reb.isOffensive) {
        const putbackDef =
          defLineup.find((d) => d.position === 'C' || d.position === 'PF') ?? defLineup[0];
        boxScores[reb.rebounder.id].fgAttempted += 1;
        const putbackProb = clamp(
          baseMakeProbability(
            reb.rebounder,
            putbackDef,
            'inside',
            boxScores[reb.rebounder.id].fatigueEnd,
            boxScores[putbackDef.id]?.fouls ?? 0
          ) *
            offPlan.makeMult *
            defPlan.makeMod('inside'),
          0.05,
          0.92
        );
        if (Math.random() < putbackProb) {
          boxScores[reb.rebounder.id].fgMade += 1;
          boxScores[reb.rebounder.id].points += 2;
          if (homeHasBall) homeScore += 2;
          else awayScore += 2;
          playByPlay.push(`${reb.rebounder.lastName} scores on the putback!`);
        }
      }
    }
  }

  for (const bs of Object.values(boxScores)) {
    bs.minutes = Number(bs.minutes.toFixed(1));
    bs.fatigueEnd = Number(bs.fatigueEnd.toFixed(1));
  }

  // Durability-based post-game injury roll for players who logged minutes
  const INJURY_TYPES: { description: string; minDays: number; maxDays: number }[] = [
    { description: 'Ankle Sprain', minDays: 3, maxDays: 7 },
    { description: 'Knee Soreness', minDays: 2, maxDays: 5 },
    { description: 'Hamstring Strain', minDays: 6, maxDays: 12 },
    { description: 'Shoulder Contusion', minDays: 3, maxDays: 8 },
    { description: 'Back Spasms', minDays: 2, maxDays: 6 },
  ];
  const injuries: GameInjuryEvent[] = [];
  for (const p of [...homeRoster, ...awayRoster]) {
    if (p.injury && p.injury.daysRemaining > 0) continue;
    const mins = boxScores[p.id]?.minutes ?? 0;
    if (mins <= 0) continue;
    const durFactor = Math.max(0.05, (100 - p.ratings.durability) / 100);
    const injuryProb = durFactor * 0.011 * (mins / 30);
    if (Math.random() < injuryProb) {
      // Rare season-ending injury (e.g. torn ACL) — out well past the season end
      if (Math.random() < 0.05) {
        injuries.push({
          playerId: p.id,
          description: 'Season-Ending Injury (Torn ACL)',
          daysRemaining: 400,
          seasonEnding: true,
        });
        playByPlay.push(
          `${p.firstName} ${p.lastName} suffered a season-ending injury and is out for the year.`
        );
        continue;
      }
      const kind = INJURY_TYPES[Math.floor(Math.random() * INJURY_TYPES.length)];
      const daysRemaining =
        kind.minDays + Math.floor(Math.random() * (kind.maxDays - kind.minDays + 1));
      injuries.push({
        playerId: p.id,
        description: kind.description,
        daysRemaining,
      });
      playByPlay.push(
        `${p.firstName} ${p.lastName} suffered a ${kind.description} (out ${daysRemaining}d).`
      );
    }
  }

  return {
    homeTeamId: homeTeam.id,
    awayTeamId: awayTeam.id,
    homeScore,
    awayScore,
    possessions: possessionsToPlay,
    overtimes,
    boxScores,
    playByPlay,
    injuries,
  };
}
