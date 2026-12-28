/**
 * Deterministic 2D player portraits. No new snapshot fields: the look comes
 * from the player's id and name, so old saves get portraits too.
 *
 * Heritage comes from the last name's entry in names.ts: fixed groups plus
 * seeded weights for shared surnames (for example Brown or Jackson). Seeded
 * choices then fill in skin tone, hair, facial hair, eyes, mouth and
 * accessories. The same player always gets the same portrait.
 */
import type { Player } from './types';
import { pickHeritage, surnameHeritageWeights, type Heritage } from './names';

export { FALLBACK_HERITAGE_WEIGHTS, heritageForLastName, surnameHeritageWeights } from './names';
export type { Heritage, HeritageWeights, SurnameEntry } from './names';

export type HairStyle =
  | 'short'
  | 'wavy'
  | 'buzz'
  | 'fade'
  | 'curly'
  | 'afro'
  | 'braids'
  | 'bun'
  | 'long'
  | 'bald'
  | 'mohawk'
  | 'flatTop';

export type FacialHair = 'none' | 'stubble' | 'mustache' | 'goatee' | 'full';

export interface PortraitAccessories {
  headband: boolean;
  glasses: boolean;
}

export interface PlayerPortrait {
  heritage: Heritage;
  skin: string;
  skinShadow: string;
  hairStyle: HairStyle;
  hairColor: string;
  browColor: string;
  facialHair: FacialHair;
  eyeColor: string;
  eyeShape: 'round' | 'narrow';
  noseShape: 'round' | 'wide' | 'pointed';
  mouth: 'smile' | 'smirk' | 'neutral' | 'grin';
  accessories: PortraitAccessories;
  headWidth: number;
  headHeight: number;
  backdrop: [string, string];
  outline: string;
}

// ---------------------------------------------------------------------------
// Seeded helpers
// ---------------------------------------------------------------------------

function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

/** Mixes two #RRGGBB colors; t = 0 returns a, t = 1 returns b. */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseHex(a);
  const pb = parseHex(b);
  const ch = (i: number) => Math.round(pa[i] + (pb[i] - pa[i]) * Math.max(0, Math.min(1, t)));
  return `#${[ch(0), ch(1), ch(2)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [71, 85, 105];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function darken(hex: string, factor: number): string {
  return mixHex(hex, '#000000', factor);
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

const SKIN: Record<Heritage, readonly string[]> = {
  eastAsian: ['#F2C9A0', '#E8B88A', '#D9A576', '#C99264', '#B9825A'],
  southAsian: ['#C68E5E', '#B87D50', '#A66B42', '#D19A6A', '#9A6A42'],
  black: ['#5B3826', '#70492F', '#4A2C1E', '#8A5A3C', '#3E2518', '#6B4429', '#9A6844', '#7E5236'],
  hispanic: ['#D9A576', '#C68E5E', '#B87D50', '#E3B58B', '#A66B42', '#8C5A36'],
  middleEastern: ['#D2A074', '#C08B5F', '#B07A50', '#DDB088', '#9C6B45'],
  white: ['#F5D3B3', '#EDC4A0', '#E3B58B', '#D9A576', '#F8DCC2', '#C99264', '#B9825A'],
};

const HAIR: Record<Heritage, readonly string[]> = {
  eastAsian: ['#17120F', '#1E1815', '#2A211B', '#33271F'],
  southAsian: ['#14100E', '#1E1612', '#2A1D17', '#33241B'],
  black: ['#120E0C', '#16110F', '#1C1512', '#241812'],
  hispanic: ['#14100E', '#241811', '#3A2416', '#4B2F1B'],
  middleEastern: ['#14100E', '#211711', '#2E1F15', '#3B281A'],
  white: ['#2A1A10', '#3B2415', '#54331D', '#6B4423', '#8A5A2B', '#B07B3A', '#C9974B'],
};

const HAIR_STYLES: Record<Heritage, readonly HairStyle[]> = {
  eastAsian: ['short', 'short', 'buzz', 'fade', 'long', 'bun', 'mohawk'],
  southAsian: ['short', 'short', 'wavy', 'buzz', 'fade', 'long', 'curly'],
  black: ['fade', 'fade', 'afro', 'braids', 'curly', 'short', 'bald', 'flatTop', 'mohawk'],
  hispanic: ['short', 'short', 'buzz', 'fade', 'curly', 'long', 'mohawk'],
  middleEastern: ['short', 'short', 'curly', 'fade', 'buzz', 'bald'],
  white: ['short', 'short', 'wavy', 'buzz', 'fade', 'long', 'bun', 'curly', 'bald', 'mohawk'],
};

const EYE_COLORS = ['#3B2A1A', '#2F2118', '#1E1714', '#4A6B8A', '#3E7C6A', '#5A3B1F'] as const;
const BACKDROPS: readonly [string, string][] = [
  ['#334155', '#0F172A'],
  ['#3B2A4A', '#1A1025'],
  ['#1E3A3A', '#0B1F1F'],
  ['#3A2A1E', '#1B130D'],
  ['#23364D', '#0E1A29'],
  ['#3E2B33', '#1C1117'],
  ['#2C3E2C', '#111D11'],
  ['#3B3A22', '#1A190E'],
];

const OUTLINE = '#221A20';

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

export function getPlayerPortrait(
  player: Pick<Player, 'id' | 'firstName' | 'lastName' | 'age' | 'position'>
): PlayerPortrait {
  const rng = makeRng(hashString(`${player.id}|${player.firstName}|${player.lastName}`));
  const heritage = pickHeritage(rng, surnameHeritageWeights(player.lastName));

  const skin = pick(rng, SKIN[heritage]);
  const skinShadow = darken(skin, 0.18);

  let hairStyle = pick(rng, HAIR_STYLES[heritage]);
  if (player.age >= 34 && rng() < 0.4) {
    hairStyle = pick(rng, ['bald', 'buzz', 'short'] as const);
  }

  let hairColor = pick(rng, HAIR[heritage]);
  if (player.age >= 33 && hairStyle !== 'bald' && rng() < 0.35) {
    hairColor = pick(rng, ['#7D7A75', '#9A958D', '#5E5B57'] as const);
  }

  // Facial hair: more common for some heritages, none still possible for all.
  const beardChance: Record<Heritage, number> = {
    eastAsian: 0.22,
    southAsian: 0.38,
    middleEastern: 0.5,
    black: 0.5,
    hispanic: 0.45,
    white: 0.42,
  };
  let facialHair: FacialHair = 'none';
  if (rng() < beardChance[heritage]) {
    facialHair = pick(rng, ['stubble', 'mustache', 'goatee', 'goatee', 'full', 'full'] as const);
  }

  const eyeShape: 'round' | 'narrow' =
    rng() < (heritage === 'eastAsian' ? 0.6 : 0.18) ? 'narrow' : 'round';

  const noseShape =
    heritage === 'eastAsian'
      ? pick(rng, ['round', 'round', 'pointed'] as const)
      : heritage === 'black' || heritage === 'hispanic'
        ? pick(rng, ['wide', 'wide', 'round'] as const)
        : pick(rng, ['pointed', 'round', 'wide'] as const);

  const mouth = pick(rng, ['smile', 'smile', 'smirk', 'neutral', 'grin'] as const);

  // On-court accessories only (no jewelry).
  const accessories: PortraitAccessories = {
    headband: rng() < 0.26,
    glasses: rng() < 0.13,
  };

  return {
    heritage,
    skin,
    skinShadow,
    hairStyle,
    hairColor,
    browColor: darken(hairColor, 0.15),
    facialHair,
    eyeColor: pick(rng, EYE_COLORS),
    eyeShape,
    noseShape,
    mouth,
    accessories,
    headWidth: 19 + Math.round(rng() * 3),
    headHeight: 23 + Math.round(rng() * 3),
    backdrop: pick(rng, BACKDROPS),
    outline: OUTLINE,
  };
}
