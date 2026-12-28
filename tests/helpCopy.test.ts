/// <reference types="node" />
/** Shared guide, tour and intro-tip copy filters cleanly by league mode. */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  helpSections,
  hubTourSteps,
  NAV,
  onboardingLines,
  shareLeagueMessage,
} from '../src/app/helpCopy';

const sectionText = (sections: ReturnType<typeof helpSections>): string =>
  sections.map((s) => `${s.heading}\n${s.body.join('\n')}`).join('\n');
const findSection = (sections: ReturnType<typeof helpSections>, heading: string) =>
  sections.find((s) => s.heading === heading);

test('single-player guide hides Multiplayer-only steps and fills in the deadline day', () => {
  const sections = helpSections({ cloudConfigured: true, multiplayer: false, tradeDeadlineDay: 96 });
  const all = sectionText(sections);
  assert.equal(findSection(sections, 'PLAYING WITH FRIENDS'), undefined);
  assert.match(all, /In Single Player you advance at your own pace/);
  assert.doesNotMatch(all, /live draft/);
  assert.match(all, /Auto-Pilot Offseason/);
  assert.match(all, /Game Day 96/);
  assert.doesNotMatch(all, /~75% through the season/);
  assert.doesNotMatch(hubTourSteps(false).map((s) => s.body).join('\n'), /server clock/);
  assert.doesNotMatch(onboardingLines(true, false).join('\n'), /Playing with friends/);
});

test('bothModes shows Single Player and Multiplayer guidance before a league exists', () => {
  const both = sectionText(
    helpSections({ cloudConfigured: true, multiplayer: false, bothModes: true, tradeDeadlineDay: 96 })
  );
  assert.match(both, /In Single Player you advance at your own pace/);
  assert.match(both, /Multiplayer leagues run on the server clock/);
  assert.match(both, /PLAYING WITH FRIENDS/);
  assert.match(both, /draft watchlist/);
  assert.match(both, /Auto-Pilot Offseason/);
  const tips = onboardingLines(true, false, true).join('\n');
  assert.match(tips, /in Single Player/);
  assert.match(tips, /server clock/);
  assert.match(tips, /Playing with friends/);
  assert.match(tips, /Auto-Pilot Offseason/);
});

test('Multiplayer guide shows friends, live draft watchlist and server clock copy', () => {
  const sections = helpSections({ cloudConfigured: true, multiplayer: true });
  const all = sectionText(sections);
  assert.ok(findSection(sections, 'PLAYING WITH FRIENDS'));
  assert.match(all, /server clock/);
  assert.match(all, /draft watchlist/);
  assert.doesNotMatch(all, /Auto-Pilot Offseason/);
  assert.match(hubTourSteps(true).map((s) => s.body).join('\n'), /server clock/);
  assert.match(onboardingLines(true, true).join('\n'), /League Alerts/);
});

test('cloud-less build hides Multiplayer in the guide, tips and share message stays on shared paths', () => {
  const sections = helpSections({ cloudConfigured: false, multiplayer: true });
  const all = sectionText(sections);
  assert.equal(findSection(sections, 'PLAYING WITH FRIENDS'), undefined);
  assert.doesNotMatch(all, /Multiplayer/);
  assert.doesNotMatch(onboardingLines(false, true).join('\n'), /Playing with friends/);
  const message = shareLeagueMessage('league-123');
  assert.match(message, /league-123/);
  assert.ok(message.includes(NAV.multiplayer) && message.includes(NAV.joinButton));
});
