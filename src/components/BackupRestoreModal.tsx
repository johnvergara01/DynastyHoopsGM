import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import type { LeagueSnapshot } from '../engine/types';
import { validateBackupText } from '../storage/backupValidation';
import { Theme, TYPE, useTheme } from '../theme';
import { Text } from './AppText';
import { hapticSelection } from '../app/haptics';
import { Button, ModalShell, SectionLabel } from './ui';

interface BackupRestoreModalProps {
  visible: boolean;
  onClose: () => void;
  snapshot: LeagueSnapshot;
  onRestore?: (snapshot: LeagueSnapshot) => void;
}

/** Export or restore a league save as plain backup text. */
export function BackupRestoreModal({
  visible,
  onClose,
  snapshot,
  onRestore,
}: BackupRestoreModalProps) {
  const { theme } = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [importText, setImportText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showExport, setShowExport] = useState(false);

  const backupText = useMemo(() => JSON.stringify(snapshot), [snapshot]);

  const handleShare = () => {
    hapticSelection();
    void Share.share({
      title: 'Dynasty Hoops GM backup',
      message: backupText,
    }).catch(() => {
      setError('Could not open the share sheet. You can still select the backup text.');
    });
  };

  const handleRestore = () => {
    const result = validateBackupText(importText);
    if (!result.snapshot || result.error) {
      setError(result.error ?? 'This backup could not be loaded.');
      return;
    }
    const restored = result.snapshot;
    setError(null);
    Alert.alert(
      'Restore this league?',
      'This replaces the league saved on this device. Settings on this device stay the same.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restore League',
          style: 'destructive',
          onPress: () => {
            setImportText('');
            onClose();
            onRestore?.(restored);
          },
        },
      ]
    );
  };

  return (
    <ModalShell
      visible={visible}
      title="Backup & Restore"
      onClose={onClose}
      closeLabel="Close backup and restore"
      variant="sheet"
    >
      <ScrollView
        style={styles.scroll}
        keyboardShouldPersistTaps="handled"
        accessibilityLabel="Backup and restore league save"
      >
        <SectionLabel>EXPORT BACKUP</SectionLabel>
        <Text style={styles.hint}>
          The backup is plain text with your league save. It does not include app settings or
          stored box scores.
        </Text>
        <Button
          label={showExport ? 'HIDE BACKUP TEXT' : 'SHOW BACKUP TEXT'}
          variant="secondary"
          onPress={() => {
            hapticSelection();
            setShowExport((v) => !v);
          }}
          accessibilityLabel={showExport ? 'Hide backup text' : 'Show backup text'}
          style={styles.actionBtn}
          textStyle={styles.actionBtnText}
        />
        {showExport && (
          <TextInput
            style={styles.codeInput}
            value={backupText}
            editable={false}
            multiline
            scrollEnabled
            accessibilityLabel="Backup text"
          />
        )}
        <Button
          label="SHARE BACKUP"
          variant="secondary"
          onPress={handleShare}
          accessibilityLabel="Share backup"
          style={styles.actionBtn}
          textStyle={styles.actionBtnText}
        />
        <Text style={styles.hint}>
          Select the backup text to copy it, or share it to another app.
        </Text>

        <View style={styles.divider} />
        <SectionLabel>RESTORE BACKUP</SectionLabel>
        <Text style={styles.hint}>
          Paste a backup below. Restoring replaces the league saved on this device.
        </Text>
        <TextInput
          style={styles.importInput}
          value={importText}
          onChangeText={(text) => {
            setImportText(text);
            if (error) setError(null);
          }}
          placeholder="Paste backup text here"
          placeholderTextColor={theme.textDim}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          textAlignVertical="top"
          accessibilityLabel="Paste backup text"
        />
        {error && (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
        <Button
          label="RESTORE LEAGUE"
          variant="secondary"
          onPress={handleRestore}
          disabled={importText.trim().length === 0 || !onRestore}
          accessibilityLabel="Restore league"
          style={styles.dangerBtn}
          textStyle={styles.dangerBtnText}
        />
      </ScrollView>
    </ModalShell>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  scroll: { flexShrink: 1, maxHeight: 520 },
  hint: {
    ...TYPE.small,
    fontWeight: '600',
    color: t.textMuted,
    lineHeight: 15,
    marginTop: 4,
    marginBottom: 6,
  },
  actionBtn: {
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginTop: 4,
  },
  actionBtnText: { fontSize: 13, fontWeight: '800', color: t.textBody },
  codeInput: {
    minHeight: 110,
    maxHeight: 180,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 6,
    color: t.textBody,
    fontSize: 11,
    lineHeight: 15,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: t.borderSoft,
    marginTop: 16,
    marginBottom: 12,
  },
  importInput: {
    minHeight: 100,
    maxHeight: 160,
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: t.text,
    fontSize: 12,
    lineHeight: 16,
  },
  error: {
    ...TYPE.small,
    color: t.danger,
    fontWeight: '700',
    lineHeight: 15,
    marginTop: 6,
  },
  dangerBtn: {
    marginTop: 10,
    minHeight: 42,
    paddingVertical: 10,
    borderRadius: 8,
    borderColor: t.danger,
  },
  dangerBtnText: { color: t.danger, fontSize: 13, fontWeight: '800' },
});
