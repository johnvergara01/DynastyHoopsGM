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
import { makeGameBox, makeOffseasonState, makeTestLeague, USER_TEAM_ID } from './fixtures';

describe('DashboardScreen', () => {
  function renderDashboard(overrides: Partial<React.ComponentProps<typeof DashboardScreen>> = {}) {
    const snapshot = makeTestLeague();
    const onSimulateDays = jest.fn();
    const onSimulatePlayoffs = jest.fn();
    const onOpenSettings = jest.fn();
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
      onOpenSettings,
      ...overrides,
    };
    return { props, onSimulateDays, onSimulatePlayoffs, onOpenSettings };
  }

  test('shows the franchise header, one settings button and the sim controls', async () => {
    const { props, onOpenSettings } = renderDashboard();
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('Metro Dynamos')).toBeTruthy();
    expect(screen.getByText('Sim Day 1')).toBeTruthy();
    expect(screen.getByText('Sync Server')).toBeTruthy();
    // One button next to the team status (settings gear); no GM Setup / ?.
    expect(screen.getAllByLabelText('Open settings')).toHaveLength(1);
    expect(screen.queryByText('GM Setup')).toBeNull();
    expect(screen.queryByLabelText('Open How to Play guide')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Open settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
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

  test('auto-stop toggle shows its state and toggles', async () => {
    const onToggleStopOnEvents = jest.fn();
    const { props } = renderDashboard({ onToggleStopOnEvents, stopOnEvents: true });
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('Auto-stop long sims')).toBeTruthy();
    expect(screen.getByText('ON')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Auto-stop long sims'));
    expect(onToggleStopOnEvents).toHaveBeenCalledWith(false);

    await render(<DashboardScreen {...props} stopOnEvents={false} />);
    expect(screen.getByText('OFF')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Auto-stop long sims'));
    expect(onToggleStopOnEvents).toHaveBeenLastCalledWith(true);
  });

  test('previous day results open the box score modal on tap', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      league: { ...base.league, currentGameDay: 2 },
      schedule: [
        {
          id: 'g-1',
          gameDay: 1,
          homeTeamId: USER_TEAM_ID,
          awayTeamId: 'T2',
          played: true,
          homeScore: 101,
          awayScore: 98,
        },
      ],
    };
    const { props } = renderDashboard({
      snapshot,
      boxScores: { 'g-1': makeGameBox() },
      onLoadBoxScore: jest.fn(async () => null),
    });
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('DAY 1 FINAL SCORES')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('View box score: T2 at T1'));

    expect(screen.getByText('Day 1 Box Score')).toBeTruthy();
    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    // The box score starts on the home team; the away team is one tap away.
    expect(screen.queryByText('Eli Vance')).toBeNull();
    await fireEvent.press(screen.getByText('Comets'));
    expect(screen.getByText('Eli Vance')).toBeTruthy();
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

  test('marks two-way players with 2W next to the player name', async () => {
    const { props, snapshot } = renderRoster();
    const players = snapshot.players.map((p, i) =>
      i === 0 ? { ...p, contract: { ...p.contract, twoWay: true, yearsRemaining: 1 } } : p
    );
    await render(<RosterScreen {...props} players={players} />);
    expect(screen.getByText(/• 2W •/)).toBeTruthy();
  });

  test('Season Stats tab shows per-game averages', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText('Season Stats'));
    expect(screen.getByText('GP')).toBeTruthy();
    expect(screen.getByText('MPG')).toBeTruthy();
    expect(screen.getByText('PPG')).toBeTruthy();
    expect(screen.getByText('RPG')).toBeTruthy();
    expect(screen.getByText('APG')).toBeTruthy();
    expect(screen.getByText('FG%')).toBeTruthy();
    // Fixture: 10 GP, 300 minutes, 180 points, 60 rebounds, 40 assists.
    expect(screen.getAllByText('18.0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('30.0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('6.0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('4.0').length).toBeGreaterThan(0);
  });

  test('Advanced Stats tab shows popular advanced columns without a hint', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText('Advanced Stats'));
    expect(screen.getByText('TS%')).toBeTruthy();
    expect(screen.getByText('eFG%')).toBeTruthy();
    expect(screen.getByText('USG%')).toBeTruthy();
    expect(screen.getByText('AST%')).toBeTruthy();
    expect(screen.getByText('AST/TO')).toBeTruthy();
    expect(screen.getByText('P36')).toBeTruthy();
    expect(screen.queryByText(/True Shooting/)).toBeNull();
    expect(screen.queryByText('3PAr')).toBeNull();
    // Fixture: 300 minutes, 180 points, 60 rebounds, 40 assists.
    expect(screen.getAllByText('21.6').length).toBeGreaterThan(0);
    expect(screen.getAllByText('7.2').length).toBeGreaterThan(0);
    expect(screen.getAllByText('4.8').length).toBeGreaterThan(0);
  });

  test('Advanced Stats computes USG% and AST% from team totals', async () => {
    const { props, snapshot } = renderRoster();
    // Every user-team player has the same line: 120 FGA, 60 FGM, 50 FTA, 20 TOV.
    const players = snapshot.players.map((p) =>
      p.teamId === snapshot.userTeamId
        ? {
            ...p,
            seasonStats: {
              ...p.seasonStats,
              fgMade: 60,
              fgAttempted: 120,
              ftAttempted: 50,
              turnovers: 20,
            },
          }
        : p
    );
    await render(<RosterScreen {...props} players={players} />);

    await fireEvent.press(screen.getByText('Advanced Stats'));
    // Equal lines across five players => 20% usage, 16.7% assist share, 2.00 AST/TO.
    expect(screen.getAllByText('20.0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('16.7').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2.00').length).toBeGreaterThan(0);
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

  test('AUTO sets style and training together; training help is behind the ? guide', async () => {
    const onAutoTeamPlan = jest.fn();
    const { props } = renderRoster({
      onUpdateStrategy: jest.fn(),
      onUpdateTrainingFocus: jest.fn(),
      onUpdateTrainingIntensity: jest.fn(),
      onAutoTeamPlan,
    });
    await render(<RosterScreen {...props} />);

    // Training descriptions are not shown inline.
    expect(screen.queryByText(/Standard practice: every player takes/)).toBeNull();

    await fireEvent.press(screen.getByText('AUTO'));
    expect(onAutoTeamPlan).toHaveBeenCalledTimes(1);
    const [strategy, focus, intensity] = onAutoTeamPlan.mock.calls[0];
    expect(strategy.offStyle).toBeTruthy();
    expect(strategy.defStyle).toBeTruthy();
    expect(focus).toBe('offense');
    expect(intensity).toBe('low');

    await fireEvent.press(screen.getByLabelText('Open style guide'));
    expect(screen.getByText('Team Style & Training Guide')).toBeTruthy();
    expect(screen.getByText(/Standard practice: every player takes \+7 fatigue/)).toBeTruthy();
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
      onAdvanceToLottery: jest.fn(),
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
    expect(screen.getByText(/2\. Lottery/)).toBeTruthy();
    expect(screen.getByText(/3\. Draft/)).toBeTruthy();
    expect(screen.getByText('Continue to the Lottery')).toBeTruthy();
  });

  test('renders the lottery phase with the draw and full draft order', async () => {
    const base = makeTestLeague();
    const off = makeOffseasonState('lottery');
    off.lottery = [{ teamId: 'T3', pick: 1, seedBefore: 1 }];
    off.draftOrder = [
      { pick: 1, teamId: 'T3', originalTeamId: 'T3', round: 1, playerId: null },
      { pick: 2, teamId: 'T1', originalTeamId: 'T2', round: 1, playerId: null },
    ];
    const snap = { ...base, offseason: off };
    await render(<OffseasonScreen {...renderOffseason(snap)} />);
    expect(screen.getByText('2027 DRAFT LOTTERY')).toBeTruthy();
    expect(screen.getByText('DRAFT ORDER • ROUND 1')).toBeTruthy();
    expect(screen.getByText(/via T2/)).toBeTruthy();
    expect(screen.getByText('Continue to the Draft')).toBeTruthy();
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
