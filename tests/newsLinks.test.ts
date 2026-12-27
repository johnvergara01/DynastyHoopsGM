/// <reference types="node" />
/** News-row deep links: each actionable wire item maps to one screen. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { newsDestination } from '../src/utils/newsLinks';

test('newsDestination maps actionable news to a screen and leaves plain items null', () => {
  assert.equal(
    newsDestination('TRADE OFFER: Harbor Comets wants to trade with Metro Dynamos'),
    'trade'
  );
  assert.equal(newsDestination('Trade: T2 send E. Vance to T1 for M. Reed'), 'trade');
  assert.equal(newsDestination('Three-team trade: T1 send 2 players and 1 picks to T2'), 'trade');
  assert.equal(
    newsDestination('🔔 TRADE DEADLINE (Day 62): CPU teams are making their final moves'),
    'trade'
  );
  assert.equal(newsDestination('You claim Avery Free off waivers (SF, 76 OVR)'), 'roster');
  assert.equal(newsDestination('2027 Draft Lottery: T3 wins the first pick'), 'draft');
  assert.equal(newsDestination('Dynamos clinch a playoff spot'), 'playoffs');
  assert.equal(newsDestination('Dynamos win the opener'), null);
});
