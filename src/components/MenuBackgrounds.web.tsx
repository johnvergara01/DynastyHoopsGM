import React, { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { shade, withAlpha, type Theme } from '../theme';
import { buildCourtGeometry, useReducedMotion } from './menuBackgroundShared';

interface BannerClothProps {
  bw: number;
  bh: number;
  theme: Theme;
  accent: string;
  trim: string;
  isDark: boolean;
  index: number;
}

function TrophyWeb({
  cx,
  cy,
  u,
  color,
  detailColor,
}: {
  cx: number;
  cy: number;
  u: number;
  color: string;
  detailColor: string;
}) {
  const cup = `M ${cx - 4 * u} ${cy - 4 * u} L ${cx + 4 * u} ${cy - 4 * u} L ${cx + 4 * u} ${
    cy - 1.2 * u
  } C ${cx + 4 * u} ${cy + 1.4 * u} ${cx + 2 * u} ${cy + 2.3 * u} ${cx} ${cy + 2.3 * u} C ${
    cx - 2 * u
  } ${cy + 2.3 * u} ${cx - 4 * u} ${cy + 1.4 * u} ${cx - 4 * u} ${cy - 1.2 * u} Z`;
  const leftHandle = `M ${cx - 4 * u} ${cy - 2.8 * u} C ${cx - 7.4 * u} ${cy - 2.8 * u} ${
    cx - 7.4 * u
  } ${cy + 0.8 * u} ${cx - 3.6 * u} ${cy + 0.7 * u}`;
  const rightHandle = `M ${cx + 4 * u} ${cy - 2.8 * u} C ${cx + 7.4 * u} ${cy - 2.8 * u} ${
    cx + 7.4 * u
  } ${cy + 0.8 * u} ${cx + 3.6 * u} ${cy + 0.7 * u}`;
  const stem = `M ${cx - 0.9 * u} ${cy + 2.3 * u} H ${cx + 0.9 * u} V ${cy + 3.5 * u} H ${
    cx - 0.9 * u
  } Z`;
  const base = `M ${cx - 2.4 * u} ${cy + 3.5 * u} H ${cx + 2.4 * u} V ${cy + 4.4 * u} H ${
    cx - 2.4 * u
  } Z`;
  return (
    <>
      <Path d={cup} fill={color} />
      <Path d={stem} fill={color} />
      <Path d={base} fill={color} />
      <Path d={leftHandle} fill="none" stroke={color} strokeWidth={u * 0.85} strokeLinecap="round" />
      <Path d={rightHandle} fill="none" stroke={color} strokeWidth={u * 0.85} strokeLinecap="round" />
      <Circle cx={cx} cy={cy - 1.3 * u} r={u * 0.95} fill={detailColor} />
    </>
  );
}

function BannerCloth({ bw, bh, theme, accent, trim, isDark, index }: BannerClothProps) {
  const bottomTrim = bh - bw * 0.42;
  const notch = bw * 0.34;
  const stripeY = bh * 0.58;
  const stripeH = bw * 0.16;
  const cloth = `M 0 0 L ${bw} 0 L ${bw} ${bottomTrim} L ${bw / 2} ${bottomTrim - notch} L 0 ${bottomTrim} Z`;
  const stripe = `M 0 ${stripeY} L ${bw} ${stripeY} L ${bw} ${stripeY + stripeH} L 0 ${stripeY + stripeH} Z`;
  return (
    <Svg width={bw} height={bh}>
      <Defs>
        <LinearGradient id={`web-banner-cloth-${index}`} x1="0" y1="0" x2="0" y2={bottomTrim} gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor={shade(accent, isDark ? 0.2 : 0.05)} />
          <Stop offset="0.5" stopColor={accent} />
          <Stop offset="1" stopColor={shade(accent, isDark ? -0.38 : -0.28)} />
        </LinearGradient>
      </Defs>
      <Path d={cloth} fill={`url(#web-banner-cloth-${index})`} />
      <Path d={stripe} fill={withAlpha(trim, 0.9)} />
      <TrophyWeb
        cx={bw / 2}
        cy={bh * 0.35}
        u={bw * 0.052}
        color={theme.goldPale}
        detailColor={withAlpha(shade(accent, isDark ? -0.25 : -0.16), 0.95)}
      />
      <Circle cx={bw * 0.2} cy={-3} r={bw * 0.075} fill={theme.goldLight} />
      <Circle cx={bw * 0.8} cy={-3} r={bw * 0.075} fill={theme.goldLight} />
    </Svg>
  );
}

/** Web fallback: banners with trophy emblems, a swaying rod and an NBA half-court at the bottom. */
function BannersBackdrop({
  theme,
  accent,
  secondary,
}: {
  theme: Theme;
  accent: string;
  secondary?: string;
}) {
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const isDark = theme.mode === 'dark';
  const [time] = useState(() => new Animated.Value(0.25));
  const trim = secondary ?? theme.goldLight;
  const rodY = height * 0.05;

  useEffect(() => {
    if (reduced) {
      time.setValue(0.25);
      return;
    }
    time.setValue(0);
    const anim = Animated.loop(
      Animated.timing(time, {
        toValue: 1,
        duration: 12000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    anim.start();
    return () => anim.stop();
  }, [reduced, time]);

  const specs = useMemo(() => {
    const bw = Math.min(width * 0.16, 78);
    const bh = height * 0.2;
    const fractions = [0.16, 0.38, 0.62, 0.84];
    return fractions.map((fraction, index) => ({
      index,
      left: width * fraction - bw / 2,
      bw,
      bh,
      phase: index * 1.45,
    }));
  }, [height, width]);

  const courtTop = height * 0.72;
  const bandHeight = height - courtTop;
  const baseColor = isDark ? '#090B0F' : theme.bgDeep;
  const court = useMemo(
    () => buildCourtGeometry(width, height, courtTop),
    [courtTop, height, width]
  );
  const fadeHeight = bandHeight * 0.48;
  const lineColor = isDark ? withAlpha('#FFFFFF', 0.24) : withAlpha('#785218', 0.32);
  const paintFill = isDark ? withAlpha(accent, 0.09) : withAlpha('#D97706', 0.14);
  const plankColor = withAlpha('#120A04', isDark ? 0.22 : 0.12);

  const plankPaths = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const x = (width * (i + 1)) / 8;
      return `M ${x} ${courtTop} L ${x} ${height}`;
    });
  }, [courtTop, height, width]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <LinearGradient id="web-bg-base" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={isDark ? '#07090D' : theme.bg} />
            <Stop offset="0.55" stopColor={isDark ? '#0E131E' : theme.card} />
            <Stop offset="0.72" stopColor={isDark ? '#090B0F' : theme.bgDeep} />
            <Stop offset="1" stopColor={isDark ? '#090B0F' : theme.bgDeep} />
          </LinearGradient>
          <RadialGradient id="web-bg-glow" cx={width / 2} cy={height * 0.08} r={width * 0.8} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={accent} stopOpacity={isDark ? 0.26 : 0.16} />
            <Stop offset="1" stopColor={accent} stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="web-top-scrim" x1="0" y1="0" x2="0" y2="60" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor="#000000" stopOpacity={isDark ? 0.5 : 0.16} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="web-wood" x1="0" y1={courtTop} x2="0" y2={height} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={isDark ? '#3F2A15' : '#EBD8B6'} />
            <Stop offset="0.55" stopColor={isDark ? '#2D1C0E' : '#D6BD94'} />
            <Stop offset="1" stopColor={isDark ? '#1B1008' : '#C2A67C'} />
          </LinearGradient>
          <LinearGradient id="web-wood-glow" x1="0" y1={courtTop} x2="0" y2={height} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={accent} stopOpacity={isDark ? 0.02 : 0.04} />
            <Stop offset="1" stopColor={accent} stopOpacity={isDark ? 0.16 : 0.2} />
          </LinearGradient>
          <LinearGradient id="web-court-top-fade" x1="0" y1={courtTop} x2="0" y2={courtTop + fadeHeight} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={baseColor} stopOpacity={1} />
            <Stop offset="1" stopColor={baseColor} stopOpacity={0} />
          </LinearGradient>
          <ClipPath id="web-court-clip">
            <Rect x={0} y={courtTop} width={width} height={bandHeight} />
          </ClipPath>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="url(#web-bg-base)" />
        <Rect x={0} y={0} width={width} height={height * 0.5} fill="url(#web-bg-glow)" />
        <Rect x={0} y={0} width={width} height={60} fill="url(#web-top-scrim)" />

        {/* Accurate NBA half-court at the bottom */}
        <G clipPath="url(#web-court-clip)">
          <Rect x={0} y={courtTop} width={width} height={bandHeight} fill="url(#web-wood)" />
          {plankPaths.map((d, index) => (
            <Path key={`web-plank-${index}`} d={d} stroke={plankColor} strokeWidth={1.5} fill="none" />
          ))}
          <Rect
            x={0}
            y={courtTop}
            width={width}
            height={bandHeight}
            fill="url(#web-wood-glow)"
            opacity={isDark ? 0.85 : 0.55}
          />

          {/* Paint fill */}
          <Path d={court.lane} fill={paintFill} />

          <G
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Path d={court.outline} stroke={lineColor} strokeWidth={1.2} />
            <Path d={court.lane} stroke={lineColor} strokeWidth={1.4} />
            <Path d={court.innerLane} stroke={lineColor} strokeWidth={0.9} opacity={0.45} />
            <Path d={court.hashes} stroke={lineColor} strokeWidth={1.2} />
            <Path d={court.ftSolid} stroke={lineColor} strokeWidth={1.4} />
            <Path d={court.ftDashed} stroke={lineColor} strokeWidth={1.2} opacity={0.6} strokeDasharray="5 5" />
            <Path d={court.restricted} stroke={lineColor} strokeWidth={1.2} opacity={0.85} />
            <Path d={court.backboard} stroke={lineColor} strokeWidth={2.2} />
            <Path d={court.threePoint} stroke={accent} strokeWidth={1.6} opacity={isDark ? 0.65 : 0.55} />
          </G>
          <Circle
            cx={court.rim.cx}
            cy={court.rim.cy}
            r={court.rim.r}
            stroke={withAlpha(accent, 0.9)}
            strokeWidth={2}
            fill="none"
          />

          {/* Top fade mask so the court blends into the background */}
          <Rect x={0} y={courtTop} width={width} height={fadeHeight} fill="url(#web-court-top-fade)" />
        </G>
      </Svg>

      {specs.map((spec) => {
        const rotate = time.interpolate({
          inputRange: [0, 0.25, 0.5, 0.75, 1],
          outputRange: [0, 1, 0, -1, 0].map(
            (v) =>
              `${(v * 2.2 + Math.sin(spec.phase + v * Math.PI * 0.5) * 1.6).toFixed(2)}deg`
          ),
        });
        return (
          <Animated.View
            key={`web-banner-${spec.index}`}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: spec.left,
              top: rodY,
              width: spec.bw,
              height: spec.bh,
              transformOrigin: '50% 0%',
              transform: [{ rotate }],
            }}
          >
            <BannerCloth
              bw={spec.bw}
              bh={spec.bh}
              theme={theme}
              accent={accent}
              trim={trim}
              isDark={isDark}
              index={spec.index}
            />
          </Animated.View>
        );
      })}

      <Svg style={StyleSheet.absoluteFill} width={width} height={height} pointerEvents="none">
        <Rect x={0} y={rodY - 6} width={width} height={7} fill={withAlpha(theme.border, isDark ? 0.95 : 0.85)} />
        <Rect x={0} y={rodY - 6} width={width} height={2} fill={withAlpha(theme.goldLight, 0.55)} />
      </Svg>
    </View>
  );
}

export interface MenuBackgroundProps {
  theme: Theme;
  /** Primary color of the user's team, or the brand accent before a league exists. */
  accent: string;
  /** Secondary color of the user's team; falls back to the theme gold. */
  secondary?: string;
}

/** Web version of the animated title backdrop (no Skia on web). */
export function MenuBackground({ theme, accent, secondary }: MenuBackgroundProps) {
  const base = theme.mode === 'dark' ? theme.bgDeep : theme.bg;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: base }]} pointerEvents="none">
      <BannersBackdrop theme={theme} accent={accent} secondary={secondary} />
    </View>
  );
}
