// The room visualiser's rules (docs/design/room-visualiser.md V2, V3): a marked surface's key,
// label, materials for its kind, four corners (inside the photo, convex, clockwise, big enough)
// and real size; a texture is paint with a colour, or an image with its repeat's size.
import { describe, expect, it } from 'vitest';
import {
  isConvexClockwise,
  KIND_MATERIALS,
  MAX_SURFACES,
  signedArea,
  surfaceProblems,
  textureProblem,
  type Point,
  type SceneSurface,
} from '../src/modules/catalogue';

const FLOOR: SceneSurface = {
  key: 'floor',
  label: 'Floor',
  kind: 'floor',
  materials: ['tile', 'laminate'],
  corners: [
    [0.3, 0.55],
    [0.7, 0.55],
    [0.95, 0.95],
    [0.05, 0.95],
  ],
  widthMm: 4000,
  heightMm: 3000,
};

const codes = (surfaces: SceneSurface[], active = false) =>
  surfaceProblems(surfaces, active).map((p) => `${p.field}:${p.code}`);

describe('a surface’s corners (V2)', () => {
  it('measures the area and orientation of a quadrilateral', () => {
    const square: Point[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(signedArea(square)).toBe(1);
    expect(isConvexClockwise(square)).toBe(true);
    expect(signedArea([...square].reverse())).toBe(-1);
    expect(isConvexClockwise([...square].reverse())).toBe(false);
    // Two corners swapped: the edges cross.
    expect(
      isConvexClockwise([
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ]),
    ).toBe(false);
    // A dent: one corner pushed inside.
    expect(
      isConvexClockwise([
        [0, 0],
        [1, 0],
        [0.4, 0.4],
        [0, 1],
      ]),
    ).toBe(false);
    expect(isConvexClockwise(square.slice(0, 3))).toBe(false);
  });

  it('takes a floor in perspective and a wall', () => {
    const wall: SceneSurface = {
      ...FLOOR,
      key: 'back_wall',
      label: 'Back wall',
      kind: 'wall',
      materials: ['wallpaper', 'paint'],
      corners: [
        [0.3, 0.1],
        [0.7, 0.1],
        [0.7, 0.55],
        [0.3, 0.55],
      ],
    };
    expect(codes([FLOOR, wall], true)).toEqual([]);
  });

  it('refuses corners outside the photo, crossed, anticlockwise or too small', () => {
    const at = (corners: Point[]) => codes([{ ...FLOOR, corners }]);
    expect(
      at([
        [0, 0],
        [1.2, 0],
        [1, 1],
        [0, 1],
      ]),
    ).toEqual(['surfaces.0.corners:corners_outside']);
    expect(at(FLOOR.corners.slice(0, 3))).toEqual(['surfaces.0.corners:corners_outside']);
    expect(at([...FLOOR.corners].reverse())).toEqual(['surfaces.0.corners:corners_order']);
    expect(
      at([
        [0.5, 0.5],
        [0.55, 0.5],
        [0.55, 0.55],
        [0.5, 0.55],
      ]),
    ).toEqual(['surfaces.0.corners:surface_small']);
  });
});

describe('a surface’s other fields (V2)', () => {
  it('names each problem by field', () => {
    expect(codes([{ ...FLOOR, key: 'Floor 1' }])).toEqual(['surfaces.0.key:surface_key']);
    expect(codes([{ ...FLOOR, label: '  ' }])).toEqual(['surfaces.0.label:surface_label']);
    expect(codes([{ ...FLOOR, label: 'x'.repeat(41) }])).toEqual([
      'surfaces.0.label:surface_label',
    ]);
    expect(codes([{ ...FLOOR, widthMm: 499 }])).toEqual(['surfaces.0.size:surface_size']);
    expect(codes([{ ...FLOOR, heightMm: 30_001 }])).toEqual(['surfaces.0.size:surface_size']);
    expect(codes([{ ...FLOOR, widthMm: 1000.5 }])).toEqual(['surfaces.0.size:surface_size']);
  });

  it('takes only its kind’s materials, at least one, each once (§9 Q2)', () => {
    expect(KIND_MATERIALS.floor).toEqual(['tile', 'laminate']);
    expect(codes([{ ...FLOOR, materials: ['paint'] }])).toEqual([
      'surfaces.0.materials:surface_materials',
    ]);
    expect(codes([{ ...FLOOR, materials: ['wallpaper'] }])).toEqual([
      'surfaces.0.materials:surface_materials',
    ]);
    expect(codes([{ ...FLOOR, materials: [] }])).toEqual([
      'surfaces.0.materials:surface_materials',
    ]);
    expect(codes([{ ...FLOOR, materials: ['tile', 'tile'] }])).toEqual([
      'surfaces.0.materials:surface_materials',
    ]);
    expect(codes([{ ...FLOOR, kind: 'wall', materials: ['paint', 'tile'] }])).toEqual([]);
  });

  it('keeps keys unique, counts surfaces, and needs one to be active (V1)', () => {
    expect(codes([FLOOR, { ...FLOOR, label: 'Again' }])).toEqual(['surfaces:surface_key_taken']);
    const many = Array.from({ length: MAX_SURFACES + 1 }, (_, i) => ({ ...FLOOR, key: `s${i}` }));
    expect(codes(many)).toEqual(['surfaces:surfaces_many']);
    expect(codes([], false)).toEqual([]);
    expect(codes([], true)).toEqual(['surfaces:surfaces_none']);
  });
});

describe('a texture (V3)', () => {
  const tile = {
    material: 'tile' as const,
    mediaId: 'med_01JZ00000000000000000000T1',
    colour: null,
    widthMm: 600,
    heightMm: 600,
  };
  const paint = {
    material: 'paint' as const,
    mediaId: null,
    colour: '#a1b2c3',
    widthMm: null,
    heightMm: null,
  };

  it('is an image with its repeat’s size, or paint with a colour', () => {
    expect(textureProblem(tile)).toBeNull();
    expect(textureProblem({ ...tile, material: 'wallpaper', widthMm: 530, heightMm: 640 })).toBe(
      null,
    );
    expect(textureProblem(paint)).toBeNull();
  });

  it('refuses mixed or missing parts', () => {
    expect(textureProblem({ ...paint, colour: null })).toMatch(/colour like/);
    expect(textureProblem({ ...paint, colour: '#ABCDEF' })).toMatch(/colour like/);
    expect(textureProblem({ ...paint, widthMm: 600 })).toMatch(/not an image or a size/);
    expect(textureProblem({ ...paint, mediaId: tile.mediaId })).toMatch(/not an image/);
    expect(textureProblem({ ...tile, colour: '#a1b2c3' })).toMatch(/Only paint/);
    expect(textureProblem({ ...tile, mediaId: null })).toMatch(/Upload/);
    expect(textureProblem({ ...tile, heightMm: null })).toMatch(/real size/);
    expect(textureProblem({ ...tile, widthMm: 19 })).toMatch(/real size/);
    expect(textureProblem({ ...tile, heightMm: 5001 })).toMatch(/real size/);
  });
});
