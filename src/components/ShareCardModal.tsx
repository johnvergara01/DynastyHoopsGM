import React, { useState } from 'react';
import { Alert, Platform, Share, StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { hapticSelection } from '../app/haptics';
import { TYPE, useTheme, withAlpha, type Theme } from '../theme';
import type { ShareCard } from '../utils/shareCards';
import { Text } from './AppText';
import { Button, ModalShell } from './ui';

interface ShareCardModalProps {
  visible: boolean;
  card: ShareCard;
  onClose: () => void;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return out;
}

function base64Utf8(text: string): string {
  const bytes = utf8Bytes(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64[b0 >> 2];
    out += BASE64[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? '=' : BASE64[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? '=' : BASE64[b2 & 63];
  }
  return out;
}

function downloadSvgOnWeb(svg: string, fileName: string): boolean {
  const g = globalThis as unknown as {
    Blob?: new (parts: string[], options: { type: string }) => unknown;
    URL?: {
      createObjectURL?: (blob: unknown) => string;
      revokeObjectURL?: (url: string) => void;
    };
    document?: {
      createElement: (tag: string) => {
        href: string;
        download: string;
        style: { display: string };
        click: () => void;
      };
      body?: {
        appendChild: (node: unknown) => void;
        removeChild: (node: unknown) => void;
      } | null;
    };
  };
  if (!g.Blob || !g.URL?.createObjectURL || !g.document) return false;
  const blob = new g.Blob([svg], { type: 'image/svg+xml' });
  const url = g.URL.createObjectURL(blob);
  const link = g.document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  g.document.body?.appendChild(link);
  link.click();
  g.document.body?.removeChild(link);
  g.URL.revokeObjectURL?.(url);
  return true;
}

/** Preview and share a generated result card image (SVG). */
export function ShareCardModal({ visible, card, onClose }: ShareCardModalProps) {
  const { theme } = useTheme();
  const styles = makeStyles(theme);
  const [note, setNote] = useState<string | null>(null);
  const isWeb = Platform.OS === 'web';

  const handleShare = () => {
    hapticSelection();
    setNote(null);
    if (isWeb) {
      if (downloadSvgOnWeb(card.svg, card.fileName)) {
        setNote('Image saved to your downloads.');
        return;
      }
    }
    const dataUri = `data:image/svg+xml;base64,${base64Utf8(card.svg)}`;
    const payload =
      Platform.OS === 'ios'
        ? { title: card.title, message: card.text, url: dataUri }
        : { title: card.title, message: card.text };
    void Share.share(payload)
      .then((result) => {
        if (result.action === Share.sharedAction && !isWeb) {
          setNote('Shared.');
        }
      })
      .catch(() => {
        if (isWeb) {
          void Share.share({ title: card.title, message: card.text }).catch(() => {
            Alert.alert('Share failed', 'Could not open the share sheet.');
          });
        } else {
          Alert.alert('Share failed', 'Could not open the share sheet.');
        }
      });
  };

  return (
    <ModalShell
      visible={visible}
      onClose={onClose}
      closeLabel="Close share card"
      title={card.title}
      maxHeight="92%"
      variant="sheet"
    >
      <View style={styles.preview}>
        <SvgXml xml={card.svg} width="100%" height={330} />
      </View>
      <Text style={styles.hint}>
        {isWeb
          ? 'Downloads a ready-to-post image card.'
          : 'Preview of the result card. Share opens your share sheet with the summary.'}
      </Text>
      {note ? (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      <Button
        label={isWeb ? 'Download image' : 'Share card'}
        icon={isWeb ? 'download' : 'share'}
        onPress={handleShare}
        accessibilityLabel={isWeb ? 'Download image card' : 'Share result card'}
      />
      <Button label="Close" variant="ghost" onPress={onClose} />
    </ModalShell>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    preview: {
      backgroundColor: '#0B1120',
      borderRadius: 18,
      borderWidth: 1,
      borderColor: withAlpha(t.text, 0.12),
      padding: 8,
      overflow: 'hidden',
      marginBottom: 8,
    },
    hint: { ...TYPE.small, color: t.textMuted, textAlign: 'center', lineHeight: 16 },
    note: {
      ...TYPE.small,
      color: t.success,
      textAlign: 'center',
      fontWeight: '700',
      marginTop: 2,
    },
  });
