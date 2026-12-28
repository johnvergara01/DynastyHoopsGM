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

test('parseAppSettings keeps valid per-league checklist state and drops bad values', () => {
  const parsed = parseAppSettings(
    JSON.stringify({
      onboardingChecklists: {
        L1: {
          starterDone: ['lineup', 7, '', 'player'],
          starterDismissed: true,
          multiplayerDismissed: 'no',
        },
        L2: 'bad',
        L3: { starterDone: 'nope', multiplayerDismissed: true },
      },
    })
  );
  assert.deepEqual(parsed.onboardingChecklists, {
    L1: { starterDone: ['lineup', 'player'], starterDismissed: true },
    L3: { multiplayerDismissed: true },
  });
  assert.deepEqual(parseAppSettings(null).onboardingChecklists, {});
  assert.deepEqual(
    parseAppSettings(JSON.stringify({ onboardingChecklists: [] })).onboardingChecklists,
    {}
  );
});

test('parseAppSettings keeps the hasCreatedLeague flag and defaults it to false', () => {
  assert.equal(parseAppSettings(null).hasCreatedLeague, false);
  assert.equal(
    parseAppSettings(JSON.stringify({ hasCreatedLeague: 'yes' })).hasCreatedLeague,
    false
  );
  assert.equal(
    parseAppSettings(JSON.stringify({ hasCreatedLeague: true })).hasCreatedLeague,
    true
  );
});
