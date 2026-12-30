/// <reference types="node" />
/** News-row deep links and topic filters: real generated wire lines map correctly. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { matchesNewsTopic, newsDestination } from '../src/utils/newsLinks';

test('newsDestination maps actionable news to a screen and leaves plain items null', () => {
  assert.equal(
    newsDestination('TRADE OFFER: Harbor Comets wants to trade with Metro Dynamos'),
    'trade'
  );
  assert.equal(newsDestination('Trade: T2 send E. Vance to T1 for M. Reed'), 'trade');
  assert.equal(newsDestination('Trade agreed: T2 send E. Vance to T1 for M. Reed'), 'trade');
  assert.equal(newsDestination('TRADE TALKS: Harbor Comets have made E. Vance available'), 'trade');
  assert.equal(newsDestination('Three-team trade: T1 send 2 players and 1 picks to T2'), 'trade');
  assert.equal(
    newsDestination('🔔 TRADE DEADLINE (Day 62): CPU teams are making their final moves'),
    'trade'
  );
  assert.equal(newsDestination('You claim Avery Free off waivers (SF, 76 OVR)'), 'roster');
  assert.equal(newsDestination('2027 Draft Lottery: T3 wins the first pick'), 'draft');
  assert.equal(newsDestination('Dynamos clinch a playoff spot'), 'playoffs');
  // Real playoff news templates.
  assert.equal(newsDestination('Harbor Comets win the 2026 championship!'), 'playoffs');
  assert.equal(
    newsDestination('Harbor Comets beats Metro Dynamos 4-2 in the First Round'),
    'playoffs'
  );
  assert.equal(
    newsDestination('Harbor Comets beats Metro Dynamos 4-2 in the Conference Semifinals'),
    'playoffs'
  );
  assert.equal(
    newsDestination('Harbor Comets beats Metro Dynamos 4-3 in the Conference Finals'),
    'playoffs'
  );
  assert.equal(
    newsDestination('Harbor Comets beats Metro Dynamos 4-2 in the Finals'),
    'playoffs'
  );
  assert.equal(
    newsDestination('Harbor Comets beats Metro Dynamos in the Play-In'),
    'playoffs'
  );
  assert.equal(
    newsDestination('Marcus Reed wins Finals MVP after averaging 31.2 PPG'),
    'playoffs'
  );
  assert.equal(newsDestination('Dynamos win the opener'), null);
});

test('matchesNewsTopic puts real generated news under the right topic', () => {
  const trades = [
    'TRADE: Denver Summit absorbs Samir Tennant from Toronto Towers (with 1 draft pick) for a second-round pick',
    'TRADE TALKS: Harbor Comets have made Eli Liu available',
    'Trade agreed: Harbor Comets send Eli Liu to Metro Dynamos for Rami Jones',
    'TRADE OFFER: Harbor Comets wants to trade with Metro Dynamos',
    'Three-team trade: HBR send 1 players and 0 picks to MTD',
  ];
  for (const line of trades) {
    assert.equal(matchesNewsTopic(line, 'Trades'), true, line);
    assert.equal(matchesNewsTopic(line, 'ALL'), true, line);
    assert.equal(matchesNewsTopic(line, 'Injuries'), false, line);
  }

  const injuries = [
    'AA Club without John Doe for 3d due to Knee Soreness',
    'AA Club without John Doe for 4d due to Hamstring Strain',
    'AA Club without John Doe for 3d due to Shoulder Contusion',
    'AA Club without John Doe for 2d due to Back Spasms',
    'John Doe exits with Ankle Sprain, expected to miss 5d',
    'John Doe exits with Ankle Sprain, out 5d',
    'AA Club hit with major blow: John Doe out for season with Torn ACL',
    'John Doe out for season with Torn ACL',
  ];
  for (const line of injuries) {
    assert.equal(matchesNewsTopic(line, 'Injuries'), true, line);
    assert.equal(matchesNewsTopic(line, 'Moves'), false, line);
  }

  const moves = [
    'Harbor Comets placed John Doe on waivers',
    'Metro Dynamos claims John Doe off waivers (PG, 76 OVR)',
    'John Doe clears waivers and becomes a free agent',
    'You claim John Doe off waivers (PG, 76 OVR)',
    'Metro Dynamos signs John Doe (PG, 76 OVR)',
    'Metro Dynamos and John Doe agree to a contract extension',
  ];
  for (const line of moves) {
    assert.equal(matchesNewsTopic(line, 'Moves'), true, line);
  }

  assert.equal(matchesNewsTopic('Harbor Comets win the 2026 championship!', 'Milestones'), true);
  assert.equal(matchesNewsTopic('2027 Draft Lottery: T3 wins the first pick', 'Draft'), true);
  assert.equal(matchesNewsTopic('Dynamos win the opener', 'Moves'), false);
  assert.equal(matchesNewsTopic('Dynamos win the opener', 'Injuries'), false);
});
