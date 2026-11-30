// The room visualiser as Ops run it (docs/design/room-visualiser.md §2, §3, V1–V3): preset room
// scenes with their marked surfaces, and a product's texture. The forms are read as core-api takes
// them; it checks everything again (V2, V3) and audits each change. Pure: unit-tested.
import type { SelectOption, Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { ROOM_LABELS, ROOM_TAGS, type RoomTag } from '@platform/contracts/rooms';
import { readPosition, type Read } from './trades';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type RoomScene = Json<'/admin/catalogue/visualiser/scenes'>['scenes'][number];
export type SceneSurface = RoomScene['surfaces'][number];
export type SceneStatus = RoomScene['status'];
export type ProductTexture = Json<'/admin/catalogue/products/{id}/textures'>['textures'][number];
export type Material = ProductTexture['material'];
export type SurfaceKind = SceneSurface['kind'];

/** core-api's limits (catalogue/visualiser-rules.ts). */
export const SCENE_ID = /^vsc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TEXTURE_ID = /^ptx_[0-9A-HJKMNP-TV-Z]{26}$/;
const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
export const SURFACE_KEY = /^[a-z][a-z0-9_]{0,29}$/;
export const COLOUR = /^#[0-9a-f]{6}$/;
export const SCENE_NAME = { min: 2, max: 80 } as const;
export const MAX_SURFACES = 6;
export const SURFACE_LABEL_MAX = 40;
export const SURFACE_MM = { min: 500, max: 30_000 } as const;
export const TEXTURE_MM = { min: 20, max: 5_000 } as const;

export const MATERIALS: Record<Material, string> = {
  tile: 'Tile',
  laminate: 'Laminate',
  wallpaper: 'Wallpaper',
  paint: 'Paint',
};

export const SURFACE_KINDS: Record<SurfaceKind, { label: string; materials: Material[] }> = {
  floor: { label: 'Floor', materials: ['tile', 'laminate'] },
  wall: { label: 'Wall', materials: ['tile', 'laminate', 'wallpaper', 'paint'] },
};

export const SCENE_STATUS: Record<SceneStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  active: { label: 'On the site', tone: 'success' },
  retired: { label: 'Retired', tone: 'warning' },
};

/** §3: where a scene can go from each state. */
const MOVES: Record<SceneStatus, SceneStatus[]> = {
  draft: ['active', 'retired'],
  active: ['retired'],
  retired: ['active'],
};
export const sceneMoves = (status: SceneStatus) => MOVES[status];

const isOf =
  <K extends string>(record: Record<K, unknown>) =>
  (value: string): value is K =>
    Object.hasOwn(record, value);
export const isMaterial = isOf(MATERIALS);
export const isSurfaceKind = isOf(SURFACE_KINDS);
export const isSceneStatus = isOf(SCENE_STATUS);
export const isRoom = (value: string): value is RoomTag =>
  (ROOM_TAGS as readonly string[]).includes(value);

export const ROOM_OPTIONS: SelectOption[] = ROOM_TAGS.map((room) => ({
  value: room,
  label: ROOM_LABELS[room],
}));

export const roomLabel = (room: string) => (isRoom(room) ? ROOM_LABELS[room] : room);

/**
 * A new surface's starting place on the photo: a floor across the bottom third, a wall above it,
 * moved a little for each one already there so they do not sit on top of each other.
 */
export function newSurface(kind: SurfaceKind, taken: readonly string[]): SceneSurface {
  let n = 1;
  while (taken.includes(n === 1 ? kind : `${kind}_${n}`)) n += 1;
  const key = n === 1 ? kind : `${kind}_${n}`;
  const shift = Math.min(0.2, (n - 1) * 0.05);
  const corners =
    kind === 'floor'
      ? [
          [0.25 + shift, 0.6],
          [0.75 - shift, 0.6],
          [0.95, 0.95],
          [0.05, 0.95],
        ]
      : [
          [0.25 + shift, 0.15],
          [0.75 - shift, 0.15],
          [0.75 - shift, 0.6],
          [0.25 + shift, 0.6],
        ];
  return {
    key,
    label: n === 1 ? SURFACE_KINDS[kind].label : `${SURFACE_KINDS[kind].label} ${n}`,
    kind,
    materials: [...SURFACE_KINDS[kind].materials],
    corners,
    widthMm: 4000,
    heightMm: kind === 'floor' ? 3000 : 2700,
  };
}

/** A corner moved to (x, y) on the photo, kept inside it and to four decimals. */
export function moveCorner(
  surface: SceneSurface,
  index: number,
  x: number,
  y: number,
): SceneSurface {
  const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000;
  return {
    ...surface,
    corners: surface.corners.map((p, i) => (i === index ? [clamp(x), clamp(y)] : p)),
  };
}

export const CORNER_NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const;
/** The corners' tags on the photo, in the same order. */
export const CORNER_TAGS = ['TL', 'TR', 'BR', 'BL'] as const;

/** A corner as percentages, for the inputs that move it by keyboard. */
export const percent = (fraction: number) => Math.round(fraction * 1000) / 10;

const isFraction = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
const isMm = (v: unknown, range: { min: number; max: number }): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= range.min && v <= range.max;

/** One surface from the editor's JSON, or null when it is not one. */
function surfaceOf(raw: unknown): SceneSurface | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const { key, label, kind, materials, corners, widthMm, heightMm } = s;
  if (typeof key !== 'string' || !SURFACE_KEY.test(key)) return null;
  if (typeof label !== 'string' || !label.trim() || label.trim().length > SURFACE_LABEL_MAX) {
    return null;
  }
  if (typeof kind !== 'string' || !isSurfaceKind(kind)) return null;
  if (
    !Array.isArray(materials) ||
    materials.length === 0 ||
    !materials.every(
      (m) => typeof m === 'string' && SURFACE_KINDS[kind].materials.includes(m as Material),
    ) ||
    new Set(materials).size !== materials.length
  ) {
    return null;
  }
  if (
    !Array.isArray(corners) ||
    corners.length !== 4 ||
    !corners.every((p) => Array.isArray(p) && p.length === 2 && p.every(isFraction))
  ) {
    return null;
  }
  if (!isMm(widthMm, SURFACE_MM) || !isMm(heightMm, SURFACE_MM)) return null;
  return {
    key,
    label: label.trim(),
    kind,
    materials: materials as Material[],
    corners: corners as number[][],
    widthMm,
    heightMm,
  };
}

/** The editor's surfaces (a JSON list), each checked as core-api will; keys once each. */
export function readSurfaces(json: string): Read<SceneSurface[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(json || '[]');
  } catch {
    return { ok: false, error: 'scene_surfaces' };
  }
  if (!Array.isArray(raw) || raw.length > MAX_SURFACES)
    return { ok: false, error: 'scene_surfaces' };
  const surfaces = raw.map(surfaceOf);
  if (surfaces.some((s) => s === null)) return { ok: false, error: 'scene_surfaces' };
  const keys = surfaces.map((s) => s!.key);
  if (new Set(keys).size !== keys.length) return { ok: false, error: 'scene_surfaces' };
  return { ok: true, body: surfaces as SceneSurface[] };
}

/** The smallest surface, as a share of the photo (core-api MIN_SURFACE_AREA). */
export const MIN_SURFACE_AREA = 0.005;

/** The quadrilateral's area by the shoelace formula; positive when screen-clockwise (y down). */
export function signedArea(corners: readonly (readonly number[])[]): number {
  let twice = 0;
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length]!;
    twice += (p[0] ?? 0) * (q[1] ?? 0) - (q[0] ?? 0) * (p[1] ?? 0);
  });
  return twice / 2;
}

/** Convex and clockwise on screen: every turn has a positive cross product (as core-api). */
export function isConvexClockwise(corners: readonly (readonly number[])[]): boolean {
  if (corners.length !== 4) return false;
  return corners.every((p, i) => {
    const q = corners[(i + 1) % 4]!;
    const r = corners[(i + 2) % 4]!;
    const e1 = [(q[0] ?? 0) - (p[0] ?? 0), (q[1] ?? 0) - (p[1] ?? 0)] as const;
    const e2 = [(r[0] ?? 0) - (q[0] ?? 0), (r[1] ?? 0) - (q[1] ?? 0)] as const;
    return e1[0] * e2[1] - e1[1] * e2[0] > 0;
  });
}

/**
 * V2 before a save, as core-api checks it, each problem naming its surface: so the editor can
 * refuse a save it knows will fail and keep what was marked.
 */
export function surfaceIssues(surfaces: readonly SceneSurface[]): string[] {
  const issues: string[] = [];
  if (surfaces.length > MAX_SURFACES) issues.push(`A scene has at most ${MAX_SURFACES} surfaces.`);
  surfaces.forEach((s, i) => {
    const name = s.label.trim() || `Surface ${i + 1}`;
    if (!s.label.trim() || s.label.trim().length > SURFACE_LABEL_MAX) {
      issues.push(`${name}: give it a label of up to ${SURFACE_LABEL_MAX} characters.`);
    }
    if (!SURFACE_KEY.test(s.key) || surfaces.findIndex((o) => o.key === s.key) !== i) {
      issues.push(`${name}: give it its own key of lowercase letters, digits and _.`);
    }
    if (s.materials.length === 0) issues.push(`${name}: choose at least one material.`);
    if (!isConvexClockwise(s.corners)) {
      issues.push(
        `${name}: mark its corners top left, top right, bottom right, bottom left, without crossing.`,
      );
    } else if (signedArea(s.corners) < MIN_SURFACE_AREA) {
      issues.push(`${name}: it is too small to show; spread its corners.`);
    }
    if (!isMm(s.widthMm, SURFACE_MM) || !isMm(s.heightMm, SURFACE_MM)) {
      issues.push(`${name}: give a real size of 500 to 30,000 mm each way.`);
    }
  });
  return issues;
}

/**
 * core-api's SCENE_INVALID problems (`surfaces.<n>.<field>`) in words, each naming its surface.
 * Anything else reads as nothing, and the page shows the refusal's own words.
 */
export function sceneProblems(details: unknown, surfaces: readonly SceneSurface[]): string[] {
  const problems = (details as { problems?: unknown } | null | undefined)?.problems;
  if (!Array.isArray(problems)) return [];
  return problems.flatMap((p: unknown) => {
    const { field, message } = (p ?? {}) as { field?: unknown; message?: unknown };
    if (typeof field !== 'string' || typeof message !== 'string') return [];
    const index = /^surfaces\.(\d+)\./.exec(field)?.[1];
    const surface = index === undefined ? undefined : surfaces[Number(index)];
    return [surface ? `${surface.label || `Surface ${Number(index) + 1}`}: ${message}` : message];
  });
}

export interface SceneFields {
  name: string;
  room: string;
  imageId: string;
  position: string;
  surfaces: string;
}

/** A scene as `POST`/`PUT /admin/catalogue/visualiser/scenes` take it. */
export function readScene(fields: SceneFields): Read<{
  name: string;
  room: RoomTag;
  imageId: string;
  position: number;
  surfaces: SceneSurface[];
}> {
  const name = fields.name.trim();
  if (name.length < SCENE_NAME.min || name.length > SCENE_NAME.max) {
    return { ok: false, error: 'scene_name' };
  }
  if (!isRoom(fields.room)) return { ok: false, error: 'scene_room' };
  const imageId = fields.imageId.trim();
  if (!MEDIA_ID.test(imageId)) return { ok: false, error: 'scene_photo' };
  const position = readPosition(fields.position);
  if (position === null || (position ?? 0) > 10_000) return { ok: false, error: 'position' };
  const surfaces = readSurfaces(fields.surfaces);
  if (!surfaces.ok) return surfaces;
  return {
    ok: true,
    body: { name, room: fields.room, imageId, position: position ?? 0, surfaces: surfaces.body },
  };
}

export interface TextureFields {
  variantId: string;
  material: string;
  mediaId: string;
  colour: string;
  widthMm: string;
  heightMm: string;
}

const millimetres = (raw: string) => {
  const value = raw.trim();
  if (!/^\d{1,5}$/.test(value)) return null;
  const mm = Number(value);
  return mm >= TEXTURE_MM.min && mm <= TEXTURE_MM.max ? mm : null;
};

/** A texture as `PUT /admin/catalogue/products/:id/textures` takes it (V3). */
export function readTexture(fields: TextureFields): Read<{
  variantId: string | null;
  material: Material;
  mediaId: string | null;
  colour: string | null;
  widthMm: number | null;
  heightMm: number | null;
}> {
  const variantId = fields.variantId.trim();
  if (variantId && !VARIANT_ID.test(variantId)) return { ok: false, error: 'form' };
  if (!isMaterial(fields.material)) return { ok: false, error: 'texture_material' };
  const base = { variantId: variantId || null, material: fields.material };
  if (fields.material === 'paint') {
    const colour = fields.colour.trim().toLowerCase();
    if (!COLOUR.test(colour)) return { ok: false, error: 'texture_colour' };
    return { ok: true, body: { ...base, mediaId: null, colour, widthMm: null, heightMm: null } };
  }
  const mediaId = fields.mediaId.trim();
  if (!MEDIA_ID.test(mediaId)) return { ok: false, error: 'texture_image' };
  const widthMm = millimetres(fields.widthMm);
  const heightMm = millimetres(fields.heightMm);
  if (widthMm === null || heightMm === null) return { ok: false, error: 'texture_size' };
  return { ok: true, body: { ...base, mediaId, colour: null, widthMm, heightMm } };
}

/** A texture in words: what it is and its real size, or its colour. */
export function textureText(texture: ProductTexture): string {
  const what = MATERIALS[texture.material];
  if (texture.colour) return `${what}, ${texture.colour}`;
  return `${what}, ${texture.widthMm} × ${texture.heightMm} mm a repeat`;
}

/** core-api's refusals on these screens as the codes the pages explain. */
export const visualiserError = (code: string) =>
  code === 'FORBIDDEN' ? 'catalogue_forbidden' : code;
