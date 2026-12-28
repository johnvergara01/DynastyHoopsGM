/// <reference types="jest" />
/**
 * Rotation minutes in the Roster editor: bulk starter tweak and the
 * 0-42 per-player clamp plus the 240-minute team budget.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { RosterScreen } from '../../src/screens/RosterScreen';
import { makeTestLeague, USER_TEAM_ID } from './fixtures';

describe('RosterScreen bulk rotation tweak', () => {
  function setup(starterMinutes?: number[], benchMinutes = 10, teamId = USER_TEAM_ID) {
    const snapshot = makeTestLeague();
    const base = snapshot.players.map((p) => {
      if (p.teamId !== teamId) return p;
      const idx = Number(p.id.split('-p')[1]) - 1;
      if (starterMinutes && idx >= 0 && idx < starterMinutes.length) {
        return { ...p, rotationMinutes: starterMinutes[idx] };
      }
      return p;
    });
    // Fixture rosters have no starting lineup yet: set the first five as starters
    // and add one bench player who must not be touched by the bulk tweak.
    const starters = base.filter((p) => p.teamId === teamId).slice(0, 5);
    const bench = {
      ...starters[4],
      id: `${teamId}-bench`,
      firstName: 'Bench',
      lastName: 'Player',
      rotationMinutes: benchMinutes,
    };
    const players = [...base, bench];
    const teams = snapshot.teams.map((t) =>
      t.id === teamId
        ? { ...t, startingLineupIds: starters.map((p) => p.id) }
        : t
    );
    const onUpdateMinutes = jest.fn();
    const onAutoOptimizeTeam = jest.fn();
    const props: React.ComponentProps<typeof RosterScreen> = {
      teams,
      players,
      salaryCap: snapshot.league.salaryCap,
      userTeamId: snapshot.userTeamId,
      futurePicks: snapshot.futurePicks,
      seasonYear: snapshot.league.seasonYear,
      onUpdateMinutes,
      onAutoOptimizeTeam,
    };
    return { props, starterIds: starters.map((p) => p.id), onUpdateMinutes, onAutoOptimizeTeam };
  }

  test('Auto-Set Lineup invokes the optimizer handler', async () => {
    const { props, onAutoOptimizeTeam } = setup();
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    await fireEvent.press(screen.getByLabelText('Auto-Set Lineup'));
    expect(onAutoOptimizeTeam).toHaveBeenCalledTimes(1);
  });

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

  test('locks minute buttons when the team is at the 240-minute limit', async () => {
    // Five starters at 40 plus a 40-minute bench player = 240.
    const { props, onUpdateMinutes } = setup([40, 40, 40, 40, 40], 40);
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    expect(screen.getByText(/240′ allocated, 0′ remaining of a 240′ game/)).toBeTruthy();

    const plusOne = screen.getByLabelText('Increase Marcus Reed minutes by 1');
    expect(plusOne.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(plusOne);

    const plusFive = screen.getByLabelText('Increase Marcus Reed minutes by 5');
    expect(plusFive.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(plusFive);

    const bulkAdd = screen.getByLabelText('Add 2 minutes to every starter');
    expect(bulkAdd.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(bulkAdd);
    expect(onUpdateMinutes).not.toHaveBeenCalled();

    // Decreasing still works and the bulk remove button stays enabled.
    const bulkRemove = screen.getByLabelText('Remove 2 minutes from every starter');
    expect(bulkRemove.props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(screen.getByLabelText('Decrease Marcus Reed minutes by 1'));
    expect(onUpdateMinutes).toHaveBeenCalledWith(USER_TEAM_ID + '-p1', 39);
  });

  test('disables + and - buttons at the 42 and 0 minute player limits', async () => {
    const { props, onUpdateMinutes } = setup([42, 0, 30, 30, 30]);
    await render(<RosterScreen {...props} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    const maxedOut = screen.getByLabelText('Increase Marcus Reed minutes by 1');
    expect(maxedOut.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(maxedOut);
    expect(onUpdateMinutes).not.toHaveBeenCalled();

    const zeroed = screen.getByLabelText('Decrease Theo Lane minutes by 1');
    expect(zeroed.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(zeroed);
    expect(onUpdateMinutes).not.toHaveBeenCalled();
  });

  test('sends one bulk update when a bulk handler is provided', async () => {
    const { props, starterIds } = setup();
    const onUpdateMinutesBulk = jest.fn();
    await render(<RosterScreen {...props} onUpdateMinutesBulk={onUpdateMinutesBulk} />);

    await fireEvent.press(screen.getByLabelText('Edit Lineup'));
    await fireEvent.press(screen.getByLabelText('Add 2 minutes to every starter'));

    expect(onUpdateMinutesBulk).toHaveBeenCalledTimes(1);
    const targets = onUpdateMinutesBulk.mock.calls[0][0] as Record<string, number>;
    expect(Object.keys(targets).sort()).toEqual([...starterIds].sort());
    for (const id of starterIds) expect(targets[id]).toBe(32);
    expect(props.onUpdateMinutes).not.toHaveBeenCalled();
  });
});
