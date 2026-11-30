// The room visualiser's rules (docs/design/room-visualiser.md V2, V3): what a preset room's marked
// surface must be, and what a product's texture is. Pure: unit-tested.
import type { Problem } from './rules';

export const MATERIALS = ['tile', 'laminate', 'wallpaper', 'paint'] as const;
export type Material = (typeof MATERIALS)[number];

export const SURFACE_KINDS = ['floor', 'wall'] as const;
export type SurfaceKind = (typeof SURFACE_KINDS)[number];

/** §9 Q2: what each kind of surface may take; a surface may narrow its kind's list. */
export const KIND_MATERIALS: Record<SurfaceKind, readonly Material[]> = {
  floor: ['tile', 'laminate'],
  wall: ['tile', 'laminate', 'wallpaper', 'paint'],
};

export const SCENE_STATUSES = ['draft', 'active', 'retired'] as const;
export type SceneStatus = (typeof SCENE_STATUSES)[number];

/** A scene's surfaces (V1), its name, and its place in the public order. */
export const MAX_SURFACES = 6;
export const SCENE_NAME_MIN = 2;
export const SCENE_NAME_MAX = 80;
export const SCENE_POSITION_MAX = 10_000;
export const SURFACE_KEY = /^[a-z][a-z0-9_]{0,29}$/;
export const SURFACE_LABEL_MAX = 40;
/** A surface's real width and height (V2). */
export const SURFACE_MM = { min: 500, max: 30_000 } as const;
/** A texture's repeat, each way (V3). */
export const TEXTURE_MM = { min: 20, max: 5_000 } as const;
/** The smallest surface, as a share of the photo (V2). */
export const MIN_SURFACE_AREA = 0.005;
export const COLOUR = /^#[0-9a-f]{6}$/;
/** How many products the public textures read takes at once. */
export const MAX_TEXTURE_PRODUCTS = 24;

export type Point = [number, number];

export interface SceneSurface {
  key: string;
  label: string;
  kind: SurfaceKind;
  materials: Material[];
  /** Top-left, top-right, bottom-right, bottom-left of the real surface, as fractions of the photo. */
  corners: Point[];
  widthMm: number;
  heightMm: number;
}

/** The quadrilateral's area by the shoelace formula; positive when screen-clockwise (y down). */
export function signedArea(corners: readonly Point[]): number {
  let twice = 0;
  for (let i = 0; i < corners.length; i += 1) {
    const [x1, y1] = corners[i]!;
    const [x2, y2] = corners[(i + 1) % corners.length]!;
    twice += x1 * y2 - x2 * y1;
  }
  return twice / 2;
}

/** Convex and clockwise on screen (image y points down): every turn has a positive cross product. */
export function isConvexClockwise(corners: readonly Point[]): boolean {
  if (corners.length !== 4) return false;
  return corners.every((point, i) => {
    const next = corners[(i + 1) % 4]!;
    const after = corners[(i + 2) % 4]!;
    const e1 = [next[0] - point[0], next[1] - point[1]] as const;
    const e2 = [after[0] - next[0], after[1] - next[1]] as const;
    return e1[0] * e2[1] - e1[1] * e2[0] > 0;
  });
}

const problem = (field: string, code: string, message: string): Problem => ({
  field,
  code,
  message,
});

const inside = (value: number, range: { min: number; max: number }) =>
  Number.isInteger(value) && value >= range.min && value <= range.max;

/** V2 for one surface, its fields named `surfaces.<index>.<field>`. */
function oneSurface(surface: SceneSurface, index: number): Problem[] {
  const at = `surfaces.${index}`;
  const problems: Problem[] = [];
  if (!SURFACE_KEY.test(surface.key)) {
    problems.push(problem(`${at}.key`, 'surface_key', 'A key is lowercase letters, digits and _.'));
  }
  const label = surface.label.trim();
  if (label.length < 1 || label.length > SURFACE_LABEL_MAX) {
    problems.push(problem(`${at}.label`, 'surface_label', 'Give each surface a short label.'));
  }
  const allowed = KIND_MATERIALS[surface.kind] ?? [];
  if (
    surface.materials.length === 0 ||
    new Set(surface.materials).size !== surface.materials.length ||
    surface.materials.some((m) => !allowed.includes(m))
  ) {
    problems.push(
      problem(
        `${at}.materials`,
        'surface_materials',
        `A ${surface.kind} takes ${allowed.join(', ')}; choose at least one, each once.`,
      ),
    );
  }
  const corners = surface.corners;
  if (
    corners.length !== 4 ||
    corners.some((p) => p.length !== 2 || p.some((v) => !(v >= 0 && v <= 1)))
  ) {
    problems.push(problem(`${at}.corners`, 'corners_outside', 'Mark four corners on the photo.'));
  } else if (!isConvexClockwise(corners)) {
    problems.push(
      problem(
        `${at}.corners`,
        'corners_order',
        'Mark the corners top-left, top-right, bottom-right, bottom-left, without crossing.',
      ),
    );
  } else if (signedArea(corners) < MIN_SURFACE_AREA) {
    problems.push(problem(`${at}.corners`, 'surface_small', 'The surface is too small to show.'));
  }
  if (!inside(surface.widthMm, SURFACE_MM) || !inside(surface.heightMm, SURFACE_MM)) {
    problems.push(
      problem(
        `${at}.size`,
        'surface_size',
        `A surface is ${SURFACE_MM.min / 1000}–${SURFACE_MM.max / 1000} m each way.`,
      ),
    );
  }
  return problems;
}

/** V2 for a scene's surfaces; `active` also needs at least one (V1). */
export function surfaceProblems(surfaces: readonly SceneSurface[], active: boolean): Problem[] {
  const problems: Problem[] = [];
  if (surfaces.length > MAX_SURFACES) {
    problems.push(
      problem('surfaces', 'surfaces_many', `A scene has at most ${MAX_SURFACES} surfaces.`),
    );
  }
  if (active && surfaces.length === 0) {
    problems.push(problem('surfaces', 'surfaces_none', 'Mark at least one surface first.'));
  }
  const keys = surfaces.map((s) => s.key);
  if (new Set(keys).size !== keys.length) {
    problems.push(problem('surfaces', 'surface_key_taken', 'Each surface has its own key.'));
  }
  surfaces.forEach((surface, index) => problems.push(...oneSurface(surface, index)));
  return problems;
}

export interface TextureShape {
  material: Material;
  mediaId: string | null;
  colour: string | null;
  widthMm: number | null;
  heightMm: number | null;
}

/** V3: paint is a colour alone; anything else an image with its repeat's real size. */
export function textureProblem(input: TextureShape): string | null {
  if (input.material === 'paint') {
    if (!input.colour || !COLOUR.test(input.colour)) return 'Paint takes a colour like #a1b2c3.';
    if (input.mediaId || input.widthMm !== null || input.heightMm !== null) {
      return 'Paint takes a colour, not an image or a size.';
    }
    return null;
  }
  if (input.colour) return 'Only paint takes a colour.';
  if (!input.mediaId) return 'Upload the texture image.';
  if (
    input.widthMm === null ||
    input.heightMm === null ||
    !inside(input.widthMm, TEXTURE_MM) ||
    !inside(input.heightMm, TEXTURE_MM)
  ) {
    return `Give the repeat's real size, ${TEXTURE_MM.min}–${TEXTURE_MM.max} mm each way.`;
  }
  return null;
}
