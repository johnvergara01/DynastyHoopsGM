import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** True when the device asks for reduced motion; the backdrop falls back to a still frame. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active) setReduced(!!value);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value: boolean) => {
      setReduced(!!value);
    });
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);
  return reduced;
}

// ---------------------------------------------------------------------------
// Accurate NBA half-court geometry (feet -> pixels, baseline at the bottom)
// Court width 50 ft, half-court length 47 ft, lane 16 ft wide x 19 ft deep,
// free-throw circle 6 ft radius, three-point arc 23.75 ft from the hoop with
// corner lines 3 ft from each sideline, backboard 6 ft wide at 4 ft, rim 18 in,
// restricted area 4 ft radius.
// ---------------------------------------------------------------------------

const COURT_WIDTH_FT = 50;
const HALF_COURT_FT = 47;

export interface CourtGeometry {
  courtTop: number;
  bandHeight: number;
  clipPath: string;
  lane: string;
  innerLane: string;
  ftSolid: string;
  ftDashed: string;
  threePoint: string;
  restricted: string;
  backboard: string;
  rim: { cx: number; cy: number; r: number };
  hashes: string;
  outline: string;
}

export function buildCourtGeometry(
  width: number,
  height: number,
  courtTop: number
): CourtGeometry {
  const s = width / COURT_WIDTH_FT;
  const px = (xFt: number) => xFt * s;
  const py = (yFt: number) => height - yFt * s;

  const laneLeft = 17;
  const laneRight = 33;
  const laneTop = 19;
  const hoopX = 25;
  const hoopY = 5.25;
  const threeR = 23.75;
  const dxCorner = 22;
  const cornerY = hoopY + Math.sqrt(threeR * threeR - dxCorner * dxCorner);
  const ftR = 6 * s;
  const threeRpx = threeR * s;
  const restrictedR = 4 * s;
  const ftCenterY = py(laneTop);

  const lane = `M ${px(laneLeft)} ${py(0)} H ${px(laneRight)} V ${py(laneTop)} H ${px(laneLeft)} Z`;
  const innerLane = `M ${px(19)} ${py(0)} V ${py(laneTop)} M ${px(31)} ${py(0)} V ${py(laneTop)}`;
  // Top half of the free-throw circle is solid; bottom half is dashed.
  const ftSolid = `M ${px(25) - ftR} ${ftCenterY} A ${ftR} ${ftR} 0 0 1 ${
    px(25) + ftR
  } ${ftCenterY}`;
  const ftDashed = `M ${px(25) - ftR} ${ftCenterY} A ${ftR} ${ftR} 0 0 0 ${
    px(25) + ftR
  } ${ftCenterY}`;
  const threePoint = `M ${px(3)} ${py(0)} L ${px(3)} ${py(cornerY)} A ${threeRpx} ${threeRpx} 0 0 1 ${px(
    47
  )} ${py(cornerY)} L ${px(47)} ${py(0)}`;
  const restricted = `M ${px(hoopX - 4)} ${py(hoopY)} A ${restrictedR} ${restrictedR} 0 0 1 ${px(
    hoopX + 4
  )} ${py(hoopY)}`;
  const backboard = `M ${px(22)} ${py(4)} L ${px(28)} ${py(4)}`;
  const rim = { cx: px(hoopX), cy: py(hoopY), r: 0.75 * s };

  const hashLines: string[] = [];
  for (const yFt of [7, 8, 11, 14]) {
    hashLines.push(`M ${px(laneLeft - 0.8)} ${py(yFt)} L ${px(laneLeft)} ${py(yFt)}`);
    hashLines.push(`M ${px(laneRight)} ${py(yFt)} L ${px(laneRight + 0.8)} ${py(yFt)}`);
  }
  const hashes = hashLines.join(' ');

  const outline = `M ${px(0)} ${py(0)} L ${px(0)} ${py(HALF_COURT_FT)} M ${px(
    COURT_WIDTH_FT
  )} ${py(0)} L ${px(COURT_WIDTH_FT)} ${py(HALF_COURT_FT)}`;

  const clipPath = `M 0 ${courtTop} H ${width} V ${height} H 0 Z`;

  return {
    courtTop,
    bandHeight: height - courtTop,
    clipPath,
    lane,
    innerLane,
    ftSolid,
    ftDashed,
    threePoint,
    restricted,
    backboard,
    rim,
    hashes,
    outline,
  };
}
