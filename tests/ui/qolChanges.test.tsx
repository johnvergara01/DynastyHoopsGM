/// <reference types="jest" />
/**
 * UI tests for the QoL pass:
 *  - Hub trade-offer banner (pending CPU offers)
 *  - News-row deep links (LeagueScreen jump + onNavigate)
 *  - Settings sim-interval chips
 *  - Offseason bulk re-sign button
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { SettingsModal } from '../../src/components/SettingsModal';
import { DashboardScreen } from '../../src/screens/DashboardScreen';
import { LeagueScreen } from '../../src/screens/LeagueScreen';
import { OffseasonScreen } from '../../src/screens/OffseasonScreen';
import type { LeagueSnapshot, PendingTradeOffer } from '../../src/engine/types';
import { makeOffseasonState, makeTestLeague, PARTNER_TEAM_ID, USER_TEAM_ID } from './fixtures';

function makeOffer(id: string, fromTeamId: string): PendingTradeOffer {
  return {
    id,
    fromTeamId,
    toTeamId: USER_TEAM_ID,
    cpuPlayerIds: [],
    userPlayerIds: ['T1-p1'],
    cpuPickIds: [],
    userPickIds: [],
    createdGameDay: 1,
  };
}

describe('Hub trade-offer banner', () => {
  function dashboardProps(snapshot: LeagueSnapshot) {
    const onOpenTrade = jest.fn();
    const props: React.ComponentProps<typeof DashboardScreen> = {
      snapshot,
      serverTimeSource: 'local-clock',
      serverOffsetMs: 0,
      isCloudConfigured: false,
      isSyncing: false,
      onSimulateDays: jest.fn(),
      onSimulatePlayoffs: jest.fn(),
      onBeginOffseason: jest.fn(),
      onOpenOffseason: jest.fn(),
      onSyncServerTime: jest.fn(),
      onOpenSettings: jest.fn(),
      onOpenTrade,
    };
    return { props, onOpenTrade };
  }

  test('shows a single incoming CPU offer and opens the Trade tab', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      pendingTradeOffers: [makeOffer('o1', PARTNER_TEAM_ID)],
    };
    const { props, onOpenTrade } = dashboardProps(snapshot);
    await render(<DashboardScreen {...props} />);

    expect(screen.getByText('TRADE OFFER')).toBeTruthy();
    expect(screen.getByText('Harbor Comets wants to trade with you.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Review the new trade offer'));
    expect(onOpenTrade).toHaveBeenCalledTimes(1);
  });

  test('counts multiple offers and hides the banner when there are none', async () => {
    const base = makeTestLeague();
    const two: LeagueSnapshot = {
      ...base,
      pendingTradeOffers: [makeOffer('o1', PARTNER_TEAM_ID), makeOffer('o2', 'T3')],
    };
    const first = await render(<DashboardScreen {...dashboardProps(two).props} />);
    expect(screen.getByText('TRADE OFFERS')).toBeTruthy();
    expect(screen.getByText('2 teams want to trade with you.')).toBeTruthy();
    await first.unmount();

    await render(<DashboardScreen {...dashboardProps(base).props} />);
    expect(screen.queryByText(/wants? to trade with you/)).toBeNull();
  });
});

describe('News deep links', () => {
  test('trade-offer rows are tappable and call onNavigateNews', async () => {
    const base = makeTestLeague();
    const snapshot: LeagueSnapshot = {
      ...base,
      news: [
        { text: 'TRADE OFFER: Harbor Comets wants to trade with Metro Dynamos', seasonYear: 2026, gameDay: 3 },
        { text: 'Dynamos win the opener', seasonYear: 2026, gameDay: 1 },
      ],
    };
    const onNavigateNews = jest.fn();
    await render(
      <LeagueScreen
        snapshot={snapshot}
        boxScores={{}}
        unreadNews={0}
        onNavigateNews={onNavigateNews}
      />
    );

    await fireEvent.press(
      screen.getByLabelText(
        'Open in trade: TRADE OFFER: Harbor Comets wants to trade with Metro Dynamos'
      )
    );
    expect(onNavigateNews).toHaveBeenCalledWith('trade');
    // Plain items stay non-interactive.
    expect(screen.queryByLabelText('Open in trade: Dynamos win the opener')).toBeNull();
  });

  test('jump opens the requested League segment', async () => {
    await render(
      <LeagueScreen
        snapshot={makeTestLeague()}
        boxScores={{}}
        unreadNews={0}
        jump={{ seg: 'schedule', nonce: 1 }}
      />
    );
    expect(screen.getByText('League Calendar')).toBeTruthy();
  });
});

describe('Settings sim interval', () => {
  test('local leagues can pick the real-time sim interval', async () => {
    const onSimIntervalHours = jest.fn();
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
        autoSimAway
        onToggleAutoSimAway={jest.fn()}
        onSimIntervalHours={onSimIntervalHours}
      />
    );

    expect(screen.getByText('Sim interval (real time)')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('4 hour sim interval'));
    expect(onSimIntervalHours).toHaveBeenCalledWith(4);
  });

  test('hides the sim interval when Sim while away is off', async () => {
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
        onToggleAutoSimAway={jest.fn()}
        onSimIntervalHours={jest.fn()}
      />
    );

    expect(screen.getByText('Sim while away')).toBeTruthy();
    expect(screen.queryByText('Sim interval (real time)')).toBeNull();
    expect(screen.queryByLabelText('4 hour sim interval')).toBeNull();
    expect(screen.getByText(/Saved interval: every \d+h/)).toBeTruthy();
  });
});

describe('Offseason bulk re-sign', () => {
  test('shows the Re-sign all button with the eligible count', async () => {
    const snapshot: LeagueSnapshot = { ...makeTestLeague(), offseason: makeOffseasonState('resign') };
    const onResignAll = jest.fn(() => true);
    const props: React.ComponentProps<typeof OffseasonScreen> = {
      snapshot,
      isBusy: false,
      onResign: jest.fn(() => true),
      onResignAll,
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
    await render(<OffseasonScreen {...props} />);
    expect(screen.getByText('Re-sign all at asking price (1)')).toBeTruthy();
  });
});
