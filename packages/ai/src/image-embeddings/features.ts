// The mock's vector (docs/design/visual-search.md §2): colour and texture features of a small,
// already decoded image. Pure and deterministic, so the same pixels always give the same numbers
// and a rebuild reproduces every vector (V2).

/** Decoded pixels, row by row, `channels` bytes each (red, green, blue first). */
export interface Raster {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

/** The side the mock resizes every image to before measuring it. */
export const MOCK_SIZE = 64;
/** 64 colour histogram bins, 48 layout values (4 × 4 cells × RGB), 16 texture bins. */
export const MOCK_DIMENSION = 128;

const LEVELS = 4;
const GRID = 4;
const ORIENTATIONS = 8;
const TEXTURE_WEIGHT = 0.7;
/** Six decimals: exact through JSON, so a stored vector reads back as it was written. */
const PRECISION = 1e6;

/** A channel of pixel `i`; a grey image (one channel) reads as grey in all three. */
function channel(raster: Raster, i: number, c: number): number {
  return raster.data[i * raster.channels + (raster.channels >= 3 ? c : 0)] ?? 0;
}

/** Square-rooted shares of each colour, its channels cut into four levels. */
function colourHistogram(raster: Raster): number[] {
  const bins = new Array<number>(LEVELS ** 3).fill(0);
  const pixels = raster.width * raster.height;
  const level = (value: number) => Math.min(LEVELS - 1, Math.floor((value * LEVELS) / 256));
  for (let i = 0; i < pixels; i += 1) {
    const bin =
      level(channel(raster, i, 0)) * LEVELS * LEVELS +
      level(channel(raster, i, 1)) * LEVELS +
      level(channel(raster, i, 2));
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  return bins.map((count) => Math.sqrt(count / Math.max(1, pixels)));
}

/** The mean colour of each cell of a 4 × 4 grid, 0 to 1. */
function colourLayout(raster: Raster): number[] {
  const sums = new Array<number>(GRID * GRID * 3).fill(0);
  const counts = new Array<number>(GRID * GRID).fill(0);
  for (let y = 0; y < raster.height; y += 1) {
    const row = Math.min(GRID - 1, Math.floor((y * GRID) / raster.height));
    for (let x = 0; x < raster.width; x += 1) {
      const cell = row * GRID + Math.min(GRID - 1, Math.floor((x * GRID) / raster.width));
      const i = y * raster.width + x;
      counts[cell] = (counts[cell] ?? 0) + 1;
      for (let c = 0; c < 3; c += 1) {
        sums[cell * 3 + c] = (sums[cell * 3 + c] ?? 0) + channel(raster, i, c);
      }
    }
  }
  return sums.map((sum, k) => sum / 255 / Math.max(1, counts[Math.floor(k / 3)] ?? 0));
}

function grey(raster: Raster): Float64Array {
  const out = new Float64Array(raster.width * raster.height);
  for (let i = 0; i < out.length; i += 1) {
    const red = channel(raster, i, 0);
    const green = channel(raster, i, 1);
    const blue = channel(raster, i, 2);
    out[i] = 0.299 * red + 0.587 * green + 0.114 * blue;
  }
  return out;
}

/** A grey image at half the size, each pixel the mean of a 2 × 2 block. */
function halve(values: Float64Array, width: number, height: number) {
  const w = Math.max(1, Math.floor(width / 2));
  const h = Math.max(1, Math.floor(height / 2));
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const row = Math.min(height - 1, y * 2 + dy);
          const col = Math.min(width - 1, x * 2 + dx);
          sum += values[row * width + col] ?? 0;
          n += 1;
        }
      }
      out[y * w + x] = sum / n;
    }
  }
  return { values: out, width: w, height: h };
}

/** Edge directions in eight bins over half a turn, each edge weighted by its strength. */
function orientations(values: Float64Array, width: number, height: number): number[] {
  const bins = new Array<number>(ORIENTATIONS).fill(0);
  const at = (x: number, y: number) => values[y * width + x] ?? 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const gx = at(x + 1, y) - at(x - 1, y);
      const gy = at(x, y + 1) - at(x, y - 1);
      const magnitude = Math.hypot(gx, gy);
      if (magnitude === 0) continue;
      let angle = Math.atan2(gy, gx);
      if (angle < 0) angle += Math.PI;
      const bin = Math.min(ORIENTATIONS - 1, Math.floor((angle / Math.PI) * ORIENTATIONS));
      bins[bin] = (bins[bin] ?? 0) + magnitude;
    }
  }
  const total = bins.reduce((sum, v) => sum + v, 0);
  return total > 0 ? bins.map((v) => v / total) : bins;
}

/** Values centred on their mean and scaled to `weight`; all zeros when they do not vary. */
function centred(values: readonly number[], weight = 1): number[] {
  const mean = values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
  const shifted = values.map((v) => v - mean);
  const norm = Math.hypot(...shifted);
  return norm < 1e-12 ? shifted.map(() => 0) : shifted.map((v) => (v / norm) * weight);
}

/**
 * Scaled to unit length and rounded to six decimals (never `-0`). A vector of zeros becomes the
 * first unit vector: OpenSearch's cosine space refuses a zero vector.
 */
export function toUnit(values: readonly number[]): number[] {
  const norm = Math.hypot(...values);
  if (!(norm > 1e-12)) return values.map((_, i) => (i === 0 ? 1 : 0));
  return values.map((v) => Math.round((v / norm) * PRECISION) / PRECISION || 0);
}

/** The cosine of the angle between two vectors of the same length (1: the same direction). */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** The mock's 128 numbers for an image already resized to `MOCK_SIZE` square (§2). */
export function colourTextureFeatures(raster: Raster): number[] {
  const g = grey(raster);
  const half = halve(g, raster.width, raster.height);
  const texture = [
    ...orientations(g, raster.width, raster.height),
    ...orientations(half.values, half.width, half.height),
  ];
  return toUnit([
    ...centred(colourHistogram(raster)),
    ...centred(colourLayout(raster)),
    ...centred(texture, TEXTURE_WEIGHT),
  ]);
}
