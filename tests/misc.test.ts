/// <reference types="node" />
/**
 * Engine/helper tests for small pure modules:
 *  - getPlayerArchetype: guard / wing / big skill labels and honest fallbacks
 *  - computeMilestones: seasonal entries, dynasty, berths, awards, HoF, best record
 *  - utils/grades ratingGrade boundaries and colors
 *  - utils/news newsItemKey and unreadNewsCount watermark rules
 *  - playoff presentation helpers: seriesStatusText, homeTeamForGame,
 *    getPlayoffSlate, roundName
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { getPlayerArchetype } from '../src/engine/archetype';
import { computeMilestones } from '../src/engine/milestones';
import {
  getPlayoffSlate,
  homeTeamForGame,
  roundName,
  seriesStatusText,
} from '../src/engine/playoffs';
import {
  RatingGrade,
  overallTierLabel,
  ratingGrade,
  ratingGradeColor,
  ratingValueColor,
} from '../src/utils/grades';
import { newsItemKey, unreadNewsCount } from '../src/utils/news';
import type {
  LeagueNewsItem,
  PlayoffSeries,
  PlayoffState,
  Player,
  PlayerRatings,
  Position,
  SeasonHistoryEntry,
} from '../src/engine/types';
import { makePlayer, makeSnapshotShell, makeTeam } from './helpers';

// ---------------------------------------------------------------------------
// Archetypes
// ---------------------------------------------------------------------------

interface ArchOpts {
  overall?: number;
  age?: number;
  potential?: number;
  height?: number;
  secondary?: Position | null;
}

function archetypePlayer(
  pos: Position,
  skills: Partial<PlayerRatings> = {},
  opts: ArchOpts = {}
): Player {
  const p = makePlayer({
    id: 'arch',
    teamId: 'T',
    pos,
    ovr: 70,
    age: opts.age ?? 27,
    pot: opts.potential ?? 70,
  });
  return {
    ...p,
    heightInches: opts.height ?? 78,
    secondaryPosition: opts.secondary ?? null,
    ratings: { ...p.ratings, overall: opts.overall ?? 70, ...skills },
  };
}

interface ArchCase {
  skills?: Partial<PlayerRatings>;
  opts?: ArchOpts;
  expected: string;
}

function checkCases(pos: Position, cases: ArchCase[]) {
  for (const c of cases) {
    const p = archetypePlayer(pos, c.skills ?? {}, c.opts ?? {});
    assert.equal(
      getPlayerArchetype(p),
      c.expected,
      `${pos} ${JSON.stringify(c.skills ?? {})} ${JSON.stringify(c.opts ?? {})}`
    );
  }
}

test('getPlayerArchetype: only A- or better attributes shape the style', () => {
  // The example from the request: A in passing and ball handling, nothing else.
  checkCases('PG', [
    {
      expected: 'Floor General',
      skills: { passing: 90, ballHandling: 90 },
    },
    {
      // B+ (86) in other skills must not add any label.
      expected: 'Floor General',
      skills: {
        passing: 90,
        ballHandling: 90,
        threePoint: 86,
        perimeterDefense: 86,
        steals: 86,
        finishing: 86,
      },
    },
    { expected: 'Passer', skills: { passing: 88 } },
    { expected: 'Ball Handler', skills: { ballHandling: 88 } },
  ]);

  // Every rating at 86 or lower gives the plain fallback, with no skill words.
  const below = Object.fromEntries(
    [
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
    ].map((key) => [key, 86])
  );
  const none = archetypePlayer('PG', below);
  assert.equal(getPlayerArchetype(none), 'Rotation Guard');
});

test('getPlayerArchetype: each A- attribute adds its own skill label', () => {
  const singleCases: [keyof PlayerRatings, string][] = [
    ['finishing', 'Finisher'],
    ['closeRange', 'Post Scorer'],
    ['midRange', 'Mid-Range Scorer'],
    ['threePoint', 'Sharpshooter'],
    ['passing', 'Point Forward'],
    ['ballHandling', 'Ball Handler'],
    ['offensiveRebounding', 'Offensive Rebounder'],
    ['perimeterDefense', 'Perimeter Defender'],
    ['interiorDefense', 'Interior Defender'],
    ['steals', 'Ball Hawk'],
    ['blocks', 'Rim Protector'],
    ['defensiveRebounding', 'Glass Cleaner'],
    ['speed', 'Speedster'],
    ['strength', 'Enforcer'],
    ['vertical', 'High Flyer'],
    ['hustle', 'Hustler'],
  ];
  for (const [attr, label] of singleCases) {
    const p = archetypePlayer('SF', { [attr]: 87 });
    assert.equal(getPlayerArchetype(p), label, `attribute ${attr} at 87`);
    const below = archetypePlayer('SF', { [attr]: 86 });
    assert.equal(getPlayerArchetype(below), 'Rotation Wing', `attribute ${attr} at 86`);
  }
  // A guard with elite passing and nothing else is a pure Passer.
  assert.equal(getPlayerArchetype(archetypePlayer('PG', { passing: 87 })), 'Passer');
  // Free-throw shooting, both IQ ratings, stamina and durability are ignored
  // even at 99: no label and no fallback change.
  assert.equal(getPlayerArchetype(archetypePlayer('SF', { freeThrow: 99 })), 'Rotation Wing');
  assert.equal(getPlayerArchetype(archetypePlayer('SF', { offenseIQ: 99 })), 'Rotation Wing');
  assert.equal(getPlayerArchetype(archetypePlayer('SF', { defenseIQ: 99 })), 'Rotation Wing');
  assert.equal(getPlayerArchetype(archetypePlayer('SF', { stamina: 99 })), 'Rotation Wing');
  assert.equal(getPlayerArchetype(archetypePlayer('SF', { durability: 99 })), 'Rotation Wing');
});

test('getPlayerArchetype: combined elite skills merge into one label and keep the rest', () => {
  checkCases('PG', [
    {
      // Three-point and perimeter defense or steals make 3&D.
      expected: '3&D',
      skills: { threePoint: 88, perimeterDefense: 88 },
    },
    {
      expected: '3&D',
      skills: { threePoint: 88, steals: 88 },
    },
    {
      // Passing and handling together make Floor General; scoring stays separate.
      expected: 'Sharpshooting Floor General',
      skills: { passing: 88, ballHandling: 88, threePoint: 88 },
    },
    {
      expected: 'Lockdown Defender',
      skills: { perimeterDefense: 87, steals: 87 },
    },
    {
      expected: 'Sharpshooting Ball Handler',
      skills: { passing: 86, ballHandling: 88, threePoint: 88 },
    },
  ]);
  checkCases('C', [
    {
      expected: 'Inside Scorer',
      skills: { finishing: 88, closeRange: 88 },
    },
    {
      // High interior defense does not add a label when blocks are elite.
      expected: 'Rim Protector',
      skills: { blocks: 88, interiorDefense: 88 },
    },
    {
      expected: 'Interior Anchor',
      skills: { interiorDefense: 88, defensiveRebounding: 88 },
    },
    {
      expected: 'Dominant Rebounder',
      skills: { defensiveRebounding: 88, offensiveRebounding: 88 },
    },
    {
      expected: 'Post Scorer',
      skills: { closeRange: 88, finishing: 83 },
    },
    {
      expected: 'Finisher',
      skills: { finishing: 88, vertical: 83 },
    },
    {
      // Stretch Big (offense) plus Rim Protector (defense) is a two-way player.
      expected: 'Two-Way Stretch Big',
      skills: { threePoint: 88, blocks: 88 },
    },
  ]);
  checkCases('SF', [
    {
      // Finisher plus Lockdown Defender (defense) is a Two-Way Finisher.
      expected: 'Two-Way Finisher',
      skills: { finishing: 88, perimeterDefense: 88, steals: 88 },
      opts: { overall: 80 },
    },
    {
      // Finishing is elite, so speed at B- does not add a skill label.
      expected: 'Finisher',
      skills: { finishing: 88, speed: 80 },
    },
    {
      expected: 'Mid-Range Scorer',
      skills: { midRange: 88, ballHandling: 83 },
    },
    {
      expected: 'Athletic Freak',
      skills: { speed: 88, vertical: 88 },
    },
    {
      expected: 'Speedy Enforcer',
      skills: { speed: 88, strength: 88 },
    },
  ]);
});

test('getPlayerArchetype: new elite combinations merge into one label', () => {
  checkCases('SF', [
    {
      expected: 'Three-Level Scorer',
      skills: { finishing: 88, midRange: 88, threePoint: 88 },
    },
    {
      // Close range, mid range and three-point at A- without elite finishing.
      expected: 'Three-Level Scorer',
      skills: { closeRange: 88, midRange: 88, threePoint: 88 },
    },
    {
      // Four elite attributes merged into one label need no cap.
      expected: 'Three-Level Scorer',
      skills: { finishing: 88, closeRange: 88, midRange: 88, threePoint: 88 },
    },
    { expected: 'Slasher', skills: { finishing: 88, speed: 88 } },
    { expected: 'Slasher', skills: { finishing: 88, vertical: 88 } },
    { expected: 'Slasher', skills: { finishing: 88, speed: 88, vertical: 88 } },
    { expected: 'Bruiser', skills: { finishing: 88, strength: 88 } },
    { expected: 'Shot Creator', skills: { midRange: 88, ballHandling: 88 } },
    // IQ ratings are ignored, so passing alone still makes a Point Forward.
    { expected: 'Point Forward', skills: { passing: 88, offenseIQ: 88 } },
    {
      expected: 'Perimeter Defender',
      skills: { perimeterDefense: 88, defenseIQ: 88 },
    },
    { expected: 'Ball Hawk', skills: { steals: 88, defenseIQ: 88 } },
    { expected: 'Paint Protector', skills: { blocks: 88, defensiveRebounding: 88 } },
    // Stamina is ignored, so hustle alone is a Hustler.
    { expected: 'Hustler', skills: { hustle: 88, stamina: 88 } },
    { expected: 'Perimeter Scorer', skills: { midRange: 88, threePoint: 88 } },
    { expected: 'Post Defender', skills: { interiorDefense: 88, strength: 88 } },

    // Elite strength is absorbed by these labels instead of adding Enforcer.
    { expected: 'Post Scorer', skills: { closeRange: 88, strength: 88 } },
    { expected: 'Glass Cleaner', skills: { defensiveRebounding: 88, strength: 88 } },
    {
      expected: 'Dominant Rebounder',
      skills: { defensiveRebounding: 88, offensiveRebounding: 88, strength: 88 },
    },
    { expected: 'Pickpocket', skills: { steals: 88, speed: 88 } },
    { expected: 'Pest', skills: { steals: 88, hustle: 88 } },
    // IQ ratings are ignored, so blocks without rebounding or bounce is a Rim Protector.
    { expected: 'Rim Protector', skills: { blocks: 88, defenseIQ: 88 } },
    {
      expected: 'Rim Protector',
      skills: { blocks: 88, interiorDefense: 88, defenseIQ: 88 },
    },
    {
      expected: 'Second-Chance Specialist',
      skills: { offensiveRebounding: 88, hustle: 88 },
    },
    { expected: 'Breakdown Artist', skills: { ballHandling: 88, speed: 88 } },
    // Stamina is ignored, so speed alone is a Speedster.
    { expected: 'Speedster', skills: { speed: 88, stamina: 88 } },
    // Interior anchor absorbs elite strength; offensive rebounder does too.
    {
      expected: 'Interior Anchor',
      skills: { interiorDefense: 88, defensiveRebounding: 88, strength: 88 },
    },
    {
      expected: 'Offensive Rebounder',
      skills: { offensiveRebounding: 88, strength: 88 },
    },
    { expected: 'Point Forward', skills: { passing: 88 } },
    { expected: 'Post-Up Scorer', skills: { closeRange: 88, midRange: 88 } },
    // Post-Up Scorer absorbs elite strength.
    {
      expected: 'Post-Up Scorer',
      skills: { closeRange: 88, midRange: 88, strength: 88 },
    },
    { expected: 'Crafty Finisher', skills: { finishing: 88, ballHandling: 88 } },
    { expected: 'Chaser', skills: { perimeterDefense: 88, speed: 88 } },
    // Free-throw shooting is ignored, so it adds no label of its own.
    {
      expected: 'Shot Creator',
      skills: { midRange: 88, ballHandling: 88, freeThrow: 88 },
    },
    {
      expected: 'Mid-Range Scorer',
      skills: { midRange: 88, freeThrow: 88 },
    },
    // A finisher who also passes keeps Floor General instead.
    {
      expected: 'Finishing Floor General',
      skills: { finishing: 88, ballHandling: 88, passing: 88 },
    },
    { expected: 'Perimeter Pest', skills: { perimeterDefense: 88, hustle: 88 } },
    { expected: 'Freight Train', skills: { finishing: 88, speed: 88, strength: 88 } },
    { expected: 'Put-Back Finisher', skills: { finishing: 88, offensiveRebounding: 88 } },
    // Free-throw shooting is ignored, so an elite free throw adds nothing.
    { expected: 'Finisher', skills: { finishing: 88, freeThrow: 88 } },
    // Elite finishing plus perimeter defense is a two-way finisher.
    { expected: 'Two-Way Finisher', skills: { finishing: 88, perimeterDefense: 88 } },
    {
      expected: 'Lobber and Jammer',
      skills: { passing: 88, finishing: 88, vertical: 88 },
    },
    // Passing plus bounce without finishing shows two skills as one phrase.
    {
      expected: 'High-Flying Point Forward',
      skills: { passing: 88, vertical: 88 },
    },
  ]);
  checkCases('PG', [
    // IQ ratings are ignored, so they change neither label nor phrase.
    {
      expected: 'Floor General',
      skills: { passing: 88, ballHandling: 88, offenseIQ: 88 },
    },
    {
      expected: 'Lockdown Defender',
      skills: { perimeterDefense: 88, steals: 88, defenseIQ: 88 },
    },
  ]);
  checkCases('C', [
    // Paint Protector absorbs elite interior defense.
    {
      expected: 'Paint Protector',
      skills: { blocks: 88, interiorDefense: 88, defensiveRebounding: 88 },
    },
  ]);
  checkCases('PG', [
    // Breakdown Artist absorbs elite speed.
    {
      expected: 'Breakdown Artist',
      skills: { ballHandling: 88, speed: 88, vertical: 80 },
    },
    // Guards keep the guard-only passing labels.
    // IQ ratings are ignored, so a guard with passing alone is a Passer.
    { expected: 'Passer', skills: { passing: 88, offenseIQ: 88 } },
    { expected: 'Outlet Passer', skills: { passing: 88, defensiveRebounding: 88 } },
    { expected: 'Two-Way Playmaker', skills: { passing: 88, steals: 88 } },
    // Free-throw shooting is ignored for shooting labels too.
    {
      expected: 'Sharpshooter',
      skills: { threePoint: 88, freeThrow: 88 },
    },
    {
      expected: 'Perimeter Scorer',
      skills: { midRange: 88, threePoint: 88, freeThrow: 88 },
    },
  ]);
  checkCases('C', [
    { expected: 'Stretch Big', skills: { threePoint: 88 } },
    // Point Center ignores elite offensive IQ.
    { expected: 'Point Center', skills: { passing: 88, offenseIQ: 88 } },
    { expected: 'Shot Blocker', skills: { blocks: 88, vertical: 88 } },
    // Stamina and durability are ignored, so the label falls back to the tier.
    { expected: 'Rotation Big', skills: { stamina: 88, durability: 88 } },
    { expected: 'Two-Way Big', skills: { finishing: 88, blocks: 88 } },
    // Two-Way Big absorbs elite close range, interior defense, rebounding, and strength.
    {
      expected: 'Two-Way Big',
      skills: {
        finishing: 88,
        closeRange: 88,
        blocks: 88,
        interiorDefense: 88,
        defensiveRebounding: 88,
        offensiveRebounding: 88,
        strength: 88,
      },
    },
    // Paint Beast merges post scoring, rim protection, and rebounding.
    {
      expected: 'Paint Beast',
      skills: {
        closeRange: 88,
        strength: 88,
        blocks: 88,
        interiorDefense: 88,
        defensiveRebounding: 88,
        offensiveRebounding: 88,
      },
    },
    // Paint Protector absorbs offensive rebounding and strength too.
    {
      expected: 'Paint Protector',
      skills: { blocks: 88, offensiveRebounding: 88, strength: 88 },
    },
    // Interior defense plus offensive rebounding is a Clean-Up Big.
    {
      expected: 'Clean-Up Big',
      skills: { interiorDefense: 88, offensiveRebounding: 88, strength: 88 },
    },
    // Interior Anchor absorbs offensive rebounding.
    {
      expected: 'Interior Anchor',
      skills: { interiorDefense: 88, defensiveRebounding: 88, offensiveRebounding: 88 },
    },
    // Post Scorer absorbs offensive rebounding and strength.
    {
      expected: 'Post Scorer',
      skills: { closeRange: 88, offensiveRebounding: 88, strength: 88 },
    },
    // Dominant Rebounder absorbs elite bounce.
    {
      expected: 'Dominant Rebounder',
      skills: { defensiveRebounding: 88, offensiveRebounding: 88, vertical: 88 },
    },
    // A big with finishing and bounce is a lob threat instead of a Slasher.
    { expected: 'Lob Threat', skills: { finishing: 88, vertical: 88 } },
  ]);
  checkCases('PG', [
    { expected: 'High-Flying Ball Handler', skills: { ballHandling: 88, vertical: 88 } },
    { expected: 'Passing Hustler', skills: { passing: 88, hustle: 88 } },
    // Ball Handler (offense) plus Ball Hawk (defense) is a Two-Way Ball Handler.
    { expected: 'Two-Way Ball Handler', skills: { ballHandling: 88, steals: 88 } },
  ]);
});

test('getPlayerArchetype: every archetype shows at most the two best labels', () => {
  checkCases('PG', [
    {
      // Labels rank by their highest elite attribute. Enforcer (95 strength)
      // and Inside-Out Scorer (91 three-point) beat Passer (90 passing), so
      // the cap keeps those two and drops the Passer label.
      expected: 'Strong Inside-Out Scorer',
      skills: { finishing: 88, passing: 90, threePoint: 91, strength: 95 },
    },
    {
      // Three elite attributes still cap at two labels; with equal ratings,
      // the earlier category labels stay (Sharpshooter, Passer).
      expected: 'Sharpshooting Passer',
      skills: { threePoint: 88, passing: 88, strength: 88 },
    },
    {
      // Four elite attributes that merge into two labels need no cut.
      expected: '3-and-D Floor General',
      skills: { threePoint: 88, perimeterDefense: 88, passing: 88, ballHandling: 88 },
    },
    {
      // Multi-attribute labels rank by their highest elite attribute: Floor
      // General is 95 (passing), and Inside-Out Scorer (94 three-point) keeps
      // its place over Perimeter Defender (94) on category order.
      expected: 'Floor-General Inside-Out Scorer',
      skills: {
        passing: 95,
        ballHandling: 87,
        threePoint: 94,
        perimeterDefense: 94,
        finishing: 93,
        durability: 90,
      },
    },
  ]);
});

test('getPlayerArchetype: every pair merges into one combined label', () => {
  // Pairs that used to fall back to "A & B" now read as one phrase.
  checkCases('PG', [
    // Free-throw shooting is ignored, so it does not add a phrase to the label.
    {
      expected: 'Floor General',
      skills: { passing: 88, ballHandling: 88, freeThrow: 88 },
    },
    {
      // Floor General (offense) plus Pickpocket (defense) is a two-way player.
      expected: 'Two-Way Floor General',
      skills: { passing: 88, ballHandling: 88, steals: 88, speed: 88 },
    },
    {
      expected: 'Speedy Floor General',
      skills: { passing: 88, ballHandling: 88, speed: 88 },
    },
  ]);
  checkCases('SF', [
    {
      // Durability is ignored, so it adds no phrase to the label.
      expected: 'Three-Level Scorer',
      skills: { finishing: 88, midRange: 88, threePoint: 88, durability: 88 },
    },
    {
      expected: 'Three-Level Enforcer',
      skills: { finishing: 88, midRange: 88, threePoint: 88, strength: 88 },
    },
  ]);
  checkCases('C', [
    {
      // Blocks plus perimeter defense make a Versatile Defender, which pairs
      // with Finisher into one Two-Way label. No extra defensive word is added.
      expected: 'Two-Way Finisher',
      skills: { finishing: 88, blocks: 88, perimeterDefense: 88 },
    },
    {
      // Stamina is ignored, so it adds no phrase to the label.
      expected: 'Two-Way Big',
      skills: { finishing: 88, blocks: 88, stamina: 88 },
    },
    {
      // Post Scorer (offense) plus Interior Anchor (defense) keeps the scoring style.
      expected: 'Two-Way Post Scorer',
      skills: { closeRange: 88, interiorDefense: 88, defensiveRebounding: 88 },
    },
    {
      // Floor General (offense) plus Clean-Up Big (defense) is a two-way player.
      expected: 'Two-Way Floor General',
      skills: {
        passing: 88,
        ballHandling: 88,
        interiorDefense: 88,
        offensiveRebounding: 88,
      },
    },
    // Free-throw shooting is ignored, so it does not add a phrase to the label.
    {
      expected: 'Two-Way Big',
      skills: { finishing: 88, blocks: 88, freeThrow: 88 },
    },
    {
      // Durability is ignored, so it adds no phrase to the label.
      expected: 'Paint Beast',
      skills: { closeRange: 88, blocks: 88, durability: 88 },
    },
  ]);
});

test('getPlayerArchetype: an elite all-around player reads All-Around plus his overall tier', () => {
  const allSkills: Partial<PlayerRatings> = {
    finishing: 90,
    closeRange: 90,
    midRange: 90,
    threePoint: 95,
    passing: 92,
    ballHandling: 95,
    perimeterDefense: 90,
    interiorDefense: 90,
    steals: 90,
    blocks: 90,
    offensiveRebounding: 90,
    defensiveRebounding: 90,
    speed: 95,
    strength: 90,
    vertical: 95,
    hustle: 95,
  };
  assert.equal(getPlayerArchetype(archetypePlayer('SF', allSkills)), 'All-Around Rotation');
  assert.equal(
    getPlayerArchetype(archetypePlayer('SF', allSkills, { overall: 99 })),
    'All-Around MVP'
  );
  assert.equal(
    getPlayerArchetype(archetypePlayer('SF', allSkills, { overall: 92 })),
    'All-Around Superstar'
  );
  assert.equal(
    getPlayerArchetype(archetypePlayer('SF', allSkills, { overall: 85 })),
    'All-Around All-Star'
  );
  // A player elite in only two families keeps the merged skill label.
  const twoWay = getPlayerArchetype(
    archetypePlayer('SF', {
      finishing: 90,
      midRange: 90,
      threePoint: 95,
      passing: 92,
      ballHandling: 95,
    })
  );
  assert.equal(twoWay.startsWith('All-Around'), false);
});

test('getPlayerArchetype: overall tier follows the overall color bands', () => {
  const tierCases: [number, string][] = [
    [99, 'MVP'],
    [97, 'MVP'],
    [96, 'Superstar'],
    [90, 'Superstar'],
    [89, 'All-Star'],
    [83, 'All-Star'],
    [82, 'Starter'],
    [73, 'Starter'],
    [72, 'Rotation'],
    [66, 'Rotation'],
    [65, 'Reserve'],
    [54, 'Reserve'],
  ];
  for (const [ovr, tier] of tierCases) {
    assert.equal(overallTierLabel(ovr), tier, `overall ${ovr}`);
    // A player with a skill label shows only the skill, at every band.
    const p = archetypePlayer('SG', { threePoint: 88 }, { overall: ovr });
    assert.equal(getPlayerArchetype(p), 'Sharpshooter', `overall ${ovr}`);
    // A player with no A- attribute keeps the tier in the fallback.
    const fallback = archetypePlayer('SG', {}, { overall: ovr });
    const expected = ovr >= 83 ? `Balanced ${tier}` : `${tier} Wing`;
    assert.equal(getPlayerArchetype(fallback), expected, `fallback overall ${ovr}`);
  }
});

test('getPlayerArchetype: interior plus perimeter scoring makes an Inside-Out Scorer', () => {
  checkCases('SF', [
    { expected: 'Inside-Out Scorer', skills: { finishing: 88, threePoint: 88 } },
    { expected: 'Inside-Out Scorer', skills: { finishing: 88, closeRange: 88, threePoint: 88 } },
    // With elite defense it reads Two-Way Inside-Out Scorer.
    { expected: 'Two-Way Inside-Out Scorer', skills: { finishing: 88, threePoint: 88, perimeterDefense: 88 } },
    // Three-Level Scorer still wins when mid-range is also elite.
    { expected: 'Three-Level Scorer', skills: { finishing: 88, midRange: 88, threePoint: 88 } },
  ]);
  checkCases('C', [
    // A big who posts and shoots threes is an inside-out scorer too.
    { expected: 'Inside-Out Scorer', skills: { closeRange: 88, threePoint: 88 } },
    { expected: 'Two-Way Inside-Out Scorer', skills: { closeRange: 88, threePoint: 88, perimeterDefense: 88 } },
  ]);
});

test('getPlayerArchetype: a skill label drops the overall tier suffix', () => {
  // Bruiser (offense) plus Interior Anchor (defense) is a Two-Way Bruiser at
  // any overall, with no tier word.
  const anchor = { finishing: 88, strength: 88, interiorDefense: 88, defensiveRebounding: 88 };
  checkCases('C', [
    { expected: 'Two-Way Bruiser', skills: anchor, opts: { overall: 76 } },
    { expected: 'Two-Way Bruiser', skills: anchor, opts: { overall: 92 } },
    { expected: 'Two-Way Bruiser', skills: anchor, opts: { overall: 66 } },
    // Low-level players with no A- attribute keep their tier fallback.
    { expected: 'Rotation Big', opts: { overall: 70 } },
  ]);
  assert.equal(getPlayerArchetype(archetypePlayer('SF', {}, { overall: 70 })), 'Rotation Wing');
});

test('getPlayerArchetype: elite offense plus elite defense reads as a two-way label', () => {
  checkCases('PG', [
    // Perimeter Scorer plus Perimeter Defender keeps the scoring style.
    { expected: 'Two-Way Perimeter Scorer', skills: { midRange: 88, threePoint: 88, perimeterDefense: 88 } },
    { expected: 'Two-Way Floor General', skills: { passing: 88, ballHandling: 88, steals: 88, speed: 88 } },
    { expected: 'Two-Way Passer', skills: { passing: 88, perimeterDefense: 88 } },
  ]);
  checkCases('SF', [
    { expected: 'Two-Way Finisher', skills: { finishing: 88, perimeterDefense: 88 } },
    { expected: 'Two-Way Point Forward', skills: { passing: 88, perimeterDefense: 88 } },
    { expected: 'Two-Way Sharpshooter', skills: { threePoint: 88, blocks: 88 } },
  ]);
  checkCases('C', [
    // Stretch Big plus Rim Protector reads Two-Way Stretch Big.
    { expected: 'Two-Way Stretch Big', skills: { threePoint: 88, blocks: 88 } },
    // Interior Anchor plus Post Scorer reads Two-Way Post Scorer.
    {
      expected: 'Two-Way Post Scorer',
      skills: { closeRange: 88, interiorDefense: 88, defensiveRebounding: 88 },
    },
  ]);
});

test('getPlayerArchetype: elite perimeter and interior defense make a Versatile Defender', () => {
  checkCases('PG', [
    { expected: 'Versatile Defender', skills: { perimeterDefense: 88, blocks: 88 } },
    { expected: 'Versatile Defender', skills: { steals: 88, interiorDefense: 88 } },
    // With elite offense the combined defender pairs into one two-way label.
    { expected: 'Two-Way Finisher', skills: { finishing: 88, perimeterDefense: 88, blocks: 88 } },
  ]);
  checkCases('C', [
    // No perimeter word lands on a paint label anymore.
    { expected: 'Versatile Defender', skills: { perimeterDefense: 88, interiorDefense: 88 } },
    { expected: 'Two-Way Post Scorer', skills: { closeRange: 88, perimeterDefense: 88, blocks: 88 } },
  ]);
});

test('getPlayerArchetype: a two-way label drops extra defensive labels', () => {
  checkCases('PG', [
    // Passing + steals + perimeter defense stays one Two-Way Playmaker label.
    { expected: 'Two-Way Playmaker', skills: { passing: 88, steals: 88, perimeterDefense: 88 } },
  ]);
  // Two-Way Big with perimeter defense becomes a Two-Way Finisher, not an
  // extra defensive word on the two-way label.
  checkCases('PF', [
    { expected: 'Two-Way Finisher', skills: { finishing: 88, blocks: 88, perimeterDefense: 88 } },
  ]);
});

test('getPlayerArchetype: Clean-Up Big is limited to PF and C', () => {
  checkCases('C', [
    { expected: 'Clean-Up Big', skills: { interiorDefense: 88, offensiveRebounding: 88, strength: 88 } },
  ]);
  const guard = getPlayerArchetype(
    archetypePlayer('PG', { interiorDefense: 88, offensiveRebounding: 88, strength: 88 })
  );
  assert.ok(!guard.includes('Big'), `guard label must not say Big: ${guard}`);
});

test('getPlayerArchetype: honest fallbacks include the overall tier', () => {
  // Fallback ladder: upside -> balanced -> tier + position role.
  checkCases('PG', [
    { expected: 'Upside Rotation', opts: { age: 20, potential: 88 } },
    { expected: 'Starter Guard', opts: { overall: 76 } },
    { expected: 'Rotation Guard', skills: { hustle: 82 } },
    { expected: 'Rotation Guard' },
    { expected: 'Balanced Superstar', skills: { perimeterDefense: 60 }, opts: { overall: 92 } },
    { expected: 'Hustler', skills: { hustle: 87 } },
  ]);
  checkCases('SF', [
    { expected: 'Upside Rotation', opts: { age: 21, potential: 88 } },
    { expected: 'Starter Wing', opts: { overall: 76 } },
    { expected: 'Rotation Wing' },
  ]);
  checkCases('PF', [
    { expected: 'Upside Rotation', opts: { age: 22, potential: 87 } },
    { expected: 'Rotation Big' },
  ]);
  assert.equal(getPlayerArchetype(archetypePlayer('C')), 'Rotation Big');

  // SG role depends on height and secondary position.
  assert.equal(getPlayerArchetype(archetypePlayer('SG', {}, { height: 76 })), 'Rotation Guard');
  assert.equal(getPlayerArchetype(archetypePlayer('SG', {}, { height: 78 })), 'Rotation Wing');
  assert.equal(
    getPlayerArchetype(archetypePlayer('SG', {}, { height: 74, secondary: 'SF' })),
    'Rotation Wing'
  );
  assert.equal(getPlayerArchetype(archetypePlayer('PG', {}, { height: 80 })), 'Rotation Guard');
});

// ---------------------------------------------------------------------------
// Milestones
// ---------------------------------------------------------------------------

function hist(
  seasonYear: number,
  championTeamId: string,
  userPlayoffResult: string,
  extra: Partial<SeasonHistoryEntry> = {}
): SeasonHistoryEntry {
  return {
    seasonYear,
    championTeamId,
    championName: `${championTeamId} Champions`,
    runnerUpName: 'Loser Club',
    finalsScore: '4-2',
    mvpPlayerId: 'mvp',
    mvpName: 'Mvp Player',
    mvpStatsLine: '30.0 PPG / 8.0 RPG / 7.0 APG',
    userRecord: '50-32',
    userPlayoffResult,
    ...extra,
  };
}

test('computeMilestones: seasonal entries, dynasty, berths, awards, HoF and best record', () => {
  const teams = [
    makeTeam('UT', { wins: 60, losses: 22, city: 'User', name: 'Town' }),
    makeTeam('OT', { wins: 40, losses: 42, city: 'Other', name: 'Town' }),
  ];
  const awardPlayer: Player = {
    ...makePlayer({ id: 'star', teamId: 'UT', ovr: 90, jersey: 3 }),
    awards: { mvps: 1, finalsMvps: 1, championships: 2, roy: 1, dpoy: 1, allStar: 3, allNba: 1 },
  };
  const rival: Player = {
    ...makePlayer({ id: 'rival', teamId: 'OT', ovr: 90 }),
    awards: { mvps: 5, finalsMvps: 0, championships: 0 },
  };
  const history: SeasonHistoryEntry[] = [
    hist(2026, 'UT', 'Champions', { runnerUpName: 'Beta Bears' }),
    hist(2025, 'OT', 'Lost in the Finals', { finalsScore: '2-4', championName: 'Omega' }),
    hist(2024, 'OT', 'Lost in the Conference Finals', { championName: 'Omega' }),
    hist(2023, 'OT', 'Lost in the First Round', { championName: 'Omega' }),
    hist(2022, 'UT', 'Champions', { runnerUpName: 'Gamma' }),
    hist(2021, 'UT', 'Champions', { runnerUpName: 'Delta' }),
    hist(2020, 'OT', 'Missed the playoffs', { championName: 'Omega' }),
  ];
  const snapshot = makeSnapshotShell(teams, [awardPlayer, rival], {
    history,
    hallOfFame: [
      {
        playerId: 'old1',
        name: 'Old One',
        position: 'SG',
        retiredYear: 2018,
        peakOverall: 90,
        careerGames: 900,
        careerPoints: 20000,
        careerRebounds: 5000,
        careerAssists: 4000,
        mvps: 1,
        finalsMvps: 0,
        championships: 2,
        teamId: 'UT',
      },
      {
        playerId: 'old2',
        name: 'Old Two',
        position: 'C',
        retiredYear: 2019,
        peakOverall: 88,
        careerGames: 800,
        careerPoints: 16000,
        careerRebounds: 7000,
        careerAssists: 2000,
        mvps: 0,
        finalsMvps: 0,
        championships: 1,
        teamId: 'OT',
      },
    ],
  });

  const ms = computeMilestones(snapshot);
  const find = (title: string) => ms.find((m) => m.title === title);

  // Seasonal entries, newest first; first-round exits and missed playoffs add none.
  const seasonal = ms.filter((m) => m.seasonYear !== undefined);
  assert.deepEqual(
    seasonal.map((m) => m.title),
    [
      '2026 — League Champions',
      '2025 — Finals Appearance',
      '2024 — Conference Finals',
      '2022 — League Champions',
      '2021 — League Champions',
    ]
  );
  assert.equal(find('2026 — League Champions')?.detail, 'Finals: 4-2 vs Beta Bears');
  assert.equal(find('2025 — Finals Appearance')?.detail, 'Lost 2-4 to Omega');

  // Three titles -> dynasty; berths count every non-missed result.
  assert.ok(ms.some((m) => m.title.includes('3 championships') && m.title.includes('dynasty')));
  const berths = find('6 playoff berths');
  assert.ok(berths);
  assert.equal(berths.detail, 'Out of 7 completed seasons');

  // Roster award case only counts players on the user's team.
  const awards = find('Roster award case');
  assert.ok(awards?.detail);
  for (const part of ['1 MVP', '1 Finals MVP', '1 ROY', '1 DPOY', '3 All-Star', '1 All-NBA', '2 titles won']) {
    assert.ok(awards.detail.includes(part), `missing ${part} in ${awards.detail}`);
  }
  assert.ok(!awards.detail.includes('5 MVP'), 'rival awards must not count');

  assert.ok(ms.some((m) => m.title === '1 Hall of Famer developed'));
  assert.ok(ms.some((m) => m.title === 'Best record in the league'));

  // No duplicate milestone entries.
  const keys = ms.map((m) => `${m.icon}|${m.title}|${m.detail ?? ''}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('computeMilestones: no dynasty below 3 titles, no best record under 20 games, blank is empty', () => {
  const twoTitles: SeasonHistoryEntry[] = [
    hist(2026, 'UT', 'Champions'),
    hist(2025, 'UT', 'Champions'),
    hist(2024, 'OT', 'Missed the playoffs', { championName: 'Omega' }),
  ];
  const shortSeasonTeams = [
    makeTeam('UT', { wins: 12, losses: 2 }),
    makeTeam('OT', { wins: 5, losses: 10 }),
  ];
  const ms = computeMilestones(makeSnapshotShell(shortSeasonTeams, [], { history: twoTitles }));
  assert.ok(!ms.some((m) => m.title.includes('dynasty')), 'two titles is not a dynasty');
  assert.ok(
    !ms.some((m) => m.title === 'Best record in the league'),
    '14 games is under the 20-game threshold'
  );
  assert.equal(ms.filter((m) => m.seasonYear !== undefined).length, 2);
  assert.ok(ms.some((m) => m.title === '2 playoff berths' && m.detail === 'Out of 3 completed seasons'));

  // Best record shown with enough games; a non-best team does not get it.
  const best = computeMilestones(
    makeSnapshotShell(
      [makeTeam('UT', { wins: 60, losses: 22 }), makeTeam('OT', { wins: 50, losses: 32 })],
      [],
      { history: [] }
    )
  );
  assert.ok(best.some((m) => m.title === 'Best record in the league'));
  const notBest = computeMilestones(
    makeSnapshotShell(
      [makeTeam('UT', { wins: 40, losses: 42 }), makeTeam('OT', { wins: 50, losses: 32 })],
      [],
      { history: [] }
    )
  );
  assert.ok(!notBest.some((m) => m.title === 'Best record in the league'));

  // Blank snapshot: nothing to celebrate.
  const blank = computeMilestones(makeSnapshotShell([makeTeam('UT')], []));
  assert.deepEqual(blank, []);
});

// ---------------------------------------------------------------------------
// Rating grades
// ---------------------------------------------------------------------------

test('ratingGrade boundaries and colors', () => {
  const cases: [number, string][] = [
    [99, 'S'],
    [97, 'S'],
    [96, 'A+'],
    [93, 'A+'],
    [92, 'A'],
    [90, 'A'],
    [89, 'A-'],
    [87, 'A-'],
    [86, 'B+'],
    [84, 'B+'],
    [83, 'B'],
    [81, 'B'],
    [80, 'B-'],
    [78, 'B-'],
    [77, 'C+'],
    [75, 'C+'],
    [74, 'C'],
    [72, 'C'],
    [71, 'C-'],
    [69, 'C-'],
    [68, 'D+'],
    [66, 'D+'],
    [65, 'D'],
    [63, 'D'],
    [62, 'D-'],
    [55, 'D-'],
    [54, 'F'],
    [35, 'F'],
  ];
  for (const [value, grade] of cases) {
    assert.equal(ratingGrade(value), grade, `rating ${value}`);
    assert.match(ratingGradeColor(ratingGrade(value)), /^#[0-9A-F]{6}$/i);
  }
  const all = Array.from({ length: 65 }, (_, i) => ratingGrade(35 + i));
  assert.equal(new Set(all).size, 14, 'every grade S through F is reachable');
  assert.notEqual(ratingGradeColor('S'), ratingGradeColor('F'));
  assert.equal(ratingGradeColor('A-'), ratingGradeColor('A+'));
  assert.equal(ratingGradeColor('C'), ratingGradeColor('C+'));

  // Overall color windows: 97+ gold, 90–96 green, 83–89 blue,
  // 73–82 slate, 66–72 purple, 65 and under red.
  const valueCases: [number, RatingGrade][] = [
    [99, 'S'],
    [97, 'S'],
    [96, 'A'],
    [90, 'A'],
    [89, 'B'],
    [83, 'B'],
    [82, 'C'],
    [73, 'C'],
    [72, 'D'],
    [66, 'D'],
    [65, 'F'],
    [54, 'F'],
  ];
  for (const [value, representative] of valueCases) {
    assert.equal(ratingValueColor(value), ratingGradeColor(representative), `overall ${value}`);
  }
});

// ---------------------------------------------------------------------------
// News watermark
// ---------------------------------------------------------------------------

test('newsItemKey and unreadNewsCount follow the seen watermark', () => {
  const news: LeagueNewsItem[] = [
    { text: 'A', seasonYear: 2026, gameDay: 3 },
    { text: 'B', seasonYear: 2026, gameDay: 2 },
    { text: 'C', seasonYear: 2026 },
    { text: 'D', seasonYear: 2025, gameDay: 1 },
  ];
  const key = newsItemKey(news[0]);
  assert.equal(key, '2026|3|A');
  assert.equal(newsItemKey(news[2]), '2026||C');

  assert.equal(unreadNewsCount(news, key), 0);
  assert.equal(unreadNewsCount(news, newsItemKey(news[1])), 1);
  assert.equal(unreadNewsCount(news, newsItemKey(news[2])), 2);
  assert.equal(unreadNewsCount(news, newsItemKey(news[3])), 3);

  // Watermark fell off the list: count the visible window, capped at 30.
  assert.equal(unreadNewsCount(news, 'gone'), 4);
  const many: LeagueNewsItem[] = Array.from({ length: 40 }, (_, i) => ({
    text: `n${i}`,
    seasonYear: 2026,
    gameDay: 40 - i,
  }));
  assert.equal(unreadNewsCount(many, 'gone'), 30);
  assert.equal(unreadNewsCount(many, newsItemKey(many[5])), 5);

  // Empty or missing inputs.
  assert.equal(unreadNewsCount([], 'x'), 0);
  assert.equal(unreadNewsCount(undefined, 'x'), 0);
  // No watermark yet (new league): every visible item counts as unread.
  assert.equal(unreadNewsCount(news, undefined), 4);
});

// ---------------------------------------------------------------------------
// Playoff presentation helpers
// ---------------------------------------------------------------------------

function makeSeries(overrides: Partial<PlayoffSeries> = {}): PlayoffSeries {
  return {
    id: 'E-R1-1',
    round: 1,
    conference: 'East',
    slot: 0,
    highSeedId: 'BOS',
    lowSeedId: 'NYK',
    highSeedNum: 1,
    lowSeedNum: 8,
    highWins: 0,
    lowWins: 0,
    games: [],
    playerStats: {},
    winnerId: null,
    ...overrides,
  };
}

test('seriesStatusText, homeTeamForGame, getPlayoffSlate and roundName', () => {
  const teams = [makeTeam('BOS', { conference: 'East' }), makeTeam('NYK', { conference: 'East' })];

  assert.equal(seriesStatusText(makeSeries(), teams), 'Series starts');
  assert.equal(seriesStatusText(makeSeries({ highWins: 1, lowWins: 1 }), teams), 'Series tied 1-1');
  assert.equal(seriesStatusText(makeSeries({ highWins: 2, lowWins: 1 }), teams), 'BOS leads 2-1');
  assert.equal(seriesStatusText(makeSeries({ highWins: 1, lowWins: 2 }), teams), 'NYK leads 2-1');
  assert.equal(
    seriesStatusText(makeSeries({ highWins: 4, lowWins: 2, winnerId: 'BOS' }), teams),
    'BOS wins 4-2'
  );
  assert.equal(
    seriesStatusText(makeSeries({ highWins: 2, lowWins: 4, winnerId: 'NYK' }), teams),
    'NYK wins 4-2'
  );

  // 2-2-1-1-1 home-court pattern for the higher seed.
  const series = makeSeries();
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 7].map((g) => homeTeamForGame(series, g)),
    ['BOS', 'BOS', 'NYK', 'NYK', 'BOS', 'NYK', 'BOS']
  );
  assert.equal(homeTeamForGame(series, 8), 'BOS', 'pattern repeats for a hypothetical game 8');

  // Slate: only the live series in the current round.
  const live = makeSeries({
    highWins: 1,
    games: [
      {
        gameId: 'po-2026-E-R1-1-g1',
        gameNumber: 1,
        gameDay: 95,
        homeTeamId: 'BOS',
        awayTeamId: 'NYK',
        homeScore: 100,
        awayScore: 90,
        winnerId: 'BOS',
      },
    ],
  });
  const done = makeSeries({
    id: 'W-R1-1',
    conference: 'West',
    highSeedId: 'LAL',
    lowSeedId: 'GSW',
    highWins: 4,
    lowWins: 0,
    winnerId: 'LAL',
  });
  const nextRound = makeSeries({ id: 'E-R2-1', round: 2 });
  const playoffs: PlayoffState = {
    seasonYear: 2026,
    round: 1,
    seeds: {},
    series: [live, done, nextRound],
    championId: null,
  };
  const slate = getPlayoffSlate(playoffs, teams);
  assert.equal(slate.length, 1);
  assert.equal(slate[0].seriesId, 'E-R1-1');
  assert.equal(slate[0].round, 1);
  assert.equal(slate[0].gameNumber, 2);
  assert.equal(slate[0].homeTeamId, 'BOS');
  assert.equal(slate[0].awayTeamId, 'NYK');
  assert.equal(slate[0].seriesText, 'BOS leads 1-0');

  assert.deepEqual(getPlayoffSlate({ ...playoffs, championId: 'BOS' }, teams), []);

  assert.equal(roundName(0), 'Play-In');
  assert.equal(roundName(1), 'First Round');
  assert.equal(roundName(2), 'Conference Semifinals');
  assert.equal(roundName(3), 'Conference Finals');
  assert.equal(roundName(4), 'Finals');
  assert.equal(roundName(7), 'Round 7');
});
