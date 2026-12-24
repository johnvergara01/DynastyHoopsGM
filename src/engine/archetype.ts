import { overallTierLabel } from '../utils/grades';
import { Player } from './types';

function isWingRole(p: Player): boolean {
  if (p.position === 'SF') return true;
  if (p.position === 'SG' && (p.heightInches >= 78 || p.secondaryPosition === 'SF')) {
    return true;
  }
  return false;
}

function isBigRole(p: Player): boolean {
  return p.position === 'PF' || p.position === 'C';
}

const ELITE = 87; // A- threshold in grades.ts
const GOOD = 82;  // Solid B supporting threshold

/**
 * Derives a two-part NBA-style archetype label:
 *  1. Skill style from the player's main strengths (for example 2-Way,
 *     3&D, Sharpshooting, Floor General, Rim Protector).
 *  2. Overall tier from the overall color band (97+ MVP, 90-96 Superstar,
 *     83-89 All-Star, 73-82 Starter, 66-72 Rotation, 65 and under Reserve).
 * A 98 overall scorer with strong defense reads "2-Way MVP".
 */
export function getPlayerArchetype(player: Player): string {
  const r = player.ratings;
  const wing = isWingRole(player);
  const big = isBigRole(player);
  const roleLabel = big ? 'Big' : wing ? 'Wing' : 'Guard';
  const tier = overallTierLabel(r.overall);

  const scoringPeak = Math.max(r.finishing, r.closeRange, r.midRange, r.threePoint);
  const perimDef = (r.perimeterDefense + r.steals) / 2;
  const intDef = (r.interiorDefense + r.blocks) / 2;

  let style: string | null = null;

  // Elite two-way players: strong scoring plus strong defense.
  if (r.overall >= ELITE && scoringPeak >= ELITE && (perimDef >= GOOD || intDef >= GOOD)) {
    style = '2-Way';
  } else if (big) {
    if (r.threePoint >= GOOD && (r.blocks >= ELITE || r.interiorDefense >= ELITE)) {
      style = 'Stretch Defender';
    } else if (scoringPeak >= ELITE && (r.interiorDefense >= ELITE || r.blocks >= ELITE)) {
      style = '2-Way';
    } else if (r.threePoint >= ELITE) {
      style = 'Stretch Big';
    } else if (r.blocks >= ELITE || r.interiorDefense >= ELITE) {
      style = 'Rim Protector';
    } else if (r.defensiveRebounding >= ELITE || r.offensiveRebounding >= ELITE) {
      style = 'Glass Cleaner';
    } else if (r.closeRange >= ELITE && r.finishing >= GOOD) {
      style = 'Post Scorer';
    } else if (r.finishing >= ELITE && (r.vertical >= GOOD || r.speed >= 78)) {
      style = 'Rim Runner';
    } else if (r.interiorDefense >= GOOD && r.defensiveRebounding >= GOOD) {
      style = 'Defensive Anchor';
    }
  } else if (wing) {
    if (r.threePoint >= GOOD && r.perimeterDefense >= GOOD) {
      style = '3&D';
    } else if (scoringPeak >= ELITE && r.perimeterDefense >= ELITE) {
      style = '2-Way';
    } else if (r.finishing >= ELITE && r.perimeterDefense >= GOOD) {
      style = '2-Way';
    } else if (r.perimeterDefense >= ELITE || (r.perimeterDefense >= GOOD && r.steals >= ELITE)) {
      style = 'Lockdown';
    } else if (r.threePoint >= ELITE) {
      style = 'Sharpshooting';
    } else if (r.finishing >= ELITE && (r.speed >= GOOD || r.vertical >= GOOD)) {
      style = 'Slasher';
    } else if (r.midRange >= ELITE && r.ballHandling >= GOOD) {
      style = 'Shot Creator';
    } else if (r.threePoint >= GOOD) {
      style = 'Spot-Up';
    }
  } else {
    // Guards (PG / SG)
    if (r.passing >= ELITE && r.ballHandling >= ELITE && perimDef >= GOOD) {
      style = '2-Way';
    } else if (r.threePoint >= GOOD && r.perimeterDefense >= GOOD) {
      style = '3&D';
    } else if (r.passing >= GOOD && r.ballHandling >= ELITE && (r.threePoint >= ELITE || r.midRange >= ELITE)) {
      style = 'Playmaking';
    } else if (r.passing >= ELITE && r.ballHandling >= GOOD) {
      style = 'Floor General';
    } else if (r.perimeterDefense >= ELITE || (r.perimeterDefense >= GOOD && r.steals >= ELITE)) {
      style = 'Lockdown';
    } else if (r.finishing >= ELITE && r.speed >= GOOD) {
      style = 'Slasher';
    } else if (r.threePoint >= ELITE) {
      style = 'Sharpshooting';
    } else if (r.ballHandling >= ELITE && (r.midRange >= GOOD || r.finishing >= GOOD)) {
      style = 'Shot Creator';
    } else if (r.threePoint >= GOOD) {
      style = 'Spot-Up';
    }
  }

  if (style) return `${style} ${tier}`;

  // Honest fallbacks when no skill reaches GOOD/ELITE.
  if (player.age <= 22 && r.potential >= ELITE) return `Upside ${tier}`;
  if (r.hustle >= GOOD) return `Energy ${tier}`;
  if (r.overall >= 83) return `Balanced ${tier}`;
  return `${tier} ${roleLabel}`;
}
