import React, { memo, useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { getPlayerPortrait, mixHex, type PlayerPortrait as PortraitPlan } from '../engine/portrait';
import type { Player, Team } from '../engine/types';

interface PlayerPortraitProps {
  player: Pick<Player, 'id' | 'firstName' | 'lastName' | 'age' | 'position' | 'jerseyNumber'>;
  team?: Team | null;
  size?: number;
}

const CARD_STROKE = '#14101A';
const OUTER_SW = 2.1;

/**
 * Bold sports-card 2D player portrait drawn with SVG. The look is stable for
 * each player and wears team colors on the jersey, headband, frame and backdrop.
 */
export const PlayerPortrait = memo(function PlayerPortrait({ player, team, size = 64 }: PlayerPortraitProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const bgGradId = `bg-${uid}`;
  const glowGradId = `glow-${uid}`;
  const headClipId = `head-${uid}`;

  const plan = getPlayerPortrait(player);
  const primary = team?.logo.primaryColor ?? '#475569';
  const secondary = team?.logo.secondaryColor ?? '#CBD5E1';
  const bgTop = mixHex(primary, '#111622', 0.35);
  const bgBot = mixHex(primary, '#06080D', 0.78);
  const rimColor = mixHex(secondary, '#FFFFFF', 0.25);
  const frameBorder = mixHex(secondary, '#FFFFFF', 0.15);
  const skinHighlight = mixHex(plan.skin, '#FFFFFF', 0.22);
  const hairHighlight = mixHex(plan.hairColor, '#FFFFFF', 0.22);
  const hairShadow = mixHex(plan.hairColor, '#000000', 0.3);
  const browColor = mixHex(plan.hairColor, '#000000', 0.22);
  const mouthColor = mixHex(plan.skinShadow, '#4E1F22', 0.65);
  const noseColor = mixHex(plan.skinShadow, CARD_STROKE, 0.35);
  const numInk = contrastInk(primary);
  const numShadow = mixHex(primary, '#000000', 0.55);

  // Subtle head shape variation derived from portrait plan (anchored around preview geometry).
  const halfW = 19 + (plan.headWidth - 19) * 0.65;
  const chinY = 67.5 + (plan.headHeight - 23) * 0.45;
  const headPath = buildHeadPath(halfW, chinY);
  const earOffset = halfW + 0.5;

  return (
    <View
      style={[
        styles.frame,
        {
          width: size,
          height: size,
          borderRadius: size * 0.22,
          borderColor: frameBorder,
          backgroundColor: bgTop,
        },
      ]}
      accessible
      accessibilityLabel={`Portrait of ${player.firstName} ${player.lastName}`}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id={bgGradId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={bgTop} />
            <Stop offset="100%" stopColor={bgBot} />
          </LinearGradient>
          <RadialGradient id={glowGradId} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={rimColor} stopOpacity={0.34} />
            <Stop offset="100%" stopColor={rimColor} stopOpacity={0} />
          </RadialGradient>
          <ClipPath id={headClipId}>
            <Path d={headPath} />
          </ClipPath>
        </Defs>

        {/* Backdrop with diagonal light streak and radial rim glow */}
        <Rect x={0} y={0} width={100} height={100} fill={`url(#${bgGradId})`} />
        <Path d="M-10 82 L68 -10 L108 -10 L18 106 Z" fill={secondary} opacity={0.1} />
        <Circle cx={50} cy={48} r={34} fill={`url(#${glowGradId})`} />

        {/* Back hair layers behind shoulders and head */}
        <HairBack plan={plan} hairHighlight={hairHighlight} />

        {/* Sleeveless basketball jersey with skin shoulders */}
        <G>
          <Path
            d="M12 100 C13 84 23 76.5 39 74 L61 74 C77 76.5 87 84 88 100 Z"
            fill={plan.skin}
            stroke={CARD_STROKE}
            strokeWidth={OUTER_SW}
          />
          <Path d="M14 100 C15 89 20 82 28 78.5 L30 100 Z" fill={plan.skinShadow} opacity={0.22} />
          <Path d="M86 100 C85 89 80 82 72 78.5 L70 100 Z" fill={plan.skinShadow} opacity={0.22} />

          <Path
            d="M26 100 L29.5 76.8 Q36 74.8 40.5 74.2 Q50 86.5 59.5 74.2 Q64 74.8 70.5 76.8 L74 100 Z"
            fill={primary}
            stroke={CARD_STROKE}
            strokeWidth={1.6}
          />
          {/* Armhole trim */}
          <Path d="M27.2 100 L30.6 76.8" stroke={secondary} strokeWidth={2.4} strokeLinecap="round" />
          <Path d="M72.8 100 L69.4 76.8" stroke={secondary} strokeWidth={2.4} strokeLinecap="round" />
          {/* V-neck collar trim */}
          <Path
            d="M39.5 74.5 Q50 87 60.5 74.5"
            stroke={secondary}
            strokeWidth={3}
            fill="none"
            strokeLinecap="round"
          />
          <Path
            d="M40.8 75 Q50 85.8 59.2 75"
            stroke={mixHex(primary, '#000000', 0.3)}
            strokeWidth={1}
            fill="none"
          />

          {/* High-contrast jersey number with subtle drop shadow */}
          <SvgText
            x={50}
            y={96.2}
            fontSize={13.5}
            fontWeight="900"
            fill={numShadow}
            textAnchor="middle"
            opacity={0.75}
          >
            {player.jerseyNumber}
          </SvgText>
          <SvgText
            x={50}
            y={95.5}
            fontSize={13.5}
            fontWeight="900"
            fill={numInk}
            textAnchor="middle"
          >
            {player.jerseyNumber}
          </SvgText>
        </G>

        {/* Neck + chin cast shadow */}
        <Path
          d="M41.5 60 L41.5 75.5 Q50 82 58.5 75.5 L58.5 60 Z"
          fill={plan.skin}
          stroke={CARD_STROKE}
          strokeWidth={1.6}
        />
        <Ellipse cx={50} cy={65.5} rx={9.5} ry={5.5} fill={plan.skinShadow} opacity={0.65} />

        {/* Ears */}
        <Ellipse
          cx={50 - earOffset}
          cy={45.5}
          rx={3.6}
          ry={5.8}
          fill={plan.skinShadow}
          stroke={CARD_STROKE}
          strokeWidth={OUTER_SW}
        />
        <Ellipse cx={50 - earOffset + 0.3} cy={45.5} rx={2.0} ry={3.5} fill={plan.skin} opacity={0.55} />
        <Ellipse
          cx={50 + earOffset}
          cy={45.5}
          rx={3.6}
          ry={5.8}
          fill={plan.skinShadow}
          stroke={CARD_STROKE}
          strokeWidth={OUTER_SW}
        />
        <Ellipse cx={50 + earOffset - 0.3} cy={45.5} rx={2.0} ry={3.5} fill={plan.skin} opacity={0.55} />

        {/* Head silhouette */}
        <Path d={headPath} fill={plan.skin} stroke={CARD_STROKE} strokeWidth={OUTER_SW} />

        {/* Clipped face shading + rim highlight */}
        <G clipPath={`url(#${headClipId})`}>
          <Path
            d="M61 16 L74 16 L74 70 L58 70 C64 57 65.5 40 61 16 Z"
            fill={plan.skinShadow}
            opacity={0.32}
          />
          <Path
            d="M27 24 C30 39 34 52 40 64 L27 64 Z"
            fill={skinHighlight}
            opacity={0.28}
          />
        </G>

        {/* Facial hair clipped cleanly to jawline */}
        <G clipPath={`url(#${headClipId})`}>
          <FacialHairLayer plan={plan} hairShadow={hairShadow} />
        </G>

        {/* Eyebrows */}
        <Path
          d={plan.eyeShape === 'narrow' ? 'M36.5 36.4 L46.2 35.0' : 'M36.5 36.2 L46.2 35.0'}
          stroke={browColor}
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        <Path
          d={plan.eyeShape === 'narrow' ? 'M53.8 35.0 L63.5 36.4' : 'M53.8 35.0 L63.5 36.2'}
          stroke={browColor}
          strokeWidth={2.5}
          strokeLinecap="round"
        />

        {/* Eyes */}
        <Eye cx={42} plan={plan} />
        <Eye cx={58} plan={plan} />

        {/* Nose */}
        {plan.noseShape === 'wide' && (
          <Path
            d="M46.5 50.8 Q50 53.6 53.5 50.8"
            stroke={noseColor}
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.noseShape === 'round' && (
          <Path
            d="M50 43.5 L48.2 50.8 Q50 52.6 52.5 51"
            stroke={noseColor}
            strokeWidth={1.4}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {plan.noseShape === 'pointed' && (
          <Path
            d="M50 43 L48 51.2 L52.2 51.2"
            stroke={noseColor}
            strokeWidth={1.4}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Mouth */}
        {plan.mouth === 'smile' && (
          <Path
            d="M43.8 56.8 Q50 61.8 56.2 56.8"
            stroke={mouthColor}
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.mouth === 'smirk' && (
          <Path
            d="M44 58 Q50.5 60.5 56.5 56"
            stroke={mouthColor}
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.mouth === 'neutral' && (
          <Path
            d="M44.5 57.5 Q50 58.8 55.5 57.2"
            stroke={mouthColor}
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
          />
        )}
        {plan.mouth === 'grin' && (
          <G>
            <Path
              d="M43.2 56.2 Q50 64.2 56.8 56.2 Q50 57.6 43.2 56.2 Z"
              fill="#FFFFFF"
              stroke={CARD_STROKE}
              strokeWidth={1.3}
            />
            <Path
              d="M43.8 56.6 Q50 58 56.2 56.6"
              stroke={mouthColor}
              strokeWidth={0.9}
              fill="none"
            />
          </G>
        )}

        {/* On-court accessories */}
        {plan.accessories.glasses && (
          <G>
            <Rect
              x={33.2}
              y={37.8}
              width={13.6}
              height={9.2}
              rx={2.6}
              fill="#FFFFFF"
              fillOpacity={0.16}
              stroke="#18202C"
              strokeWidth={2}
            />
            <Rect
              x={53.2}
              y={37.8}
              width={13.6}
              height={9.2}
              rx={2.6}
              fill="#FFFFFF"
              fillOpacity={0.16}
              stroke="#18202C"
              strokeWidth={2}
            />
            <Line x1={46.8} y1={41.8} x2={53.2} y2={41.8} stroke="#18202C" strokeWidth={1.9} />
            <Line x1={33.2} y1={41} x2={30.5} y2={40} stroke="#18202C" strokeWidth={1.4} />
            <Line x1={66.8} y1={41} x2={69.5} y2={40} stroke="#18202C" strokeWidth={1.4} />
          </G>
        )}

        {plan.accessories.headband && (
          <G clipPath={`url(#${headClipId})`}>
            <Path d="M25 24.5 Q50 19.5 75 24.5 L75 32 Q50 27 25 32 Z" fill={secondary} />
            <Path
              d="M25 27.6 Q50 22.6 75 27.6 L75 29.5 Q50 24.5 25 29.5 Z"
              fill={primary}
              opacity={0.9}
            />
            <Path d="M25 24.5 Q50 19.5 75 24.5" stroke={CARD_STROKE} strokeWidth={1.6} fill="none" />
            <Path d="M25 32 Q50 27 75 32" stroke={CARD_STROKE} strokeWidth={1.6} fill="none" />
          </G>
        )}

        {/* Front hair layer sits cleanly above the headband edge */}
        <HairFront plan={plan} hairHighlight={hairHighlight} />
      </Svg>
    </View>
  );
});

function buildHeadPath(halfW: number, chinY: number): string {
  const left = 50 - halfW;
  const right = 50 + halfW;
  const cheekL = 50 - halfW * 0.71;
  const cheekR = 50 + halfW * 0.71;
  const topCtrlL = 50 - halfW * 0.58;
  const topCtrlR = 50 + halfW * 0.58;
  return `M${left} 39 C${left} 23 ${topCtrlL} 16 50 16 C${topCtrlR} 16 ${right} 23 ${right} 39 C${right} 52 ${cheekR} ${chinY - 3.5} 50 ${chinY} C${cheekL} ${chinY - 3.5} ${left} 52 ${left} 39 Z`;
}

function Eye({ cx, plan }: { cx: number; plan: PortraitPlan }) {
  const narrow = plan.eyeShape === 'narrow';
  const topY = narrow ? 39.8 : 39.2;
  const botY = narrow ? 44.2 : 44.8;
  const irisR = narrow ? 1.95 : 2.25;
  const pupilR = narrow ? 0.95 : 1.1;
  return (
    <G>
      <Path
        d={`M${cx - 4.2} 42.2 Q${cx} ${topY} ${cx + 4.2} 42.2 Q${cx} ${botY} ${cx - 4.2} 42.2 Z`}
        fill="#FFFFFF"
      />
      <Circle cx={cx} cy={41.8} r={irisR} fill={plan.eyeColor} />
      <Circle cx={cx} cy={41.8} r={pupilR} fill="#0B090C" />
      <Circle cx={cx - 0.75} cy={41.0} r={0.65} fill="#FFFFFF" />
      <Path
        d={`M${cx - 4.6} 42.2 Q${cx} ${topY - 0.6} ${cx + 4.6} 42.2`}
        stroke={CARD_STROKE}
        strokeWidth={1.8}
        fill="none"
        strokeLinecap="round"
      />
    </G>
  );
}

function HairBack({ plan, hairHighlight }: { plan: PortraitPlan; hairHighlight: string }) {
  const { hairStyle, hairColor } = plan;
  if (hairStyle === 'afro') {
    return (
      <G>
        <Ellipse
          cx={50}
          cy={30}
          rx={29}
          ry={24}
          fill={CARD_STROKE}
          stroke={CARD_STROKE}
          strokeWidth={2.4}
        />
        <Ellipse cx={50} cy={30} rx={29} ry={24} fill={hairColor} />
        <Path
          d="M32 16 C40 9 58 8 67 16 C58 13 42 13 32 16 Z"
          fill={hairHighlight}
          opacity={0.35}
        />
      </G>
    );
  }
  if (hairStyle === 'bun') {
    return (
      <G>
        <Circle cx={50} cy={10.5} r={8} fill={hairColor} stroke={CARD_STROKE} strokeWidth={OUTER_SW} />
        <Path
          d="M45 7.5 Q50 4.5 55 7.5"
          stroke={hairHighlight}
          strokeWidth={1.6}
          fill="none"
          strokeLinecap="round"
          opacity={0.45}
        />
      </G>
    );
  }
  if (hairStyle === 'long') {
    const left = 'M28 32 C22 50 23.5 67 28.5 76 L37.5 76 C32.5 62 32.5 46 35 32 Z';
    const right = 'M72 32 C78 50 76.5 67 71.5 76 L62.5 76 C67.5 62 67.5 46 65 32 Z';
    return (
      <G>
        <Path d={left} fill={hairColor} stroke={CARD_STROKE} strokeWidth={OUTER_SW} strokeLinejoin="round" />
        <Path d={right} fill={hairColor} stroke={CARD_STROKE} strokeWidth={OUTER_SW} strokeLinejoin="round" />
      </G>
    );
  }
  return null;
}

const SHORT_HAIR_CAP =
  'M29.5 38 C28.5 21 37.5 14 50 14 C62.5 14 71.5 21 70.5 38 C67 28 60.5 24 50 24 C39.5 24 33 28 29.5 38 Z';

function HairFront({ plan, hairHighlight }: { plan: PortraitPlan; hairHighlight: string }) {
  const { hairStyle, hairColor } = plan;
  if (hairStyle === 'bald') {
    return (
      <Path
        d="M39 21 Q46 17.5 54 18"
        stroke="#FFFFFF"
        strokeOpacity={0.28}
        strokeWidth={2.2}
        fill="none"
        strokeLinecap="round"
      />
    );
  }
  if (hairStyle === 'afro') {
    const cap =
      'M29 34 C29.5 20.5 38.5 14.5 50 14.5 C61.5 14.5 70.5 20.5 71 34 C65 25.5 58 22.5 50 22.5 C42 22.5 35 25.5 29 34 Z';
    return (
      <G>
        <Path d={cap} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.2} strokeLinejoin="round" />
        <Path d={cap} fill={hairColor} />
      </G>
    );
  }
  if (hairStyle === 'curly') {
    const curls = (
      <>
        <Circle cx={33} cy={24} r={6.5} />
        <Circle cx={40.5} cy={17.5} r={7.5} />
        <Circle cx={50} cy={15} r={8.2} />
        <Circle cx={59.5} cy={17.5} r={7.5} />
        <Circle cx={67} cy={24} r={6.5} />
        <Path d="M30 33 C30 22 39 16 50 16 C61 16 70 22 70 33 L67 33 C64 25 58 22.5 50 22.5 C42 22.5 36 25 33 33 Z" />
      </>
    );
    return (
      <G>
        <G fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={4.2} strokeLinejoin="round">
          {curls}
        </G>
        <G fill={hairColor}>{curls}</G>
        <Path
          d="M40 16 C44 10.5 53 9.5 58 14 C52 13 45 14 40 16 Z"
          fill={hairHighlight}
          opacity={0.55}
        />
      </G>
    );
  }
  if (hairStyle === 'buzz') {
    const cap =
      'M30.5 34 C30 20.5 39 14.5 50 14.5 C61 14.5 70 20.5 69.5 34 C65 26 58 23 50 23 C42 23 35 26 30.5 34 Z';
    return (
      <G>
        <Path d={cap} fill={hairColor} opacity={0.92} />
        <Path
          d="M39 18.5 Q50 15 60 18.5"
          stroke={hairHighlight}
          strokeWidth={1.8}
          fill="none"
          strokeLinecap="round"
          opacity={0.3}
        />
      </G>
    );
  }
  if (hairStyle === 'fade') {
    const cap =
      'M30 34 C29.5 19.5 38.5 13.5 50 13.5 C61.5 13.5 70.5 19.5 70 34 C66 25 59 22 50 22 C41 22 34 25 30 34 Z';
    return (
      <G>
        <Path d={cap} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.6} strokeLinejoin="round" />
        <Path d={cap} fill={hairColor} />
        <Path d="M31 32 L32.2 42 L34 40 L33 31 Z" fill={hairColor} opacity={0.45} />
        <Path d="M69 32 L67.8 42 L66 40 L67 31 Z" fill={hairColor} opacity={0.45} />
        <Path
          d="M39 17.5 Q50 13.5 60 17"
          stroke={hairHighlight}
          strokeWidth={2.2}
          fill="none"
          strokeLinecap="round"
          opacity={0.4}
        />
      </G>
    );
  }
  if (hairStyle === 'mohawk') {
    const shape = 'M41.5 16 C45 9 55 9 58.5 16 L61.5 30 Q50 21.5 38.5 30 Z';
    return (
      <G>
        <Path d={shape} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.6} strokeLinejoin="round" />
        <Path d={shape} fill={hairColor} />
        <Path
          d="M46 13.5 Q50 11 54 13.5"
          stroke={hairHighlight}
          strokeWidth={1.8}
          fill="none"
          strokeLinecap="round"
          opacity={0.45}
        />
      </G>
    );
  }
  if (hairStyle === 'flatTop') {
    const shape = 'M30.5 32 L28.5 15 Q50 8.5 71.5 15 L69.5 32 Q62.5 24 50 24 Q37.5 24 30.5 32 Z';
    return (
      <G>
        <Path d={shape} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.6} strokeLinejoin="round" />
        <Path d={shape} fill={hairColor} />
        <Path
          d="M35 14 Q50 10.5 65 14"
          stroke={hairHighlight}
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          opacity={0.35}
        />
      </G>
    );
  }
  if (hairStyle === 'braids') {
    const cap =
      'M29.5 36 C28.5 21 37.5 14 50 14 C62.5 14 71.5 21 70.5 36 C67 27 60.5 24 50 24 C39.5 24 33 27 29.5 36 Z';
    const strands = (
      <>
        <Path d="M31 28 Q26 42 27.5 58" />
        <Path d="M34.5 22 Q29.5 34 31 48" />
        <Path d="M69 28 Q74 42 72.5 58" />
        <Path d="M65.5 22 Q70.5 34 69 48" />
      </>
    );
    return (
      <G>
        <G stroke={CARD_STROKE} strokeWidth={5.2} strokeLinecap="round" fill="none">
          {strands}
        </G>
        <G stroke={hairColor} strokeWidth={3} strokeLinecap="round" fill="none">
          {strands}
        </G>
        <Path d={cap} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.6} strokeLinejoin="round" />
        <Path d={cap} fill={hairColor} />
        <Path
          d="M39 18.5 Q50 14.5 60 18.5"
          stroke={hairHighlight}
          strokeWidth={1.8}
          fill="none"
          strokeLinecap="round"
          opacity={0.35}
        />
      </G>
    );
  }
  if (hairStyle === 'long') {
    const leftSide = 'M29.5 35 C26.5 48 27 60 30.5 67 L35 65 C32.5 55 32.5 45 34 34 Z';
    const rightSide = 'M70.5 35 C73.5 48 73 60 69.5 67 L65 65 C67.5 55 67.5 45 66 34 Z';
    return (
      <G>
        <Path d={SHORT_HAIR_CAP} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.8} strokeLinejoin="round" />
        <Path d={leftSide} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3} strokeLinejoin="round" />
        <Path d={rightSide} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3} strokeLinejoin="round" />
        <Path d={SHORT_HAIR_CAP} fill={hairColor} />
        <Path d={leftSide} fill={hairColor} />
        <Path d={rightSide} fill={hairColor} />
        <Path
          d="M38 19 Q49 14.5 59 18.5"
          stroke={hairHighlight}
          strokeWidth={2.2}
          fill="none"
          strokeLinecap="round"
          opacity={0.42}
        />
      </G>
    );
  }
  if (hairStyle === 'bun') {
    return (
      <G>
        <Path d={SHORT_HAIR_CAP} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.8} strokeLinejoin="round" />
        <Path d={SHORT_HAIR_CAP} fill={hairColor} />
        <Path
          d="M38 19 Q49 14.5 59 18.5"
          stroke={hairHighlight}
          strokeWidth={2.2}
          fill="none"
          strokeLinecap="round"
          opacity={0.42}
        />
      </G>
    );
  }
  if (hairStyle === 'wavy') {
    const cap =
      'M29.5 38 C28.5 20.5 37.5 13 50 13 C62.5 13 71.5 20.5 70.5 38 C67.5 29.5 63.5 26 59 28.5 C55.5 23.5 51 23.5 48 28.5 C43.5 23.5 38.5 25.5 35 30.5 C32.8 32.5 31 35 29.5 38 Z';
    return (
      <G>
        <Path d={cap} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={3.8} strokeLinejoin="round" />
        <Path d={cap} fill={hairColor} />
        <Path
          d="M37 20 Q46 14.5 56 17"
          stroke={hairHighlight}
          strokeWidth={2.2}
          fill="none"
          strokeLinecap="round"
          opacity={0.45}
        />
      </G>
    );
  }
  // short (and fallback)
  return (
    <G>
      <Path d={SHORT_HAIR_CAP} fill={CARD_STROKE} stroke={CARD_STROKE} strokeWidth={4} strokeLinejoin="round" />
      <Path d={SHORT_HAIR_CAP} fill={hairColor} />
      <Path
        d="M38 19 Q49 14.5 59 18.5"
        stroke={hairHighlight}
        strokeWidth={2.4}
        fill="none"
        strokeLinecap="round"
        opacity={0.45}
      />
    </G>
  );
}

function FacialHairLayer({ plan, hairShadow }: { plan: PortraitPlan; hairShadow: string }) {
  const color = plan.hairColor;
  if (plan.facialHair === 'none') return null;
  if (plan.facialHair === 'stubble') {
    return (
      <Path
        d="M28 47 C30 61 40 70 50 70 C60 70 70 61 72 47 C66 57 60 60 50 60 C40 60 34 57 28 47 Z"
        fill={color}
        opacity={0.22}
      />
    );
  }
  if (plan.facialHair === 'mustache') {
    return (
      <Path
        d="M43 54.5 Q50 51.8 57 54.5 Q53 56.5 50 55.8 Q47 56.5 43 54.5 Z"
        fill={color}
      />
    );
  }
  if (plan.facialHair === 'goatee') {
    return (
      <G fill={color}>
        <Path d="M43 54.5 Q50 51.8 57 54.5 Q53 56.5 50 55.8 Q47 56.5 43 54.5 Z" />
        <Path d="M44.5 60.5 Q50 59 55.5 60.5 Q55 67 50 68 Q45 67 44.5 60.5 Z" />
      </G>
    );
  }
  // full beard
  return (
    <G>
      <Path
        d="M28 43 C30 58 39 70 50 70 C61 70 70 58 72 43 L67.5 43 C65 54 60 58 50 58 C40 58 35 54 32.5 43 Z"
        fill={color}
      />
      <Path
        d="M43 54.5 Q50 51.8 57 54.5 Q53 56.5 50 55.8 Q47 56.5 43 54.5 Z"
        fill={color}
      />
      <Path d="M46 62 Q50 60 54 62 Q50 65 46 62 Z" fill={hairShadow} opacity={0.6} />
    </G>
  );
}

/** Picks a high-contrast ink color (#16131D or #FFFFFF) for a given #RRGGBB background. */
function contrastInk(bg: string): string {
  const hex = bg.replace('#', '');
  const clean = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex.padEnd(6, '0');
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return '#FFFFFF';
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 165 ? '#16131D' : '#FFFFFF';
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    borderWidth: 2,
  },
});
