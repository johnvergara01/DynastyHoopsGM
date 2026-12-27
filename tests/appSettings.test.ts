/// <reference types="node" />
/** App settings parsing: new optional fields fall back safely. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_APP_SETTINGS, parseAppSettings } from '../src/app/appSettings';

test('parseAppSettings keeps valid trade partner memory and drops bad values', () => {
  const parsed = parseAppSettings(
    JSON.stringify({ tradePartners: { T1: 'T2', T3: 7, T4: '', T5: 'T1' } })
  );
  assert.deepEqual(parsed.tradePartners, { T1: 'T2', T5: 'T1' });
  assert.deepEqual(parseAppSettings(null).tradePartners, DEFAULT_APP_SETTINGS.tradePartners);
  assert.deepEqual(parseAppSettings(JSON.stringify({ tradePartners: 'nope' })).tradePartners, {});
});
