import React, { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useTheme, type Theme, RADIUS, SPACE, TYPE } from '../theme';
import { Text } from './AppText';
import { Button, ModalShell } from './ui';

interface RejoinLeagueModalProps {
  visible: boolean;
  leagueId: string;
  error?: string | null;
  onSubmit: (password: string) => void;
  onClose: () => void;
}

/**
 * Saved-league rejoin prompt: shown when an existing cloud league needs its
 * invite code (and optional password) verified again — for example after the
 * RLS lock, a session loss, or when the commissioner set a password.
 */
export function RejoinLeagueModal({
  visible,
  leagueId,
  error,
  onSubmit,
  onClose,
}: RejoinLeagueModalProps) {
  const { theme } = useTheme();
  const styles = React.useMemo(() => makeStyles(theme), [theme]);
  const [password, setPassword] = useState('');
  const promptKey = `${visible ? 'open' : 'closed'}:${leagueId}`;
  const [prevPromptKey, setPrevPromptKey] = useState(promptKey);
  if (prevPromptKey !== promptKey) {
    setPrevPromptKey(promptKey);
    if (visible) setPassword('');
  }

  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      title="Rejoin league"
      variant="center"
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.copy}>
          Enter the league password to reconnect this device. If the league has
          no password, ask the commissioner for a new invite code.
        </Text>
        <Text style={styles.code}>League code: {leagueId}</Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <TextInput
          style={styles.input}
          value={password}
          onChangeText={setPassword}
          placeholder="League password"
          placeholderTextColor={theme.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          onSubmitEditing={() => onSubmit(password)}
        />
        <View style={styles.actions}>
          <Button
            label="CANCEL"
            variant="secondary"
            onPress={onClose}
            accessibilityLabel="Cancel rejoin"
            style={styles.btn}
            textStyle={styles.btnText}
          />
          <Button
            label="REJOIN"
            variant="primary"
            onPress={() => onSubmit(password)}
            disabled={!password}
            accessibilityLabel="Rejoin league"
            style={styles.btn}
            textStyle={styles.btnText}
          />
        </View>
      </ScrollView>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    scroll: { flexShrink: 1, maxHeight: 420 },
    body: { gap: SPACE.md },
    copy: { color: t.textBody, ...TYPE.body, fontSize: 13 },
    code: { color: t.textMuted, ...TYPE.meta, fontSize: 12 },
    error: { color: t.danger, fontSize: 12, fontWeight: '700' },
    input: {
      minHeight: 44,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.inset,
      color: t.text,
      paddingHorizontal: SPACE.md,
      fontSize: 14,
    },
    actions: { flexDirection: 'row', gap: SPACE.sm },
    btn: { flex: 1, borderRadius: RADIUS.md, minHeight: 44, justifyContent: 'center' },
    btnText: { fontSize: 13, fontWeight: '900' },
  });
