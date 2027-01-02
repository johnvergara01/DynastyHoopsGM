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

describe('Roster draft picks and trade package builder', () => {
  test('shows the owned draft picks for the selected team', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    // Fixture: the user team owns four picks (two rounds in 2027 and 2028).
    expect(screen.getByText('DRAFT PICKS (4)')).toBeTruthy();
    expect(screen.getByText('2027 R1')).toBeTruthy();
    expect(screen.getByText('2028 R2')).toBeTruthy();
  });

  test('builds a package with multiple players and picks and runs the finder', async () => {
    const { props } = renderRoster();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Build trade package'));
    expect(screen.getByText('TRADE PACKAGE')).toBeTruthy();
    expect(screen.getByText('Tap players and picks to add them')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Add Marcus Reed to package'));
    await fireEvent.press(screen.getByLabelText('Add Dante Cruz to package'));
    await fireEvent.press(screen.getByLabelText('2027 R1 pick'));
    expect(screen.getByText('2 players, 1 pick selected')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Find trades for package'));
    expect(screen.getByText('Trade Finder')).toBeTruthy();
    // The finder header shows the custom package assets.
    expect(
      screen.getAllByText(/Marcus Reed \(PG, \d+ OVR\)/).length
    ).toBeGreaterThan(0);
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

  test('shows overall pick numbers in finder pick labels after the lottery', async () => {
    const { props, snapshot } = renderRoster();
    const picks2027 = (snapshot.futurePicks ?? []).filter((fp) => fp.seasonYear === 2027);
    const order = [...picks2027]
      .sort((a, b) => a.round - b.round || a.originalTeamId.localeCompare(b.originalTeamId))
      .map((fp, i) => ({
        pick: i + 1,
        teamId: fp.ownerTeamId,
        originalTeamId: fp.originalTeamId,
        round: fp.round,
        playerId: null,
      }));
    await render(
      <RosterScreen
        {...props}
        draftMarket={{ draftYear: 2027, classStrength: 1, order }}
      />
    );

    await fireEvent.press(screen.getByText(/Marcus Reed/));
    await fireEvent.press(screen.getByLabelText('Player actions'));
    await fireEvent.press(screen.getByText('Trade Finder'));
    const allowed = new Set(order.map((slot) => `2027 R${slot.round} #${slot.pick}`));
    const shown = screen
      .getAllByText(/2027 R[12] #\d+/)
      .map((node) => {
        const children = node.props.children;
        return Array.isArray(children) ? children.join('') : String(children);
      })
      .join(' ')
      .match(/2027 R[12] #\d+/g) ?? [];
    expect(shown.length).toBeGreaterThan(0);
    // Every shown label must match a real slot in the draft order.
    for (const label of shown) expect(allowed.has(label)).toBe(true);
  });
});
