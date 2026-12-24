import React from 'react';
import { Text as RNText, StyleSheet, type TextProps } from 'react-native';
import { useTheme } from '../theme';

/** Scale applied to font size and line height when "Large text" is on. */
export const LARGE_TEXT_SCALE = 1.15;

/**
 * Text that honors the in-app "Large text" setting. When the setting is off
 * it renders the plain React Native Text with no extra work.
 */
export function Text({ style, ...rest }: TextProps) {
  const { largeText } = useTheme();
  if (!largeText) return <RNText style={style} {...rest} />;
  const flat = StyleSheet.flatten(style) ?? {};
  const scaled: { fontSize?: number; lineHeight?: number } = {};
  if (typeof flat.fontSize === 'number') scaled.fontSize = flat.fontSize * LARGE_TEXT_SCALE;
  if (typeof flat.lineHeight === 'number') scaled.lineHeight = flat.lineHeight * LARGE_TEXT_SCALE;
  if (scaled.fontSize === undefined && scaled.lineHeight === undefined) {
    return <RNText style={style} {...rest} />;
  }
  return <RNText style={[style, scaled]} {...rest} />;
}
