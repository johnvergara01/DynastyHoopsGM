/// <reference types="jest" />
/**
 * Roster future-finances outlook and Trade Finder position labels.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { RosterScreen } from '../../src/screens/RosterScreen';
import { makeTestLeague } from './fixtures';

function renderRoster() {
  const snapshot = makeTestLeague();
  const props: React.ComponentProps<typeof RosterScreen> = {
    teams: snapshot.teams,
    players: snapshot.players,
    salaryCap: snapshot.league.salaryCap,
    userTeamId: snapshot.userTeamId,
    futurePicks: snapshot.futurePicks,
    seasonYear: snapshot.league.seasonYear,
  };
  return { props, snapshot };
}

describe('Roster future finances', () => {
  test('opens the multi-year outlook and switches seasons', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Open future finances'));
    expect(screen.getByText('Future Finances')).toBeTruthy();
    expect(screen.getByText('2026 salary cap $140.0M')).toBeTruthy();
    // Fixture team: five contracts (28 / 24 / 20 / 16 / 12M).
    expect(screen.getAllByText('$100.0M').length).toBeGreaterThan(0);
    expect(screen.getByText('CONTRACTS (5)')).toBeTruthy();
    expect(screen.getAllByText('Marcus Reed').length).toBeGreaterThan(0);

    await fireEvent.press(screen.getByLabelText('View 2027 finances'));
    // Cap grows 3% ($144.2M); contract year 2027 escalates 28M -> 28.8M.
    expect(screen.getByText('2027 salary cap $144.2M')).toBeTruthy();
    expect(screen.getByText('$28.8M')).toBeTruthy();
    // Deep future seasons are selectable too (current + 5 future years).
    expect(screen.getByLabelText('View 2031 finances')).toBeTruthy();
  });
});

describe('Trade Finder position labels', () => {
  test('shows player positions in finder packages', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByText(/Marcus Reed/));
    await fireEvent.press(screen.getByLabelText('Player actions'));
    await fireEvent.press(screen.getByText('Trade Finder'));
    expect(screen.getAllByText(/\([A-Z]{1,2}, \d+ OVR\)/).length).toBeGreaterThan(0);
  });
});
