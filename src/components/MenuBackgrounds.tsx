import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  Canvas,
  Circle,
  DashPathEffect,
  Group,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  vec,
} from '@shopify/react-native-skia';
import {
  Easing,
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { shade, withAlpha, type Theme } from '../theme';
import { buildCourtGeometry, useReducedMotion } from './menuBackgroundShared';

interface BannerSpec {
  cx: number;
  bw: number;
  bh: number;
  phase: number;
}

interface BannerProps {
  spec: BannerSpec;
  rodY: number;
  time: { value: number };
  theme: Theme;
  accent: string;
  secondary: string;
}

/** Trophy emblem drawn inside the banner, centered at (cx, cy). */
function Trophy({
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
    <Group>
      <Path path={cup} color={color} />
      <Path path={stem} color={color} />
      <Path path={base} color={color} />
      <Path
        path={leftHandle}
        style="stroke"
        strokeWidth={u * 0.85}
        strokeCap="round"
        color={color}
      />
      <Path
        path={rightHandle}
        style="stroke"
        strokeWidth={u * 0.85}
        strokeCap="round"
        color={color}
      />
      <Circle cx={cx} cy={cy - 1.3 * u} r={u * 0.95} color={detailColor} />
    </Group>
  );
}

function Banner({ spec, rodY, time, theme, accent, secondary }: BannerProps) {
  const { cx, bw, bh, phase } = spec;
  const isDark = theme.mode === 'dark';
  const left = cx - bw / 2;
  const right = cx + bw / 2;
  const bottomTrim = rodY + bh - bw * 0.42;
  const notch = bw * 0.34;
  const stripeY = rodY + bh * 0.58;
  const stripeH = bw * 0.16;

  const rotate = useDerivedValue(() => [
    { rotate: Math.sin(time.value * Math.PI * 2 + phase) * 0.045 },
  ]);

  const clothPath = `M ${left} ${rodY} L ${right} ${rodY} L ${right} ${bottomTrim} L ${cx} ${
    bottomTrim - notch
  } L ${left} ${bottomTrim} Z`;
  const stripePath = `M ${left} ${stripeY} L ${right} ${stripeY} L ${right} ${
    stripeY + stripeH
  } L ${left} ${stripeY + stripeH} Z`;

  const trophyY = rodY + bh * 0.35;
  const trophyUnit = bw * 0.052;

  return (
    <Group transform={rotate} origin={vec(cx, rodY)}>
      <Path path={clothPath}>
        <LinearGradient
          start={vec(cx, rodY)}
          end={vec(cx, bottomTrim)}
          colors={[
            shade(accent, isDark ? 0.2 : 0.05),
            accent,
            shade(accent, isDark ? -0.38 : -0.28),
          ]}
          positions={[0, 0.5, 1]}
        />
      </Path>
      <Path path={stripePath} color={withAlpha(secondary, 0.9)} />
      <Trophy
        cx={cx}
        cy={trophyY}
        u={trophyUnit}
        color={theme.goldPale}
        detailColor={withAlpha(shade(accent, isDark ? -0.25 : -0.16), 0.95)}
      />
      <Circle cx={left + bw * 0.2} cy={rodY - 3} r={bw * 0.075} color={theme.goldLight} />
      <Circle cx={right - bw * 0.2} cy={rodY - 3} r={bw * 0.075} color={theme.goldLight} />
    </Group>
  );
}

/** Accurate NBA half-court at the bottom, fading out toward the center of the screen. */
function BottomCourt({
  width,
  height,
  theme,
  accent,
}: {
  width: number;
  height: number;
  theme: Theme;
  accent: string;
}) {
  const isDark = theme.mode === 'dark';
  const courtTop = height * 0.72;
  const bandHeight = height - courtTop;
  const baseColor = isDark ? '#090B0F' : theme.bgDeep;
  const court = useMemo(
    () => buildCourtGeometry(width, height, courtTop),
    [courtTop, height, width]
  );

  const woodColors = isDark
    ? ['#3F2A15', '#2D1C0E', '#1B1008']
    : ['#EBD8B6', '#D6BD94', '#C2A67C'];
  const lineColor = isDark ? withAlpha('#FFFFFF', 0.24) : withAlpha('#785218', 0.32);
  const paintFill = isDark ? withAlpha(accent, 0.09) : withAlpha('#D97706', 0.14);
  const plankColor = withAlpha('#120A04', isDark ? 0.22 : 0.12);
  const fadeHeight = bandHeight * 0.48;

  const planks = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const x = (width * (i + 1)) / 8;
        return `M ${x} ${courtTop} L ${x} ${height}`;
      }),
    [courtTop, height, width]
  );

  return (
    <Group clip={court.clipPath}>
      <Rect x={0} y={courtTop} width={width} height={bandHeight}>
        <LinearGradient
          start={vec(0, courtTop)}
          end={vec(0, height)}
          colors={woodColors}
          positions={[0, 0.55, 1]}
        />
      </Rect>
      {planks.map((d, index) => (
        <Path
          key={`plank-${index}`}
          path={d}
          style="stroke"
          strokeWidth={1.5}
          color={plankColor}
        />
      ))}
      {/* Warm floor glow near the paint */}
      <Rect x={0} y={courtTop} width={width} height={bandHeight} opacity={isDark ? 0.85 : 0.55}>
        <LinearGradient
          start={vec(width / 2, courtTop)}
          end={vec(width / 2, height)}
          colors={[
            withAlpha(accent, isDark ? 0.02 : 0.04),
            withAlpha(accent, isDark ? 0.16 : 0.2),
          ]}
        />
      </Rect>

      {/* Paint fill */}
      <Path path={court.lane} style="fill" color={paintFill} />

      <Group style="stroke" strokeCap="round" strokeJoin="round">
        <Path path={court.outline} color={lineColor} strokeWidth={1.2} />
        <Path path={court.lane} color={lineColor} strokeWidth={1.4} />
        <Path path={court.innerLane} color={lineColor} strokeWidth={0.9} opacity={0.45} />
        <Path path={court.hashes} color={lineColor} strokeWidth={1.2} />
        <Path path={court.ftSolid} color={lineColor} strokeWidth={1.4} />
        <Path path={court.ftDashed} color={lineColor} strokeWidth={1.2} opacity={0.6}>
          <DashPathEffect intervals={[5, 5]} />
        </Path>
        <Path path={court.restricted} color={lineColor} strokeWidth={1.2} opacity={0.85} />
        <Path path={court.backboard} color={lineColor} strokeWidth={2.2} />
        <Path
          path={court.threePoint}
          color={accent}
          strokeWidth={1.6}
          opacity={isDark ? 0.65 : 0.55}
        />
      </Group>
      <Circle
        cx={court.rim.cx}
        cy={court.rim.cy}
        r={court.rim.r}
        style="stroke"
        strokeWidth={2}
        color={withAlpha(accent, 0.9)}
      />

      {/* Top fade mask so the court blends into the background */}
      <Rect x={0} y={courtTop} width={width} height={fadeHeight}>
        <LinearGradient
          start={vec(0, courtTop)}
          end={vec(0, courtTop + fadeHeight)}
          colors={[withAlpha(baseColor, 1), withAlpha(baseColor, 0)]}
        />
      </Rect>
    </Group>
  );
}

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
  const time = useSharedValue(0.25);

  useEffect(() => {
    if (reduced) {
      time.value = 0.25;
      return;
    }
    time.value = 0;
    time.value = withRepeat(
      withTiming(1, { duration: 12000, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(time);
  }, [reduced, time]);

  const rodY = height * 0.05;
  const trimColor = secondary ?? theme.goldLight;
  const specs = useMemo<BannerSpec[]>(() => {
    const bw = Math.min(width * 0.16, 78);
    const fractions = [0.16, 0.38, 0.62, 0.84];
    // Same length for every banner, kept above the title text.
    const bh = height * 0.2;
    return fractions.map((fraction, index) => ({
      cx: width * fraction,
      bw,
      bh,
      phase: index * 1.45,
    }));
  }, [height, width]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Rect x={0} y={0} width={width} height={height}>
          <LinearGradient
            start={vec(0, 0)}
            end={vec(0, height)}
            colors={
              isDark
                ? ['#07090D', '#0E131E', '#090B0F', '#090B0F']
                : [theme.bg, theme.card, theme.bgDeep, theme.bgDeep]
            }
            positions={[0, 0.55, 0.72, 1]}
          />
        </Rect>
        <Rect x={0} y={0} width={width} height={height * 0.5} opacity={isDark ? 0.7 : 0.5}>
          <RadialGradient
            c={vec(width / 2, height * 0.08)}
            r={width * 0.8}
            colors={[withAlpha(accent, isDark ? 0.26 : 0.16), 'transparent']}
          />
        </Rect>

        {/* Dark scrim behind the top rail so the banners read as suspended */}
        <Rect x={0} y={0} width={width} height={60}>
          <LinearGradient
            start={vec(0, 0)}
            end={vec(0, 60)}
            colors={[
              withAlpha('#000000', isDark ? 0.5 : 0.16),
              withAlpha('#000000', 0),
            ]}
          />
        </Rect>

        {/* Faded NBA half-court at the bottom */}
        <BottomCourt width={width} height={height} theme={theme} accent={accent} />

        {specs.map((spec, index) => (
          <Banner
            key={`banner-${index}`}
            spec={spec}
            rodY={rodY}
            time={time}
            theme={theme}
            accent={accent}
            secondary={trimColor}
          />
        ))}

        <Rect
          x={0}
          y={rodY - 6}
          width={width}
          height={7}
          color={withAlpha(theme.border, isDark ? 0.95 : 0.85)}
        />
        <Rect
          x={0}
          y={rodY - 6}
          width={width}
          height={2}
          color={withAlpha(theme.goldLight, 0.55)}
        />
      </Canvas>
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

/** Animated title-screen backdrop: team banners above, faded NBA half-court below. */
export function MenuBackground({ theme, accent, secondary }: MenuBackgroundProps) {
  const base = theme.mode === 'dark' ? theme.bgDeep : theme.bg;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: base }]} pointerEvents="none">
      <BannersBackdrop theme={theme} accent={accent} secondary={secondary} />
    </View>
  );
}
