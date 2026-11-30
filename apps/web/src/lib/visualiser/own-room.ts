// The own-photo visualiser's pure parts (docs/design/own-photo-visualiser.md §5): the customer's
// room as core-api answers it, the floor marked by hand (four clicks in any order, put in the
// renderer's order, far side first) with its real size, which is all the perspective and the
// scale need, and the room as a scene the existing renderer draws. Unit-tested.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libVisualiser } from '../../i18n/messages/lib-visualiser';
import type { Layout, Scene, Surface } from './scene';

export type Point = [number, number];

/** What a floor and a wall take (room-visualiser.md §9 Q2). */
export const FLOOR_MATERIALS = ['tile', 'laminate'] as const;
export const WALL_MATERIALS = ['tile', 'laminate', 'wallpaper', 'paint'] as const;
/** A surface's real size each way, as core-api takes it (V2). */
export const SURFACE_MM = { min: 500, max: 30_000 } as const;
/** The smallest marked surface, as a share of the photo (V2). */
export const MIN_AREA = 0.005;
/** A wall's height when the customer does not give one: a usual Indian ceiling. */
export const DEFAULT_WALL_MM = 2700;

const Fraction = z.number().min(0).max(1);
const Corners = z.array(z.array(Fraction).length(2)).length(4);
const Material = z.enum(['tile', 'laminate', 'wallpaper', 'paint']);

export const OwnRoomSchema = z.object({
  id: z.string().regex(/^orm_[0-9A-HJKMNP-TV-Z]{26}$/),
  photo: z.object({ ready: z.boolean() }),
  segmentation: z.enum(['waiting', 'requested', 'found', 'none']),
  found: z.array(z.object({ kind: z.enum(['floor', 'wall']), corners: Corners })),
  surfaces: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      kind: z.enum(['floor', 'wall']),
      materials: z.array(Material),
      corners: Corners,
      widthMm: z.number().int(),
      heightMm: z.number().int(),
    }),
  ),
  layout: z.array(
    z.object({ surfaceKey: z.string(), productSlug: z.string(), sku: z.string().nullable() }),
  ),
  boardId: z.string().nullable(),
  expiresAt: z.string().nullable(),
});

export type OwnRoom = z.infer<typeof OwnRoomSchema>;

/** A room from core-api's answer, or null when it is not one. */
export function ownRoomOf(value: unknown): OwnRoom | null {
  const parsed = OwnRoomSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Where the canvas reads the customer's own photo: the site's private relay (§6). */
export const ownPhotoPath = (roomId: string) => `/api/visualiser/own/${roomId}`;

/** Whether the room's surfaces are still being looked for, so the page waits a moment. */
export const finding = (room: OwnRoom) =>
  room.segmentation === 'waiting' || room.segmentation === 'requested';

/**
 * Four clicked corners in the renderer's order: the far edge (higher on the photo) left then
 * right, then the near edge right then left. Clicks may come in any order.
 */
export function orderCorners(points: readonly Point[]): Point[] {
  if (points.length !== 4) return [...points];
  const byY = [...points].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const [far1, far2, near1, near2] = byY as [Point, Point, Point, Point];
  const [tl, tr] = far1[0] <= far2[0] ? [far1, far2] : [far2, far1];
  const [bl, br] = near1[0] <= near2[0] ? [near1, near2] : [near2, near1];
  return [tl, tr, br, bl];
}

/** The quadrilateral's area by the shoelace formula; positive when clockwise on screen. */
export function areaOf(corners: readonly Point[]): number {
  let twice = 0;
  corners.forEach(([x1, y1], i) => {
    const [x2, y2] = corners[(i + 1) % corners.length]!;
    twice += x1 * y2 - x2 * y1;
  });
  return twice / 2;
}

/** Convex and clockwise on screen, as core-api checks a surface (V2). */
export function convexClockwise(corners: readonly Point[]): boolean {
  if (corners.length !== 4) return false;
  return corners.every((p, i) => {
    const q = corners[(i + 1) % 4]!;
    const r = corners[(i + 2) % 4]!;
    return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 0;
  });
}

export type MarkProblem = 'corners' | 'shape' | 'small' | 'size';

/** What is wrong with a floor marked this way, or null when core-api will take it. */
export function markProblem(
  corners: readonly Point[],
  widthMm: number,
  depthMm: number,
): MarkProblem | null {
  if (corners.length !== 4) return 'corners';
  const ordered = orderCorners(corners);
  if (!convexClockwise(ordered)) return 'shape';
  if (areaOf(ordered) < MIN_AREA) return 'small';
  const fits = (mm: number) => Number.isInteger(mm) && mm >= SURFACE_MM.min && mm <= SURFACE_MM.max;
  if (!fits(widthMm) || !fits(depthMm)) return 'size';
  return null;
}

/** What is wrong with the marked floor, in words. */
export const markProblemText = (problem: MarkProblem, locale: Locale): string =>
  translator(locale, libVisualiser)(`mark_${problem}`, {
    min: SURFACE_MM.min,
    max: SURFACE_MM.max,
  });

const fourDecimals = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000;
const exact = (corners: readonly Point[]): number[][] =>
  corners.map(([x, y]) => [fourDecimals(x), fourDecimals(y)]);

/**
 * The floor as marked (R3): its corners in order and its real width (across, left to right) and
 * depth (from the far edge to the near one). The homography from these four corners to the real
 * rectangle is the photo's perspective; the sizes are its scale (V5).
 */
export function floorSurface(
  corners: readonly Point[],
  widthMm: number,
  depthMm: number,
  locale: Locale,
): Surface {
  return {
    key: 'floor',
    label: translator(locale, libVisualiser)('floor'),
    kind: 'floor',
    materials: [...FLOOR_MATERIALS],
    corners: exact(orderCorners(corners)),
    widthMm,
    heightMm: depthMm,
  };
}

/**
 * The wall the provider found behind the floor, as wide as the floor's far edge (perspective from
 * the marked floor) and as tall as the customer says; null when none was found or it is unusable.
 */
export function wallSurface(
  room: OwnRoom,
  floorWidthMm: number,
  heightMm: number,
  locale: Locale,
): Surface | null {
  const wall = room.found.find((f) => f.kind === 'wall');
  if (!wall) return null;
  const corners = wall.corners.map(([x, y]) => [x!, y!] as Point);
  if (!convexClockwise(corners) || areaOf(corners) < MIN_AREA) return null;
  return {
    key: 'back_wall',
    label: translator(locale, libVisualiser)('backWall'),
    kind: 'wall',
    materials: [...WALL_MATERIALS],
    corners: exact(corners),
    widthMm: floorWidthMm,
    heightMm,
  };
}

/** The corners the provider found for the floor, to start the marking from; none otherwise. */
export const foundFloor = (room: OwnRoom): Point[] =>
  room.found.find((f) => f.kind === 'floor')?.corners.map(([x, y]) => [x!, y!] as Point) ?? [];

/** The customer's room as a scene the renderer draws, once its floor is marked. */
export function ownScene(room: OwnRoom, index: number, locale: Locale): Scene | null {
  if (room.surfaces.length === 0) return null;
  const path = ownPhotoPath(room.id);
  const t = translator(locale, libVisualiser);
  return {
    id: room.id,
    name: index === 0 ? t('yourRoom') : t('yourRoomNumbered', { n: index + 1 }),
    room: 'own',
    own: true,
    image: { url: path, thumb: null, medium: null },
    surfaces: room.surfaces.map((s) => ({ ...s, materials: [...s.materials] })),
  };
}

/**
 * A layout as the save posts it: one product a surface, by slug and the SKU a save means (the
 * variant shown, else the one the page or board asked for), which also lays it again.
 */
export const layoutEntries = (layout: Layout) =>
  Object.entries(layout).map(([surfaceKey, choice]) => ({
    surfaceKey,
    productSlug: choice.slug,
    sku: choice.save ?? choice.sku,
  }));

/** A pointer's place on the photo as fractions of its shown size. */
export function pointOn(
  rect: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): Point {
  return [
    fourDecimals((clientX - rect.left) / rect.width),
    fourDecimals((clientY - rect.top) / rect.height),
  ];
}
