/// <reference types="node" />
/**
 * Portrait generator tests: deterministic output, last-name heritage mapping,
 * valid look fields and accessories.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_HERITAGE_WEIGHTS,
  getPlayerPortrait,
  heritageForLastName,
  mixHex,
  surnameHeritageWeights,
  type PortraitAccessories,
} from '../src/engine/portrait';
import { LAST_NAMES } from '../src/engine/names';

function subject(lastName: string, id = 'p1', age = 27) {
  return { id, firstName: 'Test', lastName, age, position: 'SG' as const };
}

test('heritageForLastName: Asian, South Asian, Black, Hispanic and European names', () => {
  for (const name of ['Sato', 'Kim', 'Park', 'Chen', 'Nguyen', 'Zhang', 'Nakamura', 'Lee', 'Han']) {
    assert.equal(heritageForLastName(name), 'eastAsian', name);
  }
  assert.equal(heritageForLastName('Patel'), 'southAsian');
  assert.equal(heritageForLastName('Okafor'), 'black');
  assert.equal(heritageForLastName('Acheampong'), 'black');
  assert.equal(heritageForLastName('Antetokounmpo'), 'black');
  assert.equal(heritageForLastName('Alvarez'), 'hispanic');
  assert.equal(heritageForLastName('De La Cruz'), 'hispanic');
  assert.equal(heritageForLastName('Rodriguez'), 'hispanic');
  assert.equal(heritageForLastName('Abdul'), 'middleEastern');
  assert.equal(heritageForLastName('Kowalski'), 'white');
  assert.equal(heritageForLastName('Lindqvist'), 'white');
  // Shared surnames lean one way but keep weights for the other groups.
  assert.equal(heritageForLastName('Brown'), 'black');
  assert.equal(heritageForLastName('Jackson'), 'black');
  assert.equal(heritageForLastName('Lee'), 'eastAsian');
  assert.equal(heritageForLastName('Khan'), 'southAsian');
  assert.equal(heritageForLastName('Omar'), 'middleEastern');
  // Case, spaces, apostrophes and hyphens are ignored.
  assert.equal(heritageForLastName("  o'brien "), 'white');
  assert.equal(heritageForLastName('de la cruz'), 'hispanic');
});

test('getPlayerPortrait: same player always gets the same portrait', () => {
  const a = getPlayerPortrait(subject('Sato', 'player-42'));
  const b = getPlayerPortrait(subject('Sato', 'player-42'));
  assert.deepEqual(a, b);
});

test('getPlayerPortrait: Asian last names get East Asian features and valid fields', () => {
  const heritageSet = new Set<string>();
  for (const name of ['Sato', 'Kim', 'Chen', 'Nguyen', 'Zhang', 'Park', 'Nakamura']) {
    const p = getPlayerPortrait(subject(name, `id-${name}`));
    assert.equal(p.heritage, 'eastAsian', name);
    heritageSet.add(p.skin);
    assert.match(p.skin, /^#[0-9A-F]{6}$/i);
    assert.match(p.hairColor, /^#[0-9A-F]{6}$/i);
    assert.match(p.skinShadow, /^#[0-9A-F]{6}$/i);
    assert.ok(p.headWidth >= 19 && p.headWidth <= 22);
    assert.ok(p.headHeight >= 23 && p.headHeight <= 26);
    assert.ok(['round', 'narrow'].includes(p.eyeShape));
    assert.ok(['none', 'stubble', 'mustache', 'goatee', 'full'].includes(p.facialHair));
    const acc: PortraitAccessories = p.accessories;
    assert.deepEqual(Object.keys(acc).sort(), ['glasses', 'headband']);
    assert.equal(typeof acc.headband, 'boolean');
    assert.equal(typeof acc.glasses, 'boolean');
  }
  assert.ok(heritageSet.size >= 1);
});

test('getPlayerPortrait: different players get varied looks and accessories', () => {
  const ids = Array.from({ length: 60 }, (_, i) => `seed-${i}`);
  const skins = new Set<string>();
  const hairs = new Set<string>();
  let withAccessory = 0;
  for (const id of ids) {
    const p = getPlayerPortrait({ id, firstName: 'A', lastName: 'Walker', age: 25, position: 'SF' });
    skins.add(p.skin);
    hairs.add(p.hairStyle);
    const a = p.accessories;
    if (a.headband || a.glasses) withAccessory += 1;
  }
  assert.ok(skins.size >= 3, 'skin tones vary between players');
  assert.ok(hairs.size >= 4, 'hair styles vary between players');
  assert.ok(withAccessory > 5, 'some players wear accessories');
});

test('getPlayerPortrait: shared surnames use seeded, weighted heritage', () => {
  assert.deepEqual(surnameHeritageWeights('Brown'), { black: 0.55, white: 0.4, hispanic: 0.05 });
  assert.deepEqual(surnameHeritageWeights('Lee'), { eastAsian: 0.7, white: 0.25, black: 0.05 });
  assert.deepEqual(surnameHeritageWeights('Kowalski'), { white: 1 });
  assert.deepEqual(surnameHeritageWeights('Not-A-Real-Surname'), FALLBACK_HERITAGE_WEIGHTS);

  // Same surname, different players: the seed splits Brown across Black and White.
  const brownHeritages = new Set(
    Array.from(
      { length: 60 },
      (_, i) =>
        getPlayerPortrait({ id: `brown-${i}`, firstName: 'A', lastName: 'Brown', age: 26, position: 'SG' })
          .heritage
    )
  );
  assert.ok(brownHeritages.has('black'));
  assert.ok(brownHeritages.has('white'));

  // A fixed surname group stays fixed for every seed.
  for (let i = 0; i < 20; i++) {
    const p = getPlayerPortrait({ id: `kow-${i}`, firstName: 'A', lastName: 'Kowalski', age: 26, position: 'SG' });
    assert.equal(p.heritage, 'white');
  }

  // Unknown surnames no longer default to only one look.
  const unknown = new Set(
    Array.from(
      { length: 60 },
      (_, i) =>
        getPlayerPortrait({ id: `unknown-${i}`, firstName: 'A', lastName: 'Xyzzy', age: 26, position: 'SG' })
          .heritage
    )
  );
  assert.ok(unknown.size >= 3, `fallback spread ${[...unknown].join(', ')}`);
});

test('surname pool has heritage weights and a balanced spread', () => {
  assert.ok(LAST_NAMES.length >= 1000, `pool is ${LAST_NAMES.length}`);
  const totals: Record<string, number> = {};
  for (const entry of LAST_NAMES) {
    const values = Object.values(entry.heritage);
    assert.ok(values.length > 0, `${entry.name} needs heritage weights`);
    assert.ok(values.every((w) => (w ?? 0) > 0), `${entry.name} weights must be positive`);
    for (const [h, w] of Object.entries(entry.heritage)) totals[h] = (totals[h] ?? 0) + (w ?? 0);
  }
  const share = (h: string) => (totals[h] ?? 0) / LAST_NAMES.length;
  assert.ok(share('white') < 0.4, `white share ${share('white').toFixed(3)}`);
  assert.ok(share('black') > 0.25, `black share ${share('black').toFixed(3)}`);
  assert.ok(share('hispanic') > 0.15, `hispanic share ${share('hispanic').toFixed(3)}`);
  assert.ok(share('eastAsian') > 0.05, `eastAsian share ${share('eastAsian').toFixed(3)}`);
  assert.ok(share('southAsian') > 0.03, `southAsian share ${share('southAsian').toFixed(3)}`);
  assert.ok(share('middleEastern') > 0.03, `middleEastern share ${share('middleEastern').toFixed(3)}`);
});

test('getPlayerPortrait: older players can go gray or bald, and mixHex blends colors', () => {
  const olds = Array.from({ length: 30 }, (_, i) =>
    getPlayerPortrait({ id: `old-${i}`, firstName: 'Old', lastName: 'Miller', age: 38, position: 'C' })
  );
  assert.ok(olds.some((p) => p.hairStyle === 'bald'));
  assert.ok(olds.some((p) => p.hairColor === '#7D7A75' || p.hairColor === '#9A958D' || p.hairColor === '#5E5B57'));

  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mixHex('#00538C', '#00538C', 1), '#00538c');
  assert.equal(mixHex('not-a-color', '#000000', 0), '#475569');
});
