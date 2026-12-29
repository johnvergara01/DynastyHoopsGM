import React, { memo, useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  LinearGradient,
  Path,
  Polygon,
  Stop,
} from 'react-native-svg';
import { mixHex } from '../engine/portrait';
import { TeamLogoConfig, TeamLogoShape } from '../engine/types';
import { buildEmblemPalette, TEAM_EMBLEMS } from './teamLogoArtwork';

interface TeamLogoProps {
  logo: TeamLogoConfig;
  size?: number;
}

const CARD_STROKE = '#14101A';

// 5-point star in the 100x100 viewBox (outer radius 46, inner radius 19).
const STAR_POINTS =
  '50,6 61.2,36.6 93.8,37.8 68.1,57.9 77,89.2 50,71 23,89.2 31.9,57.9 6.2,37.9 38.8,36.6';

function ShapePrimitive({
  shape,
  fill = 'none',
  stroke = 'none',
  strokeWidth = 0,
}: {
  shape: TeamLogoShape;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}) {
  const common = {
    fill,
    stroke,
    strokeWidth,
    strokeLinejoin: 'round' as const,
  };
  switch (shape) {
    case 'circle':
      return <Circle cx="50" cy="50" r="43" {...common} />;
    case 'diamond':
      return <Polygon points="50,4 96,50 50,96 4,50" {...common} />;
    case 'hexagon':
      return <Polygon points="50,4 90,27 90,73 50,96 10,73 10,27" {...common} />;
    case 'octagon':
      return (
        <Polygon points="30,4 70,4 96,30 96,70 70,96 30,96 4,70 4,30" {...common} />
      );
    case 'triangle':
      return (
        <Path d="M50 9 L95 89 Q96 94 90 94 H10 Q4 94 5 89 Z" {...common} />
      );
    case 'star':
      return <Polygon points={STAR_POINTS} {...common} />;
    case 'banner':
      return (
        <Path d="M10 6 H90 Q94 6 94 10 V88 L50 71 L6 88 V10 Q6 6 10 6 Z" {...common} />
      );
    case 'shield':
    default:
      return (
        <Path d="M10 8 H90 V52 C90 76 72 90 50 96 C28 90 10 76 10 52 Z" {...common} />
      );
  }
}

function PolishedBadge({
  logo,
  children,
}: {
  logo: TeamLogoConfig;
  children?: React.ReactNode;
}) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const bgId = `logo-bg-${uid}`;
  const clipId = `logo-clip-${uid}`;
  const bgTop = mixHex(logo.primaryColor, '#FFFFFF', 0.08);
  const bgBot = mixHex(logo.primaryColor, '#06080D', 0.34);

  return (
    <>
      <Defs>
        <LinearGradient id={bgId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor={bgTop} />
          <Stop offset="100%" stopColor={bgBot} />
        </LinearGradient>
        <ClipPath id={clipId}>
          <ShapePrimitive shape={logo.shape} fill="#FFFFFF" />
        </ClipPath>
      </Defs>
      {/* Subtle dark outer keyline echoing PlayerPortrait's bold sports-card stroke */}
      <ShapePrimitive
        shape={logo.shape}
        fill="none"
        stroke={CARD_STROKE}
        strokeWidth={10.4}
      />
      {/* Main badge gradient fill + crisp team secondary border */}
      <ShapePrimitive
        shape={logo.shape}
        fill={`url(#${bgId})`}
        stroke={logo.secondaryColor}
        strokeWidth={7.4}
      />
      {/* Faint diagonal sheen clipped inside the badge behind the emblem */}
      <G clipPath={`url(#${clipId})`}>
        <Path d="M-10 78 L66 -10 L106 -10 L16 106 Z" fill="#FFFFFF" opacity={0.09} />
      </G>
      {children}
    </>
  );
}

export const TeamLogo = memo(function TeamLogo({ logo, size = 40 }: TeamLogoProps) {
  const monogram = logo.monogram;
  // Own-property check: a monogram like "__proto__" or "constructor" must not
  // resolve to an Object.prototype member and crash the render.
  const renderEmblem = Object.prototype.hasOwnProperty.call(TEAM_EMBLEMS, monogram)
    ? TEAM_EMBLEMS[monogram]
    : undefined;
  if (renderEmblem) {
    const palette = buildEmblemPalette(logo.primaryColor, logo.secondaryColor);
    return (
      <View
        style={[styles.base, { width: size, height: size }]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${monogram} team logo`}
      >
        <Svg width={size} height={size} viewBox="-3 -3 106 106">
          <PolishedBadge logo={logo}>{renderEmblem(palette)}</PolishedBadge>
        </Svg>
      </View>
    );
  }

  const fontSize = Math.max(
    10,
    Math.round(size * (monogram.length <= 2 ? 0.4 : 0.3))
  );
  // Keep the text inside the visual center of non-rectangular shapes.
  const nudge =
    logo.shape === 'triangle' ? size * 0.18 : logo.shape === 'star' ? size * 0.07 : 0;

  return (
    <View style={[styles.base, { width: size, height: size }]}>
      <Svg
        width={size}
        height={size}
        viewBox="-3 -3 106 106"
        style={StyleSheet.absoluteFill}
      >
        <PolishedBadge logo={logo} />
      </Svg>
      <Text
        style={[styles.monogram, { fontSize, marginTop: nudge }]}
        numberOfLines={1}
      >
        {monogram}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  monogram: {
    color: '#FFFFFF',
    fontWeight: '900',
    letterSpacing: 0.4,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
});
