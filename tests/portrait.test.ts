/// <reference types="node" />
/**
 * Portrait generator tests: deterministic output, last-name heritage mapping,
 * valid look fields and accessories.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPlayerPortrait,
  heritageForLastName,
  mixHex,
  type PortraitAccessories,
} from '../src/engine/portrait';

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
    assert.equal(typeof acc.headband, 'boolean');
    assert.equal(typeof acc.glasses, 'boolean');
    assert.equal(typeof acc.earring, 'boolean');
    assert.equal(typeof acc.chain, 'boolean');
    assert.ok(acc.earringSide === 'left' || acc.earringSide === 'right');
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
    if (a.headband || a.glasses || a.earring || a.chain) withAccessory += 1;
  }
  assert.ok(skins.size >= 3, 'skin tones vary between players');
  assert.ok(hairs.size >= 4, 'hair styles vary between players');
  assert.ok(withAccessory > 5, 'some players wear accessories');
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
