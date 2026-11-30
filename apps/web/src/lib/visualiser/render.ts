// Laying a material on a marked surface of a room photo (docs/design/room-visualiser.md §5, V5),
// pixel by pixel on plain RGBA buffers (a canvas's ImageData): each pixel inside the surface is
// taken back through the surface's homography to (u, v) on the real surface, the texture is
// repeated by the surface's real size over the texture's, sampled from the mip level that matches
// the pixel's footprint (so far tiles do not shimmer), and shaded by the photo's own light there.
// Pure: unit-tested.
import { invert, squareToQuad, type Vec2 } from './homography';

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, row by row. */
  data: Uint8ClampedArray;
}

export type Fill =
  | {
      kind: 'texture';
      /** The texture and its halvings, largest first (`mipChain`). */
      mips: readonly Pixels[];
      /** How many times the texture repeats across and down the surface (V5). */
      repeatX: number;
      repeatY: number;
    }
  | { kind: 'colour'; rgb: readonly [number, number, number] };

/** How much of the photo's light and shade the new surface keeps (§9 Q5). */
export const SHADE = 0.5;
const SHADE_MIN = 0.35;
const SHADE_MAX = 1.5;
const MAX_MIPS = 12;

const luma = (data: Uint8ClampedArray, i: number) =>
  0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;

/** The texture and its box-filtered halvings down to one pixel (at most 12 levels). */
export function mipChain(texture: Pixels): Pixels[] {
  const chain: Pixels[] = [texture];
  let level = texture;
  while (chain.length < MAX_MIPS && (level.width > 1 || level.height > 1)) {
    const width = Math.max(1, level.width >> 1);
    const height = Math.max(1, level.height >> 1);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        for (let c = 0; c < 4; c += 1) {
          let sum = 0;
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [0, 1],
            [1, 1],
          ] as const) {
            const sx = Math.min(level.width - 1, x * 2 + dx);
            const sy = Math.min(level.height - 1, y * 2 + dy);
            sum += level.data[(sy * level.width + sx) * 4 + c]!;
          }
          data[(y * width + x) * 4 + c] = sum / 4;
        }
      }
    }
    level = { width, height, data };
    chain.push(level);
  }
  return chain;
}

const fract = (v: number) => v - Math.floor(v);

/** A repeated texture's colour at (s, t) in repeats, bilinear, wrapping at the edges. */
export function sampleRepeat(level: Pixels, s: number, t: number): [number, number, number] {
  const fx = fract(s) * level.width - 0.5;
  const fy = fract(t) * level.height - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const ax = fx - x0;
  const ay = fy - y0;
  const wrap = (v: number, n: number) => ((v % n) + n) % n;
  const xs = [wrap(x0, level.width), wrap(x0 + 1, level.width)] as const;
  const ys = [wrap(y0, level.height), wrap(y0 + 1, level.height)] as const;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const at = (x: number, y: number) => level.data[(y * level.width + x) * 4 + c]!;
    const top = at(xs[0], ys[0]) * (1 - ax) + at(xs[1], ys[0]) * ax;
    const bottom = at(xs[0], ys[1]) * (1 - ax) + at(xs[1], ys[1]) * ax;
    out[c] = top * (1 - ay) + bottom * ay;
  }
  return out;
}

/** The mip level for a footprint of `texels` texels per pixel. */
export const mipLevel = (texels: number, levels: number) =>
  texels <= 1 ? 0 : Math.min(levels - 1, Math.floor(Math.log2(texels)));

/** The surface's corners in pixels, from fractions of the photo. */
export const cornersInPixels = (
  corners: readonly (readonly number[])[],
  width: number,
  height: number,
): Vec2[] => corners.map((p) => [(p[0] ?? 0) * width, (p[1] ?? 0) * height] as const);

/**
 * Paints `fill` over the surface with these pixel corners into `target`, shading it by `photo`
 * (the same size). Returns how many pixels it painted; none for a degenerate surface.
 */
export function paintSurface(
  target: Pixels,
  photo: Pixels,
  corners: readonly Vec2[],
  fill: Fill,
  shade = SHADE,
): number {
  const forward = squareToQuad(corners);
  const back = forward && invert(forward);
  if (!back) return 0;
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const left = Math.max(0, Math.floor(Math.min(...xs)));
  const right = Math.min(target.width - 1, Math.ceil(Math.max(...xs)));
  const top = Math.max(0, Math.floor(Math.min(...ys)));
  const bottom = Math.min(target.height - 1, Math.ceil(Math.max(...ys)));
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = back;

  /** Each pixel inside the surface: its index and (u, v) with their change per pixel. */
  const each = (
    visit: (i: number, u: number, v: number, a: number, b: number, w: number) => void,
  ) => {
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        const w = m6 * px + m7 * py + m8;
        if (w === 0) continue;
        const a = m0 * px + m1 * py + m2;
        const b = m3 * px + m4 * py + m5;
        const u = a / w;
        const v = b / w;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        visit((y * target.width + x) * 4, u, v, a, b, w);
      }
    }
  };

  // The photo's mean light over the surface, which the shading is relative to.
  let total = 0;
  let count = 0;
  each((i) => {
    total += luma(photo.data, i);
    count += 1;
  });
  if (count === 0) return 0;
  const mean = Math.max(1, total / count);

  const base = fill.kind === 'texture' ? fill.mips[0] : undefined;
  each((i, u, v, a, b, w) => {
    const light = Math.min(
      SHADE_MAX,
      Math.max(SHADE_MIN, 1 + shade * (luma(photo.data, i) / mean - 1)),
    );
    let rgb: readonly [number, number, number];
    if (fill.kind === 'colour') {
      rgb = fill.rgb;
    } else {
      const s = u * fill.repeatX;
      const t = v * fill.repeatY;
      // How far (u, v) moves for one pixel across and down, in texels of the full-size texture.
      const w2 = w * w;
      const sx = ((m0 * w - a * m6) / w2) * fill.repeatX * base!.width;
      const tx = ((m3 * w - b * m6) / w2) * fill.repeatY * base!.height;
      const sy = ((m1 * w - a * m7) / w2) * fill.repeatX * base!.width;
      const ty = ((m4 * w - b * m7) / w2) * fill.repeatY * base!.height;
      const texels = Math.max(Math.hypot(sx, tx), Math.hypot(sy, ty));
      rgb = sampleRepeat(fill.mips[mipLevel(texels, fill.mips.length)]!, s, t);
    }
    target.data[i] = rgb[0] * light;
    target.data[i + 1] = rgb[1] * light;
    target.data[i + 2] = rgb[2] * light;
    target.data[i + 3] = 255;
  });
  return count;
}

/** `#rrggbb` as RGB; black for anything else. */
export function hexRgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return [0, 0, 0];
  return [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)];
}

/** The message a missing 2D canvas throws with. */
export const NO_CANVAS = 'no 2D canvas';

/** Why a room could not be drawn, exposed on the page (`data-reason`) for diagnosis. */
export type DrawFailure = 'photo' | 'texture' | 'tainted' | 'canvas' | 'unknown';

/**
 * A failed draw's reason: the canvas refused to give its pixels (a cross-origin image), there is
 * no 2D canvas, or the image of the stage it reached (the photo, then each texture) did not load.
 */
export function failureReason(error: unknown, stage: 'photo' | 'texture'): DrawFailure {
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'SecurityError' ? 'tainted' : 'unknown';
  }
  if (error instanceof Error && error.message === NO_CANVAS) return 'canvas';
  return error instanceof Error ? stage : 'unknown';
}
