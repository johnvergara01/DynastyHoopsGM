import { overallTierLabel } from '../utils/grades';
import { Player, PlayerRatings } from './types';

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

const ELITE = 87; // A- or better in grades.ts

/**
 * Builds skill labels from the attributes that grade A- or better.
 * Attributes below A- never add a label, so the archetype shows only what
 * the player is actually elite at.
 */
function eliteStrengthLabels(r: PlayerRatings): string[] {
  const out: string[] = [];
  const elite = (value: number) => value >= ELITE;

  // Inside scoring.
  if (elite(r.finishing) && elite(r.closeRange)) out.push('Inside Scorer');
  else if (elite(r.finishing)) out.push('Finisher');
  else if (elite(r.closeRange)) out.push('Post Scorer');

  // Jump shooting and perimeter defense. Three-point shooting plus perimeter
  // defense or steals makes a 3&D label; both skills are elite by definition.
  const three = elite(r.threePoint);
  const perim = elite(r.perimeterDefense);
  const steals = elite(r.steals);
  const threeAndD = three && (perim || steals);
  if (threeAndD) out.push('3&D');
  else if (three) out.push('Sharpshooter');
  if (elite(r.midRange)) out.push('Mid-Range Scorer');
  if (elite(r.freeThrow)) out.push('Free-Throw Shooter');

  // Playmaking.
  if (elite(r.passing) && elite(r.ballHandling)) out.push('Floor General');
  else if (elite(r.passing)) out.push('Passer');
  else if (elite(r.ballHandling)) out.push('Ball Handler');
  if (elite(r.offenseIQ)) out.push('High Offensive IQ');

  // Defense.
  if (!threeAndD) {
    if (perim && steals) out.push('Lockdown Defender');
    else if (perim) out.push('Perimeter Defender');
    else if (steals) out.push('Ball Hawk');
  }
  if (elite(r.blocks)) out.push('Rim Protector');
  else if (elite(r.interiorDefense)) out.push('Interior Defender');
  if (elite(r.defenseIQ)) out.push('High Defensive IQ');

  // Rebounding.
  if (elite(r.defensiveRebounding) && elite(r.offensiveRebounding)) {
    out.push('Dominant Rebounder');
  } else if (elite(r.defensiveRebounding)) {
    out.push('Glass Cleaner');
  } else if (elite(r.offensiveRebounding)) {
    out.push('Offensive Rebounder');
  }

  // Athleticism and motor.
  if (elite(r.speed) && elite(r.vertical)) out.push('Athletic Freak');
  else if (elite(r.speed)) out.push('Speedster');
  else if (elite(r.vertical)) out.push('High Flyer');
  if (elite(r.strength)) out.push('Enforcer');
  if (elite(r.hustle)) out.push('Hustler');
  if (elite(r.stamina)) out.push('Marathon Man');
  if (elite(r.durability)) out.push('Iron Man');

  return out;
}

/**
 * Derives a two-part NBA-style archetype label:
 *  1. Skill style built only from attributes graded A- or better (87+).
 *     Every elite attribute contributes a skill label, and no sub-A-
 *     attribute adds one. For example, passing and ball handling at A with
 *     no other A- attributes reads "Floor General", without any other skill.
 *  2. Overall tier from the overall color band (97+ MVP, 90-96 Superstar,
 *     83-89 All-Star, 73-82 Starter, 66-72 Rotation, 65 and under Reserve).
 */
export function getPlayerArchetype(player: Player): string {
  const r = player.ratings;
  const wing = isWingRole(player);
  const big = isBigRole(player);
  const roleLabel = big ? 'Big' : wing ? 'Wing' : 'Guard';
  const tier = overallTierLabel(r.overall);

  const strengths = eliteStrengthLabels(r);
  if (strengths.length > 0) return `${strengths.join(' & ')} ${tier}`;

  // Honest fallbacks when no attribute reaches A-.
  if (player.age <= 22 && r.potential >= ELITE) return `Upside ${tier}`;
  if (r.overall >= 83) return `Balanced ${tier}`;
  return `${tier} ${roleLabel}`;
}
