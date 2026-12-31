import React from 'react';
import { TeamLogoConfig } from './engine/types';

/** Stored appearance preference; 'system' resolves via useColorScheme. */
export type ThemeMode = 'dark' | 'light' | 'system';
/** The concrete palette mode after resolving 'system'. */
export type ResolvedThemeMode = Exclude<ThemeMode, 'system'>;

/** Shared spacing scale (dp). */
export const SPACE = { xs: 4, sm: 6, md: 8, lg: 12, xl: 16, xxl: 24 } as const;

/** Shared radius scale (dp). */
export const RADIUS = { sm: 8, md: 10, lg: 12, xl: 14, pill: 999 } as const;

/** Shared type scale. Sizes pair with AppText's Large text scaling. */
export const TYPE = {
  title: { fontSize: 18, fontWeight: '800' as const },
  cardTitle: { fontSize: 12, fontWeight: '800' as const, letterSpacing: 0.8 },
  body: { fontSize: 14, fontWeight: '600' as const },
  meta: { fontSize: 12, fontWeight: '600' as const },
  small: { fontSize: 11, fontWeight: '700' as const },
  button: { fontSize: 14, fontWeight: '800' as const },
} as const;

export const THEME_STORAGE_KEY = 'dynastyhoopsgm-theme';

export interface Theme {
  mode: ResolvedThemeMode;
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
  /** Raised-surface shadow (zeroed in dark mode, soft in light mode) */
  cardShadow: {
    color: string;
    opacity: number;
    radius: number;
    offsetY: number;
    elevation: number;
  };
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

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG contrast ratio between two hex colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Pick readable text color for a solid background. */
export function textOn(bg: string): string {
  const white = contrastRatio('#FFFFFF', bg);
  const dark = contrastRatio('#0F172A', bg);
  return white >= dark ? '#FFFFFF' : '#0F172A';
}

/** Nudges a color toward black/white until it reaches 4.5:1 on every background. */
function ensureReadable(hex: string, backgrounds: string[], preferDarken: boolean): string {
  let color = hex;
  for (let i = 0; i < 24; i++) {
    const worst = Math.min(...backgrounds.map((bg) => contrastRatio(color, bg)));
    if (worst >= 4.5) return color;
    color = shade(color, preferDarken ? -0.08 : 0.08);
  }
  return preferDarken ? '#000000' : '#FFFFFF';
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
  textMuted: '#A3B2C7',
  textDim: '#8C9DB5',
  textFaint: '#64748B',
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
  cardShadow: { color: '#000000', opacity: 0, radius: 0, offsetY: 0, elevation: 0 },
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
  textMuted: '#526077',
  textDim: '#475569',
  textFaint: '#94A3B8',
  brand: '#B45309',
  goldLight: '#92400E',
  goldPale: '#78350F',
  success: '#047857',
  successSoft: '#D1FAE5',
  danger: '#B91C1C',
  dangerSoft: '#FEE2E2',
  warning: '#B45309',
  warningSoft: '#FEF3C7',
  overlay: 'rgba(15,23,42,0.35)',
  overlayHeavy: 'rgba(15,23,42,0.55)',
  overlaySoft: 'rgba(15,23,42,0.25)',
  cardShadow: { color: '#0F172A', opacity: 0.08, radius: 10, offsetY: 3, elevation: 2 },
};

const DEFAULT_ACCENT = '#F59E0B';

/**
 * Builds the full theme for a mode, deriving accent colors from the user's
 * team logo colors (falls back to brand amber when no team is selected).
 * `highContrast` pushes text and border colors toward maximum contrast.
 */
export function buildTheme(
  mode: ResolvedThemeMode,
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
  const accentText = ensureReadable(
    isDark ? shade(accent, 0.35) : shade(accent, -0.25),
    [palette.bg, palette.card],
    !isDark
  );
  return {
    mode,
    ...palette,
    accent,
    accentText,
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
  compact: boolean;
  teamAccent: boolean;
  haptics: boolean;
  colorBlind: boolean;
  /** Debug: shows player and pick valuation numbers in the UI. */
  showValuations: boolean;
  showExactRatings: boolean;
  revealHiddenInfo: boolean;
  showTradeDetails: boolean;
  showIds: boolean;
  showSimDetails: boolean;
  showPlayerNumbers: boolean;
  showStorageInfo: boolean;
  debugActionLog: boolean;
  setHighContrast: (v: boolean) => void;
  setLargeText: (v: boolean) => void;
  setCompact: (v: boolean) => void;
  setTeamAccent: (v: boolean) => void;
  setHaptics: (v: boolean) => void;
  setColorBlind: (v: boolean) => void;
  setShowValuations: (v: boolean) => void;
  setShowExactRatings: (v: boolean) => void;
  setRevealHiddenInfo: (v: boolean) => void;
  setShowTradeDetails: (v: boolean) => void;
  setShowIds: (v: boolean) => void;
  setShowSimDetails: (v: boolean) => void;
  setShowPlayerNumbers: (v: boolean) => void;
  setShowStorageInfo: (v: boolean) => void;
  setDebugActionLog: (v: boolean) => void;
}

export const ThemeContext = React.createContext<ThemeContextValue>({
  mode: 'dark',
  setMode: () => {},
  theme: defaultTheme,
  highContrast: false,
  largeText: false,
  compact: false,
  teamAccent: true,
  haptics: true,
  colorBlind: false,
  showValuations: false,
  showExactRatings: false,
  revealHiddenInfo: false,
  showTradeDetails: false,
  showIds: false,
  showSimDetails: false,
  showPlayerNumbers: false,
  showStorageInfo: false,
  debugActionLog: false,
  setHighContrast: () => {},
  setLargeText: () => {},
  setCompact: () => {},
  setTeamAccent: () => {},
  setHaptics: () => {},
  setColorBlind: () => {},
  setShowValuations: () => {},
  setShowExactRatings: () => {},
  setRevealHiddenInfo: () => {},
  setShowTradeDetails: () => {},
  setShowIds: () => {},
  setShowSimDetails: () => {},
  setShowPlayerNumbers: () => {},
  setShowStorageInfo: () => {},
  setDebugActionLog: () => {},
});

export function useTheme() {
  return React.useContext(ThemeContext);
}
