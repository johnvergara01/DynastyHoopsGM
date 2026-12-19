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
 * Derives a concise NBA-style archetype label highlighting only the skills
 * a player is genuinely good (82+) or elite (87+, A-) at.
 */
export function getPlayerArchetype(player: Player): string {
  const r = player.ratings;
  const wing = isWingRole(player);
  const big = isBigRole(player);
  const roleLabel = big ? 'Big' : wing ? 'Wing' : 'Guard';

  const scoringPeak = Math.max(r.finishing, r.closeRange, r.midRange, r.threePoint);
  const perimDef = (r.perimeterDefense + r.steals) / 2;
  const intDef = (r.interiorDefense + r.blocks) / 2;

  // Elite two-way stars
  if (r.overall >= ELITE && scoringPeak >= ELITE && (perimDef >= GOOD || intDef >= GOOD)) {
    return 'Two-Way Superstar';
  }

  if (big) {
    if (r.threePoint >= GOOD && (r.blocks >= ELITE || r.interiorDefense >= ELITE)) {
      return 'Stretch Rim Protector';
    }
    if (scoringPeak >= ELITE && (r.interiorDefense >= ELITE || r.blocks >= ELITE)) {
      return 'Two-Way Big';
    }
    if (r.threePoint >= ELITE) return 'Stretch Big';
    if (r.blocks >= ELITE || r.interiorDefense >= ELITE) return 'Rim Protector';
    if (r.defensiveRebounding >= ELITE || r.offensiveRebounding >= ELITE) {
      return 'Glass-Cleaning Big';
    }
    if (r.closeRange >= ELITE && r.finishing >= GOOD) return 'Post Scorer';
    if (r.finishing >= ELITE && (r.vertical >= GOOD || r.speed >= 78)) return 'Rim Runner';
    if (r.interiorDefense >= GOOD && r.defensiveRebounding >= GOOD) {
      return 'Defensive Anchor';
    }
  } else if (wing) {
    if (r.threePoint >= GOOD && r.perimeterDefense >= GOOD) return '3&D Wing';
    if (scoringPeak >= ELITE && r.perimeterDefense >= ELITE) return 'Two-Way Wing';
    if (r.finishing >= ELITE && r.perimeterDefense >= GOOD) return 'Two-Way Slasher';
    if (r.perimeterDefense >= ELITE || (r.perimeterDefense >= GOOD && r.steals >= ELITE)) {
      return 'Lockdown Wing';
    }
    if (r.threePoint >= ELITE) return 'Sharpshooting Wing';
    if (r.finishing >= ELITE && (r.speed >= GOOD || r.vertical >= GOOD)) return 'Slashing Wing';
    if (r.midRange >= ELITE && r.ballHandling >= GOOD) return 'Shot-Creating Wing';
    if (r.threePoint >= GOOD) return '3PT Wing';
  } else {
    // Guards (PG / SG)
    if (r.passing >= ELITE && r.ballHandling >= ELITE && perimDef >= GOOD) {
      return 'Two-Way Floor General';
    }
    if (r.threePoint >= GOOD && r.perimeterDefense >= GOOD) return '3&D Guard';
    if (r.passing >= GOOD && r.ballHandling >= ELITE && (r.threePoint >= ELITE || r.midRange >= ELITE)) {
      return 'Playmaking Shot Creator';
    }
    if (r.passing >= ELITE && r.ballHandling >= GOOD) return 'Floor General';
    if (r.perimeterDefense >= ELITE || (r.perimeterDefense >= GOOD && r.steals >= ELITE)) {
      return 'Lockdown Guard';
    }
    if (r.finishing >= ELITE && r.speed >= GOOD) return 'Slashing Guard';
    if (r.threePoint >= ELITE) return 'Sharpshooter';
    if (r.ballHandling >= ELITE && (r.midRange >= GOOD || r.finishing >= GOOD)) {
      return 'Shot Creator';
    }
    if (r.threePoint >= GOOD) return '3PT Specialist';
  }

  // Honest fallbacks when no skill reaches GOOD/ELITE
  if (player.age <= 22 && r.potential >= ELITE) return `Upside ${roleLabel}`;
  if (r.hustle >= GOOD) return `Energy ${roleLabel}`;
  if (r.overall >= 76) return `Balanced ${roleLabel}`;
  return `Depth ${roleLabel}`;
}
