/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MainMenuScreen } from '../../src/screens/MainMenuScreen';
import { RejoinLeagueModal } from '../../src/components/RejoinLeagueModal';
import { makeTestLeague } from './fixtures';

const menuProps = {
  snapshot: makeTestLeague(),
  hasLeague: false,
  showHowToPlay: true,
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

test('MainMenu join passes an optional league password', async () => {
  const onJoinLeague = jest.fn();
  await render(<MainMenuScreen {...menuProps} onJoinLeague={onJoinLeague} />);
  await fireEvent.press(screen.getByLabelText('Multiplayer options'));
  await fireEvent.press(screen.getByLabelText('Join multiplayer league'));
  await fireEvent.changeText(
    screen.getByPlaceholderText('Paste league code or ID'),
    'league-AbCdEfGhIjKlMnOpQrStUvWx'
  );
  await fireEvent.changeText(
    screen.getByPlaceholderText('League password (if set)'),
    'correct-horse-1'
  );
  await fireEvent.press(screen.getByLabelText('Join league'));
  expect(onJoinLeague).toHaveBeenCalledWith(
    'league-AbCdEfGhIjKlMnOpQrStUvWx',
    'correct-horse-1'
  );
});

test('MainMenu create passes an optional league password', async () => {
  const onNewLeague = jest.fn();
  await render(<MainMenuScreen {...menuProps} onNewLeague={onNewLeague} />);
  await fireEvent.press(screen.getByLabelText('Multiplayer options'));
  await fireEvent.changeText(
    screen.getByPlaceholderText('New league password (optional)'),
    'dynasty-pass-1'
  );
  await fireEvent.press(screen.getByLabelText('Create multiplayer league'));
  expect(onNewLeague).toHaveBeenCalledWith('multi', 'dynasty-pass-1');
});

test('RejoinLeagueModal submits the password and shows an error', async () => {
  const onSubmit = jest.fn();
  await render(
    <RejoinLeagueModal
      visible
      leagueId="league-AbCdEfGhIjKlMnOpQrStUvWx"
      error="Code or password is incorrect."
      onSubmit={onSubmit}
      onClose={jest.fn()}
    />
  );
  expect(screen.getByText(/league-AbCdEfGhIjKlMnOpQrStUvWx/)).toBeTruthy();
  expect(screen.getByText('Code or password is incorrect.')).toBeTruthy();
  await fireEvent.changeText(
    screen.getByPlaceholderText('League password'),
    'correct-horse-1'
  );
  await fireEvent.press(screen.getByLabelText('Rejoin league'));
  expect(onSubmit).toHaveBeenCalledWith('correct-horse-1');
});
