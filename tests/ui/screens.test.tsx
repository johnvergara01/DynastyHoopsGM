/// <reference types="jest" />
/**
 * React Native component smoke tests for the main screens (Expo SDK 58).
 * Run with `npm run test:ui` (Jest + jest-expo + Testing Library); the Node
 * engine/storage suite stays on `npm test`.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { LeagueSnapshot } from '../../src/engine/types';
import { DashboardScreen } from '../../src/screens/DashboardScreen';
import { LeagueScreen } from '../../src/screens/LeagueScreen';
import { OffseasonScreen } from '../../src/screens/OffseasonScreen';
import { RosterScreen } from '../../src/screens/RosterScreen';
import { TradeScreen } from '../../src/screens/TradeScreen';
import { makeOffseasonState, makeTestLeague, USER_TEAM_ID } from './fixtures';

describe('DashboardScreen', () => {
  function renderDashboard(overrides: Partial<React.ComponentProps<typeof DashboardScreen>> = {}) {
    const snapshot = makeTestLeague();
    const onSimulateDays = jest.fn();
    const onSimulatePlayoffs = jest.fn();
    const props: React.ComponentProps<typeof DashboardScreen> = {
      snapshot,
      serverTimeSource: 'local-clock',
      serverOffsetMs: 0,
      isCloudConfigured: false,
      isSyncing: false,
      onSimulateDays,
      onSimulatePlayoffs,
      onBeginOffseason: jest.fn(),
      onOpenOffseason: jest.fn(),
      onSyncServerTime: jest.fn(),
      onSelectUserTeam: jest.fn(),
      onJoinCloudLeague: jest.fn(),
      onResetLeague: jest.fn(),
      ...overrides,
    };
    return { props, onSimulateDays, onSimulatePlayoffs };
  }

  test('shows the franchise header and the sim controls', async () => {
    const { props } = renderDashboard();
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('Metro Dynamos')).toBeTruthy();
    expect(screen.getByText('Sim Day 1')).toBeTruthy();
    expect(screen.getByText('Sync Server')).toBeTruthy();
  });

  test('sim buttons call the day-sim callback with the right number of days', async () => {
    const { props, onSimulateDays } = renderDashboard();
    await render(<DashboardScreen {...props} />);

    await fireEvent.press(screen.getByText('Sim Week (7d)'));
    expect(onSimulateDays).toHaveBeenCalledWith(7);

    await fireEvent.press(screen.getByText('Sim Month (30d)'));
    expect(onSimulateDays).toHaveBeenCalledWith(30);

    await fireEvent.press(screen.getByText('Sim Day 1'));
    expect(onSimulateDays).toHaveBeenCalledWith(1);
  });
});

describe('RosterScreen', () => {
  function renderRoster(overrides: Partial<React.ComponentProps<typeof RosterScreen>> = {}) {
    const snapshot = makeTestLeague();
    const props: React.ComponentProps<typeof RosterScreen> = {
      teams: snapshot.teams,
      players: snapshot.players,
      salaryCap: snapshot.league.salaryCap,
      userTeamId: snapshot.userTeamId,
      futurePicks: snapshot.futurePicks,
      seasonYear: snapshot.league.seasonYear,
      ...overrides,
    };
    return { props, snapshot };
  }

  test('shows the user roster and opens the player popup on press', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    expect(screen.getByText('My Team')).toBeTruthy();
    const marcus = screen.getByText(/Marcus Reed/);
    expect(marcus).toBeTruthy();

    await fireEvent.press(marcus);

    expect(screen.getByText('SEASON AVERAGES')).toBeTruthy();
    expect(screen.getByText('CONTRACT')).toBeTruthy();
  });

  test('switches to free agents from the quick-scope chips', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(/Free Agents \(1\)/));
    expect(screen.getByText(/Avery Free/)).toBeTruthy();
  });

  test('all-players scope lists players from every team', async () => {
    const { props, snapshot } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(`All Players (${snapshot.players.length})`));
    // The windowed table mounts the top rows only; the first team's players are there.
    expect(screen.getByText(/Marcus Reed/)).toBeTruthy();
  });
});

describe('TradeScreen', () => {
  function renderTrade(overrides: Partial<React.ComponentProps<typeof TradeScreen>> = {}) {
    const snapshot = makeTestLeague();
    const props: React.ComponentProps<typeof TradeScreen> = {
      teams: snapshot.teams,
      players: snapshot.players,
      futurePicks: snapshot.futurePicks,
      userTeamId: snapshot.userTeamId,
      salaryCap: snapshot.league.salaryCap,
      seasonYear: snapshot.league.seasonYear,
      onExecuteTrade: jest.fn(() => ({ ok: true })),
      ...overrides,
    };
    return { props };
  }

  test('renders both asset columns and the propose button', async () => {
    const { props } = renderTrade();
    await render(<TradeScreen {...props} />);

    expect(screen.getByText('T1 ASSETS')).toBeTruthy();
    expect(screen.getByText('T2 ASSETS')).toBeTruthy();
    expect(screen.getByText('M. Reed')).toBeTruthy();
    expect(screen.getByText('E. Vance')).toBeTruthy();
    expect(screen.getByText('Propose & Execute Trade')).toBeTruthy();
  });

  test('toggles to three-team mode', async () => {
    const { props } = renderTrade();
    await render(<TradeScreen {...props} />);

    await fireEvent.press(screen.getByText('3-Team Trade'));
    expect(screen.getByText('SELECT TRADE PARTNERS')).toBeTruthy();
    expect(screen.queryByText('SELECT TRADE PARTNER')).toBeNull();
  });
});

describe('LeagueScreen', () => {
  test('shows the news wire and switches segments', async () => {
    const snapshot = makeTestLeague();
    const onNewsViewed = jest.fn();
    await render(
      <LeagueScreen snapshot={snapshot} boxScores={{}} unreadNews={0} onNewsViewed={onNewsViewed} />
    );

    // News is the default segment.
    expect(screen.getByText('Dynamos win the opener')).toBeTruthy();
    for (const label of ['Draft', 'Standings', 'Playoffs', 'Schedule']) {
      expect(screen.getByText(label)).toBeTruthy();
    }

    await fireEvent.press(screen.getByText('Standings'));
    expect(screen.getByText('TEAM')).toBeTruthy();
    expect(screen.getByText('Metro Dynamos')).toBeTruthy();

    await fireEvent.press(screen.getByText('Schedule'));
    expect(screen.getByText('League Calendar')).toBeTruthy();
  });
});

describe('OffseasonScreen', () => {
  function renderOffseason(
    snapshot: LeagueSnapshot = { ...makeTestLeague(), offseason: makeOffseasonState('resign') }
  ) {
    const props: React.ComponentProps<typeof OffseasonScreen> = {
      snapshot,
      isBusy: false,
      onResign: jest.fn(() => true),
      onLetGo: jest.fn(),
      onExerciseTeamOption: jest.fn(),
      onDeclineTeamOption: jest.fn(),
      onAdvanceToDraft: jest.fn(),
      onDraftPlayer: jest.fn(),
      onSimDraft: jest.fn(),
      onAdvanceToFreeAgency: jest.fn(),
      onSimFreeAgency: jest.fn(),
      onOfferFreeAgent: jest.fn(),
      onWithdrawOffer: jest.fn(),
      onStartSeason: jest.fn(),
      onAutoOffseason: jest.fn(),
    };
    return props;
  }

  test('shows a placeholder when the offseason has not started', async () => {
    await render(<OffseasonScreen {...renderOffseason(makeTestLeague())} />);
    expect(screen.getByText('The offseason has not started yet.')).toBeTruthy();
  });

  test('renders the re-sign phase with the report, expiring contracts and stepper', async () => {
    await render(<OffseasonScreen {...renderOffseason()} />);

    expect(screen.getByText('2026 OFFSEASON REPORT')).toBeTruthy();
    expect(screen.getByText('EXPIRING CONTRACTS (1)')).toBeTruthy();
    expect(screen.getByText(/Kai Stone/)).toBeTruthy();
    expect(screen.getByText('Auto-Pilot Offseason')).toBeTruthy();
    expect(screen.getByText(/1\. Re-sign/)).toBeTruthy();
    expect(screen.getByText(/2\. Draft/)).toBeTruthy();
  });

  test('renders the draft and free-agency phase headings', async () => {
    const draftSnap = { ...makeTestLeague(), offseason: makeOffseasonState('draft') };
    const first = await render(<OffseasonScreen {...renderOffseason(draftSnap)} />);
    expect(screen.getByText('2027 DRAFT')).toBeTruthy();
    await first.unmount();

    const faSnap = { ...makeTestLeague(), offseason: makeOffseasonState('freeAgency') };
    await render(<OffseasonScreen {...renderOffseason(faSnap)} />);
    expect(screen.getByText('AVAILABLE FREE AGENTS')).toBeTruthy();
    expect(screen.getByText('Start Season')).toBeTruthy();
  });
});
