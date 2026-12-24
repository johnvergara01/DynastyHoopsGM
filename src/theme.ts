import React from 'react';
import { TeamLogoConfig } from './engine/types';

export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'dynastyhoopsgm-theme';

export interface Theme {
  mode: ThemeMode;
  /** App shell / loading background (darkest surface) */
  bgDeep: string;
  /** Screen background */
  bg: string;
  /** Card surface */
  card: string;
  /** Inset / inner surface (chips, rows, inputs) */
  inset: string;
  /** Strong border (cards, chips) */
  border: string;
  /** Subtle border / divider */
  borderSoft: string;
  /** Primary text */
  text: string;
  /** Body text */
  textBody: string;
  /** Muted text */
  textMuted: string;
  /** Dim text (labels, inactive) */
  textDim: string;
  /** Faintest text */
  textFaint: string;
  /** Brand amber (Dynasty Hoops GM logo, awards, milestones) */
  brand: string;
  /** Light brand shade */
  goldLight: string;
  /** Pale brand shade */
  goldPale: string;
  /** Team accent — primary color of the user's franchise */
  accent: string;
  /** Accent for text/links on this theme */
  accentText: string;
  /** Accent-tinted background (your-team highlights, selected rows) */
  accentSoft: string;
  /** Accent border */
  accentBorder: string;
  /** Text/icons placed on solid accent fills */
  onAccent: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  warningSoft: string;
  /** Modal scrims */
  overlay: string;
  overlayHeavy: string;
  overlaySoft: string;
}

// ---------- color helpers ----------

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [
    parseInt(v.slice(0, 2), 16),
    parseInt(v.slice(2, 4), 16),
    parseInt(v.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Mix a hex color toward white (amt > 0) or black (amt < 0), amt in [-1, 1]. */
export function shade(hex: string, amt: number): string {
  const [r, g, b] = hexToRgb(hex);
  const t = amt > 0 ? 255 : 0;
  const p = Math.abs(amt);
  return rgbToHex(r + (t - r) * p, g + (t - g) * p, b + (t - b) * p);
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Pick readable text color for a solid background. */
export function textOn(bg: string): string {
  const [r, g, b] = hexToRgb(bg);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#0F172A' : '#FFFFFF';
}

// ---------- palettes ----------

const DARK_BASE = {
  bgDeep: '#090D16',
  bg: '#0B1120',
  card: '#1E293B',
  inset: '#0F172A',
  border: '#334155',
  borderSoft: '#1E293B',
  text: '#F8FAFC',
  textBody: '#CBD5E1',
  textMuted: '#94A3B8',
  textDim: '#64748B',
  textFaint: '#475569',
  brand: '#F59E0B',
  goldLight: '#FBBF24',
  goldPale: '#FDE68A',
  success: '#34D399',
  successSoft: '#14532D',
  danger: '#EF4444',
  dangerSoft: '#7F1D1D',
  warning: '#F59E0B',
  warningSoft: '#78350F',
  overlay: 'rgba(2,6,23,0.72)',
  overlayHeavy: 'rgba(2,6,23,0.9)',
  overlaySoft: 'rgba(2,6,23,0.6)',
};

const LIGHT_BASE = {
  bgDeep: '#E2E8F0',
  bg: '#F1F5F9',
  card: '#FFFFFF',
  inset: '#F1F5F9',
  border: '#CBD5E1',
  borderSoft: '#E2E8F0',
  text: '#0F172A',
  textBody: '#334155',
  textMuted: '#64748B',
  textDim: '#94A3B8',
  textFaint: '#CBD5E1',
  brand: '#D97706',
  goldLight: '#B45309',
  goldPale: '#92400E',
  success: '#059669',
  successSoft: '#D1FAE5',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#D97706',
  warningSoft: '#FEF3C7',
  overlay: 'rgba(15,23,42,0.35)',
  overlayHeavy: 'rgba(15,23,42,0.55)',
  overlaySoft: 'rgba(15,23,42,0.25)',
};

const DEFAULT_ACCENT = '#F59E0B';

/**
 * Builds the full theme for a mode, deriving accent colors from the user's
 * team logo colors (falls back to brand amber when no team is selected).
 * `highContrast` pushes text and border colors toward maximum contrast.
 */
export function buildTheme(
  mode: ThemeMode,
  accentLogo?: Pick<TeamLogoConfig, 'primaryColor' | 'secondaryColor'> | null,
  highContrast = false
): Theme {
  const base = mode === 'dark' ? DARK_BASE : LIGHT_BASE;
  const palette = highContrast
    ? mode === 'dark'
      ? {
          ...base,
          text: '#FFFFFF',
          textBody: '#F8FAFC',
          textMuted: '#E2E8F0',
          textDim: '#CBD5E1',
          textFaint: '#94A3B8',
          border: '#94A3B8',
          borderSoft: '#64748B',
        }
      : {
          ...base,
          text: '#000000',
          textBody: '#0F172A',
          textMuted: '#1E293B',
          textDim: '#334155',
          textFaint: '#475569',
          border: '#64748B',
          borderSoft: '#94A3B8',
        }
    : base;
  const accent = accentLogo?.primaryColor ?? DEFAULT_ACCENT;
  const isDark = mode === 'dark';
  return {
    mode,
    ...palette,
    accent,
    accentText: isDark ? shade(accent, 0.35) : shade(accent, -0.25),
    accentSoft: withAlpha(accent, isDark ? 0.22 : 0.14),
    accentBorder: isDark ? shade(accent, 0.3) : shade(accent, -0.1),
    onAccent: textOn(accent),
  };
}

/** Default dark theme (used before prefs/team load, and as context fallback). */
export const defaultTheme = buildTheme('dark');

export interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  theme: Theme;
  /** In-app accessibility preferences (stored outside the league snapshot). */
  highContrast: boolean;
  largeText: boolean;
  haptics: boolean;
  setHighContrast: (v: boolean) => void;
  setLargeText: (v: boolean) => void;
  setHaptics: (v: boolean) => void;
}

export const ThemeContext = React.createContext<ThemeContextValue>({
  mode: 'dark',
  setMode: () => {},
  theme: defaultTheme,
  highContrast: false,
  largeText: false,
  haptics: true,
  setHighContrast: () => {},
  setLargeText: () => {},
  setHaptics: () => {},
});

export function useTheme() {
  return React.useContext(ThemeContext);
}
