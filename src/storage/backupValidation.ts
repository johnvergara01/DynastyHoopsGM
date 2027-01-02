/**
 * Backup text validation and single-player sandboxing. Backups are plain
 * snapshot JSON from another device, so treat them as untrusted input:
 * validate the shapes the screens rely on, then strip cloud-only fields before
 * a restore so a backup can never point the app at a live shared league.
 */
import type { LeagueSnapshot, Player, Team } from '../engine/types';
import { migrateSnapshot } from './migrations';

const POSITIONS = new Set(['PG', 'SG', 'SF', 'PF', 'C']);

const RATING_KEYS = [
  'overall',
  'potential',
  'finishing',
  'closeRange',
  'midRange',
  'threePoint',
  'freeThrow',
  'passing',
  'ballHandling',
  'offensiveRebounding',
  'offenseIQ',
  'perimeterDefense',
  'interiorDefense',
  'steals',
  'blocks',
  'defensiveRebounding',
  'defenseIQ',
  'speed',
  'strength',
  'vertical',
  'hustle',
  'stamina',
  'durability',
] as const;

const STAT_KEYS = [
  'gamesPlayed',
  'minutes',
  'points',
  'rebounds',
  'assists',
  'steals',
  'blocks',
  'turnovers',
  'fgMade',
  'fgAttempted',
  'threePtMade',
  'threePtAttempted',
  'ftMade',
  'ftAttempted',
] as const;

const OFFSIDES = new Set(['pace-space', 'motion', 'pnr', 'heliocentric']);
const DEFSIDES = new Set(['switch', 'drop', 'blitz', 'zone']);
const TRAINING_FOCUS = new Set(['none', 'balanced', 'offense', 'defense', 'athleticism']);
const TRAINING_INTENSITY = new Set(['rest', 'low', 'medium', 'high']);
const SEASON_GOAL_KINDS = new Set(['wins', 'playoffs', 'playin', 'round', 'title', 'seed']);
const OFFSEASON_PHASES = new Set(['resign', 'lottery', 'draft', 'freeAgency']);
const PLAN_DIRECTIONS = new Set([
  'contending',
  'buying',
  'selling',
  'rebuilding',
  // Legacy values from older saves/backups.
  'contender',
  'bubble',
]);
const LOGO_SHAPES = new Set([
  'shield',
  'circle',
  'diamond',
  'hexagon',
  'octagon',
  'triangle',
  'star',
  'banner',
]);
const CLOCK_ACTIONS = new Set(['pause', 'resume', 'advance', 'fastForward']);
const MONOGRAM_RE = /^[A-Za-z0-9]{1,4}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isOptionString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isOptionNumber(value: unknown): boolean {
  return value === undefined || isFiniteNumber(value);
}

function isOptionBoolean(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean';
}

function teamProblem(raw: unknown, index: number): string | null {
  if (!isRecord(raw)) return `Team ${index + 1} is damaged.`;
  const t = raw as Partial<Team> & Record<string, unknown>;
  if (!isNonEmptyString(t.id) || !isNonEmptyString(t.city) || !isNonEmptyString(t.name)) {
    return `Team ${index + 1} is missing its name or id.`;
  }
  if (!isNonEmptyString(t.abbreviation)) return `Team ${index + 1} is missing its abbreviation.`;
  if (t.conference !== 'East' && t.conference !== 'West') {
    return `Team ${index + 1} has an invalid conference.`;
  }
  if (!isFiniteNumber(t.wins) || !isFiniteNumber(t.losses)) {
    return `Team ${index + 1} has an invalid record.`;
  }
  if (!isStringArray(t.startingLineupIds)) {
    return `Team ${index + 1} is missing its lineup.`;
  }
  if (t.ownerUserId !== null && t.ownerUserId !== undefined && typeof t.ownerUserId !== 'string') {
    return `Team ${index + 1} has invalid ownership data.`;
  }
  const logo = t.logo as unknown;
  if (
    !isRecord(logo) ||
    !isNonEmptyString(logo.primaryColor) ||
    !isNonEmptyString(logo.secondaryColor) ||
    typeof logo.shape !== 'string' ||
    !LOGO_SHAPES.has(logo.shape) ||
    typeof logo.monogram !== 'string' ||
    !MONOGRAM_RE.test(logo.monogram)
  ) {
    return `Team ${index + 1} is missing its logo.`;
  }
  if (t.strategy !== undefined) {
    if (
      !isRecord(t.strategy) ||
      !isFiniteNumber(t.strategy.pace) ||
      !isFiniteNumber(t.strategy.threePointRate) ||
      !isFiniteNumber(t.strategy.defensiveScheme) ||
      (t.strategy.offStyle !== undefined && !OFFSIDES.has(String(t.strategy.offStyle))) ||
      (t.strategy.defStyle !== undefined && !DEFSIDES.has(String(t.strategy.defStyle)))
    ) {
      return `Team ${index + 1} has an invalid strategy.`;
    }
  }
  if (t.trainingFocus !== undefined && !TRAINING_FOCUS.has(String(t.trainingFocus))) {
    return `Team ${index + 1} has invalid training data.`;
  }
  if (t.trainingIntensity !== undefined && !TRAINING_INTENSITY.has(String(t.trainingIntensity))) {
    return `Team ${index + 1} has invalid training data.`;
  }
  if (t.cpuAutopilot !== undefined && typeof t.cpuAutopilot !== 'boolean') {
    return `Team ${index + 1} has invalid CPU data.`;
  }
  if (t.lastActionAt !== undefined && typeof t.lastActionAt !== 'string') {
    return `Team ${index + 1} has invalid action data.`;
  }
  if (t.usedMidLevelException !== undefined && typeof t.usedMidLevelException !== 'boolean') {
    return `Team ${index + 1} has invalid exception data.`;
  }
  if (t.tradeExceptionAmount !== undefined && !isFiniteNumber(t.tradeExceptionAmount)) {
    return `Team ${index + 1} has invalid exception data.`;
  }
  if (t.lastActionSeasonYear !== undefined && !isFiniteNumber(t.lastActionSeasonYear)) {
    return `Team ${index + 1} has invalid action data.`;
  }
  if (t.lastActionGameDay !== undefined && !isFiniteNumber(t.lastActionGameDay)) {
    return `Team ${index + 1} has invalid action data.`;
  }
  if (t.tradeBlockIds !== undefined && !isStringArray(t.tradeBlockIds)) {
    return `Team ${index + 1} has an invalid trade block.`;
  }
  if (t.draftWatchlistIds !== undefined && !isStringArray(t.draftWatchlistIds)) {
    return `Team ${index + 1} has an invalid draft watchlist.`;
  }
  if (
    t.cpuOfferMemory !== undefined &&
    (!isRecord(t.cpuOfferMemory) ||
      !isFiniteNumber(t.cpuOfferMemory.seasonYear) ||
      !isFiniteNumber(t.cpuOfferMemory.gameDay) ||
      !isStringArray(t.cpuOfferMemory.playerIds))
  ) {
    return `Team ${index + 1} has invalid CPU offer memory.`;
  }
  if (
    t.rolePromises !== undefined &&
    !(
      Array.isArray(t.rolePromises) &&
      t.rolePromises.every(
        (promise) =>
          isRecord(promise) &&
          typeof promise.playerId === 'string' &&
          (promise.role === 'starter' || promise.role === 'sixthMan')
      )
    )
  ) {
    return `Team ${index + 1} has invalid role promises.`;
  }
  if (
    t.retiredNumbers !== undefined &&
    !(Array.isArray(t.retiredNumbers) && t.retiredNumbers.every(isFiniteNumber))
  ) {
    return `Team ${index + 1} has invalid retired numbers.`;
  }
  if (
    t.deadMoney !== undefined &&
    !(
      Array.isArray(t.deadMoney) &&
      t.deadMoney.every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.playerId === 'string' &&
          isFiniteNumber(entry.annualSalary) &&
          isFiniteNumber(entry.yearsRemaining) &&
          (entry.salaryByYear === undefined ||
            (Array.isArray(entry.salaryByYear) &&
              entry.salaryByYear.length === entry.yearsRemaining &&
              entry.salaryByYear.every(isFiniteNumber)))
      )
    )
  ) {
    return `Team ${index + 1} has invalid dead money.`;
  }
  if (t.franchisePlan !== undefined) {
    const plan = t.franchisePlan;
    if (
      !isRecord(plan) ||
      !PLAN_DIRECTIONS.has(String(plan.direction)) ||
      (plan.pending !== undefined && !PLAN_DIRECTIONS.has(String(plan.pending))) ||
      (plan.observations !== undefined && !isFiniteNumber(plan.observations))
    ) {
      return `Team ${index + 1} has an invalid franchise plan.`;
    }
  }
  return null;
}

function playerProblem(raw: unknown, index: number, teamIds: Set<string>): string | null {
  if (!isRecord(raw)) return `Player ${index + 1} is damaged.`;
  const p = raw as Partial<Player> & Record<string, unknown>;
  if (!isNonEmptyString(p.id) || !isNonEmptyString(p.firstName) || !isNonEmptyString(p.lastName)) {
    return `Player ${index + 1} is missing a name or id.`;
  }
  if (p.teamId !== null && !(typeof p.teamId === 'string' && teamIds.has(p.teamId))) {
    return `Player ${index + 1} belongs to an unknown team.`;
  }
  if (typeof p.position !== 'string' || !POSITIONS.has(p.position)) {
    return `Player ${index + 1} has an invalid position.`;
  }
  if (
    p.secondaryPosition !== undefined &&
    p.secondaryPosition !== null &&
    (typeof p.secondaryPosition !== 'string' || !POSITIONS.has(p.secondaryPosition))
  ) {
    return `Player ${index + 1} has an invalid secondary position.`;
  }
  if (
    !isFiniteNumber(p.age) ||
    !isFiniteNumber(p.heightInches) ||
    !isFiniteNumber(p.jerseyNumber) ||
    !isFiniteNumber(p.fatigue) ||
    !isFiniteNumber(p.rotationMinutes)
  ) {
    return `Player ${index + 1} has invalid physical details.`;
  }
  if (!isRecord(p.ratings) || !RATING_KEYS.every((key) => isFiniteNumber(p.ratings?.[key]))) {
    return `Player ${index + 1} has missing ratings.`;
  }
  if (
    p.seasonStartRatings !== undefined &&
    (!isRecord(p.seasonStartRatings) ||
      !RATING_KEYS.every((key) => isFiniteNumber(p.seasonStartRatings?.[key])))
  ) {
    return `Player ${index + 1} has invalid starting ratings.`;
  }
  if (
    !isRecord(p.contract) ||
    !isFiniteNumber(p.contract.annualSalary) ||
    !isFiniteNumber(p.contract.yearsRemaining) ||
    !isOptionBoolean(p.contract.playerOption) ||
    !isOptionBoolean(p.contract.teamOption) ||
    !isOptionBoolean(p.contract.twoWay) ||
    !isOptionBoolean(p.contract.signedThisOffseason) ||
    !isOptionBoolean(p.contract.noTrade) ||
    (p.contract.salaryByYear !== undefined &&
      (!Array.isArray(p.contract.salaryByYear) ||
        p.contract.salaryByYear.length !== p.contract.yearsRemaining ||
        !p.contract.salaryByYear.every(isFiniteNumber))) ||
    (p.contract.over36 !== undefined &&
      (!isRecord(p.contract.over36) ||
        !isFiniteNumber(p.contract.over36.capHit) ||
        !isFiniteNumber(p.contract.over36.zeroYears)))
  ) {
    return `Player ${index + 1} has an invalid contract.`;
  }
  if (!isRecord(p.seasonStats) || !STAT_KEYS.every((key) => isFiniteNumber(p.seasonStats?.[key]))) {
    return `Player ${index + 1} has invalid season stats.`;
  }
  if (
    p.careerStats !== undefined &&
    (!isRecord(p.careerStats) || !STAT_KEYS.every((key) => isFiniteNumber(p.careerStats?.[key])))
  ) {
    return `Player ${index + 1} has invalid career stats.`;
  }
  if (
    p.injury !== undefined &&
    p.injury !== null &&
    (!isRecord(p.injury) ||
      typeof p.injury.description !== 'string' ||
      !isFiniteNumber(p.injury.daysRemaining) ||
      !isOptionBoolean(p.injury.seasonEnding))
  ) {
    return `Player ${index + 1} has invalid injury data.`;
  }
  if (p.awards !== undefined) {
    if (!isRecord(p.awards)) return `Player ${index + 1} has invalid awards.`;
    for (const key of ['mvps', 'finalsMvps', 'championships', 'roy', 'dpoy', 'allStar', 'allNba']) {
      if (p.awards[key] !== undefined && !isFiniteNumber(p.awards[key])) {
        return `Player ${index + 1} has invalid awards.`;
      }
    }
  }
  if (!isOptionNumber(p.peakOverall) || !isOptionNumber(p.yearsPro)) {
    return `Player ${index + 1} has invalid career data.`;
  }
  if (!isOptionNumber(p.gamesMissed) || !isOptionNumber(p.morale)) {
    return `Player ${index + 1} has invalid status data.`;
  }
  if (!isOptionBoolean(p.onWaivers)) return `Player ${index + 1} has invalid waiver data.`;
  if (!isOptionString(p.lastTeamId)) return `Player ${index + 1} has invalid team history.`;
  if (
    p.injuryReturnGames !== undefined &&
    (!isFiniteNumber(p.injuryReturnGames) || p.injuryReturnGames < 0)
  ) {
    return `Player ${index + 1} has invalid injury return data.`;
  }
  if (
    p.buyoutBlock !== undefined &&
    (!isRecord(p.buyoutBlock) ||
      typeof p.buyoutBlock.teamId !== 'string' ||
      !isFiniteNumber(p.buyoutBlock.seasonYear))
  ) {
    return `Player ${index + 1} has invalid buyout data.`;
  }
  if (
    p.cpuTradeCooldown !== undefined &&
    (!isRecord(p.cpuTradeCooldown) ||
      !isFiniteNumber(p.cpuTradeCooldown.seasonYear) ||
      !isFiniteNumber(p.cpuTradeCooldown.throughDay))
  ) {
    return `Player ${index + 1} has invalid trade cooldown data.`;
  }
  if (p.injuryHistory !== undefined) {
    if (
      !Array.isArray(p.injuryHistory) ||
      !p.injuryHistory.every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.description === 'string' &&
          isFiniteNumber(entry.daysOut) &&
          isFiniteNumber(entry.seasonYear)
      )
    ) {
      return `Player ${index + 1} has invalid injury history.`;
    }
  }
  return null;
}

function goalProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isNonEmptyString(raw.id) &&
    typeof raw.kind === 'string' &&
    SEASON_GOAL_KINDS.has(raw.kind) &&
    typeof raw.text === 'string' &&
    isOptionNumber(raw.target) &&
    isOptionBoolean(raw.met) &&
    isOptionString(raw.resultText)
  );
}

function newsProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(typeof raw.text === 'string' && isFiniteNumber(raw.seasonYear) && isOptionNumber(raw.gameDay));
}

function protectionProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isOptionNumber(raw.topN) &&
    isOptionBoolean(raw.lottery) &&
    isFiniteNumber(raw.throughYear) &&
    (raw.fallback === 'unprotected' || raw.fallback === 'second')
  );
}

function protectionMapProblem(raw: unknown): boolean {
  if (raw === undefined) return false;
  if (!isRecord(raw)) return true;
  return Object.values(raw).some(protectionProblem);
}

function swapMapProblem(raw: unknown): boolean {
  if (raw === undefined) return false;
  if (!isRecord(raw)) return true;
  return Object.values(raw).some((v) => typeof v !== 'string');
}

function futurePickProblem(raw: unknown, teamIds: Set<string>): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isNonEmptyString(raw.id) ||
    !isFiniteNumber(raw.seasonYear) ||
    (raw.round !== 1 && raw.round !== 2) ||
    !isNonEmptyString(raw.originalTeamId) ||
    !teamIds.has(raw.originalTeamId) ||
    !isNonEmptyString(raw.ownerTeamId) ||
    !teamIds.has(raw.ownerTeamId)
  ) {
    return true;
  }
  if (raw.protection !== undefined && protectionProblem(raw.protection)) return true;
  if (raw.swap !== undefined) {
    if (
      !isRecord(raw.swap) ||
      !isNonEmptyString(raw.swap.holderTeamId) ||
      !teamIds.has(raw.swap.holderTeamId)
    ) {
      return true;
    }
  }
  return false;
}

function lotteryHistoryProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (!isFiniteNumber(raw.draftYear) || !Array.isArray(raw.slots)) return true;
  return raw.slots.some(
    (slot) => !isRecord(slot) || !isNonEmptyString(slot.teamId) || !isFiniteNumber(slot.pick)
  );
}

function historyProblem(raw: unknown): boolean {
  if (!isRecord(raw) || !isFiniteNumber(raw.seasonYear)) return true;
  for (const key of [
    'championTeamId',
    'championName',
    'runnerUpName',
    'finalsScore',
    'mvpPlayerId',
    'mvpName',
    'mvpStatsLine',
    'userRecord',
  ]) {
    if (typeof raw[key] !== 'string') return true;
  }
  for (const key of [
    'finalsMvpName',
    'finalsMvpStatsLine',
    'royName',
    'royStatsLine',
    'dpoyName',
    'dpoyStatsLine',
    'userPlayoffResult',
  ]) {
    if (!isOptionString(raw[key])) return true;
  }
  for (const key of [
    'allNbaNames',
    'allNbaFirstTeam',
    'allNbaSecondTeam',
    'allNbaThirdTeam',
    'allStarNames',
    'allStarEast',
    'allStarWest',
  ]) {
    if (raw[key] !== undefined && !isStringArray(raw[key])) return true;
  }
  if (raw.allStarGame !== undefined) {
    const game = raw.allStarGame;
    if (
      !isRecord(game) ||
      !isFiniteNumber(game.eastScore) ||
      !isFiniteNumber(game.westScore) ||
      typeof game.mvpName !== 'string' ||
      typeof game.mvpStatsLine !== 'string' ||
      !isOptionNumber(game.overtimes)
    ) {
      return true;
    }
  }
  if (raw.goalResults !== undefined) {
    if (!Array.isArray(raw.goalResults) || raw.goalResults.some(goalProblem)) return true;
  }
  return false;
}

function hallOfFameProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    typeof raw.playerId !== 'string' ||
    typeof raw.name !== 'string' ||
    typeof raw.position !== 'string' ||
    !POSITIONS.has(raw.position) ||
    (raw.teamId !== null && typeof raw.teamId !== 'string') ||
    !isOptionNumber(raw.jerseyNumber)
  ) {
    return true;
  }
  for (const key of [
    'retiredYear',
    'peakOverall',
    'careerGames',
    'careerPoints',
    'careerRebounds',
    'careerAssists',
    'mvps',
    'finalsMvps',
    'championships',
  ]) {
    if (!isFiniteNumber(raw[key])) return true;
  }
  return false;
}

function tradeHistoryProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isNonEmptyString(raw.id) &&
    isFiniteNumber(raw.seasonYear) &&
    isFiniteNumber(raw.gameDay) &&
    typeof raw.summary === 'string' &&
    (raw.kind === 'two-team' || raw.kind === 'three-team')
  );
}

function waiverProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isNonEmptyString(raw.playerId) &&
    isNonEmptyString(raw.formerTeamId) &&
    isFiniteNumber(raw.waivedGameDay) &&
    isFiniteNumber(raw.expiresGameDay)
  );
}

function offerProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.fromTeamId) ||
    !isNonEmptyString(raw.toTeamId) ||
    !isStringArray(raw.cpuPlayerIds) ||
    !isStringArray(raw.userPlayerIds) ||
    !isStringArray(raw.cpuPickIds) ||
    !isStringArray(raw.userPickIds) ||
    !isFiniteNumber(raw.createdGameDay)
  ) {
    return true;
  }
  return protectionMapProblem(raw.pickProtections) || swapMapProblem(raw.pickSwaps);
}

function cpuTradeProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.fromTeamId) ||
    !isNonEmptyString(raw.toTeamId) ||
    !isStringArray(raw.fromPlayerIds) ||
    !isStringArray(raw.toPlayerIds) ||
    !isStringArray(raw.fromPickIds) ||
    !isStringArray(raw.toPickIds) ||
    typeof raw.submittedAt !== 'string' ||
    !isFiniteNumber(raw.createdGameDay) ||
    !isFiniteNumber(raw.seasonYear)
  ) {
    return true;
  }
  return protectionMapProblem(raw.pickProtections) || swapMapProblem(raw.pickSwaps);
}

function userTradeProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.fromTeamId) ||
    !isNonEmptyString(raw.toTeamId) ||
    !isStringArray(raw.fromPlayerIds) ||
    !isStringArray(raw.toPlayerIds) ||
    !isStringArray(raw.fromPickIds) ||
    !isStringArray(raw.toPickIds) ||
    !isFiniteNumber(raw.createdGameDay) ||
    !isFiniteNumber(raw.seasonYear) ||
    typeof raw.submittedAt !== 'string'
  ) {
    return true;
  }
  return protectionMapProblem(raw.pickProtections) || swapMapProblem(raw.pickSwaps);
}

function threeTeamTradeProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isNonEmptyString(raw.id) ||
    !isNonEmptyString(raw.proposerTeamId) ||
    !isStringArray(raw.teamIds) ||
    raw.teamIds.length !== 3 ||
    !Array.isArray(raw.legs) ||
    !isStringArray(raw.approvedTeamIds) ||
    typeof raw.submittedAt !== 'string' ||
    !isFiniteNumber(raw.seasonYear)
  ) {
    return true;
  }
  const legsOk = raw.legs.every(
    (leg) =>
      isRecord(leg) &&
      isNonEmptyString(leg.fromTeamId) &&
      isNonEmptyString(leg.toTeamId) &&
      isStringArray(leg.playerIds) &&
      isStringArray(leg.pickIds)
  );
  if (!legsOk) return true;
  return protectionMapProblem(raw.pickProtections) || swapMapProblem(raw.pickSwaps);
}

function leagueAlertProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isNonEmptyString(raw.id) &&
    isNonEmptyString(raw.teamId) &&
    (raw.kind === 'trade-accepted' || raw.kind === 'trade-declined') &&
    typeof raw.title === 'string' &&
    typeof raw.body === 'string' &&
    typeof raw.createdAt === 'string'
  );
}

function playoffGameProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  return !(
    isNonEmptyString(raw.gameId) &&
    isFiniteNumber(raw.gameNumber) &&
    isFiniteNumber(raw.gameDay) &&
    isNonEmptyString(raw.homeTeamId) &&
    isNonEmptyString(raw.awayTeamId) &&
    isFiniteNumber(raw.homeScore) &&
    isFiniteNumber(raw.awayScore) &&
    isNonEmptyString(raw.winnerId) &&
    isOptionNumber(raw.overtimes) &&
    isOptionBoolean(raw.forfeit)
  );
}

function playoffsProblem(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isFiniteNumber(raw.seasonYear) ||
    !isFiniteNumber(raw.round) ||
    raw.round < 0 ||
    raw.round > 4 ||
    !(raw.championId === null || typeof raw.championId === 'string') ||
    !isRecord(raw.seeds) ||
    !Object.values(raw.seeds).every(isFiniteNumber) ||
    !Array.isArray(raw.series)
  ) {
    return true;
  }
  if (raw.finalsMvp !== undefined) {
    const mvp = raw.finalsMvp;
    if (
      !isRecord(mvp) ||
      typeof mvp.playerId !== 'string' ||
      typeof mvp.name !== 'string' ||
      typeof mvp.teamId !== 'string' ||
      typeof mvp.statsLine !== 'string'
    ) {
      return true;
    }
  }
  return raw.series.some((series) => {
    if (
      !isRecord(series) ||
      !isNonEmptyString(series.id) ||
      !isFiniteNumber(series.round) ||
      series.round < 0 ||
      series.round > 4 ||
      (series.conference !== 'East' &&
        series.conference !== 'West' &&
        series.conference !== 'Finals') ||
      !isFiniteNumber(series.slot) ||
      !isNonEmptyString(series.highSeedId) ||
      !isNonEmptyString(series.lowSeedId) ||
      !isFiniteNumber(series.highWins) ||
      !isFiniteNumber(series.lowWins) ||
      !(series.winnerId === null || typeof series.winnerId === 'string') ||
      !isOptionNumber(series.highSeedNum) ||
      !isOptionNumber(series.lowSeedNum) ||
      !Array.isArray(series.games) ||
      !series.games.every((g) => !playoffGameProblem(g)) ||
      !isRecord(series.playerStats)
    ) {
      return true;
    }
    return Object.values(series.playerStats).some((line) => {
      if (!isRecord(line) || !isNonEmptyString(line.teamId) || typeof line.name !== 'string') {
        return true;
      }
      return ['gp', 'min', 'pts', 'reb', 'ast', 'stl', 'blk'].some(
        (key) => !isFiniteNumber(line[key])
      );
    });
  });
}

function draftPreviewProblem(raw: unknown, teamIds: Set<string>): boolean {
  if (!isRecord(raw) || !isFiniteNumber(raw.draftYear) || !Array.isArray(raw.prospects)) {
    return true;
  }
  return raw.prospects.some((prospect, index) => playerProblem(prospect, index, teamIds) !== null);
}

function offseasonReportProblem(raw: unknown): boolean {
  if (!isRecord(raw) || !isFiniteNumber(raw.retiredCount)) return true;
  for (const key of ['risers', 'fallers', 'userTeam']) {
    const entries = raw[key];
    if (
      !Array.isArray(entries) ||
      !entries.every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.playerId === 'string' &&
          typeof entry.name === 'string' &&
          (entry.teamId === null || typeof entry.teamId === 'string') &&
          isFiniteNumber(entry.age) &&
          isFiniteNumber(entry.before) &&
          isFiniteNumber(entry.after)
      )
    ) {
      return true;
    }
  }
  const retired = raw.retired;
  return !(
    Array.isArray(retired) &&
    retired.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.name === 'string' &&
        isFiniteNumber(entry.age) &&
        isFiniteNumber(entry.overall) &&
        (entry.teamId === null || typeof entry.teamId === 'string')
    )
  );
}

function offseasonProblem(raw: unknown, teamIds: Set<string>): boolean {
  if (!isRecord(raw)) return true;
  if (
    !isFiniteNumber(raw.seasonYear) ||
    typeof raw.phase !== 'string' ||
    !OFFSEASON_PHASES.has(raw.phase) ||
    offseasonReportProblem(raw.report) ||
    !isStringArray(raw.expiringPlayerIds) ||
    (raw.playerOptionIds !== undefined && !isStringArray(raw.playerOptionIds)) ||
    (raw.teamOptionIds !== undefined && !isStringArray(raw.teamOptionIds)) ||
    !Array.isArray(raw.prospects) ||
    raw.prospects.some((prospect, index) => playerProblem(prospect, index, teamIds) !== null) ||
    !Array.isArray(raw.draftOrder) ||
    !Array.isArray(raw.lottery) ||
    !isFiniteNumber(raw.freeAgencyDay) ||
    !isFiniteNumber(raw.freeAgencyDays) ||
    !isStringArray(raw.news) ||
    (raw.draftDayCpuTradesRun !== undefined && typeof raw.draftDayCpuTradesRun !== 'boolean')
  ) {
    return true;
  }
  const orderCount = raw.draftOrder.length;
  const seenPicks = new Set<number>();
  let orderOk = true;
  for (const pick of raw.draftOrder) {
    if (
      !isRecord(pick) ||
      !isFiniteNumber(pick.pick) ||
      !Number.isInteger(pick.pick) ||
      pick.pick < 1 ||
      pick.pick > orderCount ||
      seenPicks.has(pick.pick) ||
      typeof pick.teamId !== 'string' ||
      pick.teamId === '' ||
      !teamIds.has(pick.teamId) ||
      (pick.playerId !== null && typeof pick.playerId !== 'string') ||
      (pick.round !== undefined && pick.round !== 1 && pick.round !== 2) ||
      !isOptionString(pick.originalTeamId) ||
      (pick.originalTeamId !== undefined &&
        (typeof pick.originalTeamId !== 'string' || !teamIds.has(pick.originalTeamId)))
    ) {
      orderOk = false;
      break;
    }
    seenPicks.add(pick.pick);
  }
  if (!orderOk) return true;
  if (raw.draftClock !== undefined) {
    if (
      !isRecord(raw.draftClock) ||
      !isFiniteNumber(raw.draftClock.pick) ||
      typeof raw.draftClock.deadline !== 'string' ||
      !Number.isFinite(Date.parse(raw.draftClock.deadline))
    ) {
      return true;
    }
  }
  const lotteryOk = raw.lottery.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.teamId === 'string' &&
      entry.teamId !== '' &&
      teamIds.has(entry.teamId) &&
      isFiniteNumber(entry.pick) &&
      isFiniteNumber(entry.seedBefore)
  );
  if (!lotteryOk) return true;
  if (raw.userOffers !== undefined) {
    const offersOk =
      Array.isArray(raw.userOffers) &&
      raw.userOffers.every(
        (offer) =>
          isRecord(offer) &&
          isNonEmptyString(offer.playerId) &&
          isFiniteNumber(offer.salary) &&
          isFiniteNumber(offer.years) &&
          isOptionBoolean(offer.noTrade) &&
          isOptionString(offer.teamId)
      );
    if (!offersOk) return true;
  }
  return false;
}
function snapshotProblem(snapshot: LeagueSnapshot): string | null {
  const league = snapshot.league as unknown;
  if (!isRecord(league)) return 'This backup is missing league details.';
  if (!isNonEmptyString(league.id) || !isNonEmptyString(league.name)) {
    return 'This backup is missing league details.';
  }
  if (
    !isFiniteNumber(league.seasonYear) ||
    !isFiniteNumber(league.currentGameDay) ||
    league.currentGameDay < 1 ||
    !isFiniteNumber(league.simIntervalHours) ||
    league.simIntervalHours <= 0 ||
    !isFiniteNumber(league.salaryCap) ||
    league.salaryCap <= 0 ||
    typeof league.nextSimTimestamp !== 'string' ||
    Number.isNaN(Date.parse(league.nextSimTimestamp)) ||
    !isOptionNumber(league.draftTimerMinutes) ||
    !isOptionNumber(league.inactivitySeasons) ||
    !isOptionBoolean(league.serverManagedClock) ||
    !isOptionBoolean(league.multiplayer) ||
    !isOptionString(league.clockPausedAt) ||
    !isOptionString(league.commissionerUserId)
  ) {
    return 'This backup has invalid league settings.';
  }
  if (league.clockCommand !== undefined) {
    const command = league.clockCommand;
    if (
      !isRecord(command) ||
      typeof command.action !== 'string' ||
      !CLOCK_ACTIONS.has(command.action) ||
      typeof command.requestedAt !== 'string' ||
      typeof command.requestedBy !== 'string'
    ) {
      return 'This backup has invalid league settings.';
    }
  }
  if (!Array.isArray(snapshot.teams) || snapshot.teams.length === 0) {
    return 'This backup is missing teams.';
  }
  const teamIds = new Set<string>();
  for (let i = 0; i < snapshot.teams.length; i++) {
    const problem = teamProblem(snapshot.teams[i], i);
    if (problem) return problem;
    const id = snapshot.teams[i].id;
    if (teamIds.has(id)) return 'This backup has duplicate team ids.';
    teamIds.add(id);
  }
  if (typeof snapshot.userTeamId !== 'string' || !teamIds.has(snapshot.userTeamId)) {
    return 'This backup does not match a team to your franchise.';
  }
  if (!Array.isArray(snapshot.players) || snapshot.players.length === 0) {
    return 'This backup is missing players.';
  }
  const playerIds = new Set<string>();
  for (let i = 0; i < snapshot.players.length; i++) {
    const problem = playerProblem(snapshot.players[i], i, teamIds);
    if (problem) return problem;
    const id = snapshot.players[i].id;
    if (playerIds.has(id)) return 'This backup has duplicate player ids.';
    playerIds.add(id);
  }
  if (!snapshot.players.some((p) => p.teamId === snapshot.userTeamId)) {
    return 'Your franchise has no players in this backup.';
  }
  if (!Array.isArray(snapshot.schedule)) return 'This backup is missing the schedule.';
  for (let i = 0; i < snapshot.schedule.length; i++) {
    const game = snapshot.schedule[i];
    if (
      !isRecord(game) ||
      !isNonEmptyString(game.id) ||
      !isFiniteNumber(game.gameDay) ||
      typeof game.played !== 'boolean' ||
      !isOptionNumber(game.homeScore) ||
      !isOptionNumber(game.awayScore) ||
      !isOptionBoolean(game.forfeit) ||
      !isNonEmptyString(game.homeTeamId) ||
      !isNonEmptyString(game.awayTeamId) ||
      !teamIds.has(game.homeTeamId) ||
      !teamIds.has(game.awayTeamId)
    ) {
      return 'This backup has a damaged schedule.';
    }
  }
  const raw = snapshot as unknown as Record<string, unknown>;
  if (snapshot.news !== undefined) {
    if (!Array.isArray(snapshot.news) || snapshot.news.some(newsProblem)) {
      return 'This backup has damaged news.';
    }
  }
  if (!isOptionString(raw.newsSeenKey)) return 'This backup has damaged news.';
  if (snapshot.watchlistIds !== undefined && !isStringArray(snapshot.watchlistIds)) {
    return 'This backup has a damaged watchlist.';
  }
  if (snapshot.futurePicks !== undefined) {
    if (
      !Array.isArray(snapshot.futurePicks) ||
      snapshot.futurePicks.some((pick) => futurePickProblem(pick, teamIds))
    ) {
      return 'This backup has damaged future draft picks.';
    }
  }
  if (snapshot.lotteryHistory !== undefined) {
    if (
      !Array.isArray(snapshot.lotteryHistory) ||
      snapshot.lotteryHistory.some(lotteryHistoryProblem)
    ) {
      return 'This backup has damaged lottery history.';
    }
  }
  if (snapshot.history !== undefined) {
    if (!Array.isArray(snapshot.history) || snapshot.history.some(historyProblem)) {
      return 'This backup has damaged season history.';
    }
  }
  if (snapshot.hallOfFame !== undefined) {
    if (!Array.isArray(snapshot.hallOfFame) || snapshot.hallOfFame.some(hallOfFameProblem)) {
      return 'This backup has a damaged Hall of Fame.';
    }
  }
  if (snapshot.seasonGoals !== undefined) {
    if (!Array.isArray(snapshot.seasonGoals) || snapshot.seasonGoals.some(goalProblem)) {
      return 'This backup has damaged season goals.';
    }
  }
  if (snapshot.tradeHistory !== undefined) {
    if (!Array.isArray(snapshot.tradeHistory) || snapshot.tradeHistory.some(tradeHistoryProblem)) {
      return 'This backup has damaged trade history.';
    }
  }
  if (snapshot.waivers !== undefined) {
    if (!Array.isArray(snapshot.waivers) || snapshot.waivers.some(waiverProblem)) {
      return 'This backup has damaged waiver data.';
    }
  }
  if (snapshot.pendingTradeOffer !== undefined && snapshot.pendingTradeOffer !== null) {
    if (offerProblem(snapshot.pendingTradeOffer)) return 'This backup has a damaged trade offer.';
  }
  if (snapshot.pendingTradeOffers !== undefined) {
    if (!Array.isArray(snapshot.pendingTradeOffers) || snapshot.pendingTradeOffers.some(offerProblem)) {
      return 'This backup has damaged trade offers.';
    }
  }
  if (snapshot.pendingCpuTrades !== undefined) {
    if (!Array.isArray(snapshot.pendingCpuTrades) || snapshot.pendingCpuTrades.some(cpuTradeProblem)) {
      return 'This backup has damaged pending trades.';
    }
  }
  if (snapshot.pendingUserTrades !== undefined) {
    if (!Array.isArray(snapshot.pendingUserTrades) || snapshot.pendingUserTrades.some(userTradeProblem)) {
      return 'This backup has damaged pending trades.';
    }
  }
  if (snapshot.pendingThreeTeamTrades !== undefined) {
    if (
      !Array.isArray(snapshot.pendingThreeTeamTrades) ||
      snapshot.pendingThreeTeamTrades.some(threeTeamTradeProblem)
    ) {
      return 'This backup has damaged pending trades.';
    }
  }
  if (snapshot.leagueAlerts !== undefined) {
    if (!Array.isArray(snapshot.leagueAlerts) || snapshot.leagueAlerts.some(leagueAlertProblem)) {
      return 'This backup has damaged league alerts.';
    }
  }
  if (raw.prospectScouting !== undefined) {
    if (
      !isRecord(raw.prospectScouting) ||
      Object.values(raw.prospectScouting).some(
        (entry) =>
          !isRecord(entry) ||
          !isFiniteNumber(entry.visits) ||
          !isFiniteNumber(entry.lastWindow)
      )
    ) {
      return 'This backup has damaged scouting data.';
    }
  }
  if (snapshot.playoffs !== undefined && snapshot.playoffs !== null) {
    if (playoffsProblem(snapshot.playoffs)) return 'This backup has damaged playoff data.';
  }
  if (snapshot.offseason !== undefined && snapshot.offseason !== null) {
    if (offseasonProblem(snapshot.offseason, teamIds)) {
      return 'This backup has damaged offseason data.';
    }
  }
  if (snapshot.draftPreview !== undefined && snapshot.draftPreview !== null) {
    if (draftPreviewProblem(snapshot.draftPreview, teamIds)) {
      return 'This backup has damaged draft data.';
    }
  }
  return null;
}

/** Validates pasted backup text. Returns a migrated snapshot or a clear error. */
export function validateBackupText(raw: string): { snapshot?: LeagueSnapshot; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { error: 'Paste backup text first.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: 'This is not valid backup text. Paste the full backup.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'This backup does not contain a league save.' };
  }
  const candidate = parsed as Partial<LeagueSnapshot>;
  if (!candidate.league || typeof candidate.league !== 'object') {
    return { error: 'This backup is missing league details.' };
  }
  if (candidate.league.multiplayer === true) {
    return {
      error: 'Shared league saves cannot be restored here. Export a Single Player backup instead.',
    };
  }
  if (!Array.isArray(candidate.teams) || candidate.teams.length === 0) {
    return { error: 'This backup is missing teams.' };
  }
  if (!Array.isArray(candidate.players)) {
    return { error: 'This backup is missing players.' };
  }
  if (!Array.isArray(candidate.schedule)) {
    return { error: 'This backup is missing the schedule.' };
  }
  if (
    typeof candidate.userTeamId !== 'string' ||
    !candidate.teams.some((team) => isRecord(team) && team.id === candidate.userTeamId)
  ) {
    return { error: 'This backup does not match a team to your franchise.' };
  }
  let migrated: LeagueSnapshot;
  try {
    migrated = migrateSnapshot(candidate as LeagueSnapshot);
  } catch {
    return { error: 'This backup could not be loaded.' };
  }
  const problem = snapshotProblem(migrated);
  if (problem) return { error: problem };
  return { snapshot: migrated };
}

/**
 * Rewrites a validated backup into an isolated single-player save: local-only
 * mode, a fresh local id, no cloud revision/clock state, no GM ownership or
 * push tokens, and no notification queue from another device.
 */
export function sanitizeRestoredSnapshot(snapshot: LeagueSnapshot): LeagueSnapshot {
  const league = {
    ...snapshot.league,
    // Local league id (same shape as a new single-player save), never a
    // `pending-` cloud id or the backup's original shared-league code.
    id: `league-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    multiplayer: false,
  };
  delete league.serverManagedClock;
  delete league.clockPausedAt;
  delete league.idlePausedAt;
  delete league.commissionerUserId;
  delete league.clockCommand;
  const teams = snapshot.teams.map((team) => {
    const clean: Team = { ...team, ownerUserId: null };
    delete clean.draftPushToken;
    delete clean.draftWatchlistIds;
    return clean;
  });
  const clean: LeagueSnapshot = {
    ...snapshot,
    league,
    teams,
    leagueAlerts: [],
    lastSyncedAt: new Date().toISOString(),
  };
  delete clean.cloudRev;
  delete clean.sharedBoxScores;
  return clean;
}
