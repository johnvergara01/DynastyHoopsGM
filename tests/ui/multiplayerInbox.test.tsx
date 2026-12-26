/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MultiplayerActionInbox } from '../../src/components/MultiplayerActionInbox';

test('opens the requested multiplayer destination', async () => {
  const onOpen = jest.fn();
  await render(<MultiplayerActionInbox actions={[{ id: 'gm:1', label: 'Respond to a GM trade offer', destination: 'trade' }]} onOpen={onOpen} />);
  fireEvent.press(screen.getByText('Open'));
  expect(onOpen).toHaveBeenCalledWith('trade');
});
