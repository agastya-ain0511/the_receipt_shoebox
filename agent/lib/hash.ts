// Image fingerprints for duplicate detection, in pure JavaScript so the agent
// bundle needs no native modules. sha256 catches byte-identical copies; a
// 256-bit difference hash (dHash) at four rotations catches re-photographed,
// re-compressed, cropped and rotated copies of the same bill.
import { createHash } from "node:crypto";

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function sniffMediaType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return "application/octet-stream";
}

interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

async function decode(bytes: Uint8Array): Promise<Gray | null> {
  const type = sniffMediaType(bytes);
  let width: number;
  let height: number;
  let rgba: Uint8Array;
  if (type === "image/png") {
    const { PNG } = await import("pngjs");
    const png = PNG.sync.read(Buffer.from(bytes));
    width = png.width;
    height = png.height;
    rgba = png.data;
  } else if (type === "image/jpeg") {
    const jpeg = await import("jpeg-js");
    const out = jpeg.decode(Buffer.from(bytes), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512 });
    width = out.width;
    height = out.height;
    rgba = out.data;
  } else {
    return null;
  }
  const data = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const a = rgba[i * 4 + 3]! / 255;
    // Composite on white, then luma.
    const r = rgba[i * 4]! * a + 255 * (1 - a);
    const g = rgba[i * 4 + 1]! * a + 255 * (1 - a);
    const b = rgba[i * 4 + 2]! * a + 255 * (1 - a);
    data[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }
  return { width, height, data };
}

/** Crops to the bounding box of "ink", so blank paper margins don't move the hash. */
function trimToInk(img: Gray): Gray {
  const { width, height, data } = img;
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i]!;
  const mean = sum / data.length;
  const threshold = Math.min(mean - 30, 200);
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x]! < threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0 || x1 - x0 < 8 || y1 - y0 < 8) return img;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) out.set(data.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + w), y * w);
  return { width: w, height: h, data: out };
}

/** Box-average resize. */
function resize(img: Gray, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let ty = 0; ty < h; ty++) {
    const sy0 = Math.floor((ty * img.height) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ty + 1) * img.height) / h));
    for (let tx = 0; tx < w; tx++) {
      const sx0 = Math.floor((tx * img.width) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(((tx + 1) * img.width) / w));
      let s = 0;
      for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) s += img.data[y * img.width + x]!;
      out[ty * w + tx] = s / ((sy1 - sy0) * (sx1 - sx0));
    }
  }
  return out;
}

function rotate90(img: Gray): Gray {
  const { width, height, data } = img;
  const out = new Float32Array(width * height);
  // (x, y) -> (height - 1 - y, x) in a height x width image
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + (height - 1 - y)] = data[y * width + x]!;
  return { width: height, height: width, data: out };
}

const SIZE = 16;

function dhashOf(img: Gray): string {
  const small = resize(trimToInk(img), SIZE + 1, SIZE);
  let bits = "";
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) bits += small[y * (SIZE + 1) + x]! < small[y * (SIZE + 1) + x + 1]! ? "1" : "0";
  }
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

/** dHash at 0, 90, 180 and 270 degrees, or null if the image can't be decoded (e.g. WebP, HEIC). */
export async function dhashRotations(bytes: Uint8Array): Promise<string[] | null> {
  let img = await decode(bytes);
  if (!img) return null;
  const out: string[] = [];
  for (let r = 0; r < 4; r++) {
    out.push(dhashOf(img));
    img = rotate90(img);
  }
  return out;
}

export const HASH_BITS = SIZE * SIZE;

export function hamming(a: string, b: string): number {
  if (a.length !== b.length) return HASH_BITS;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

/**
 * Smallest distance between a stored image (its upright hash, index 0) and a
 * new image at any of its four rotations.
 */
export function minRotatedDistance(stored: string[], candidate: string[]): number {
  const upright = stored[0]!;
  return Math.min(...candidate.map((h) => hamming(upright, h)));
}
