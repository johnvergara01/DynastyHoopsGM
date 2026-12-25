import React from 'react';
import { Circle, Ellipse, G, Line, Path, Polygon, Rect } from 'react-native-svg';

export interface EmblemPalette {
  /** Team primary color (badge background fill). */
  primary: string;
  /** Team secondary color (badge border / accent). */
  secondary: string;
  /** High-contrast foreground color for the main emblem silhouette. */
  fg: string;
  /** Subtle supporting accent color that pops against `primary`. */
  accent: string;
  /** Dark outline/cutout color (usually dark ink or primary). */
  dark: string;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0.5;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Derive a high-contrast emblem palette from a team's primary/secondary pair.
 * Dark secondaries (e.g., black on red for CHI/HOU/POR, navy on teal for CHA)
 * switch the foreground fill to crisp white so every icon stays readable at 18px.
 */
export function buildEmblemPalette(primary: string, secondary: string): EmblemPalette {
  const lumP = hexLuminance(primary);
  const lumS = hexLuminance(secondary);
  const contrast = (Math.max(lumP, lumS) + 0.05) / (Math.min(lumP, lumS) + 0.05);

  const fg = contrast >= 2.2 && lumS >= 0.14 ? secondary : '#FFFFFF';
  const accent = fg === secondary ? '#FFFFFF' : secondary;
  const dark = lumP < 0.08 ? '#0B0F16' : primary;

  return { primary, secondary, fg, accent, dark };
}

type EmblemRenderer = (p: EmblemPalette) => React.ReactNode;

/**
 * Bespoke SVG emblems keyed by each franchise's unique monogram from
 * `src/engine/generateLeague.ts` (team-01 .. team-30).
 * Coordinates live in the shared 100x100 viewBox and sit inside each shape's
 * visual safe zone.
 */
export const TEAM_EMBLEMS: Record<string, EmblemRenderer> = {
  // 01. Dallas Wranglers (shield) — cowboy hat & western star
  DW: (p) => (
    <G>
      <Path
        d="M33 49 L38 28 Q44 23 50 28 Q56 23 62 28 L67 49 Z"
        fill={p.fg}
        stroke={p.accent}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M19 48 Q26 54 50 54 Q74 54 81 48 Q77 61 50 61 Q23 61 19 48 Z"
        fill={p.fg}
        stroke={p.accent}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Rect x={34} y={44} width={32} height={4.5} rx={2} fill={p.accent} />
      <Polygon
        points="50,65 53,72 60,72 54.5,76.5 56.5,83.5 50,79 43.5,83.5 45.5,76.5 40,72 47,72"
        fill={p.accent}
      />
    </G>
  ),

  // 02. Chicago Wind (banner) — sweeping wind-gust ribbons
  CW: (p) => (
    <G fill="none" strokeLinecap="round">
      <Path
        d="M21 31 H61 C69 31 69 20 60 20 C54 20 51 24 53 28"
        stroke={p.fg}
        strokeWidth={7}
      />
      <Path
        d="M18 45 H74 C82 45 82 34 73 34"
        stroke={p.accent}
        strokeWidth={5.5}
      />
      <Path
        d="M23 58 H64 C72 58 72 69 62 69 C56 69 54 65 56 61"
        stroke={p.fg}
        strokeWidth={7}
      />
      <Circle cx={30} cy={45} r={2.5} fill={p.primary} />
    </G>
  ),

  // 03. Denver Summit (triangle) — twin snow-capped peaks
  DS: (p) => (
    <G>
      <Polygon points="23,82 44,44 62,82" fill={p.fg} />
      <Polygon points="44,82 62,53 77,82" fill={p.accent} opacity={0.92} />
      <Path
        d="M44 44 L36.5 58 L41 55 L44.5 60 L48 54 L51.5 58 Z"
        fill="#FFFFFF"
      />
      <Path
        d="M62 53 L56.5 63 L60 61 L62.5 64 L65.5 61 L68 63 Z"
        fill="#FFFFFF"
        opacity={0.92}
      />
      <Line x1={22} y1={82} x2={78} y2={82} stroke={p.fg} strokeWidth={3.5} strokeLinecap="round" />
    </G>
  ),

  // 04. Boston Forge (hexagon) — blacksmith anvil & spark
  BF: (p) => (
    <G>
      <Path
        d="M20 43 H33 V39 H66 V43 Q74 44 80 49 L69 51 Q60 53 60 60 L66 69 H33 L39 60 Q39 54 31 51 L20 48 Z"
        fill={p.fg}
        stroke={p.accent}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <Rect x={29} y={69} width={41} height={6} rx={2} fill={p.accent} />
      <Polygon
        points="50,17 53,26 62,28 53,30 50,39 47,30 38,28 47,26"
        fill="#FFFFFF"
      />
      <Circle cx={63} cy={22} r={2.4} fill={p.fg} />
    </G>
  ),

  // 05. San Francisco Seals (circle) — seal silhouette balancing basketball
  SFS: (p) => (
    <G>
      <Circle cx={62} cy={28} r={9.5} fill={p.fg} stroke={p.dark} strokeWidth={1.6} />
      <Path d="M53 28 H71 M62 19 V37" stroke={p.dark} strokeWidth={1.4} />
      <Path
        d="M26 71 C28 56 38 48 47 41 L55 37 Q58 38 56 42 L51 48 C52 58 60 63 72 64 C66 72 50 76 30 74 Z"
        fill={p.accent}
      />
      <Path
        d="M23 73 Q37 68 50 73 Q63 78 77 72"
        fill="none"
        stroke={p.fg}
        strokeWidth={4.5}
        strokeLinecap="round"
      />
      <Circle cx={51} cy={41.5} r={1.8} fill={p.dark} />
    </G>
  ),

  // 06. Houston Roughnecks (octagon) — oil derrick tower
  HR: (p) => (
    <G>
      <Polygon
        points="44,24 56,24 69,76 31,76"
        fill="none"
        stroke={p.fg}
        strokeWidth={5.5}
        strokeLinejoin="round"
      />
      <Line x1={38} y1={52} x2={62} y2={52} stroke={p.fg} strokeWidth={4} />
      <Line x1={35} y1={64} x2={65} y2={64} stroke={p.fg} strokeWidth={4} />
      <Line x1={42} y1={39} x2={58} y2={39} stroke={p.fg} strokeWidth={3.5} />
      <Line x1={38} y1={52} x2={65} y2={64} stroke={p.accent} strokeWidth={3} />
      <Line x1={62} y1={52} x2={35} y2={64} stroke={p.accent} strokeWidth={3} />
      <Line x1={25} y1={76} x2={75} y2={76} stroke={p.fg} strokeWidth={5} strokeLinecap="round" />
      <Rect x={42} y={19} width={16} height={5} rx={2} fill={p.fg} />
      <Circle cx={50} cy={15} r={3.5} fill="#FFFFFF" />
    </G>
  ),

  // 07. Toronto Towers (circle) — CN-inspired spire tower
  TT: (p) => (
    <G>
      <Path d="M47 28 L50 11 L53 28 Z" fill="#FFFFFF" />
      <Path d="M46 42 L43 82 H57 L54 42 Z" fill={p.accent} />
      <Ellipse cx={50} cy={36} rx={17} ry={6.5} fill={p.fg} stroke="#FFFFFF" strokeWidth={1.6} />
      <Ellipse cx={50} cy={31} rx={11} ry={4} fill="#FFFFFF" />
      <Rect x={39} y={35} width={22} height={2.5} rx={1} fill={p.primary} />
      <Path d="M27 80 Q50 74 73 80" fill="none" stroke="#FFFFFF" strokeWidth={3.5} strokeLinecap="round" />
    </G>
  ),

  // 08. Phoenix Firebirds (diamond) — rising phoenix silhouette
  PF: (p) => (
    <G>
      <Path
        d="M50 22 C46 28 45 34 47 40 L25 32 C28 44 36 53 45 57 C41 64 40 72 44 79 L50 71 L56 79 C60 72 59 64 55 57 C64 53 72 44 75 32 L53 40 C55 34 54 28 50 22 Z"
        fill={p.fg}
        stroke={p.accent}
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
      <Path
        d="M50 32 L54 48 L50 61 L46 48 Z"
        fill={p.accent}
      />
      <Circle cx={50} cy={39} r={2.2} fill={p.primary} />
    </G>
  ),

  // 09. Los Angeles Stars (star) — bold basketball star emblem
  LAS: (p) => (
    <G>
      <Circle cx={50} cy={53} r={16.5} fill={p.fg} stroke={p.dark} strokeWidth={2.5} />
      <Path
        d="M34 53 H66 M50 36.5 V69.5 M39 42 Q50 51 61 42 M39 64 Q50 55 61 64"
        fill="none"
        stroke={p.dark}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Circle cx={50} cy={53} r={16.5} fill="none" stroke="#FFFFFF" strokeWidth={1.2} opacity={0.45} />
    </G>
  ),

  // 10. Memphis Blues (circle) — beamed eighth music note
  MB: (p) => (
    <G>
      <Path d="M40 31 L69 24 V35 L40 42 Z" fill={p.fg} />
      <Rect x={36} y={32} width={6} height={34} rx={2} fill={p.accent} />
      <Rect x={63} y={26} width={6} height={33} rx={2} fill={p.accent} />
      <Ellipse cx={31.5} cy={67} rx={10.5} ry={7.8} transform="rotate(-18 31.5 67)" fill={p.fg} />
      <Ellipse cx={58.5} cy={60} rx={10.5} ry={7.8} transform="rotate(-18 58.5 60)" fill={p.fg} />
      <Path d="M22 46 Q29 43 34 48" fill="none" stroke={p.accent} strokeWidth={2.5} strokeLinecap="round" opacity={0.75} />
    </G>
  ),

  // 11. Philadelphia Liberty (shield) — cracked Liberty Bell
  PL: (p) => (
    <G>
      <Rect x={34} y={21} width={32} height={7} rx={3} fill={p.fg} />
      <Path
        d="M39 28 H61 C63 40 69 53 75 63 H25 C31 53 37 40 39 28 Z"
        fill={p.accent}
        stroke={p.fg}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M52 29 L48 40 L53 46 L46 61"
        fill="none"
        stroke={p.dark}
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={50} cy={69} r={5.5} fill={p.fg} />
    </G>
  ),

  // 12. Minneapolis Frost (diamond) — crisp 6-point snowflake
  MF: (p) => (
    <G strokeLinecap="round">
      <G stroke={p.fg} strokeWidth={4.5}>
        <Line x1={50} y1={24} x2={50} y2={76} />
        <Line x1={27.5} y1={37} x2={72.5} y2={63} />
        <Line x1={72.5} y1={37} x2={27.5} y2={63} />
      </G>
      <G stroke="#FFFFFF" strokeWidth={2.6} fill="none">
        <Path d="M44 31 L50 37 L56 31" />
        <Path d="M44 69 L50 63 L56 69" />
        <Path d="M32 45 L38 43 L37 36" />
        <Path d="M68 55 L62 57 L63 64" />
        <Path d="M68 45 L62 43 L63 36" />
        <Path d="M32 55 L38 57 L37 64" />
      </G>
      <Circle cx={50} cy={50} r={6} fill="#FFFFFF" stroke={p.fg} strokeWidth={2} />
    </G>
  ),

  // 13. Miami Tides (shield) — curling ocean wave
  MT: (p) => (
    <G>
      <Path
        d="M19 61 C26 39 43 24 62 28 C70 30 74 37 70 43 C66 49 58 47 58 40 C58 37 54 35 50 38 C42 44 43 57 54 60 L78 58 L75 70 H23 Z"
        fill={p.fg}
        stroke="#FFFFFF"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M27 68 Q41 62 55 68 Q67 73 76 66"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={3.5}
        strokeLinecap="round"
      />
      <Circle cx={71} cy={30} r={3} fill="#FFFFFF" />
      <Circle cx={78} cy={37} r={2.2} fill={p.fg} />
    </G>
  ),

  // 14. Milwaukee Brewmasters (circle) — classic brew barrel with hoops
  MBR: (p) => (
    <G>
      <Path
        d="M35 24 H65 C75 40 75 60 65 76 H35 C25 60 25 40 35 24 Z"
        fill={p.fg}
        stroke={p.dark}
        strokeWidth={2}
      />
      <Line x1={43} y1={25} x2={41} y2={75} stroke={p.dark} strokeWidth={1.8} opacity={0.45} />
      <Line x1={57} y1={25} x2={59} y2={75} stroke={p.dark} strokeWidth={1.8} opacity={0.45} />
      <Rect x={28} y={35} width={44} height={5.5} rx={2} fill={p.dark} />
      <Rect x={28} y={59.5} width={44} height={5.5} rx={2} fill={p.dark} />
      <Circle cx={50} cy={50} r={5} fill={p.dark} />
      <Circle cx={50} cy={50} r={2.2} fill={p.fg} />
    </G>
  ),

  // 15. New Orleans Crescent (circle) — crescent moon cradling a star
  NOC: (p) => (
    <G>
      <Path
        d="M64 25 A27 27 0 1 0 64 75 A21 21 0 1 1 64 25 Z"
        fill={p.accent}
      />
      <Polygon
        points="61,38 64.2,46.5 73.2,47 66.2,52.6 68.6,61.4 61,56.5 53.4,61.4 55.8,52.6 48.8,47 57.8,46.5"
        fill={p.fg}
      />
    </G>
  ),

  // 16. Charlotte Speed (circle) — dual forward speed chevrons
  CS: (p) => (
    <G>
      <Polygon points="24,28 42,28 57,50 42,72 24,72 39,50" fill={p.fg} opacity={0.85} />
      <Polygon points="44,28 62,28 77,50 62,72 44,72 59,50" fill={p.accent} />
      <Line x1={21} y1={42} x2={34} y2={42} stroke={p.fg} strokeWidth={3} strokeLinecap="round" />
      <Line x1={19} y1={58} x2={32} y2={58} stroke={p.fg} strokeWidth={3} strokeLinecap="round" />
    </G>
  ),

  // 17. Cleveland Rockers (star) — bold rock lightning bolt
  CR: (p) => (
    <G>
      <Polygon
        points="54,28 38,54 49,54 44,76 64,47 52,47"
        fill={p.fg}
        stroke={p.accent}
        strokeWidth={2}
        strokeLinejoin="round"
      />
    </G>
  ),

  // 18. Oklahoma City Bison (octagon) — bold geometric bison head
  OCB: (p) => (
    <G>
      <Path
        d="M32 34 C22 33 19 23 26 19 C26 26 30 28 36 28 Z"
        fill={p.accent}
      />
      <Path
        d="M68 34 C78 33 81 23 74 19 C74 26 70 28 64 28 Z"
        fill={p.accent}
      />
      <Path
        d="M30 29 H70 L77 45 L68 62 L58 76 H42 L32 62 L23 45 Z"
        fill={p.fg}
        stroke={p.dark}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Polygon points="37,43 45,46 39,49" fill={p.dark} />
      <Polygon points="63,43 55,46 61,49" fill={p.dark} />
      <Path d="M42 63 H58 L54 71 H46 Z" fill={p.dark} />
      <Circle cx={46} cy={66} r={1.8} fill={p.fg} />
      <Circle cx={54} cy={66} r={1.8} fill={p.fg} />
    </G>
  ),

  // 19. Detroit Foundry (hexagon) — industrial gear cog
  DF: (p) => (
    <G>
      <G fill={p.fg}>
        <Rect x={44} y={20} width={12} height={14} rx={2} />
        <Rect x={44} y={66} width={12} height={14} rx={2} />
        <Rect x={20} y={44} width={14} height={12} rx={2} />
        <Rect x={66} y={44} width={14} height={12} rx={2} />
        <Rect x={44} y={20} width={12} height={14} rx={2} transform="rotate(45 50 50)" />
        <Rect x={44} y={66} width={12} height={14} rx={2} transform="rotate(45 50 50)" />
        <Rect x={20} y={44} width={14} height={12} rx={2} transform="rotate(45 50 50)" />
        <Rect x={66} y={44} width={14} height={12} rx={2} transform="rotate(45 50 50)" />
      </G>
      <Circle cx={50} cy={50} r={22} fill={p.fg} />
      <Circle cx={50} cy={50} r={11.5} fill={p.accent} />
      <Circle cx={50} cy={50} r={6} fill={p.primary} />
    </G>
  ),

  // 20. Inglewood Aviators (circle) — classic pilot wings & star
  IA: (p) => (
    <G>
      <Path
        d="M17 39 H42 L44 46 H22 Z M22 49 H42 L43 55 H28 Z M29 58 H43 L44 63 H34 Z"
        fill={p.fg}
      />
      <Path
        d="M83 39 H58 L56 46 H78 Z M78 49 H58 L57 55 H72 Z M71 58 H57 L56 63 H66 Z"
        fill={p.fg}
      />
      <Circle cx={50} cy={50} r={11} fill={p.accent} stroke="#FFFFFF" strokeWidth={2} />
      <Polygon
        points="50,42 52.4,47.6 58.4,48.1 53.8,52 55.2,57.8 50,54.6 44.8,57.8 46.2,52 41.6,48.1 47.6,47.6"
        fill="#FFFFFF"
      />
    </G>
  ),

  // 21. Portland Pioneers (diamond) — 4-point compass rose
  PP: (p) => (
    <G>
      <Polygon points="50,24 57,43 76,50 57,57 50,76 43,57 24,50 43,43" fill={p.fg} />
      <Polygon points="50,24 57,43 50,50" fill={p.accent} opacity={0.35} />
      <Polygon points="50,76 43,57 50,50" fill={p.accent} opacity={0.35} />
      <Polygon points="34,34 47,44 44,47" fill={p.fg} opacity={0.8} />
      <Polygon points="66,34 56,47 53,44" fill={p.fg} opacity={0.8} />
      <Polygon points="66,66 53,56 56,53" fill={p.fg} opacity={0.8} />
      <Polygon points="34,66 44,53 47,56" fill={p.fg} opacity={0.8} />
      <Circle cx={50} cy={50} r={5.5} fill={p.primary} stroke={p.fg} strokeWidth={2.5} />
    </G>
  ),

  // 22. Brooklyn Bridges (circle) — twin suspension bridge towers & cables
  BB: (p) => (
    <G>
      <Rect x={19} y={63} width={62} height={6} rx={2} fill={p.fg} />
      <Path
        d="M19 49 Q27 49 34 31 M34 31 Q50 58 66 31 M66 31 Q73 49 81 49"
        fill="none"
        stroke={p.fg}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <Line x1={42} y1={48} x2={42} y2={63} stroke={p.fg} strokeWidth={1.8} />
      <Line x1={50} y1={52} x2={50} y2={63} stroke={p.fg} strokeWidth={1.8} />
      <Line x1={58} y1={48} x2={58} y2={63} stroke={p.fg} strokeWidth={1.8} />
      <Path d="M31 28 H37 V72 H31 Z M32.5 34 H35.5 V46 H32.5 Z" fill={p.fg} fillRule="evenodd" />
      <Path d="M63 28 H69 V72 H63 Z M64.5 34 H67.5 V46 H64.5 Z" fill={p.fg} fillRule="evenodd" />
    </G>
  ),

  // 23. Sacramento Gold (shield) — faceted gold bar & sparkle
  SG: (p) => {
    const gold = '#F5C542';
    const lightGold = '#FFE68A';
    const shadeGold = '#C4911C';
    return (
      <G>
        <Polygon points="28,39 72,39 80,67 20,67" fill={shadeGold} stroke={gold} strokeWidth={2} strokeLinejoin="round" />
        <Polygon points="33,39 67,39 71,59 29,59" fill={gold} />
        <Polygon points="33,39 50,39 43,59 29,59" fill={lightGold} opacity={0.55} />
        <Polygon
          points="50,18 52.5,24.5 59,27 52.5,29.5 50,36 47.5,29.5 41,27 47.5,24.5"
          fill="#FFFFFF"
        />
      </G>
    );
  },

  // 24. Orlando Orbit (circle) — ringed planet & satellite moon
  OO: (p) => (
    <G>
      <Path
        d="M17 59 C23 47 45 38 75 40"
        fill="none"
        stroke={p.fg}
        strokeWidth={4}
        opacity={0.45}
      />
      <Circle cx={50} cy={50} r={17.5} fill={p.fg} />
      <Path
        d="M36 42 Q49 36 62 42"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={2.5}
        opacity={0.55}
        strokeLinecap="round"
      />
      <Path
        d="M17 59 C24 68 58 63 83 41 C84 39 82 37 78 39"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={4.5}
        strokeLinecap="round"
      />
      <Circle cx={75} cy={31} r={4.5} fill="#FFFFFF" />
    </G>
  ),

  // 25. Washington Capitol (banner) — Capitol dome & columns
  WC: (p) => (
    <G>
      <Rect x={48} y={14} width={4} height={7} rx={1} fill={p.accent} />
      <Path d="M44 25 Q50 18 56 25 Z" fill={p.accent} />
      <Rect x={45} y={25} width={10} height={6} fill={p.accent} />
      <Path d="M29 49 C29 34 39 30 50 30 C61 30 71 34 71 49 Z" fill={p.accent} />
      <Rect x={24} y={49} width={52} height={5} rx={1} fill={p.fg} />
      <Rect x={22} y={54} width={56} height={10} rx={1} fill={p.accent} />
      <G fill={p.primary}>
        <Rect x={29} y={56} width={3.5} height={6} rx={1} />
        <Rect x={38} y={56} width={3.5} height={6} rx={1} />
        <Rect x={48.25} y={56} width={3.5} height={6} rx={1} />
        <Rect x={58.5} y={56} width={3.5} height={6} rx={1} />
        <Rect x={67.5} y={56} width={3.5} height={6} rx={1} />
      </G>
    </G>
  ),

  // 26. New York Empire (shield) — Art Deco skyscraper spire
  NYE: (p) => (
    <G>
      <Rect x={48.2} y={16} width={3.6} height={13} rx={1.5} fill={p.fg} />
      <Rect x={44} y={28} width={12} height={9} rx={1} fill={p.accent} />
      <Rect x={39} y={37} width={22} height={14} rx={1} fill={p.fg} />
      <Rect x={33} y={51} width={34} height={27} rx={1.5} fill={p.accent} />
      <G fill={p.primary}>
        <Rect x={39} y={56} width={4} height={18} rx={1} />
        <Rect x={48} y={56} width={4} height={18} rx={1} />
        <Rect x={57} y={56} width={4} height={18} rx={1} />
      </G>
    </G>
  ),

  // 27. San Antonio Missions (banner) — Spanish mission bell gable
  SAM: (p) => (
    <G>
      <Path
        d="M27 65 V38 C27 32 34 31 39 27 C44 23 45 17 50 17 C55 17 56 23 61 27 C66 31 73 32 73 38 V65 Z"
        fill={p.fg}
        stroke="#FFFFFF"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <Path d="M44 37 V32 C44 28 56 28 56 32 V37 Z" fill={p.primary} />
      <Circle cx={50} cy={35} r={2.2} fill={p.fg} />
      <Path d="M42 65 V52 C42 46 58 46 58 52 V65 Z" fill={p.primary} />
      <Rect x={48.5} y={19} width={3} height={7} fill={p.primary} />
      <Rect x={46} y={21} width={8} height={2.8} fill={p.primary} />
    </G>
  ),

  // 28. Indianapolis Racers (diamond) — checkered racing flag
  IR: (p) => (
    <G>
      <Line x1={31} y1={28} x2={31} y2={76} stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round" />
      <G transform="rotate(-10 50 45)">
        <Rect x={33} y={32} width={36} height={26} rx={2} fill="#FFFFFF" stroke={p.dark} strokeWidth={1.5} />
        <G fill={p.dark}>
          <Rect x={33} y={32} width={9} height={8.6} />
          <Rect x={51} y={32} width={9} height={8.6} />
          <Rect x={42} y={40.6} width={9} height={8.8} />
          <Rect x={60} y={40.6} width={9} height={8.8} />
          <Rect x={33} y={49.4} width={9} height={8.6} />
          <Rect x={51} y={49.4} width={9} height={8.6} />
        </G>
      </G>
      <Rect x={38} y={64} width={28} height={4.5} rx={2} fill={p.fg} />
    </G>
  ),

  // 29. Atlanta Phoenix (star) — swooping fire-wing emblem
  AP: (p) => (
    <G>
      <Path
        d="M50 35 L33 48 C37 51 42 52 46 50 L36 60 C41 62 46 61 50 58 C54 61 59 62 64 60 L54 50 C58 52 63 51 67 48 Z"
        fill={p.fg}
        stroke="#FFFFFF"
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
      <Polygon points="50,30 54,44 50,51 46,44" fill="#FFFFFF" />
      <Polygon points="50,58 54,71 50,67 46,71" fill={p.fg} />
    </G>
  ),

  // 30. Salt Lake City Alpine (triangle) — jagged alpine peak & pine tree
  SLA: (p) => (
    <G>
      <Polygon points="25,80 50,38 75,80" fill={p.accent} opacity={0.95} />
      <Path
        d="M50 38 L42 52 L47 49 L50 54 L53 49 L58 52 Z"
        fill={p.fg}
      />
      <Polygon points="50,53 41,66 45,66 38,76 62,76 55,66 59,66" fill={p.primary} />
      <Rect x={48} y={76} width={4} height={5} fill={p.primary} />
      <Line x1={23} y1={80} x2={77} y2={80} stroke={p.fg} strokeWidth={3.5} strokeLinecap="round" />
    </G>
  ),
};
