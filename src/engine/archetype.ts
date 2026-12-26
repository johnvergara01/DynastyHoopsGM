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

// The 16 graded attributes used for archetypes. `overall`, `potential`,
// free-throw shooting, offensive/defensive IQ, stamina, durability and any
// hidden ratings never count toward the elite total.
type GradedAttribute =
  | 'finishing'
  | 'closeRange'
  | 'midRange'
  | 'threePoint'
  | 'passing'
  | 'ballHandling'
  | 'perimeterDefense'
  | 'interiorDefense'
  | 'steals'
  | 'blocks'
  | 'offensiveRebounding'
  | 'defensiveRebounding'
  | 'speed'
  | 'strength'
  | 'vertical'
  | 'hustle';

type SkillLabelName =
  | 'Lobber and Jammer'
  | 'Two-Way Big'
  | 'Paint Beast'
  | 'Three-Level Scorer'
  | 'Inside-Out Scorer'
  | 'Inside Scorer'
  | 'Lob Threat'
  | 'Freight Train'
  | 'Slasher'
  | 'Bruiser'
  | 'Crafty Finisher'
  | 'Put-Back Finisher'
  | 'Finisher'
  | 'Post-Up Scorer'
  | 'Post Scorer'
  | 'Perimeter Scorer'
  | 'Stretch Big'
  | '3&D'
  | 'Sharpshooter'
  | 'Shot Creator'
  | 'Mid-Range Scorer'
  | 'Floor General'
  | 'Point Forward'
  | 'Point Center'
  | 'Two-Way Playmaker'
  | 'Outlet Passer'
  | 'Passer'
  | 'Breakdown Artist'
  | 'Ball Handler'
  | 'Versatile Defender'
  | 'Lockdown Defender'
  | 'Pickpocket'
  | 'Pest'
  | 'Chaser'
  | 'Perimeter Pest'
  | 'Perimeter Defender'
  | 'Ball Hawk'
  | 'Paint Protector'
  | 'Shot Blocker'
  | 'Rim Protector'
  | 'Interior Anchor'
  | 'Clean-Up Big'
  | 'Post Defender'
  | 'Interior Defender'
  | 'Dominant Rebounder'
  | 'Glass Cleaner'
  | 'Second-Chance Specialist'
  | 'Offensive Rebounder'
  | 'Athletic Freak'
  | 'Speedster'
  | 'High Flyer'
  | 'Enforcer'
  | 'Hustler';

interface SkillLabel {
  label: SkillLabelName;
  /** Highest rating among the elite attributes that make up this label. */
  score: number;
}

/**
 * Builds skill labels from the attributes that grade A- or better.
 * Attributes below A- never add a label, so the archetype shows only what
 * the player is actually elite at.
 *
 * Closely related elite skills merge into one label. When a player has more
 * than two skill labels, only the two highest-scoring labels are kept, and
 * those two labels merge into one combined phrase.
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
  const add = (label: SkillLabelName, attrs: GradedAttribute[]) => {
    const picked = attrs.filter((attr) => has(attr));
    if (picked.length === 0) return;
    for (const attr of picked) used.add(attr);
    const score = Math.max(...picked.map((attr) => r[attr]));
    out.push({ label, score });
  };

  // A defender who is elite at both perimeter defense and paint defense gets
  // one combined label instead of a perimeter word on a paint label.
  if ((has('perimeterDefense') || has('steals')) && (has('blocks') || has('interiorDefense'))) {
    add('Versatile Defender', [
      'perimeterDefense',
      'steals',
      'blocks',
      'interiorDefense',
      'strength',
    ]);
  }

  // Inside scoring and scoring combinations.
  if (has('passing') && has('finishing') && has('vertical')) {
    // A player who can throw the lob and also finish it at the rim.
    add('Lobber and Jammer', ['passing', 'finishing', 'vertical']);
  } else if (big && has('finishing') && has('blocks')) {
    // A big who scores inside, protects the rim, and owns the glass.
    add('Two-Way Big', [
      'finishing',
      'closeRange',
      'blocks',
      'interiorDefense',
      'defensiveRebounding',
      'offensiveRebounding',
      'strength',
    ]);
  } else if (big && has('closeRange') && has('blocks')) {
    // A post scorer and rim protector who also cleans the glass.
    add('Paint Beast', [
      'closeRange',
      'strength',
      'blocks',
      'interiorDefense',
      'defensiveRebounding',
      'offensiveRebounding',
    ]);
  } else if (
    has('midRange') &&
    has('threePoint') &&
    (has('finishing') || has('closeRange'))
  ) {
    // Elite at the rim, mid-range and three: also absorbs the other close
    // scoring attributes when elite.
    add('Three-Level Scorer', ['finishing', 'closeRange', 'midRange', 'threePoint']);
  }
  if ((has('finishing') || has('closeRange')) && has('threePoint')) {
    // Scores inside and from three-point range: an inside-out scorer.
    add('Inside-Out Scorer', ['finishing', 'closeRange', 'midRange', 'threePoint']);
  } else if (has('finishing') && has('closeRange')) {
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
  } else if (has('finishing')) {
    add('Finisher', ['finishing']);
  } else if (has('closeRange') && has('midRange')) {
    // Scoring from both the post and the mid-range.
    add('Post-Up Scorer', ['closeRange', 'midRange', 'strength', 'offensiveRebounding']);
  } else if (has('closeRange')) {
    // A post scorer with elite strength uses it on the block.
    add('Post Scorer', ['closeRange', 'strength', 'offensiveRebounding']);
  }

  // Jump shooting and perimeter defense. Three-point shooting plus perimeter
  // defense or steals makes a 3&D label; both skills are elite by definition.
  const three = has('threePoint');
  const perim = has('perimeterDefense');
  const steals = has('steals');
  if (three && has('midRange')) {
    // Elite three-point and mid-range shooting without elite finishing.
    add('Perimeter Scorer', ['threePoint', 'midRange']);
  } else if (three && big) {
    // A big man who shoots the three stretches the floor.
    add('Stretch Big', ['threePoint']);
  } else if (three && (perim || steals)) {
    add('3&D', ['threePoint', 'perimeterDefense', 'steals']);
  } else if (three) add('Sharpshooter', ['threePoint']);
  if (has('midRange') && has('ballHandling')) {
    // A shot creator scores off the dribble from mid-range.
    add('Shot Creator', ['midRange', 'ballHandling']);
  } else if (has('midRange')) {
    add('Mid-Range Scorer', ['midRange']);
  }

  // Playmaking.
  if (has('passing') && has('ballHandling')) {
    add('Floor General', ['passing', 'ballHandling']);
  } else if (wing && has('passing')) {
    // A wing who runs the offense from the perimeter.
    add('Point Forward', ['passing']);
  } else if (big && has('passing')) {
    // A big who runs the offense from the post or the top of the key.
    add('Point Center', ['passing']);
  } else if (has('passing') && has('steals')) {
    // Passing and active hands on both ends. Perimeter defense is absorbed so
    // no second defensive label stacks onto a two-way label.
    add('Two-Way Playmaker', ['passing', 'steals', 'perimeterDefense']);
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

  // Defense.
  const perimLeft = has('perimeterDefense');
  const stealsLeft = has('steals');
  if (perimLeft && stealsLeft) {
    add('Lockdown Defender', ['perimeterDefense', 'steals']);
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
  if (has('blocks') && (has('defensiveRebounding') || has('offensiveRebounding'))) {
    // Elite rim protection plus rebounding control owns the paint.
    add('Paint Protector', [
      'blocks',
      'interiorDefense',
      'defensiveRebounding',
      'offensiveRebounding',
      'strength',
    ]);
  } else if (has('blocks') && has('vertical')) {
    // Shot blocking with elite bounce.
    add('Shot Blocker', ['blocks', 'interiorDefense', 'vertical', 'strength']);
  } else if (has('blocks')) {
    add('Rim Protector', ['blocks', 'interiorDefense', 'strength']);
  } else if (has('interiorDefense') && has('defensiveRebounding')) {
    // Interior defense and the glass hold the paint together.
    add('Interior Anchor', [
      'interiorDefense',
      'defensiveRebounding',
      'offensiveRebounding',
      'strength',
    ]);
  } else if (big && has('interiorDefense') && has('offensiveRebounding')) {
    // Interior defense plus work on the offensive glass cleans up misses.
    add('Clean-Up Big', ['interiorDefense', 'offensiveRebounding', 'strength']);
  } else if (has('interiorDefense') && has('strength')) {
    // Holding the post needs strength as well as interior defense.
    add('Post Defender', ['interiorDefense', 'strength']);
  } else if (has('interiorDefense')) {
    add('Interior Defender', ['interiorDefense']);
  }

  // Rebounding.
  if (has('defensiveRebounding') && has('offensiveRebounding')) {
    add('Dominant Rebounder', [
      'defensiveRebounding',
      'offensiveRebounding',
      'strength',
      'vertical',
    ]);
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
  else if (speedLeft) add('Speedster', ['speed']);
  else if (verticalLeft) add('High Flyer', ['vertical']);
  if (has('strength')) add('Enforcer', ['strength']);
  if (has('hustle')) add('Hustler', ['hustle']);

  // Every player shows at most two skill labels. Keep the two labels with the
  // highest elite attribute (not the label average), so a player's best
  // skills always show. Ties keep the category order above.
  // joinSkillLabels turns the pair into one combined label.
  if (out.length > 2) {
    return [...out].sort((a, b) => b.score - a.score).slice(0, 2);
  }
  return out;
}

/**
 * Every skill label has a modifier form and a priority. When two labels are
 * shown, the one with the higher priority becomes the modifier, so
 * "Sharpshooter" + "Floor General" reads "Sharpshooting Floor General".
 * A complete table means every pair reads as one combined label.
 */
const SKILL_MODIFIERS: Record<SkillLabelName, { modifier: string; priority: number }> = {
  'Lobber and Jammer': { modifier: 'Lob-Passing', priority: 0 },
  'Two-Way Big': { modifier: 'Two-Way', priority: 0 },
  'Paint Beast': { modifier: 'Paint-Beast', priority: 0 },
  'Three-Level Scorer': { modifier: 'Three-Level', priority: 1 },
  'Inside-Out Scorer': { modifier: 'Inside-Out', priority: 1 },
  'Inside Scorer': { modifier: 'Inside-Scoring', priority: 1 },
  'Lob Threat': { modifier: 'Lob-Finishing', priority: 0 },
  'Freight Train': { modifier: 'Freight-Train', priority: 0 },
  Slasher: { modifier: 'Slashing', priority: 1 },
  Bruiser: { modifier: 'Bruising', priority: 3 },
  'Crafty Finisher': { modifier: 'Crafty', priority: 2 },
  'Put-Back Finisher': { modifier: 'Put-Back', priority: 2 },
  Finisher: { modifier: 'Finishing', priority: 3 },
  'Post-Up Scorer': { modifier: 'Post-Up', priority: 1 },
  'Post Scorer': { modifier: 'Post-Scoring', priority: 1 },
  'Perimeter Scorer': { modifier: 'Perimeter-Scoring', priority: 1 },
  'Stretch Big': { modifier: 'Stretch', priority: 1 },
  '3&D': { modifier: '3-and-D', priority: 5 },
  Sharpshooter: { modifier: 'Sharpshooting', priority: 5 },
  'Shot Creator': { modifier: 'Shot-Creating', priority: 4 },
  'Mid-Range Scorer': { modifier: 'Mid-Range', priority: 1 },
  'Floor General': { modifier: 'Floor-General', priority: 2 },
  'Point Forward': { modifier: 'Point-Forward', priority: 2 },
  'Point Center': { modifier: 'Point-Center', priority: 2 },
  'Two-Way Playmaker': { modifier: 'Playmaking', priority: 2 },
  'Outlet Passer': { modifier: 'Outlet-Passing', priority: 2 },
  Passer: { modifier: 'Passing', priority: 4 },
  'Breakdown Artist': { modifier: 'Breakdown', priority: 2 },
  'Ball Handler': { modifier: 'Ball-Handling', priority: 4 },
  'Lockdown Defender': { modifier: 'Lockdown', priority: 4 },
  Pickpocket: { modifier: 'Pickpocketing', priority: 3 },
  Pest: { modifier: 'Pestering', priority: 3 },
  Chaser: { modifier: 'Chasing', priority: 3 },
  'Perimeter Pest': { modifier: 'Perimeter-Pestering', priority: 3 },
  'Perimeter Defender': { modifier: 'Perimeter-Defending', priority: 4 },
  'Ball Hawk': { modifier: 'Ball-Hawking', priority: 5 },
  'Versatile Defender': { modifier: 'Versatile', priority: 0 },
  'Paint Protector': { modifier: 'Paint-Protecting', priority: 4 },
  'Shot Blocker': { modifier: 'Shot-Blocking', priority: 4 },
  'Rim Protector': { modifier: 'Rim-Protecting', priority: 4 },
  'Interior Anchor': { modifier: 'Interior-Anchoring', priority: 1 },
  'Clean-Up Big': { modifier: 'Clean-Up', priority: 1 },
  'Post Defender': { modifier: 'Post-Defending', priority: 1 },
  'Interior Defender': { modifier: 'Interior-Defending', priority: 1 },
  'Dominant Rebounder': { modifier: 'Rebounding', priority: 2 },
  'Glass Cleaner': { modifier: 'Glass-Cleaning', priority: 3 },
  'Second-Chance Specialist': { modifier: 'Second-Chance', priority: 2 },
  'Offensive Rebounder': { modifier: 'Offensive-Rebounding', priority: 1 },
  'Athletic Freak': { modifier: 'Athletic', priority: 6 },
  Speedster: { modifier: 'Speedy', priority: 6 },
  'High Flyer': { modifier: 'High-Flying', priority: 6 },
  Enforcer: { modifier: 'Strong', priority: 1 },
  Hustler: { modifier: 'Hustling', priority: 3 },
};

// Skill families used for the All-Around Player label: scoring, playmaking,
// rebounding, defense and athleticism.
const ALL_AROUND_GROUPS: GradedAttribute[][] = [
  ['finishing', 'closeRange', 'midRange', 'threePoint'],
  ['passing', 'ballHandling'],
  ['offensiveRebounding', 'defensiveRebounding'],
  ['perimeterDefense', 'interiorDefense', 'steals', 'blocks'],
  ['speed', 'strength', 'vertical', 'hustle'],
];
const ALL_AROUND_ATTRIBUTES = ALL_AROUND_GROUPS.flat();

/**
 * A player is All-Around when he is elite (A- or better) in at least four of
 * the five skill families and has at least nine elite attributes in total.
 */
function isAllAround(r: PlayerRatings): boolean {
  const eliteCount = ALL_AROUND_ATTRIBUTES.filter((attr) => r[attr] >= ELITE).length;
  if (eliteCount < 9) return false;
  const groups = ALL_AROUND_GROUPS.filter((group) =>
    group.some((attr) => r[attr] >= ELITE)
  ).length;
  return groups >= 4;
}

// Labels that already mean elite play on both ends of the floor.
const TWO_WAY_LABELS = new Set<SkillLabelName>(['Two-Way Big', 'Two-Way Playmaker']);

// Defensive skill labels. These pair with an offensive label as a two-way
// label, and a second defensive label on a two-way label is dropped.
const DEFENSIVE_LABELS = new Set<SkillLabelName>([
  'Versatile Defender',
  'Lockdown Defender',
  'Pickpocket',
  'Pest',
  'Chaser',
  'Perimeter Pest',
  'Perimeter Defender',
  'Ball Hawk',
  'Paint Protector',
  'Shot Blocker',
  'Rim Protector',
  'Interior Anchor',
  'Clean-Up Big',
  'Post Defender',
  'Interior Defender',
]);

// Offensive skill labels (scoring, creation and playmaking).
const OFFENSIVE_LABELS = new Set<SkillLabelName>([
  'Lobber and Jammer',
  'Three-Level Scorer',
  'Inside-Out Scorer',
  'Inside Scorer',
  'Lob Threat',
  'Freight Train',
  'Slasher',
  'Bruiser',
  'Crafty Finisher',
  'Put-Back Finisher',
  'Finisher',
  'Post-Up Scorer',
  'Post Scorer',
  'Perimeter Scorer',
  'Stretch Big',
  'Sharpshooter',
  'Shot Creator',
  'Mid-Range Scorer',
  'Floor General',
  'Point Forward',
  'Point Center',
  'Outlet Passer',
  'Passer',
  'Breakdown Artist',
  'Ball Handler',
]);

/** Joins skill labels into one phrase: one label stays, two merge. */
function joinSkillLabels(labels: SkillLabelName[]): string {
  if (labels.length === 2) {
    const [a, b] = labels;
    // A two-way label already covers both ends, so a defensive label is redundant.
    if (TWO_WAY_LABELS.has(a) && DEFENSIVE_LABELS.has(b)) return a;
    if (TWO_WAY_LABELS.has(b) && DEFENSIVE_LABELS.has(a)) return b;
    // Elite offense plus elite defense is a two-way player. The label keeps
    // the scoring style: "Two-Way Slasher", "Two-Way Perimeter Scorer".
    const aDef = DEFENSIVE_LABELS.has(a);
    const bDef = DEFENSIVE_LABELS.has(b);
    if (aDef !== bDef) {
      const offense = aDef ? b : a;
      if (OFFENSIVE_LABELS.has(offense)) {
        return `Two-Way ${offense}`;
      }
    }
    const ma = SKILL_MODIFIERS[a];
    const mb = SKILL_MODIFIERS[b];
    return ma.priority >= mb.priority ? `${ma.modifier} ${b}` : `${mb.modifier} ${a}`;
  }
  return labels[0] ?? '';
}

/**
 * Derives an NBA-style archetype label:
 *  1. Skill style built only from attributes graded A- or better (87+).
 *     Every elite attribute contributes a skill label, and no sub-A-
 *     attribute adds one. Free-throw shooting, both IQ ratings, stamina and
 *     durability are not considered: they never add a label and are never
 *     absorbed. For example, passing and ball handling at A with no other
 *     A- attributes reads "Floor General".
 *     A player who is elite in at least four of the five skill families
 *     (scoring, playmaking, rebounding, defense, athleticism) with nine or
 *     more elite attributes reads "All-Around" plus his overall tier
 *     ("All-Around MVP", "All-Around Superstar", "All-Around All-Star").
 *     Otherwise a player shows at most two skill labels, merged into one
 *     combined label: the two labels that hold the player's highest elite
 *     ratings.
 *     When a skill label exists, it is the whole archetype: the overall tier
 *     is not appended ("Bruising Interior Anchor", not "... Starter").
 *  2. Overall tier from the overall color band (97+ MVP, 90-96 Superstar,
 *     83-89 All-Star, 73-82 Starter, 66-72 Rotation, 65 and under Reserve)
 *     only for fallbacks with no A- attribute, such as "Rotation Wing".
 */
export function getPlayerArchetype(player: Player): string {
  const r = player.ratings;
  const wing = isWingRole(player);
  const big = isBigRole(player);
  const roleLabel = big ? 'Big' : wing ? 'Wing' : 'Guard';
  const tier = overallTierLabel(r.overall);

  // Elite across nearly the whole skill set: a player good at everything
  // reads as All-Around plus his overall tier instead of two arbitrary labels.
  if (isAllAround(r)) return `All-Around ${tier}`;

  const strengths = eliteStrengthLabels(r, wing, big);
  if (strengths.length > 0) {
    return joinSkillLabels(strengths.map((s) => s.label));
  }

  // Honest fallbacks when no attribute reaches A-.
  if (player.age <= 22 && r.potential >= ELITE) return `Upside ${tier}`;
  if (r.overall >= 83) return `Balanced ${tier}`;
  return `${tier} ${roleLabel}`;
}
