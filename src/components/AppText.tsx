import React, { memo } from 'react';
import { Text as RNText, StyleSheet, type TextProps } from 'react-native';
import { useTheme } from '../theme';

/** Scale applied to font size and line height when "Large text" is on. */
export const LARGE_TEXT_SCALE = 1.15;

/** Font family for display titles, scores and jersey numbers. */
export const DISPLAY_FONT = 'BebasNeue_400Regular';

/**
 * Text that honors the in-app "Large text" setting. When the setting is off
 * it renders the plain React Native Text with no extra work.
 */
export const Text = memo(function Text({ style, ...rest }: TextProps) {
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
});

/**
 * Condensed display text for titles, big scores and jersey numbers. Uses the
 * bundled Bebas Neue font and the same Large text scaling as Text.
 */
export const DisplayText = memo(function DisplayText({ style, ...rest }: TextProps) {
  const { largeText } = useTheme();
  const base = { fontFamily: DISPLAY_FONT, fontWeight: '400' as const, letterSpacing: 0.8 };
  // Bebas Neue has a single weight; drop bold weights so Android does not
  // fall back to the system font.
  const cleaned = { ...(StyleSheet.flatten(style) ?? {}) };
  delete cleaned.fontWeight;
  if (!largeText) return <RNText style={[base, cleaned]} {...rest} />;
  const scaled: { fontSize?: number; lineHeight?: number } = {};
  if (typeof cleaned.fontSize === 'number') scaled.fontSize = cleaned.fontSize * LARGE_TEXT_SCALE;
  if (typeof cleaned.lineHeight === 'number') {
    scaled.lineHeight = cleaned.lineHeight * LARGE_TEXT_SCALE;
  }
  return <RNText style={[base, cleaned, scaled]} {...rest} />;
});
