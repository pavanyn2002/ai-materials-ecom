// The perspective of a marked surface (docs/design/room-visualiser.md §5): the projective map
// (homography) taking the unit square onto the surface's four corners on the photo, and back.
// Pure: unit-tested.

/** A 3 × 3 matrix, row by row. */
export type Mat3 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type Vec2 = readonly [number, number];

const EPSILON = 1e-12;

/**
 * Heckbert's square-to-quad map: (0,0), (1,0), (1,1), (0,1) go to the corners in that order
 * (top-left, top-right, bottom-right, bottom-left of the real surface). Null for a degenerate quad.
 */
export function squareToQuad(corners: readonly Vec2[]): Mat3 | null {
  if (corners.length !== 4) return null;
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners as [Vec2, Vec2, Vec2, Vec2];
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  let g = 0;
  let h = 0;
  if (Math.abs(sx) > EPSILON || Math.abs(sy) > EPSILON) {
    const dx1 = x1 - x2;
    const dx2 = x3 - x2;
    const dy1 = y1 - y2;
    const dy2 = y3 - y2;
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < EPSILON) return null;
    g = (sx * dy2 - dx2 * sy) / det;
    h = (dx1 * sy - sx * dy1) / det;
  }
  const m: Mat3 = [
    x1 - x0 + g * x1,
    x3 - x0 + h * x3,
    x0,
    y1 - y0 + g * y1,
    y3 - y0 + h * y3,
    y0,
    g,
    h,
    1,
  ];
  return Math.abs(determinant(m)) < EPSILON ? null : m;
}

export function determinant(m: Mat3): number {
  const [a, b, c, d, e, f, g, h, i] = m;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/** The inverse by the adjugate; null when the matrix is singular. */
export function invert(m: Mat3): Mat3 | null {
  const det = determinant(m);
  if (Math.abs(det) < EPSILON) return null;
  const [a, b, c, d, e, f, g, h, i] = m;
  const k = 1 / det;
  return [
    (e * i - f * h) * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    (f * g - d * i) * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    (d * h - e * g) * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
  ];
}

/** The point the map takes (x, y) to; null at infinity. */
export function project(m: Mat3, x: number, y: number): Vec2 | null {
  const w = m[6] * x + m[7] * y + m[8];
  if (Math.abs(w) < EPSILON) return null;
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}
