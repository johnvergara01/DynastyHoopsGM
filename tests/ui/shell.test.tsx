/// <reference types="jest" />
/**
 * Component smoke tests for the app shell pieces: onboarding, tab bar and busy
 * overlay. Run with `npm run test:ui`.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { buildTheme } from '../../src/theme';
import { BusyOverlay } from '../../src/app/BusyOverlay';
import { OnboardingModal } from '../../src/app/OnboardingModal';
import { TabBar } from '../../src/app/TabBar';
import { SettingsModal } from '../../src/components/SettingsModal';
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
        onNewLeague={jest.fn()}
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
      onNewLeague: jest.fn(),
      onToggleStopOnEvents,
    };
    await render(<SettingsModal {...baseProps} stopOnEvents />);

    await fireEvent.press(screen.getByLabelText('Auto-stop long sims off'));
    expect(onToggleStopOnEvents).toHaveBeenCalledWith(false);
    expect(screen.getByLabelText('Auto-stop long sims on')).toBeTruthy();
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
