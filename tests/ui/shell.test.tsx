/// <reference types="jest" />
/**
 * Component smoke tests for the app shell pieces: onboarding, tab bar and busy
 * overlay. Run with `npm run test:ui`.
 */
import React from 'react';
import { Share } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { buildTheme, ThemeContext, type ThemeContextValue } from '../../src/theme';
import { BusyOverlay } from '../../src/app/BusyOverlay';
import { OnboardingModal } from '../../src/app/OnboardingModal';
import { TabBar } from '../../src/app/TabBar';
import { SettingsModal } from '../../src/components/SettingsModal';
import { MainMenuScreen } from '../../src/screens/MainMenuScreen';
import { makeTestLeague, makeTestTeams, USER_TEAM_ID } from './fixtures';

const theme = buildTheme('light');

describe('OnboardingModal', () => {
  test('shows team quality and franchise choices and calls the callbacks', async () => {
    const onSelectQuality = jest.fn();
    const onPickTeam = jest.fn();
    const onDismiss = jest.fn();
    await render(
      <OnboardingModal
        visible
        teams={makeTestTeams()}
        userTeamId={USER_TEAM_ID}
        teamQuality="average"
        onSelectQuality={onSelectQuality}
        onPickTeam={onPickTeam}
        onDismiss={onDismiss}
        theme={theme}
      />
    );

    expect(screen.getByText('Welcome to Dynasty Hoops GM')).toBeTruthy();
    expect(screen.getByText('TEAM QUALITY')).toBeTruthy();
    expect(screen.getByText('CHOOSE YOUR FRANCHISE')).toBeTruthy();

    await fireEvent.press(screen.getByText('Contender'));
    expect(onSelectQuality).toHaveBeenCalledWith('contender');

    await fireEvent.press(screen.getByText('Harbor Comets'));
    expect(onPickTeam).toHaveBeenCalledWith('T2');

    await fireEvent.press(screen.getByText('Start Managing'));
    expect(onDismiss).toHaveBeenCalled();
  });
});

test('multiplayer onboarding hides team quality', async () => {
  await render(
    <OnboardingModal
      visible
      teams={makeTestTeams()}
      userTeamId={USER_TEAM_ID}
      teamQuality="random"
      multiplayer
      onSelectQuality={jest.fn()}
      onPickTeam={jest.fn()}
      onDismiss={jest.fn()}
      theme={theme}
    />
  );
  expect(screen.queryByText('TEAM QUALITY')).toBeNull();
  expect(screen.getByText('CHOOSE YOUR FRANCHISE')).toBeTruthy();
});

describe('SettingsModal', () => {
  test('shows the shared hub and changes team from the franchise panel', async () => {
    const onSelectUserTeam = jest.fn();
    const onClose = jest.fn();
    await render(
      <SettingsModal
        visible
        onClose={onClose}
        snapshot={makeTestLeague()}
        hasLeague
        isCloudConfigured={false}
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        onSelectUserTeam={onSelectUserTeam}
        playerId={null}
      />
    );

    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.getByText('FRANCHISE')).toBeTruthy();
    expect(screen.getByLabelText('How to Play')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Change team'));
    expect(screen.getByText('Select Your Franchise')).toBeTruthy();
    await fireEvent.press(screen.getByText('Harbor Comets (9-8)'));
    expect(onSelectUserTeam).toHaveBeenCalledWith('T2');
    expect(onClose).toHaveBeenCalled();
  });

  test('auto-stop long sims toggle lives in settings', async () => {
    const onToggleStopOnEvents = jest.fn();
    const baseProps = {
      visible: true,
      onClose: jest.fn(),
      snapshot: makeTestLeague(),
      hasLeague: true,
      isCloudConfigured: false,
      cloudOffline: false,
      isSyncing: false,
      onSyncServer: jest.fn(),
      onJoinCloudLeague: jest.fn(),
      onToggleStopOnEvents,
    };
    await render(<SettingsModal {...baseProps} stopOnEvents />);

    await fireEvent.press(screen.getByLabelText('Auto-stop long sims off'));
    expect(onToggleStopOnEvents).toHaveBeenCalledWith(false);
    expect(screen.getByLabelText('Auto-stop long sims on')).toBeTruthy();
  });

  test('sim while away toggle calls back in local mode', async () => {
    const onToggleAutoSimAway = jest.fn();
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={makeTestLeague()}
        hasLeague
        isCloudConfigured={false}
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        autoSimAway={false}
        onToggleAutoSimAway={onToggleAutoSimAway}
      />
    );
    await fireEvent.press(screen.getByLabelText('Sim while away on'));
    expect(onToggleAutoSimAway).toHaveBeenCalledWith(true);
  });

  test('shows the league code and shares it when cloud is configured', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' } as never);
    const league = makeTestLeague();
    league.teams = league.teams.map((t) =>
      t.id === league.userTeamId ? { ...t, ownerUserId: 'mp-test' } : t
    );
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={league}
        hasLeague
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        playerId="mp-test"
      />
    );

    expect(screen.getByText(`League ID: ${league.league.id}`)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Share league code'));
    expect(shareSpy).toHaveBeenCalled();
    expect(shareSpy.mock.calls[0][0].message).toContain(league.league.id);
    shareSpy.mockRestore();
  });

  test('league draft timer and auto-pilot settings call back for cloud leagues', async () => {
    const onDraftTimerMinutes = jest.fn();
    const onInactivitySeasons = jest.fn();
    const league = makeTestLeague();
    league.teams = league.teams.map((t) =>
      t.id === league.userTeamId ? { ...t, ownerUserId: 'gm-1' } : t
    );
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={league}
        hasLeague
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        playerId="gm-1"
        onDraftTimerMinutes={onDraftTimerMinutes}
        onInactivitySeasons={onInactivitySeasons}
      />
    );

    expect(screen.getByText('Draft pick timer')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('10 minute draft timer'));
    expect(onDraftTimerMinutes).toHaveBeenCalledWith(10);

    await fireEvent.press(screen.getByLabelText('CPU auto-pilot after 2 seasons'));
    expect(onInactivitySeasons).toHaveBeenCalledWith(2);
  });

  test('league rules are hidden from non-commissioner GMs', async () => {
    const league = makeTestLeague();
    league.teams = league.teams.map((t) =>
      t.id === league.userTeamId ? { ...t, ownerUserId: 'gm-1' } : t
    );
    league.league.commissionerUserId = 'gm-1';
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={league}
        hasLeague
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        playerId="gm-2"
        onDraftTimerMinutes={jest.fn()}
        onInactivitySeasons={jest.fn()}
      />
    );

    expect(screen.queryByText('Draft pick timer')).toBeNull();
    expect(screen.queryByText('CPU auto-pilot after')).toBeNull();
    expect(screen.queryByLabelText('Share league code')).toBeNull();
  });

  test('clock commands confirm once queued', async () => {
    const onClockCommand = jest.fn().mockResolvedValue(true);
    const league = makeTestLeague();
    league.teams = league.teams.map((t) =>
      t.id === league.userTeamId ? { ...t, ownerUserId: 'gm-1' } : t
    );
    league.league.serverManagedClock = true;
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={league}
        hasLeague
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        playerId="gm-1"
        onClockCommand={onClockCommand}
      />
    );

    await fireEvent.press(screen.getByLabelText('Advance league clock one day'));
    expect(onClockCommand).toHaveBeenCalledWith('advance');
    expect(
      await screen.findByText(/Advance queued — applies on the next clock tick/)
    ).toBeTruthy();
  });

  test('system appearance chip calls setMode', async () => {
    const setMode = jest.fn();
    const themeValue: ThemeContextValue = {
      mode: 'dark',
      setMode,
      theme: buildTheme('dark'),
      highContrast: false,
      largeText: false,
      haptics: true,
      colorBlind: false,
      showValuations: false,
      showExactRatings: false,
      revealHiddenInfo: false,
      showTradeDetails: false,
      showIds: false,
      showSimDetails: false,
      showPlayerNumbers: false,
      showStorageInfo: false,
      debugActionLog: false,
      setHighContrast: jest.fn(),
      setLargeText: jest.fn(),
      setHaptics: jest.fn(),
      setColorBlind: jest.fn(),
      setShowValuations: jest.fn(),
      setShowExactRatings: jest.fn(),
      setRevealHiddenInfo: jest.fn(),
      setShowTradeDetails: jest.fn(),
      setShowIds: jest.fn(),
      setShowSimDetails: jest.fn(),
      setShowPlayerNumbers: jest.fn(),
      setShowStorageInfo: jest.fn(),
      setDebugActionLog: jest.fn(),
    };
    await render(
      <ThemeContext.Provider value={themeValue}>
        <SettingsModal
          visible
          onClose={jest.fn()}
          snapshot={makeTestLeague()}
          hasLeague
          isCloudConfigured={false}
          cloudOffline={false}
          isSyncing={false}
          onSyncServer={jest.fn()}
          onJoinCloudLeague={jest.fn()}
        />
      </ThemeContext.Provider>
    );

    await fireEvent.press(screen.getByLabelText('System appearance'));
    expect(setMode).toHaveBeenCalledWith('system');
  });

  test('join accepts a pasted invite message before a league exists', async () => {
    const onJoinCloudLeague = jest.fn();
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={makeTestLeague()}
        hasLeague={false}
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={onJoinCloudLeague}
        playerId="mp-test"
      />
    );

    await fireEvent.changeText(
      screen.getByPlaceholderText('Paste league code or ID'),
      'Join my league! League ID: league-abc123 — see you there'
    );
    await fireEvent.press(screen.getByLabelText('Pull league'));
    expect(onJoinCloudLeague).toHaveBeenCalledWith('league-abc123');
  });

  test('teamPickerSignal opens the franchise picker', async () => {
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={makeTestLeague()}
        hasLeague
        isCloudConfigured={false}
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        onSelectUserTeam={jest.fn()}
        playerId="mp-test"
        teamPickerSignal={1}
      />
    );

    expect(screen.getByText('Select Your Franchise')).toBeTruthy();
  });

  test('hides single-player sim options for cloud leagues', async () => {
    const onToggleAutoSimAway = jest.fn();
    const onToggleStopOnEvents = jest.fn();
    await render(
      <SettingsModal
        visible
        onClose={jest.fn()}
        snapshot={makeTestLeague()}
        hasLeague
        isCloudConfigured
        cloudOffline={false}
        isSyncing={false}
        onSyncServer={jest.fn()}
        onJoinCloudLeague={jest.fn()}
        autoSimAway={false}
        onToggleAutoSimAway={onToggleAutoSimAway}
        stopOnEvents
        onToggleStopOnEvents={onToggleStopOnEvents}
      />
    );
    expect(screen.queryByLabelText('Sim while away on')).toBeNull();
    expect(screen.queryByLabelText('Auto-stop long sims on')).toBeNull();
    expect(screen.queryByText('SIMULATION')).toBeNull();
  });
});

describe('MainMenuScreen', () => {
  const menuProps = {
    snapshot: makeTestLeague(),
    hasLeague: false,
    cloudConfigured: true,
    leagues: [],
    activeSlotId: 'main',
    onContinue: jest.fn(),
    onNewLeague: jest.fn(),
    onSelectLeague: jest.fn(),
    onDeleteLeague: jest.fn(),
    onJoinLeague: jest.fn(),
    onOpenSettings: jest.fn(),
  };

  test('offers single player and multiplayer modes', async () => {
    const onNewLeague = jest.fn();
    await render(<MainMenuScreen {...menuProps} onNewLeague={onNewLeague} />);

    await fireEvent.press(screen.getByLabelText('Start single player league'));
    expect(onNewLeague).toHaveBeenCalledWith('single');

    await fireEvent.press(screen.getByLabelText('Multiplayer options'));
    await fireEvent.press(screen.getByLabelText('Create multiplayer league'));
    expect(onNewLeague).toHaveBeenCalledWith('multi');
  });

  test('join league accepts a pasted invite message', async () => {
    const onJoinLeague = jest.fn();
    await render(<MainMenuScreen {...menuProps} onJoinLeague={onJoinLeague} />);

    await fireEvent.press(screen.getByLabelText('Multiplayer options'));
    await fireEvent.press(screen.getByLabelText('Join multiplayer league'));
    await fireEvent.changeText(
      screen.getByPlaceholderText('Paste league code or ID'),
      'Join my league! League ID: league-xyz789 — see you there'
    );
    await fireEvent.press(screen.getByLabelText('Join league'));
    expect(onJoinLeague).toHaveBeenCalledWith('league-xyz789');
  });

  test('hides multiplayer when cloud is not configured', async () => {
    await render(<MainMenuScreen {...menuProps} cloudConfigured={false} />);
    expect(screen.getByLabelText('Start single player league')).toBeTruthy();
    expect(screen.queryByLabelText('Multiplayer options')).toBeNull();
  });

  test('shows continue season and a multiplayer badge for shared leagues', async () => {
    const snap = makeTestLeague();
    await render(
      <MainMenuScreen
        {...menuProps}
        snapshot={{ ...snap, league: { ...snap.league, multiplayer: true } }}
        hasLeague
      />
    );
    expect(screen.getByText('MULTIPLAYER LEAGUE')).toBeTruthy();
    expect(screen.getByLabelText('Continue season')).toBeTruthy();
  });
});

describe('TabBar', () => {
  test('shows the four tabs and reports tab presses', async () => {
    const onSelectTab = jest.fn();
    await render(
      <TabBar
        activeTab="hub"
        offseason={false}
        unreadNews={0}
        onSelectTab={onSelectTab}
        theme={theme}
      />
    );

    for (const label of ['Hub', 'Roster', 'Trade', 'League']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    await fireEvent.press(screen.getByText('Trade'));
    expect(onSelectTab).toHaveBeenCalledWith('trade');
  });

  test('shows the Offseason label and an unread news badge in the League tab', async () => {
    await render(
      <TabBar
        activeTab="league"
        offseason
        unreadNews={3}
        onSelectTab={jest.fn()}
        theme={theme}
      />
    );

    expect(screen.getByText('Offseason')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByLabelText('League, 3 unread news')).toBeTruthy();
  });
});

describe('BusyOverlay', () => {
  test('shows its label while visible', async () => {
    await render(<BusyOverlay visible label="Simulating day..." theme={theme} />);
    expect(screen.getByText('Simulating day...')).toBeTruthy();
  });
});
