/// <reference types="node" />
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEF_STYLE_DELTAS,
  OFF_PLAY_SHARE_DELTAS,
  OFF_STYLE_DELTAS,
  STYLE_METRIC_LABELS,
  type StyleTargetMap,
} from '../scripts/nbaStyleTargets2025';
import type { DefStyleKey, OffStyleKey, PlayType } from '../src/engine/simulation/playTypes';

const OFF_STYLES: OffStyleKey[] = ['pace-space', 'motion', 'pnr', 'heliocentric'];
const DEF_STYLES: DefStyleKey[] = ['switch', 'drop', 'blitz', 'zone'];

/**
 * The analyzer reports each style as a delta from the mean of the exhaustive
 * four styles, so the four deltas of a metric must be able to sum to zero.
 * If every style target sat above zero (or below it), no engine could pass.
 */
function assertZeroSumFeasible<K extends string>(
  maps: Record<string, Partial<Record<K, [number, number]>>>,
  styles: string[],
  label: string
) {
  const keys = new Set<K>();
  for (const style of styles) {
    for (const key of Object.keys(maps[style] ?? {}) as K[]) keys.add(key);
  }
  for (const key of keys) {
    let listed = 0;
    let lowSum = 0;
    let highSum = 0;
    for (const style of styles) {
      const range = maps[style]?.[key as keyof (typeof maps)[string & keyof typeof maps]];
      void range;
      const entry = (maps as Record<string, Partial<Record<K, [number, number]>>>)[style]?.[key];
      if (!entry) continue;
      listed++;
      assert.ok(entry[0] < entry[1], `${label} ${key} ${style}: low < high`);
      lowSum += entry[0];
      highSum += entry[1];
    }
    // Only exhaustive metrics (listed for all four styles) must sum to zero.
    if (listed !== styles.length) continue;
    assert.ok(
      lowSum <= 0 && highSum >= 0,
      `${label} ${String(key)}: no zero-sum combo (sum range ${lowSum}..${highSum})`
    );
  }
}

test('style realism targets are valid ranges and can sum to zero across the four styles', () => {
  assertZeroSumFeasible<keyof StyleTargetMap & string>(
    OFF_STYLE_DELTAS as Record<string, Partial<Record<string, [number, number]>>>,
    OFF_STYLES,
    'offense'
  );
  assertZeroSumFeasible<keyof StyleTargetMap & string>(
    DEF_STYLE_DELTAS as Record<string, Partial<Record<string, [number, number]>>>,
    DEF_STYLES,
    'defense'
  );
  assertZeroSumFeasible<PlayType & string>(
    OFF_PLAY_SHARE_DELTAS as Record<string, Partial<Record<string, [number, number]>>>,
    OFF_STYLES,
    'offense play share'
  );

  // Every label exists for every metric key used in the target tables.
  const used = new Set<string>();
  for (const map of [OFF_STYLE_DELTAS, DEF_STYLE_DELTAS]) {
    for (const style of Object.values(map)) {
      for (const key of Object.keys(style)) used.add(key);
    }
  }
  for (const key of used) {
    assert.ok((STYLE_METRIC_LABELS as Record<string, string>)[key], `missing label for ${key}`);
  }
});
