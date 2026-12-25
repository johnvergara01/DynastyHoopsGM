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

// The 21 graded attributes. `overall`, `potential` and any hidden ratings are
// not graded skill attributes and never count toward the elite total.
type GradedAttribute =
  | 'finishing'
  | 'closeRange'
  | 'midRange'
  | 'threePoint'
  | 'freeThrow'
  | 'passing'
  | 'ballHandling'
  | 'offenseIQ'
  | 'perimeterDefense'
  | 'interiorDefense'
  | 'steals'
  | 'blocks'
  | 'defenseIQ'
  | 'offensiveRebounding'
  | 'defensiveRebounding'
  | 'speed'
  | 'strength'
  | 'vertical'
  | 'hustle'
  | 'stamina'
  | 'durability';

interface SkillLabel {
  label: string;
  /** Average rating of the elite attributes that make up this label. */
  score: number;
}

/**
 * Builds skill labels from the attributes that grade A- or better.
 * Attributes below A- never add a label, so the archetype shows only what
 * the player is actually elite at.
 *
 * Closely related elite skills merge into one label. When a player has more
 * than three elite attributes, only the two highest-scoring labels are kept.
 */
function eliteStrengthLabels(
  r: PlayerRatings,
  wing: boolean,
  big: boolean
): SkillLabel[] {
  const out: SkillLabel[] = [];
  const used = new Set<GradedAttribute>();
  const has = (attr: GradedAttribute) => r[attr] >= ELITE && !used.has(attr);

  // Adds a label and marks every listed attribute that is elite as used, so a
  // later single-skill label cannot repeat it.
  const add = (label: string, attrs: GradedAttribute[]) => {
    const picked = attrs.filter((attr) => has(attr));
    if (picked.length === 0) return;
    for (const attr of picked) used.add(attr);
    const score = picked.reduce((sum, attr) => sum + r[attr], 0) / picked.length;
    out.push({ label, score });
  };

  // Inside scoring and scoring combinations.
  if (has('passing') && has('finishing') && has('vertical')) {
    // A player who can throw the lob and also finish it at the rim.
    add('Lobber and Jammer', ['passing', 'finishing', 'vertical']);
  } else if (big && has('finishing') && has('blocks')) {
    // A big who scores inside and protects the rim.
    add('Two-Way Big', [
      'finishing',
      'closeRange',
      'blocks',
      'interiorDefense',
    ]);
  } else if (has('finishing') && has('midRange') && has('threePoint')) {
    // All three levels of scoring: also absorbs close-range scoring and
    // free-throw shooting when elite.
    add('Three-Level Scorer', [
      'finishing',
      'closeRange',
      'midRange',
      'threePoint',
      'freeThrow',
    ]);
  }
  if (has('finishing') && has('closeRange')) {
    add('Inside Scorer', ['finishing', 'closeRange']);
  } else if (big && has('finishing') && has('vertical')) {
    // A big who finishes above the rim on lobs and put-backs.
    add('Lob Threat', ['finishing', 'vertical', 'closeRange']);
  } else if (has('finishing') && has('strength') && has('speed')) {
    // A strong, fast finisher who runs through defenders.
    add('Freight Train', ['finishing', 'strength', 'speed']);
  } else if (has('finishing') && (has('speed') || has('vertical'))) {
    // Finishing with elite speed or bounce is a downhill slasher.
    add('Slasher', ['finishing', 'speed', 'vertical']);
  } else if (has('finishing') && has('strength')) {
    add('Bruiser', ['finishing', 'strength']);
  } else if (
    has('finishing') &&
    has('ballHandling') &&
    !has('passing') &&
    !has('midRange')
  ) {
    // A finisher with elite handle who is not a passer or pull-up shooter.
    add('Crafty Finisher', ['finishing', 'ballHandling']);
  } else if (has('finishing') && has('offensiveRebounding')) {
    // A finisher who scores right after an offensive board.
    add('Put-Back Finisher', ['finishing', 'offensiveRebounding']);
  } else if (has('finishing') && has('freeThrow')) {
    // A finisher who draws fouls and makes the free throws.
    add('And-One Finisher', ['finishing', 'freeThrow']);
  } else if (has('finishing')) {
    add('Finisher', ['finishing']);
  } else if (has('closeRange') && has('midRange')) {
    // Scoring from both the post and the mid-range.
    add('Post-Up Scorer', ['closeRange', 'midRange', 'strength']);
  } else if (has('closeRange')) {
    // A post scorer with elite strength uses it on the block.
    add('Post Scorer', ['closeRange', 'strength']);
  }

  // Jump shooting and perimeter defense. Three-point shooting plus perimeter
  // defense or steals makes a 3&D label; both skills are elite by definition.
  const three = has('threePoint');
  const perim = has('perimeterDefense');
  const steals = has('steals');
  if (three && has('midRange')) {
    // Elite three-point and mid-range shooting without elite finishing.
    add('Perimeter Scorer', ['threePoint', 'midRange', 'freeThrow']);
  } else if (three && big) {
    // A big man who shoots the three stretches the floor.
    add('Stretch Big', ['threePoint', 'freeThrow']);
  } else if (three && (perim || steals)) {
    add('3&D', ['threePoint', 'perimeterDefense', 'steals']);
  } else if (three) add('Sharpshooter', ['threePoint', 'freeThrow']);
  if (has('midRange') && has('ballHandling')) {
    // A shot creator scores off the dribble from mid-range.
    add('Shot Creator', ['midRange', 'ballHandling', 'freeThrow']);
  } else if (has('midRange')) {
    add('Mid-Range Scorer', ['midRange', 'freeThrow']);
  }
  if (has('freeThrow')) add('Free-Throw Shooter', ['freeThrow']);

  // Playmaking.
  if (has('passing') && has('ballHandling')) {
    // Floor General also absorbs elite offensive IQ.
    add('Floor General', ['passing', 'ballHandling', 'offenseIQ']);
  } else if (wing && has('passing')) {
    // A wing who runs the offense from the perimeter.
    add('Point Forward', ['passing', 'offenseIQ']);
  } else if (big && has('passing')) {
    // A big who runs the offense from the post or the top of the key.
    add('Point Center', ['passing', 'offenseIQ']);
  } else if (has('passing') && has('offenseIQ')) {
    // Elite passing with elite offensive IQ runs the whole offense.
    add('Offensive Hub', ['passing', 'offenseIQ']);
  } else if (has('passing') && has('steals')) {
    // Passing and active hands on both ends.
    add('Two-Way Playmaker', ['passing', 'steals']);
  } else if (has('passing') && has('defensiveRebounding')) {
    // Grabbing a defensive board and passing ahead starts the break.
    add('Outlet Passer', ['passing', 'defensiveRebounding']);
  } else if (has('passing')) {
    add('Passer', ['passing']);
  }
  if (has('ballHandling') && has('speed')) {
    // A quick guard who breaks down the defense off the dribble.
    add('Breakdown Artist', ['ballHandling', 'speed']);
  } else if (has('ballHandling')) {
    add('Ball Handler', ['ballHandling']);
  }
  if (has('offenseIQ')) add('High Offensive IQ', ['offenseIQ']);

  // Defense.
  const perimLeft = has('perimeterDefense');
  const stealsLeft = has('steals');
  const defIQ = has('defenseIQ');
  if (perimLeft && stealsLeft) {
    // Lockdown Defender also absorbs elite defensive IQ.
    add('Lockdown Defender', ['perimeterDefense', 'steals', 'defenseIQ']);
  } else if ((perimLeft || stealsLeft) && defIQ) {
    // Perimeter defense or steals with elite defensive IQ is a stopper.
    add('Defensive Stopper', ['perimeterDefense', 'steals', 'defenseIQ']);
  } else if (stealsLeft && has('speed')) {
    // Quick hands and quick feet turn steals into easy points.
    add('Pickpocket', ['steals', 'speed']);
  } else if (stealsLeft && has('hustle')) {
    // Non-stop effort plus active hands creates extra possessions.
    add('Pest', ['steals', 'hustle']);
  } else if (perimLeft && has('speed')) {
    // Perimeter defense with elite speed chases guards off the line.
    add('Chaser', ['perimeterDefense', 'speed']);
  } else if (perimLeft && has('hustle')) {
    // Perimeter defense with a non-stop motor never gives up on a play.
    add('Perimeter Pest', ['perimeterDefense', 'hustle']);
  } else if (perimLeft) {
    add('Perimeter Defender', ['perimeterDefense']);
  } else if (stealsLeft) {
    add('Ball Hawk', ['steals']);
  }
  if (has('blocks') && has('defensiveRebounding')) {
    // Elite rim protection plus defensive glass control owns the paint.
    add('Paint Protector', ['blocks', 'interiorDefense', 'defensiveRebounding']);
  } else if (has('blocks') && has('defenseIQ')) {
    // Shot blocking plus elite defensive IQ anchors the whole defense.
    add('Defensive Anchor', ['blocks', 'interiorDefense', 'defenseIQ']);
  } else if (has('blocks') && has('vertical')) {
    // Shot blocking with elite bounce.
    add('Shot Blocker', ['blocks', 'interiorDefense', 'vertical']);
  } else if (has('blocks')) {
    add('Rim Protector', ['blocks', 'interiorDefense']);
  } else if (has('interiorDefense') && has('defensiveRebounding')) {
    // Interior defense and the defensive glass hold the paint together.
    add('Interior Anchor', ['interiorDefense', 'defensiveRebounding', 'strength']);
  } else if (has('interiorDefense') && has('strength')) {
    // Holding the post needs strength as well as interior defense.
    add('Post Defender', ['interiorDefense', 'strength']);
  } else if (has('interiorDefense')) {
    add('Interior Defender', ['interiorDefense']);
  }
  if (has('defenseIQ')) add('High Defensive IQ', ['defenseIQ']);

  // Rebounding.
  if (has('defensiveRebounding') && has('offensiveRebounding')) {
    add('Dominant Rebounder', ['defensiveRebounding', 'offensiveRebounding', 'strength']);
  } else if (has('defensiveRebounding')) {
    // Boxing out for boards with elite strength.
    add('Glass Cleaner', ['defensiveRebounding', 'strength']);
  } else if (has('offensiveRebounding') && has('hustle')) {
    // Chasing misses with a non-stop motor creates second chances.
    add('Second-Chance Specialist', ['offensiveRebounding', 'hustle', 'strength']);
  } else if (has('offensiveRebounding')) {
    add('Offensive Rebounder', ['offensiveRebounding', 'strength']);
  }

  // Athleticism and motor.
  const speedLeft = has('speed');
  const verticalLeft = has('vertical');
  if (speedLeft && verticalLeft) add('Athletic Freak', ['speed', 'vertical']);
  else if (speedLeft && has('stamina')) add('Track Star', ['speed', 'stamina']);
  else if (speedLeft) add('Speedster', ['speed']);
  else if (verticalLeft) add('High Flyer', ['vertical']);
  if (has('strength')) add('Enforcer', ['strength']);
  if (has('hustle') && has('stamina')) {
    // Hustle plus a non-stop motor.
    add('High Motor', ['hustle', 'stamina']);
  } else if (has('hustle')) {
    add('Hustler', ['hustle']);
  }
  if (has('stamina') && has('durability')) {
    // A player who never gets tired and never misses games.
    add('Workhorse', ['stamina', 'durability']);
  } else if (has('stamina')) {
    add('Marathon Man', ['stamina']);
  }
  if (has('durability')) add('Iron Man', ['durability']);

  // Every player shows at most two labels. Keep the two best labels, ranked
  // by average elite rating; ties keep the category order above.
  if (out.length > 2) {
    return [...out].sort((a, b) => b.score - a.score).slice(0, 2);
  }
  return out;
}

/**
 * Adjective forms for pair labels. When two labels are shown, the one with
 * the higher priority becomes the modifier, so "Sharpshooter" + "Floor
 * General" reads "Sharpshooting Floor General". Labels without an entry
 * stay after " & ".
 */
const SKILL_MODIFIERS: Record<string, { modifier: string; priority: number }> = {
  Sharpshooter: { modifier: 'Sharpshooting', priority: 5 },
  '3&D': { modifier: '3-and-D', priority: 5 },
  'Ball Handler': { modifier: 'Ball-Handling', priority: 4 },
  Passer: { modifier: 'Passing', priority: 4 },
  Bruiser: { modifier: 'Bruising', priority: 3 },
  Finisher: { modifier: 'Finishing', priority: 2 },
  Slasher: { modifier: 'Slashing', priority: 1 },
  'High Flyer': { modifier: 'High-Flying', priority: 6 },
  Speedster: { modifier: 'Speedy', priority: 6 },
  'Athletic Freak': { modifier: 'Athletic', priority: 6 },
  Hustler: { modifier: 'Hustling', priority: 3 },
  'High Motor': { modifier: 'High-Motor', priority: 3 },
  'Rim Protector': { modifier: 'Rim-Protecting', priority: 4 },
  'Paint Protector': { modifier: 'Paint-Protecting', priority: 4 },
  'Shot Blocker': { modifier: 'Shot-Blocking', priority: 4 },
  'Lockdown Defender': { modifier: 'Lockdown', priority: 4 },
  'Ball Hawk': { modifier: 'Ball-Hawking', priority: 5 },
  'Perimeter Defender': { modifier: 'Perimeter-Defending', priority: 4 },
  'Glass Cleaner': { modifier: 'Glass-Cleaning', priority: 3 },
  Workhorse: { modifier: 'Workhorse', priority: 3 },
  'Iron Man': { modifier: 'Iron-Man', priority: 3 },
};

/** Joins skill labels, turning a clear two-label pair into one phrase. */
function joinSkillLabels(labels: string[]): string {
  if (labels.length === 2) {
    const [a, b] = labels;
    const ma = SKILL_MODIFIERS[a];
    const mb = SKILL_MODIFIERS[b];
    if (ma && mb) {
      return ma.priority >= mb.priority ? `${ma.modifier} ${b}` : `${mb.modifier} ${a}`;
    }
    if (ma) return `${ma.modifier} ${b}`;
    if (mb) return `${mb.modifier} ${a}`;
  }
  return labels.join(' & ');
}

/**
 * Derives a two-part NBA-style archetype label:
 *  1. Skill style built only from attributes graded A- or better (87+).
 *     Every elite attribute contributes a skill label, and no sub-A-
 *     attribute adds one. For example, passing and ball handling at A with
 *     no other A- attributes reads "Floor General", without any other skill.
 *     A player always shows at most two labels: the two best by average
 *     elite rating.
 *  2. Overall tier from the overall color band (97+ MVP, 90-96 Superstar,
 *     83-89 All-Star, 73-82 Starter, 66-72 Rotation, 65 and under Reserve).
 */
export function getPlayerArchetype(player: Player): string {
  const r = player.ratings;
  const wing = isWingRole(player);
  const big = isBigRole(player);
  const roleLabel = big ? 'Big' : wing ? 'Wing' : 'Guard';
  const tier = overallTierLabel(r.overall);

  const strengths = eliteStrengthLabels(r, wing, big);
  if (strengths.length > 0) {
    return `${joinSkillLabels(strengths.map((s) => s.label))} ${tier}`;
  }

  // Honest fallbacks when no attribute reaches A-.
  if (player.age <= 22 && r.potential >= ELITE) return `Upside ${tier}`;
  if (r.overall >= 83) return `Balanced ${tier}`;
  return `${tier} ${roleLabel}`;
}
