/// <reference types="jest" />
/**
 * Bulk rotation tweak in the Roster Edit Lineup modal: +2 / -2 minutes for
 * every starter, clamped to the engine's 0-42 range.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { RosterScreen } from '../../src/screens/RosterScreen';
import { makeTestLeague, USER_TEAM_ID } from './fixtures';

describe('RosterScreen bulk rotation tweak', () => {
  function setup(starterMinutes?: number[]) {
    const snapshot = makeTestLeague();
    const base = snapshot.players.map((p) => {
      if (p.teamId !== USER_TEAM_ID) return p;
      const idx = Number(p.id.split('-p')[1]) - 1;
      if (starterMinutes && idx >= 0 && idx < starterMinutes.length) {
        return { ...p, rotationMinutes: starterMinutes[idx] };
      }
      return p;
    });
    // Fixture rosters have no starting lineup yet: set the first five as starters
    // and add one bench player who must not be touched by the bulk tweak.
    const starters = base.filter((p) => p.teamId === USER_TEAM_ID).slice(0, 5);
    const bench = {
      ...starters[4],
      id: 'T1-bench',
      firstName: 'Bench',
      lastName: 'Player',
      rotationMinutes: 10,
    };
    const players = [...base, bench];
    const teams = snapshot.teams.map((t) =>
      t.id === USER_TEAM_ID
        ? { ...t, startingLineupIds: starters.map((p) => p.id) }
        : t
    );
    const onUpdateMinutes = jest.fn();
    const props: React.ComponentProps<typeof RosterScreen> = {
      teams,
      players,
      salaryCap: snapshot.league.salaryCap,
      userTeamId: snapshot.userTeamId,
      futurePicks: snapshot.futurePicks,
      seasonYear: snapshot.league.seasonYear,
      onUpdateMinutes,
      onAutoOptimizeTeam: jest.fn(),
    };
    return { props, starterIds: starters.map((p) => p.id), onUpdateMinutes };
  }

  test('+2 Starters adds 2 minutes to each starter and leaves the bench alone', async () => {
    const { props, starterIds, onUpdateMinutes } = setup();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    expect(screen.getByText('Auto-Set Lineup')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Add 2 minutes to every starter'));

    expect(onUpdateMinutes).toHaveBeenCalledTimes(starterIds.length);
    for (const id of starterIds) {
      expect(onUpdateMinutes).toHaveBeenCalledWith(id, 32);
    }
    expect(onUpdateMinutes).not.toHaveBeenCalledWith('T1-bench', expect.anything());
  });

  test('-2 Starters removes 2 minutes from each starter', async () => {
    const { props, starterIds, onUpdateMinutes } = setup();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    await fireEvent.press(screen.getByLabelText('Remove 2 minutes from every starter'));

    expect(onUpdateMinutes).toHaveBeenCalledTimes(starterIds.length);
    for (const id of starterIds) {
      expect(onUpdateMinutes).toHaveBeenCalledWith(id, 28);
    }
  });

  test('clamps at 42 and skips starters already at the bound or at 0', async () => {
    const { props, starterIds, onUpdateMinutes } = setup([41, 42, 0, 30, 30]);
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    await fireEvent.press(screen.getByLabelText('Add 2 minutes to every starter'));

    // 41 -> 42 (clamped), 42 unchanged (skipped), 0 -> 2, 30 -> 32, 30 -> 32.
    expect(onUpdateMinutes).toHaveBeenCalledTimes(4);
    expect(onUpdateMinutes).toHaveBeenCalledWith(starterIds[0], 42);
    expect(onUpdateMinutes).not.toHaveBeenCalledWith(starterIds[1], expect.anything());
    expect(onUpdateMinutes).toHaveBeenCalledWith(starterIds[2], 2);

    onUpdateMinutes.mockClear();
    await fireEvent.press(screen.getByLabelText('Remove 2 minutes from every starter'));
    // 0 stays at 0 (skipped); 42 -> 40, 41 -> 39, 30 -> 28, 30 -> 28.
    expect(onUpdateMinutes).not.toHaveBeenCalledWith(starterIds[2], expect.anything());
    expect(onUpdateMinutes).toHaveBeenCalledWith(starterIds[1], 40);
    expect(onUpdateMinutes).toHaveBeenCalledWith(starterIds[0], 39);
  });
});
