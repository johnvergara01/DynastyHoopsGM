import React, { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { encodeQrMatrix } from '../utils/qrCode';

interface QrCodeProps {
  value: string;
  size?: number;
  accessibilityLabel?: string;
}

/** Scannable QR code drawn with SVG (white quiet zone always included). */
export function QrCode({ value, size = 220, accessibilityLabel = 'QR code' }: QrCodeProps) {
  const matrix = useMemo(() => {
    try {
      return encodeQrMatrix(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!matrix) return null;
  const quiet = 4;
  const total = matrix.size + quiet * 2;
  const parts: string[] = [];
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (matrix.modules[y][x]) parts.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
    }
  }
  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Rect x={0} y={0} width={total} height={total} fill="#FFFFFF" />
      <Path d={parts.join('')} fill="#000000" />
    </Svg>
  );
}
