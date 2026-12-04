// PNG without an alpha channel: the stores refuse images with one (Apple's App Store Connect, Google Play), and
// Chrome's screenshots always have one. This reads Chrome's 8-bit RGBA (or RGB) PNG and writes the same pixels as a
// 24-bit RGB PNG, with Node's zlib and nothing else.
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface Pixels {
  readonly width: number;
  readonly height: number;
  /** RGB, 3 bytes a pixel, row after row. */
  readonly rgb: Buffer;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Undoes one row's filter in place (`row` and `previous` without the filter byte). */
function unfilter(type: number, row: Buffer, previous: Buffer, bpp: number): void {
  for (let i = 0; i < row.length; i += 1) {
    const left = i >= bpp ? (row[i - bpp] ?? 0) : 0;
    const up = previous[i] ?? 0;
    const upLeft = i >= bpp ? (previous[i - bpp] ?? 0) : 0;
    const value = row[i] ?? 0;
    let predicted = 0;
    if (type === 1) predicted = left;
    else if (type === 2) predicted = up;
    else if (type === 3) predicted = (left + up) >> 1;
    else if (type === 4) predicted = paeth(left, up, upLeft);
    else if (type !== 0) throw new Error(`Unknown PNG filter ${String(type)}`);
    row[i] = (value + predicted) & 0xff;
  }
}

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what Chrome writes) to RGB, over white where it isn't opaque. */
export function decodePng(png: Buffer): Pixels {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const data: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      colorType = body[9] ?? 0;
      if (depth !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) {
        throw new Error('Only 8-bit, non-interlaced RGB or RGBA PNGs are read here');
      }
    } else if (type === 'IDAT') {
      data.push(body);
    }
    offset += 12 + length;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(data));
  const rgb = Buffer.alloc(width * height * 3);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    unfilter(raw[start] ?? 0, row, previous, bpp);
    for (let x = 0; x < width; x += 1) {
      const alpha = bpp === 4 ? (row[x * 4 + 3] ?? 255) : 255;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = row[x * bpp + channel] ?? 0;
        rgb[(y * width + x) * 3 + channel] = Math.round((value * alpha + 255 * (255 - alpha)) / 255);
      }
    }
    previous = row;
  }
  return { width, height, rgb };
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** Encodes RGB pixels as a 24-bit PNG (colour type 2, no alpha), each row with the filter that packs it best. */
export function encodeRgbPng({ width, height, rgb }: Pixels): Buffer {
  const stride = width * 3;
  const out = Buffer.alloc((stride + 1) * height);
  const candidate = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    const previous = y === 0 ? Buffer.alloc(stride) : rgb.subarray((y - 1) * stride, y * stride);
    let bestType = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    let best = Buffer.from(row);
    for (const type of [0, 1, 2, 4]) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= 3 ? (row[i - 3] ?? 0) : 0;
        const up = previous[i] ?? 0;
        const upLeft = i >= 3 ? (previous[i - 3] ?? 0) : 0;
        const predicted = type === 1 ? left : type === 2 ? up : type === 4 ? paeth(left, up, upLeft) : 0;
        candidate[i] = ((row[i] ?? 0) - predicted) & 0xff;
      }
      let score = 0;
      for (const value of candidate) score += value < 128 ? value : 256 - value;
      if (score < bestScore) {
        bestScore = score;
        bestType = type;
        best = Buffer.from(candidate);
      }
    }
    out[y * (stride + 1)] = bestType;
    best.copy(out, y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(out, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Chrome's PNG, without its alpha channel. */
export function withoutAlpha(png: Buffer): Buffer {
  return encodeRgbPng(decodePng(png));
}
