import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { getDraftPushToken, sendTestDraftPush } from '../app/draftPush';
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

/** League alerts opt-in: registers this device's Expo token on the shared
 * league so the clock runner can notify the GM about draft picks, trade
 * offers/proposals, three-team approvals and the trade deadline. */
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
      setMessage('League alerts enabled. You will be notified about draft picks, trade offers and proposals, trade responses, three-team approvals and the trade deadline.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not enable notifications.');
    } finally {
      setBusy(false);
    }
  }
  async function sendTest() {
    if (!token) return;
    setBusy(true);
    setMessage('');
    try {
      await sendTestDraftPush(token);
      setMessage('Test push sent — it should arrive within a few seconds.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not send the test push.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View>
      {registered ? (
        <>
          <Text>League alerts are enabled for your franchise.</Text>
          <Button
            label={busy ? 'DISABLING...' : 'DISABLE LEAGUE ALERTS'}
            variant="secondary"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              try {
                onUnregister();
                setMessage('League alerts disabled.');
              } finally {
                setBusy(false);
              }
            }}
          />
          {!!token && (
            <Button
              label={busy ? 'SENDING...' : 'SEND TEST NOTIFICATION'}
              variant="secondary"
              disabled={busy}
              onPress={() => { void sendTest(); }}
            />
          )}
        </>
      ) : (
        <Button
          label={busy ? 'ENABLING...' : 'ENABLE LEAGUE ALERTS'}
          variant="secondary"
          disabled={busy}
          onPress={() => { void enable(); }}
        />
      )}
      {!!message && <Text>{message}</Text>}
    </View>
  );
}
