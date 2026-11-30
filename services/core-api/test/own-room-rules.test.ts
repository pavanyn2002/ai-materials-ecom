// The own-photo visualiser's pure rules (docs/design/own-photo-visualiser.md R3–R5).
import { describe, expect, it } from 'vitest';
import {
  foundUsable,
  layoutOn,
  layoutProblems,
  roomSurfaceProblems,
  segmentationMachine,
  usableFound,
  type RoomSurface,
} from '../src/modules/rooms';

const FLOOR: RoomSurface = {
  key: 'floor',
  label: 'Floor',
  kind: 'floor',
  materials: ['tile'],
  corners: [
    [0.3, 0.55],
    [0.7, 0.55],
    [0.95, 0.95],
    [0.05, 0.95],
  ],
  widthMm: 4000,
  heightMm: 3000,
};
const WALL: RoomSurface = {
  ...FLOOR,
  key: 'wall',
  label: 'Wall',
  kind: 'wall',
  materials: ['wallpaper', 'paint'],
  corners: [
    [0.3, 0.1],
    [0.7, 0.1],
    [0.7, 0.55],
    [0.3, 0.55],
  ],
  heightMm: 2700,
};
const codes = (surfaces: RoomSurface[]) => roomSurfaceProblems(surfaces).map((p) => p.code);

describe('marked surfaces (R3)', () => {
  it('needs exactly one floor, as V2 surfaces', () => {
    expect(codes([FLOOR])).toEqual([]);
    expect(codes([FLOOR, WALL])).toEqual([]);
    expect(codes([WALL])).toEqual(['floor_count']);
    expect(codes([FLOOR, { ...FLOOR, key: 'floor_b' }])).toEqual(['floor_count']);
    expect(codes([])).toEqual(['surfaces_none']);
    expect(codes([{ ...FLOOR, widthMm: 100 }])).toEqual(['surface_size']);
    expect(codes([{ ...FLOOR, corners: [...FLOOR.corners].reverse() }])).toEqual(['corners_order']);
    expect(codes([{ ...FLOOR, materials: ['wallpaper'] }])).toEqual(['surface_materials']);
  });
});

describe('found surfaces (R4)', () => {
  it('keeps usable ones only, at most six', () => {
    const floor = { kind: 'floor' as const, corners: FLOOR.corners };
    expect(foundUsable(floor)).toBe(true);
    expect(foundUsable({ ...floor, corners: [...FLOOR.corners].reverse() })).toBe(false);
    expect(foundUsable({ ...floor, corners: FLOOR.corners.slice(0, 3) })).toBe(false);
    expect(
      foundUsable({
        ...floor,
        corners: [
          [0.5, 0.5],
          [0.51, 0.5],
          [0.51, 0.51],
          [0.5, 0.51],
        ],
      }),
    ).toBe(false);
    expect(
      foundUsable({
        kind: 'ceiling' as never,
        corners: FLOOR.corners,
      }),
    ).toBe(false);
    expect(usableFound(Array.from({ length: 9 }, () => floor))).toHaveLength(6);
  });

  it('is asked once and answered once', () => {
    expect(segmentationMachine.can('waiting', 'requested')).toBe(true);
    expect(segmentationMachine.can('requested', 'found')).toBe(true);
    expect(segmentationMachine.can('found', 'none')).toBe(false);
    expect(() => segmentationMachine.assert('waiting', 'found')).toThrow(/Cannot move/);
  });
});

describe('layouts (R5)', () => {
  it('names the room’s own surfaces, each once, with a product', () => {
    const on = (surfaceKey: string, productSlug = 'oak-tile', sku: string | null = null) => ({
      surfaceKey,
      productSlug,
      sku,
    });
    const problems = (layout: ReturnType<typeof on>[]) =>
      layoutProblems(layout, [FLOOR, WALL]).map((p) => p.code);
    expect(problems([on('floor', 'oak-tile', 'OAK-600'), on('wall', 'leaf-paper')])).toEqual([]);
    expect(problems([])).toEqual(['layout_empty']);
    expect(problems([on('ceiling')])).toEqual(['surface_unknown']);
    expect(problems([on('floor'), on('floor')])).toEqual(['surface_twice']);
    expect(problems([on('floor', 'Oak Tile')])).toEqual(['product_invalid']);
    expect(problems([on('floor', 'oak-tile', 'oak')])).toEqual(['product_invalid']);
    expect(layoutOn([on('floor'), on('wall')], [FLOOR])).toEqual([on('floor')]);
  });
});
