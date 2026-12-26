import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { type Theme, useTheme } from '../theme';

interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  /** Optional horizontal reference line (e.g. 0 for point differential). */
  baseline?: number;
  accessibilityLabel?: string;
}

/** Tiny line chart for recent results or trends. Draws nothing without data. */
export function Sparkline({
  values,
  width = 72,
  height = 24,
  color,
  baseline,
  accessibilityLabel = 'Trend chart',
}: SparklineProps) {
  const { theme } = useTheme();
  if (values.length === 0) return null;
  const tint = color ?? theme.accent;
  const all = baseline !== undefined ? [...values, baseline] : values;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const pad = 3;
  const xFor = (i: number) =>
    values.length === 1 ? width / 2 : pad + (i / (values.length - 1)) * (width - pad * 2);
  const yFor = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const points = values.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  return (
    <Svg width={width} height={height} accessibilityLabel={accessibilityLabel}>
      {baseline !== undefined && (
        <Line
          x1={pad}
          y1={yFor(baseline)}
          x2={width - pad}
          y2={yFor(baseline)}
          stroke={theme.border}
          strokeWidth={1}
          strokeDasharray="2 3"
        />
      )}
      <Polyline
        points={points}
        fill="none"
        stroke={tint}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={xFor(last)} cy={yFor(values[last])} r={2.4} fill={tint} />
    </Svg>
  );
}

interface RatingBarProps {
  value: number;
  max?: number;
  color?: string;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/** Slim horizontal rating bar (0..max) for player or attribute strength. */
export function RatingBar({
  value,
  max = 100,
  color,
  height = 4,
  style,
}: RatingBarProps) {
  const { theme } = useTheme();
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <View
      style={[
        styles.track,
        { height, borderRadius: height / 2, backgroundColor: theme.inset },
        style,
      ]}
    >
      <View
        style={{
          width: `${pct}%`,
          height: '100%',
          borderRadius: height / 2,
          backgroundColor: color ?? theme.accent,
        }}
      />
    </View>
  );
}

interface ChangeBarProps {
  /** Signed change; positive grows right, negative grows left. */
  value: number;
  /** Largest absolute value on the same scale (defaults to abs(value) or 1). */
  maxAbs?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

/** Diverging bar centered on zero for player growth or decline. */
export function ChangeBar({
  value,
  maxAbs,
  height = 6,
  style,
  accessibilityLabel,
}: ChangeBarProps) {
  const { theme } = useTheme();
  const max = Math.max(1, maxAbs ?? Math.abs(value));
  const frac = Math.max(0, Math.min(1, Math.abs(value) / max));
  const widthPct = frac * 50;
  const isUp = value > 0;
  return (
    <View
      style={[
        styles.changeTrack,
        { height, borderRadius: height / 2, backgroundColor: theme.inset },
        style,
      ]}
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
    >
      <View
        pointerEvents="none"
        style={[styles.changeCenter, { backgroundColor: theme.border }]}
      />
      {value !== 0 && (
        <View
          pointerEvents="none"
          style={[
            styles.changeFill,
            {
              height,
              borderRadius: height / 2,
              width: `${widthPct}%`,
              backgroundColor: isUp ? theme.success : theme.danger,
            },
            isUp ? styles.changeUp : styles.changeDown,
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { overflow: 'hidden', flex: 1 },
  changeTrack: { position: 'relative', overflow: 'hidden', flex: 1 },
  changeCenter: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, opacity: 0.8 },
  changeFill: { position: 'absolute', top: 0 },
  changeUp: { left: '50%' },
  changeDown: { right: '50%' },
});

/** Helper for screen files that need the theme accent without extra imports. */
export function useChartTheme(): Theme {
  return useTheme().theme;
}
