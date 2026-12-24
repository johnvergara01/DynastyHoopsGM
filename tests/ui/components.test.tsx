/// <reference types="jest" />
/**
 * React Native component smoke tests for the shared modals
 * (PlayerQuickView, BoxScoreModal). Run with `npm run test:ui`.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { BoxScoreModal } from '../../src/components/BoxScoreModal';
import { PlayerQuickView } from '../../src/components/PlayerQuickView';
import { makeGameBox, makeTestLeague } from './fixtures';

describe('PlayerQuickView', () => {
  test('renders the player name, summary boxes and rating groups', async () => {
    const snapshot = makeTestLeague();
    const player = snapshot.players.find((p) => p.id === 'T1-p1')!;
    const teams = snapshot.teams;
    const onClose = jest.fn();

    await render(<PlayerQuickView player={player} teams={teams} onClose={onClose} />);

    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    expect(screen.getByText('OVR')).toBeTruthy();
    expect(screen.getByText('POT')).toBeTruthy();
    expect(screen.getByText('VALUE')).toBeTruthy();
    expect(screen.getByText('OFFENSE')).toBeTruthy();
    expect(screen.getByText('DEFENSE')).toBeTruthy();
    expect(screen.getByText('ATHLETICISM')).toBeTruthy();
    // Team + position summary line
    expect(screen.getByText(/Metro Dynamos · PG/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalled();
  });

  test('renders nothing when there is no player', async () => {
    await render(<PlayerQuickView player={null} onClose={jest.fn()} />);
    expect(screen.queryByText('OVR')).toBeNull();
  });
});

describe('BoxScoreModal', () => {
  test('renders the score, team box sections and the play-by-play tab', async () => {
    const snapshot = makeTestLeague();
    const awayTeam = snapshot.teams.find((t) => t.id === 'T2')!;
    const homeTeam = snapshot.teams.find((t) => t.id === 'T1')!;
    const onClose = jest.fn();

    await render(
      <BoxScoreModal
        visible
        title="Dynamos vs Comets"
        awayTeam={awayTeam}
        homeTeam={homeTeam}
        awayScore={98}
        homeScore={101}
        box={makeGameBox()}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Dynamos vs Comets')).toBeTruthy();
    expect(screen.getByText('98')).toBeTruthy();
    expect(screen.getByText('101')).toBeTruthy();
    expect(screen.getByText('Marcus Reed')).toBeTruthy();
    expect(screen.getByText('Eli Vance')).toBeTruthy();
    expect(screen.getByText('Harbor Comets')).toBeTruthy();
    expect(screen.getByText('Metro Dynamos')).toBeTruthy();
    expect(screen.getAllByText(/FG 8\/16/).length).toBe(2);

    await fireEvent.press(screen.getByText('Play-by-Play'));
    expect(screen.getByText('Q1 12:00 — Tip-off, Dynamos ball.')).toBeTruthy();

    await fireEvent.press(screen.getByText('Close'));
    expect(onClose).toHaveBeenCalled();
  });

  test('shows the archived message when there is no box score and it is not loading', async () => {
    await render(
      <BoxScoreModal visible title="Old Game" loading={false} box={undefined} onClose={jest.fn()} />
    );
    expect(screen.getByText(/archived for this game/)).toBeTruthy();
  });
});
