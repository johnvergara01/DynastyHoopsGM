import React, { useMemo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { hapticSelection } from '../app/haptics';
import { shareLeagueMessage } from '../app/helpCopy';
import { TYPE, useTheme, type Theme } from '../theme';
import { Text } from './AppText';
import { QrCode } from './QrCode';
import { Button, ModalShell, SectionLabel } from './ui';

interface LeagueInviteModalProps {
  visible: boolean;
  leagueId: string;
  onClose: () => void;
  onShare: () => void;
}

/** League invite card with a scannable QR code and share button. */
export function LeagueInviteModal({
  visible,
  leagueId,
  onClose,
  onShare,
}: LeagueInviteModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { width } = useWindowDimensions();
  const message = useMemo(() => shareLeagueMessage(leagueId), [leagueId]);
  const qrSize = Math.min(232, Math.max(168, width - 170));
  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close league invite"
      title="League Invite"
    >
      <View style={styles.wrap}>
        <View style={styles.qrFrame}>
          <QrCode value={message} size={qrSize} accessibilityLabel="League invite QR code" />
        </View>
        <SectionLabel>LEAGUE ID</SectionLabel>
        <Text style={styles.code} selectable accessibilityLabel={`League ID ${leagueId}`}>
          {leagueId}
        </Text>
        <Text style={styles.hint}>
          Scan this code with a phone camera, or share the invite with a friend.
        </Text>
        <Button
          label="Share invite"
          icon="share"
          onPress={() => {
            hapticSelection();
            onShare();
          }}
          accessibilityLabel="Share league invite"
        />
        <Button label="Back to settings" variant="ghost" onPress={onClose} />
      </View>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: { alignItems: 'stretch', gap: 10 },
    qrFrame: {
      alignSelf: 'center',
      padding: 12,
      borderRadius: 16,
      backgroundColor: '#FFFFFF',
      borderWidth: 1,
      borderColor: t.border,
    },
    code: {
      ...TYPE.body,
      color: t.text,
      textAlign: 'center',
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
      backgroundColor: t.inset,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: t.border,
      paddingVertical: 8,
      paddingHorizontal: 10,
    },
    hint: { ...TYPE.small, color: t.textMuted, textAlign: 'center', lineHeight: 16 },
  });
