/**
 * Small dependency-free QR Code encoder (byte mode, error correction level L,
 * versions 1-10, mask 0). Used for league invite codes. Based on ISO/IEC 18004.
 */

export interface QrCodeMatrix {
  version: number;
  size: number;
  /** modules[row][col]; true = dark */
  modules: boolean[][];
}

interface VersionSpec {
  /** Error correction codewords per block. */
  ecPerBlock: number;
  /** [block count, data codewords per block] groups. */
  groups: [number, number][];
}

// Error correction level L block layout for versions 1-10.
const VERSION_SPECS: Record<number, VersionSpec> = {
  1: { ecPerBlock: 7, groups: [[1, 19]] },
  2: { ecPerBlock: 10, groups: [[1, 34]] },
  3: { ecPerBlock: 15, groups: [[1, 55]] },
  4: { ecPerBlock: 20, groups: [[1, 80]] },
  5: { ecPerBlock: 26, groups: [[1, 108]] },
  6: { ecPerBlock: 18, groups: [[2, 68]] },
  7: { ecPerBlock: 20, groups: [[2, 78]] },
  8: { ecPerBlock: 24, groups: [[2, 97]] },
  9: { ecPerBlock: 30, groups: [[2, 116]] },
  10: { ecPerBlock: 18, groups: [[2, 68], [2, 69]] },
};

const ALIGNMENT_COORDS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return out;
}

// GF(256) with primitive polynomial 0x11D.
function gfMul(a: number, b: number): number {
  let x = a;
  let y = b;
  let result = 0;
  while (y !== 0) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>= 1;
  }
  return result & 0xff;
}

function rsDivisor(degree: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < degree - 1; i++) result.push(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result = data.slice();
  for (let i = 0; i < divisor.length; i++) result.push(0);
  for (let i = 0; i < data.length; i++) {
    const factor = result[i];
    if (factor === 0) continue;
    for (let j = 0; j < divisor.length; j++) {
      result[i + j] ^= gfMul(divisor[j], factor);
    }
  }
  return result.slice(data.length);
}

function pushBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function pickVersion(byteLength: number): number {
  for (let v = 1; v <= 10; v++) {
    const spec = VERSION_SPECS[v];
    const dataCodewords = spec.groups.reduce((sum, [count, size]) => sum + count * size, 0);
    const countBits = v <= 9 ? 8 : 16;
    if (4 + countBits + byteLength * 8 <= dataCodewords * 8) return v;
  }
  throw new Error('QR payload is too long');
}

function buildCodewords(bytes: number[], version: number): number[] {
  const spec = VERSION_SPECS[version];
  const totalData = spec.groups.reduce((sum, [count, size]) => sum + count * size, 0);
  const capacityBits = totalData * 8;
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(bits, b, 8);
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    dataBytes.push(value);
  }
  const padBytes = [0xec, 0x11];
  let padIndex = 0;
  while (dataBytes.length < totalData) {
    dataBytes.push(padBytes[padIndex % 2]);
    padIndex++;
  }

  // Split into blocks, compute ECC, then interleave.
  const blocks: number[][] = [];
  let offset = 0;
  for (const [count, size] of spec.groups) {
    for (let i = 0; i < count; i++) {
      blocks.push(dataBytes.slice(offset, offset + size));
      offset += size;
    }
  }
  const divisor = rsDivisor(spec.ecPerBlock);
  const ecBlocks = blocks.map((block) => rsRemainder(block, divisor));
  const result: number[] = [];
  const maxData = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < maxData; i++) {
    for (const block of blocks) {
      if (i < block.length) result.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) result.push(ec[i]);
  }
  return result;
}

function getBit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

/** Returns a QR matrix for `text`. Throws if the payload exceeds version 10-L. */
export function encodeQrMatrix(text: string): QrCodeMatrix {
  const bytes = utf8Bytes(text);
  const version = pickVersion(bytes.length);
  const size = 17 + version * 4;
  const modules: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false)
  );
  const isFunction: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false)
  );
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  const drawFinder = (x0: number, y0: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const inner =
          dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 &&
          (dx === 0 || dx === 6 || dy === 0 || dy === 6 ||
            (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        setFunction(x0 + dx, y0 + dy, inner);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  // Timing patterns.
  for (let i = 8; i <= size - 9; i++) {
    if (!isFunction[6][i]) setFunction(i, 6, i % 2 === 0);
    if (!isFunction[i][6]) setFunction(6, i, i % 2 === 0);
  }

  // Alignment patterns (skip those overlapping the three finder patterns).
  const align = ALIGNMENT_COORDS[version];
  const lastAlign = align[align.length - 1];
  for (const ay of align) {
    for (const ax of align) {
      if (
        (ay === 6 && (ax === 6 || ax === lastAlign)) ||
        (ay === lastAlign && ax === 6)
      ) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ring = Math.max(Math.abs(dx), Math.abs(dy));
          setFunction(ax + dx, ay + dy, ring !== 1);
        }
      }
    }
  }

  // Format information (level L = 01, mask 0 = 000) and dark module.
  {
    const data = (1 << 3) | 0;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(8, i, getBit(bits, i));
    setFunction(8, 7, getBit(bits, 6));
    setFunction(8, 8, getBit(bits, 7));
    setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, getBit(bits, i));
    setFunction(8, size - 8, true);
  }

  // Version information for versions 7+.
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }

  const codewords = buildCodewords(bytes, version);
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && bitIndex < codewords.length * 8) {
          modules[y][x] = getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
          bitIndex++;
        }
      }
    }
  }

  // Apply mask 0: (row + col) % 2 === 0.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!isFunction[y][x] && ((x + y) & 1) === 0) {
        modules[y][x] = !modules[y][x];
      }
    }
  }

  return { version, size, modules };
}

