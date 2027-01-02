/// <reference types="jest" />
/**
 * React Native component smoke tests for the main screens (Expo SDK 58).
 * Run with `npm run test:ui` (Jest + jest-expo + Testing Library); the Node
 * engine/storage suite stays on `npm test`.
 */
import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import type { LeagueSnapshot, PendingTradeOffer } from '../../src/engine/types';
import { DashboardScreen } from '../../src/screens/DashboardScreen';
import { LeagueScreen } from '../../src/screens/LeagueScreen';
import { OffseasonScreen } from '../../src/screens/OffseasonScreen';
import { RosterScreen } from '../../src/screens/RosterScreen';
import { profileForRoster, profileForRotation, suggestedStrategy } from '../../src/engine/teamStyle';
import { TradeScreen } from '../../src/screens/TradeScreen';
import {
  makeGameBox,
  makeOffseasonState,
  makeTestLeague,
  PARTNER_TEAM_ID,
  USER_TEAM_ID,
} from './fixtures';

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
    expect(screen.getByText('Play at your own pace')).toBeTruthy();
    // Long-sim options stay hidden until asked for.
    expect(screen.queryByText('7 days')).toBeNull();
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

    await fireEvent.press(screen.getByText('Sim Day 1'));
    expect(onSimulateDays).toHaveBeenCalledWith(1);

    await fireEvent.press(screen.getByLabelText('More sim options'));
    await fireEvent.press(screen.getByText('7 days'));
    expect(onSimulateDays).toHaveBeenCalledWith(7);

    await fireEvent.press(screen.getByText('30 days'));
    expect(onSimulateDays).toHaveBeenCalledWith(30);
  });

  test('the hub no longer repeats milestones, history or news', async () => {
    const { props } = renderDashboard();
    await render(<DashboardScreen {...props} />);

    expect(screen.queryByText('FRANCHISE MILESTONES')).toBeNull();
    expect(screen.queryByText('CHAMPIONS & MVP HISTORY')).toBeNull();
    expect(screen.queryByText('LEAGUE NEWS')).toBeNull();
    expect(screen.queryByText('Auto-stop long sims')).toBeNull();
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

    expect(screen.getByText('LAST NIGHT')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('View box score: T2 at T1'));

    expect(screen.getByText('Day 1 Box Score')).toBeTruthy();
    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    // The box score starts on the home team; the away team is one tap away.
    expect(screen.queryByText('Eli Vance')).toBeNull();
    await fireEvent.press(screen.getByText('Comets'));
    expect(screen.getByText('Eli Vance')).toBeTruthy();
  });

  test('shows the getting started checklist with progress, actions and hide', async () => {
    const onOpenRoster = jest.fn();
    const onStarterChecklistStep = jest.fn();
    const onDismissStarterChecklist = jest.fn();
    const { props } = renderDashboard({
      showStarterChecklist: true,
      starterChecklistDone: ['lineup'],
      onOpenRoster,
      onOpenLeague: jest.fn(),
      onStarterChecklistStep,
      onDismissStarterChecklist,
    });
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('GETTING STARTED')).toBeTruthy();
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Open Roster: Open a player card'));
    expect(onOpenRoster).toHaveBeenCalledTimes(1);
    // Visiting Roster does not tick the step; opening a card or changing the
    // lineup does that from the real screen action.
    expect(onStarterChecklistStep).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Got it: Check your season goals'));
    expect(onStarterChecklistStep).toHaveBeenCalledWith('goals');
    await fireEvent.press(screen.getByLabelText('Hide getting started checklist'));
    expect(onDismissStarterChecklist).toHaveBeenCalledTimes(1);
  });

  test('multiplayer starter checklist uses the Explore League step and leaves alerts to Multiplayer Start', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      teams: base.teams.map((t) =>
        t.id === USER_TEAM_ID ? { ...t, ownerUserId: 'gm-me' } : t
      ),
      league: { ...base.league, multiplayer: true },
    };
    const onOpenLeague = jest.fn();
    const onStarterChecklistStep = jest.fn();
    await render(
      <DashboardScreen
        {...renderDashboard().props}
        snapshot={snapshot}
        isCloudConfigured
        playerId="gm-me"
        showStarterChecklist
        starterChecklistDone={['lineup', 'goals', 'player']}
        onOpenLeague={onOpenLeague}
        onStarterChecklistStep={onStarterChecklistStep}
      />
    );

    expect(screen.getByText('GETTING STARTED')).toBeTruthy();
    expect(screen.getByText('3 of 4 done')).toBeTruthy();
    expect(screen.getByText('Explore the League tab')).toBeTruthy();
    expect(screen.queryByText('Turn on League Alerts')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Open League: Explore the League tab'));
    expect(onOpenLeague).toHaveBeenCalledTimes(1);
    expect(onStarterChecklistStep).toHaveBeenCalledWith('league');
  });

  test('shows the Multiplayer league-start checklist with claim, alerts, clock and commissioner copy', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      teams: base.teams.map((t) =>
        t.id === USER_TEAM_ID ? { ...t, ownerUserId: 'gm-me' } : t
      ),
      league: {
        ...base.league,
        multiplayer: true,
        serverManagedClock: true,
      },
    };
    const onOpenSettings = jest.fn();
    const onDismissMultiplayerChecklist = jest.fn();
    await render(
      <DashboardScreen
        {...renderDashboard().props}
        snapshot={snapshot}
        isCloudConfigured
        autoSimEnabled
        showMultiplayerChecklist
        playerId="gm-me"
        onOpenSettings={onOpenSettings}
        onDismissMultiplayerChecklist={onDismissMultiplayerChecklist}
      />
    );

    expect(screen.getByText('MULTIPLAYER START')).toBeTruthy();
    expect(screen.getByText('2 of 3 done')).toBeTruthy();
    expect(screen.getByText(/Game days tick every \d+h/)).toBeTruthy();
    expect(screen.getByText(/You are the commissioner/)).toBeTruthy();
    expect(screen.getByText('Turn on League Alerts')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Open Settings: Turn on League Alerts'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Open clock settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByLabelText('Hide multiplayer checklist'));
    expect(onDismissMultiplayerChecklist).toHaveBeenCalledTimes(1);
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

  test('player card shows a per-year salary schedule for an extension', async () => {
    const { props, snapshot } = renderRoster();
    const marcus = snapshot.players.find(
      (p) => `${p.firstName} ${p.lastName}` === 'Marcus Reed'
    )!;
    const players = snapshot.players.map((p) =>
      p.id === marcus.id
        ? {
            ...p,
            contract: {
              ...p.contract,
              annualSalary: 5_000_000,
              yearsRemaining: 5,
              salaryByYear: [5_000_000, 5_000_000, 20_000_000, 20_000_000, 20_000_000],
            },
          }
        : p
    );
    await render(<RosterScreen {...props} players={players} />);
    await fireEvent.press(screen.getByText(/Marcus Reed/));
    expect(
      screen.getByText(
        'Salary by year (this season first): $5.0M · $5.0M · $20.0M · $20.0M · $20.0M'
      )
    ).toBeTruthy();
  });

  test('offseason player card shows last season stats', async () => {
    const { props } = renderRoster({ isOffseason: true });
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(/Marcus Reed/));
    expect(screen.getByText('LAST SEASON AVERAGES')).toBeTruthy();
    expect(screen.queryByText('SEASON AVERAGES')).toBeNull();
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
    // The hidden default sort resets to GP, so the GP header shows the sort arrow.
    expect(screen.getByText(/^GP/)).toBeTruthy();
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

  test('opens and closes the player card for a free agent from the free-agent list', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(/Free Agents \(1\)/));
    await fireEvent.press(screen.getByText(/Avery Free/));
    expect(screen.getByLabelText('Close player details')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Close player details'));

    expect(screen.queryByLabelText('Close player details')).toBeNull();
    expect(screen.getByText(/Avery Free/)).toBeTruthy();
    expect(screen.getByText(/Free Agents \(1\)/)).toBeTruthy();
  });

  test('hides the free-agent scope while offseason free agency is closed', async () => {
    const { props } = renderRoster({ freeAgencyOpen: false, isOffseason: true });
    await render(<RosterScreen {...props} />);

    expect(screen.queryByText(/Free Agents \(/)).toBeNull();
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

  test('AUTO ignores players with no rotation minutes', async () => {
    const { props, snapshot } = renderRoster();
    const onAutoTeamPlan = jest.fn();
    // Three bench players with extreme skills would dominate the full-roster
    // profile, but they have 0 rotation minutes and must not count.
    const userPlayers = snapshot.players.filter((p) => p.teamId === USER_TEAM_ID);
    const players = snapshot.players.map((p) => {
      const idx = userPlayers.findIndex((u) => u.id === p.id);
      if (idx === -1) return p;
      return idx < 2
        ? { ...p, rotationMinutes: 30 }
        : {
            ...p,
            rotationMinutes: 0,
            ratings: { ...p.ratings, threePoint: 40, speed: 45, stamina: 50, passing: 95, offenseIQ: 98 },
          };
    });
    await render(
      <RosterScreen {...props} players={players} onAutoTeamPlan={onAutoTeamPlan} />
    );
    await fireEvent.press(screen.getByText('AUTO'));
    const [strategy] = onAutoTeamPlan.mock.calls[0];
    const active = players.filter((p) => p.teamId === USER_TEAM_ID && p.rotationMinutes > 0);
    expect(strategy).toEqual(suggestedStrategy(profileForRotation(active)));
    expect(strategy).not.toEqual(
      suggestedStrategy(profileForRoster(players.filter((p) => p.teamId === USER_TEAM_ID)))
    );
  });

  test('waiving a player asks for confirmation first', async () => {
    const onWaivePlayer = jest.fn().mockReturnValue({ ok: true });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { props } = renderRoster({ onWaivePlayer });
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(/Marcus Reed/));
    await fireEvent.press(screen.getByLabelText('Player actions'));
    await fireEvent.press(screen.getByText('Waive Player'));

    expect(onWaivePlayer).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const call = alertSpy.mock.calls[0] as unknown as [
      string,
      string,
      { text?: string; onPress?: () => void }[],
    ];
    expect(call[0]).toBe('Waive player?');
    expect(call[1]).toContain('Marcus Reed');
    const waiveButton = call[2]?.find((button) => button.text === 'Waive');
    expect(waiveButton).toBeTruthy();
    await act(async () => {
      waiveButton?.onPress?.();
    });
    expect(onWaivePlayer).toHaveBeenCalledWith(`${USER_TEAM_ID}-p1`);
    alertSpy.mockRestore();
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

  test('prefills the trade builder with a pending CPU offer', async () => {
    const offer: PendingTradeOffer = {
      id: 'o1',
      fromTeamId: PARTNER_TEAM_ID,
      toTeamId: USER_TEAM_ID,
      cpuPlayerIds: [`${PARTNER_TEAM_ID}-p1`],
      userPlayerIds: [`${USER_TEAM_ID}-p1`],
      cpuPickIds: [],
      userPickIds: [],
      createdGameDay: 1,
    };
    const { props } = renderTrade({ pendingOffer: offer });
    await render(<TradeScreen {...props} />);

    // The offer's player on each side is selected in the builder.
    expect(screen.getAllByText('✓')).toHaveLength(2);
    expect(screen.getByText('Harbor Comets')).toBeTruthy();
  });

  test('shows draft pick numbers after the lottery', async () => {
    const { props } = renderTrade({
      initialPartnerId: PARTNER_TEAM_ID,
      draftMarket: {
        draftYear: 2027,
        classStrength: 1,
        order: [
          { pick: 4, teamId: USER_TEAM_ID, originalTeamId: USER_TEAM_ID, round: 1, playerId: null },
          { pick: 2, teamId: PARTNER_TEAM_ID, originalTeamId: PARTNER_TEAM_ID, round: 1, playerId: null },
          { pick: 31, teamId: USER_TEAM_ID, originalTeamId: USER_TEAM_ID, round: 2, playerId: null },
        ],
      },
    });
    await render(<TradeScreen {...props} />);

    expect(screen.getByText('2027 R1 #4')).toBeTruthy();
    expect(screen.getByText('2027 R1 #2')).toBeTruthy();
    expect(screen.getByText('2027 R2 #31')).toBeTruthy();
    // Future draft years have no order yet, so they show no pick number.
    expect(screen.getAllByText('2028 R1').length).toBeGreaterThan(0);
    expect(screen.queryByText(/2028 R[12] #/)).toBeNull();
  });

  test('shows no draft pick numbers before the lottery', async () => {
    const { props } = renderTrade({ draftMarket: { draftYear: 2027, classStrength: 1 } });
    await render(<TradeScreen {...props} />);

    expect(screen.getAllByText('2027 R1').length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/2027 R[12] #/)).toHaveLength(0);
  });
});

describe('LeagueScreen', () => {
  test('shows news when the current season has no items yet', async () => {
    const snapshot = makeTestLeague();
    const nextSeason: LeagueSnapshot = {
      ...snapshot,
      league: { ...snapshot.league, seasonYear: snapshot.league.seasonYear + 1 },
    };
    await render(
      <LeagueScreen
        snapshot={nextSeason}
        boxScores={{}}
        unreadNews={0}
        onNewsViewed={jest.fn()}
      />
    );

    // The only news year (the old season) is not the current year: the season
    // bar is hidden and the feed must still show those items.
    expect(screen.getByText('Dynamos win the opener')).toBeTruthy();
  });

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
      onResignAll: jest.fn(() => true),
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
    expect(screen.queryByText('AVAILABLE FREE AGENTS')).toBeNull();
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
    expect(screen.queryByText('AVAILABLE FREE AGENTS')).toBeNull();
  });

  test('renders the draft and free-agency phase headings', async () => {
    const draftSnap = { ...makeTestLeague(), offseason: makeOffseasonState('draft') };
    const first = await render(<OffseasonScreen {...renderOffseason(draftSnap)} />);
    expect(screen.getByText('2027 DRAFT')).toBeTruthy();
    expect(screen.queryByText('AVAILABLE FREE AGENTS')).toBeNull();
    await first.unmount();

    const faSnap = { ...makeTestLeague(), offseason: makeOffseasonState('freeAgency') };
    await render(<OffseasonScreen {...renderOffseason(faSnap)} />);
    expect(screen.getByText('AVAILABLE FREE AGENTS')).toBeTruthy();
    expect(screen.getByText('Start Season')).toBeTruthy();
  });
});
