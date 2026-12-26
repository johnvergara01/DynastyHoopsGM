import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { getDraftPushToken } from '../app/draftPush';
import { Text } from './AppText';
import { Button } from './ui';

interface DraftPushSetupProps {
  /** True when this franchise already registered a push token. */
  registered: boolean;
  /** The token currently stored on the team (for change detection). */
  token?: string;
  /** Persists a freshly fetched Expo push token on the team. */
  onRegister: (token: string) => void;
  /** Removes the stored token so the clock stops sending draft alerts. */
  onUnregister: () => void;
}

/** Draft push opt-in: registers this device's Expo token on the shared league
 * so the clock runner can notify the GM when their pick is on the clock. */
export function DraftPushSetup({ registered, token, onRegister, onUnregister }: DraftPushSetupProps) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  // Refresh a rotated Expo token once per open; failures are silent because
  // the stored token may still be valid.
  const refreshed = useRef(false);
  useEffect(() => {
    if (!registered || refreshed.current) return;
    refreshed.current = true;
    let cancelled = false;
    void getDraftPushToken()
      .then((fresh) => {
        if (!cancelled && fresh && fresh !== token) onRegister(fresh);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [registered, token, onRegister]);
  async function enable() {
    setBusy(true);
    setMessage('');
    try {
      onRegister(await getDraftPushToken());
      setMessage('Draft push enabled. You will be alerted when your pick is on the clock.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not enable notifications.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View>
      {registered ? (
        <>
          <Text>Draft push is enabled for your franchise.</Text>
          <Button
            label={busy ? 'DISABLING...' : 'DISABLE DRAFT PUSH'}
            variant="secondary"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              try {
                onUnregister();
                setMessage('Draft push disabled.');
              } finally {
                setBusy(false);
              }
            }}
          />
        </>
      ) : (
        <Button
          label={busy ? 'ENABLING...' : 'ENABLE DRAFT PUSH'}
          variant="secondary"
          disabled={busy}
          onPress={() => { void enable(); }}
        />
      )}
      {!!message && <Text>{message}</Text>}
    </View>
  );
}
