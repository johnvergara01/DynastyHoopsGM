import React from 'react';
import { View } from 'react-native';
import { Button, SectionLabel } from './ui';
import { Text } from './AppText';
import { useTheme, SPACE, RADIUS } from '../theme';
import type { MultiplayerAction } from '../engine/multiplayerActions';

export function MultiplayerActionInbox({ actions, onOpen }: {
  actions: MultiplayerAction[];
  onOpen: (destination: MultiplayerAction['destination']) => void;
}) {
  const { theme } = useTheme();
  if (!actions.length) return null;
  return (
    <View style={{
      backgroundColor: theme.card, borderColor: theme.border, borderWidth: 1,
      borderRadius: RADIUS.md, padding: SPACE.md, gap: SPACE.sm,
      marginHorizontal: SPACE.md, marginTop: SPACE.sm,
    }}>
      <SectionLabel>GM ACTIONS</SectionLabel>
      {actions.map((action) => (
        <View key={action.id} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          <Text style={{ color: theme.text, flex: 1 }}>{action.label}</Text>
          <Button label="Open" variant="secondary" onPress={() => onOpen(action.destination)} />
        </View>
      ))}
    </View>
  );
}
