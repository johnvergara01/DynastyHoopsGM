import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { getPlayerPortrait, mixHex, type PlayerPortrait as PortraitPlan } from '../engine/portrait';
import type { Player, Team } from '../engine/types';

interface PlayerPortraitProps {
  player: Pick<Player, 'id' | 'firstName' | 'lastName' | 'age' | 'position' | 'jerseyNumber'>;
  team?: Team | null;
  size?: number;
}

/**
 * Cartoon 2D player face drawn with SVG. The look is stable for each player
 * and wears team colors on the jersey, headband and background.
 */
export function PlayerPortrait({ player, team, size = 64 }: PlayerPortraitProps) {
  const plan = getPlayerPortrait(player);
  const primary = team?.logo.primaryColor ?? '#475569';
  const secondary = team?.logo.secondaryColor ?? '#CBD5E1';
  const bg0 = mixHex(primary, '#0B0F16', 0.58);
  const bg1 = mixHex(primary, '#0B0F16', 0.86);
  const accent = mixHex(primary, secondary, 0.4);
  const light = safeLightColor(secondary, '#F5EDE2');

  return (
    <View
      style={[styles.frame, { width: size, height: size, borderRadius: size * 0.22 }]}
      accessible
      accessibilityLabel={`Portrait of ${player.firstName} ${player.lastName}`}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Rect x={0} y={0} width={100} height={100} fill={bg0} />
        <Circle cx={78} cy={22} r={34} fill={accent} opacity={0.32} />
        <Path d="M0 74 L100 44 L100 100 L0 100 Z" fill={bg1} opacity={0.8} />
        <Circle cx={20} cy={18} r={16} fill={secondary} opacity={0.16} />

        {/* Back hair layers behind the head and shoulders */}
        {plan.hairStyle === 'afro' && (
          <Ellipse
            cx={50}
            cy={32}
            rx={29}
            ry={25}
            fill={plan.hairColor}
            stroke={plan.outline}
            strokeWidth={1.4}
          />
        )}
        {plan.hairStyle === 'bun' && (
          <Circle
            cx={50}
            cy={11}
            r={8}
            fill={plan.hairColor}
            stroke={plan.outline}
            strokeWidth={1.4}
          />
        )}
        {plan.hairStyle === 'long' && (
          <G fill={plan.hairColor} stroke={plan.outline} strokeWidth={1.2}>
            <Path d="M27 34 C21 52 23 68 28 76 L37 76 C32 62 32 46 35 34 Z" />
            <Path d="M73 34 C79 52 77 68 72 76 L63 76 C68 62 68 46 65 34 Z" />
          </G>
        )}

        {/* Jersey and shoulders */}
        <Path
          d="M8 100 C10 84 26 76 50 76 C74 76 90 84 92 100 Z"
          fill={primary}
          stroke={plan.outline}
          strokeWidth={1.8}
        />
        <Path d="M8 100 C10 90 16 84 24 81 L28 100 Z" fill={secondary} opacity={0.75} />
        <Path d="M92 100 C90 90 84 84 76 81 L72 100 Z" fill={secondary} opacity={0.75} />
        <Path
          d="M38 79 Q50 91 62 79"
          stroke={light}
          strokeWidth={4}
          fill="none"
          strokeLinecap="round"
        />
        <Path
          d="M40 81 Q50 92 60 81"
          stroke={secondary}
          strokeWidth={1.6}
          fill="none"
          strokeLinecap="round"
        />

        {/* Neck */}
        <Path
          d="M41 62 L41 75 Q50 82 59 75 L59 62 Z"
          fill={plan.skinShadow}
          stroke={plan.outline}
          strokeWidth={1.3}
        />

        {/* Ears */}
        <Ellipse
          cx={50 - plan.headWidth + 1}
          cy={46}
          rx={4}
          ry={6}
          fill={plan.skin}
          stroke={plan.outline}
          strokeWidth={1.4}
        />
        <Ellipse
          cx={50 + plan.headWidth - 1}
          cy={46}
          rx={4}
          ry={6}
          fill={plan.skin}
          stroke={plan.outline}
          strokeWidth={1.4}
        />

        {/* Head */}
        <Ellipse
          cx={50}
          cy={43}
          rx={plan.headWidth}
          ry={plan.headHeight}
          fill={plan.skin}
          stroke={plan.outline}
          strokeWidth={1.8}
        />
        {/* Cheek shading */}
        <Ellipse cx={36} cy={50} rx={4} ry={2.5} fill={plan.skinShadow} opacity={0.35} />
        <Ellipse cx={64} cy={50} rx={4} ry={2.5} fill={plan.skinShadow} opacity={0.35} />

        <HairFront plan={plan} />
        <FacialHairLayer plan={plan} />

        {/* Eyebrows */}
        <Path
          d={plan.eyeShape === 'narrow' ? 'M36 35 L46 33.5' : 'M36 34.5 L46 33.5'}
          stroke={plan.browColor}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <Path
          d={plan.eyeShape === 'narrow' ? 'M54 33.5 L64 35' : 'M54 33.5 L64 34.5'}
          stroke={plan.browColor}
          strokeWidth={2.2}
          strokeLinecap="round"
        />

        {/* Eyes */}
        <Eye cx={42} plan={plan} />
        <Eye cx={58} plan={plan} />

        {/* Nose */}
        {plan.noseShape === 'wide' && (
          <Path
            d="M46 51 Q50 55 54 51"
            stroke={plan.skinShadow}
            strokeWidth={1.8}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.noseShape === 'round' && (
          <Path
            d="M50 47 Q47 51 50 53 Q53 52 53 50"
            stroke={plan.skinShadow}
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.noseShape === 'pointed' && (
          <Path
            d="M50 45 L48 52 L52 52"
            stroke={plan.skinShadow}
            strokeWidth={1.6}
            fill="none"
            strokeLinejoin="round"
          />
        )}

        {/* Mouth */}
        {plan.mouth === 'smile' && (
          <Path
            d="M44 57 Q50 63 56 57"
            stroke="#5A2A2A"
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.mouth === 'smirk' && (
          <Path
            d="M44 59 Q50 62 57 56"
            stroke="#5A2A2A"
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.mouth === 'neutral' && (
          <Line x1={45} y1={59} x2={55} y2={59} stroke="#5A2A2A" strokeWidth={2} strokeLinecap="round" />
        )}
        {plan.mouth === 'grin' && (
          <G>
            <Path d="M43 56 Q50 66 57 56 Z" fill="#FFFFFF" stroke="#4A2323" strokeWidth={1.6} />
            <Line x1={44} y1={57.5} x2={56} y2={57.5} stroke="#4A2323" strokeWidth={1.3} />
          </G>
        )}

        {/* Accessories */}
        {plan.accessories.glasses && (
          <G>
            <Rect
              x={32.5}
              y={37}
              width={15}
              height={10.5}
              rx={3}
              fill="#FFFFFF"
              fillOpacity={0.22}
              stroke="#1B2430"
              strokeWidth={1.9}
            />
            <Rect
              x={52.5}
              y={37}
              width={15}
              height={10.5}
              rx={3}
              fill="#FFFFFF"
              fillOpacity={0.22}
              stroke="#1B2430"
              strokeWidth={1.9}
            />
            <Line x1={47.5} y1={41.5} x2={52.5} y2={41.5} stroke="#1B2430" strokeWidth={1.9} />
            <Line x1={32.5} y1={41} x2={29} y2={39.5} stroke="#1B2430" strokeWidth={1.6} />
            <Line x1={67.5} y1={41} x2={71} y2={39.5} stroke="#1B2430" strokeWidth={1.6} />
          </G>
        )}

        {plan.accessories.headband && (
          <G>
            <Rect
              x={27}
              y={24}
              width={46}
              height={8}
              rx={3}
              fill={secondary}
              stroke={plan.outline}
              strokeWidth={1.3}
            />
            <Rect x={29} y={27} width={42} height={1.8} rx={0.9} fill={primary} opacity={0.85} />
            <Circle cx={31} cy={28} r={1.1} fill={light} opacity={0.9} />
            <Circle cx={69} cy={28} r={1.1} fill={light} opacity={0.9} />
          </G>
        )}

        {plan.accessories.earring && (
          <Circle
            cx={plan.accessories.earringSide === 'left' ? 50 - plan.headWidth + 1 : 50 + plan.headWidth - 1}
            cy={52}
            r={1.9}
            fill="#F5C542"
            stroke="#8A6A12"
            strokeWidth={0.7}
          />
        )}

        {plan.accessories.chain && (
          <G>
            <Path
              d="M36 78 Q50 93 64 78"
              stroke="#F5C542"
              strokeWidth={2.1}
              fill="none"
              strokeLinecap="round"
            />
            <Circle cx={50} cy={90.5} r={3} fill="#F5C542" stroke="#8A6A12" strokeWidth={0.8} />
          </G>
        )}

        {/* Jersey number */}
        <SvgText
          x={50}
          y={99}
          fontSize={14}
          fontWeight="900"
          fill={light}
          textAnchor="middle"
        >
          {player.jerseyNumber}
        </SvgText>
      </Svg>
    </View>
  );
}

function Eye({ cx, plan }: { cx: number; plan: PortraitPlan }) {
  const narrow = plan.eyeShape === 'narrow';
  return (
    <G>
      <Ellipse
        cx={cx}
        cy={42}
        rx={4.1}
        ry={narrow ? 2.7 : 4}
        fill="#FFFFFF"
        stroke={plan.outline}
        strokeWidth={1.2}
      />
      <Circle cx={cx} cy={42.4} r={narrow ? 1.7 : 2.2} fill={plan.eyeColor} />
      <Circle cx={cx - 0.7} cy={41.6} r={0.7} fill="#FFFFFF" />
    </G>
  );
}

const HAIR_CAP =
  'M29 43 C27 24 37 15 50 15 C64 15 73 24 72 43 C68 33 61 28 50 28 C40 28 32 33 29 43 Z';

function HairFront({ plan }: { plan: PortraitPlan }) {
  const { hairStyle, hairColor, outline } = plan;
  if (hairStyle === 'bald') {
    return (
      <Path
        d="M38 23 Q45 19 54 19"
        stroke="#FFFFFF"
        strokeOpacity={0.28}
        strokeWidth={2.2}
        fill="none"
        strokeLinecap="round"
      />
    );
  }
  if (hairStyle === 'afro') {
    return (
      <Path
        d="M29 38 C30 23 39 16 50 16 C61 16 70 23 71 38 C65 29 58 26 50 26 C42 26 35 29 29 38 Z"
        fill={hairColor}
        stroke={outline}
        strokeWidth={1.4}
      />
    );
  }
  if (hairStyle === 'curly') {
    return (
      <G fill={hairColor} stroke={outline} strokeWidth={1.3}>
        <Circle cx={33} cy={27} r={7} />
        <Circle cx={41} cy={19} r={8} />
        <Circle cx={51} cy={16} r={8} />
        <Circle cx={61} cy={20} r={7} />
        <Circle cx={68} cy={28} r={6} />
        <Path
          d="M30 36 C32 24 40 18 50 18 C60 18 68 24 70 36 C64 29 58 27 50 27 C42 27 36 29 30 36 Z"
          stroke="none"
        />
      </G>
    );
  }
  if (hairStyle === 'buzz') {
    return (
      <Path
        d="M30 36 C30 22 39 15 50 15 C61 15 70 22 70 36 C65 29 58 25 50 25 C42 25 35 29 30 36 Z"
        fill={hairColor}
        stroke={outline}
        strokeWidth={1.3}
      />
    );
  }
  if (hairStyle === 'fade') {
    return (
      <G>
        <Path
          d="M30 37 C30 23 39 15 50 15 C61 15 70 23 70 37 C65 29 58 26 50 26 C42 26 35 29 30 37 Z"
          fill={hairColor}
          stroke={outline}
          strokeWidth={1.3}
        />
        <Rect x={28.5} y={36} width={3} height={10} rx={1.2} fill={hairColor} />
        <Rect x={68.5} y={36} width={3} height={10} rx={1.2} fill={hairColor} />
      </G>
    );
  }
  if (hairStyle === 'mohawk') {
    return (
      <Path
        d="M42 17 C45 10 55 10 58 17 L62 34 Q50 23 38 34 Z"
        fill={hairColor}
        stroke={outline}
        strokeWidth={1.3}
      />
    );
  }
  if (hairStyle === 'flatTop') {
    return (
      <Path
        d="M30 34 L28 17 Q50 8 72 17 L70 34 Q63 27 50 27 Q37 27 30 34 Z"
        fill={hairColor}
        stroke={outline}
        strokeWidth={1.4}
      />
    );
  }
  if (hairStyle === 'braids') {
    return (
      <G>
        <Path
          d="M29 42 C28 24 37 15 50 15 C64 15 73 24 72 42 C68 32 61 28 50 28 C40 28 32 32 29 42 Z"
          fill={hairColor}
          stroke={outline}
          strokeWidth={1.3}
        />
        <G stroke={hairColor} strokeWidth={3} strokeLinecap="round" fill="none">
          <Path d="M31 30 Q26 42 27 58" />
          <Path d="M35 22 Q29 34 31 48" />
          <Path d="M69 30 Q74 42 73 58" />
          <Path d="M65 22 Q71 34 69 48" />
        </G>
        <Circle cx={27} cy={59} r={1.8} fill="#F5C542" />
        <Circle cx={73} cy={59} r={1.8} fill="#F5C542" />
      </G>
    );
  }
  if (hairStyle === 'long') {
    return (
      <G>
        <Path d={HAIR_CAP} fill={hairColor} stroke={outline} strokeWidth={1.3} />
        <Path
          d="M29 39 C26 50 26 62 30 69 L35 67 C32 57 32 47 34 37 Z"
          fill={hairColor}
          stroke={outline}
          strokeWidth={1.1}
        />
        <Path
          d="M71 39 C74 50 74 62 70 69 L65 67 C68 57 68 47 66 37 Z"
          fill={hairColor}
          stroke={outline}
          strokeWidth={1.1}
        />
      </G>
    );
  }
  if (hairStyle === 'bun') {
    return <Path d={HAIR_CAP} fill={hairColor} stroke={outline} strokeWidth={1.3} />;
  }
  if (hairStyle === 'wavy') {
    return (
      <G>
        <Path
          d="M29 43 C27 24 37 14 50 14 C64 14 73 24 72 43 C69 34 64 31 60 33 C56 28 51 28 48 33 C43 28 38 30 35 35 C33 37 31 40 29 43 Z"
          fill={hairColor}
          stroke={outline}
          strokeWidth={1.4}
        />
        <Path
          d="M34 26 Q40 20 48 20"
          stroke="#FFFFFF"
          strokeOpacity={0.14}
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
        />
      </G>
    );
  }
  // short (and fallback)
  return (
    <G>
      <Path d={HAIR_CAP} fill={hairColor} stroke={outline} strokeWidth={1.4} />
      <Path
        d="M36 24 Q42 19 50 19"
        stroke="#FFFFFF"
        strokeOpacity={0.16}
        strokeWidth={2.2}
        fill="none"
        strokeLinecap="round"
      />
    </G>
  );
}

function FacialHairLayer({ plan }: { plan: PortraitPlan }) {
  const color = plan.hairColor;
  if (plan.facialHair === 'none') return null;
  if (plan.facialHair === 'stubble') {
    return (
      <Path
        d="M30 47 C31 60 40 67 50 67 C60 67 69 60 70 47 C66 58 59 63 50 63 C41 63 34 58 30 47 Z"
        fill={color}
        opacity={0.22}
      />
    );
  }
  if (plan.facialHair === 'mustache') {
    return (
      <Path
        d="M43 55 Q50 51.5 57 55 Q50 56.5 43 55 Z"
        fill={color}
        stroke={plan.outline}
        strokeWidth={0.5}
      />
    );
  }
  if (plan.facialHair === 'goatee') {
    return (
      <G fill={color}>
        <Path
          d="M43 55 Q50 51.5 57 55 Q50 56.5 43 55 Z"
          stroke={plan.outline}
          strokeWidth={0.5}
        />
        <Ellipse cx={50} cy={63.5} rx={5} ry={3.6} />
      </G>
    );
  }
  // full beard
  return (
    <G>
      <Path
        d="M29 44 C30 58 38 68 50 68 C62 68 70 58 71 44 C69 54 61 59 50 59 C39 59 31 54 29 44 Z"
        fill={color}
        stroke={plan.outline}
        strokeWidth={0.7}
      />
      <Path
        d="M43 55 Q50 51.5 57 55 Q50 56.5 43 55 Z"
        fill={color}
        stroke={plan.outline}
        strokeWidth={0.5}
      />
    </G>
  );
}

/** Picks a readable light ink that contrasts with a light or dark secondary color. */
function safeLightColor(secondary: string, fallback: string): string {
  const hex = secondary.replace('#', '');
  const clean = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex.padEnd(6, '0');
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return fallback;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 170 ? '#1B1720' : fallback;
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
});
