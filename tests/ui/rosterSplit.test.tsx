/// <reference types="jest" />
/**
 * Smoke tests for the pieces split out of RosterScreen and App:
 * PlayerCompareModal, AppSettingsModal and the pure roster table helpers.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { AppSettingsModal } from '../../src/app/AppSettingsModal';
import { PlayerCompareModal } from '../../src/screens/roster/PlayerCompareModal';
import { PlayerDetailModal } from '../../src/screens/roster/PlayerDetailModal';
import { TeamPickerModal } from '../../src/screens/roster/TeamPickerModal';
import {
  COLUMNS,
  STAT_COLUMNS,
  formatHeight,
  formatSalary,
  makeAdvancedColumns,
} from '../../src/screens/roster/rosterTable';
import { makeTestLeague, makeTestPlayers } from './fixtures';

describe('PlayerCompareModal', () => {
  test('shows 2 players, highlights rows and calls clear/close', async () => {
    const players = makeTestPlayers().slice(0, 2);
    const onClose = jest.fn();
    const onClear = jest.fn();
    await render(
      <PlayerCompareModal visible players={players} onClose={onClose} onClear={onClear} />
    );

    expect(screen.getByText('Player Comparison')).toBeTruthy();
    expect(screen.getByText('2 players selected')).toBeTruthy();
    expect(screen.getByText(`${players[0].firstName} ${players[0].lastName}`)).toBeTruthy();
    expect(screen.getByText(`${players[1].firstName} ${players[1].lastName}`)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Clear player comparison'));
    expect(onClear).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText('Close player comparison'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('renders nothing with fewer than 2 players', async () => {
    const players = makeTestPlayers().slice(0, 1);
    await render(
      <PlayerCompareModal visible players={players} onClose={jest.fn()} onClear={jest.fn()} />
    );
    expect(screen.queryByText('Player Comparison')).toBeNull();
  });
});

describe('AppSettingsModal', () => {
  test('passes grouped snapshot and app state through to SettingsModal', async () => {
    const base = makeTestLeague();
    const snapshot = { ...base, league: { ...base.league, multiplayer: false } };
    const cloudActions = {
      setPassword: jest.fn(async () => ({ ok: true })),
      listMembers: jest.fn(async () => ({ ok: true, members: [] })),
      removeMember: jest.fn(async () => ({ ok: true })),
      unbanMember: jest.fn(async () => ({ ok: true })),
      releaseTeam: jest.fn(async () => ({ ok: true })),
      promoteMember: jest.fn(async () => ({ ok: true })),
    };
    await render(
      <AppSettingsModal
        visible
        onClose={jest.fn()}
        snapshot={snapshot}
        playerId={null}
        teamPickerSignal={0}
        cloud={{
          configured: true,
          synced: false,
          offline: false,
          syncing: false,
          pendingCreation: false,
          onSyncServer: jest.fn(),
          onJoinLeague: jest.fn(),
          getTeams: () => snapshot.teams,
          onRefreshActiveLeague: jest.fn(),
          actions: cloudActions,
        }}
        league={{
          onSelectUserTeam: jest.fn(),
          onDraftPushToken: jest.fn(),
          onClockCommand: jest.fn(),
          onSaveSnapshot: jest.fn(),
          onReplayHubTour: jest.fn(),
          onRestoreSnapshot: jest.fn(),
        }}
        prefs={{
          stopOnEvents: true,
          onToggleStopOnEvents: jest.fn(),
          autoSimAway: false,
          onToggleAutoSimAway: jest.fn(),
          onSimIntervalChange: jest.fn(),
          lastLocalSaveAt: null,
        }}
        debug={{
          log: [],
          onAdvanceDays: jest.fn(),
          onSkipToOffseason: jest.fn(),
        }}
        navigation={{
          fromMainMenu: false,
          onBackToMainMenu: jest.fn(),
        }}
      />
    );

    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.getByText('FRANCHISE')).toBeTruthy();
    expect(screen.getByText('SIMULATION')).toBeTruthy();
  });
});

describe('Offseason free-agency gating', () => {
  test('PlayerDetailModal shows a phase note instead of Sign to Roster when free agency is closed', async () => {
    const league = makeTestLeague();
    const freeAgent = league.players.find((p) => p.teamId === null)!;
    expect(freeAgent).toBeTruthy();
    const props: React.ComponentProps<typeof PlayerDetailModal> = {
      inspectedPlayer: freeAgent,
      teams: league.teams,
      players: league.players,
      userTeamId: league.userTeamId,
      salaryCap: league.league.salaryCap,
      totalRotationMinutes: 240,
      waiverRank: null,
      watchlistIds: [],
      compareIds: [],
      onClose: jest.fn(),
      onOpenCompare: jest.fn(),
      toggleCompare: jest.fn(),
      runTradeFinder: jest.fn(),
      onSignFreeAgent: jest.fn(() => ({ ok: true })),
    };
    const closed = await render(<PlayerDetailModal {...props} freeAgencyOpen={false} />);
    await fireEvent.press(screen.getByLabelText('Player actions'));
    expect(screen.queryByText('Sign to Roster')).toBeNull();
    expect(screen.getByText('Free agency opens after the draft.')).toBeTruthy();
    await closed.unmount();

    const open = await render(<PlayerDetailModal {...props} freeAgencyOpen />);
    await fireEvent.press(screen.getByLabelText('Player actions'));
    expect(screen.getByText('Sign to Roster')).toBeTruthy();
    await open.unmount();
  });

  test('PlayerDetailModal offers regular-season contract negotiation for a free agent', async () => {
    const league = makeTestLeague();
    const freeAgent = league.players.find((p) => p.teamId === null)!;
    const onOfferFreeAgent = jest.fn(() => ({ ok: true }));
    const props: React.ComponentProps<typeof PlayerDetailModal> = {
      inspectedPlayer: freeAgent,
      teams: league.teams,
      players: league.players,
      userTeamId: league.userTeamId,
      salaryCap: league.league.salaryCap,
      totalRotationMinutes: 240,
      waiverRank: null,
      watchlistIds: [],
      compareIds: [],
      onClose: jest.fn(),
      onOpenCompare: jest.fn(),
      toggleCompare: jest.fn(),
      runTradeFinder: jest.fn(),
      onSignFreeAgent: jest.fn(() => ({ ok: true })),
      onOfferFreeAgent,
    };
    const view = await render(<PlayerDetailModal {...props} freeAgencyOpen />);
    await fireEvent.press(screen.getByLabelText('Player actions'));
    await fireEvent.press(screen.getByText('Negotiate Contract'));
    expect(screen.getByText('Submit Offer')).toBeTruthy();
    await fireEvent.press(screen.getByText('Submit Offer'));
    expect(onOfferFreeAgent).toHaveBeenCalledWith(
      freeAgent.id,
      expect.any(Number),
      expect.any(Number),
      false
    );
    await view.unmount();
  });

  test('TeamPickerModal hides the Free Agents entry when free agency is closed', async () => {
    const league = makeTestLeague();
    const base: React.ComponentProps<typeof TeamPickerModal> = {
      visible: true,
      onClose: jest.fn(),
      playersCount: league.players.length,
      watchlistCount: 0,
      sortedTeams: league.teams,
      userTeamId: league.userTeamId,
      selectedScope: league.userTeamId,
      onSelectScope: jest.fn(),
    };
    const closed = await render(<TeamPickerModal {...base} showFreeAgents={false} />);
    expect(screen.queryByText('Free Agents')).toBeNull();
    await closed.unmount();

    const open = await render(<TeamPickerModal {...base} showFreeAgents />);
    expect(screen.getByText('Free Agents')).toBeTruthy();
    await open.unmount();
  });
});

describe('rosterTable helpers', () => {
  test('formats height and salary and builds column groups', () => {
    expect(formatHeight(79)).toBe(`6'7"`);
    expect(formatSalary(0)).toBe('FA');
    expect(formatSalary(12_500_000)).toBe('$12.5M');
    expect(COLUMNS.some((c) => c.key === 'overall' && c.isRating)).toBe(true);
    expect(STAT_COLUMNS.some((c) => c.key === 'tsPct')).toBe(false);
    const advanced = makeAdvancedColumns(() => undefined);
    expect(advanced.map((c) => c.key)).toEqual([
      'gamesPlayed',
      'tsPct',
      'eFgPct',
      'usgPct',
      'astPct',
      'astTo',
      'p36',
      'r36',
      'a36',
    ]);
  });
});
