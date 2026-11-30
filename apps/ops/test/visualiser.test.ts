// The room visualiser as Ops run it (room-visualiser.md §2–§4): a scene's form and its surfaces'
// JSON read as core-api takes them, new surfaces and moved corners, a texture's form (paint or an
// image with its repeat), the states a scene can move to, and the words the screens show. A save
// is checked before it is sent, each problem naming its surface, and core-api's refusals are named
// the same way, so the marking is never lost to a refused save.
import { describe, expect, it } from 'vitest';
import {
  CORNER_NAMES,
  CORNER_TAGS,
  isConvexClockwise,
  isRoom,
  moveCorner,
  newSurface,
  percent,
  readScene,
  readSurfaces,
  readTexture,
  roomLabel,
  ROOM_OPTIONS,
  sceneMoves,
  sceneProblems,
  signedArea,
  surfaceIssues,
  textureText,
  visualiserError,
  type ProductTexture,
  type SceneSurface,
} from '../src/lib/visualiser';

const MEDIA = 'med_01JZ00000000000000000000M1';
const VARIANT = 'var_01JZ00000000000000000000V1';
const floor = newSurface('floor', []);

const scene = (over: Partial<Record<string, string>> = {}) =>
  readScene({
    name: 'Bright living room',
    room: 'living',
    imageId: MEDIA,
    position: '',
    surfaces: JSON.stringify([floor]),
    ...over,
  });

describe('new surfaces and corners', () => {
  it('start inside the photo with their kind’s materials, keyed once each', () => {
    expect(floor).toMatchObject({
      key: 'floor',
      label: 'Floor',
      kind: 'floor',
      materials: ['tile', 'laminate'],
      widthMm: 4000,
      heightMm: 3000,
    });
    const second = newSurface('floor', ['floor']);
    expect(second.key).toBe('floor_2');
    expect(second.label).toBe('Floor 2');
    expect(second.corners[0]![0]).toBeGreaterThan(floor.corners[0]![0]!);
    const wall = newSurface('wall', ['floor', 'wall']);
    expect(wall.key).toBe('wall_2');
    expect(wall.materials).toEqual(['tile', 'laminate', 'wallpaper', 'paint']);
    expect(readSurfaces(JSON.stringify([floor, second, wall]))).toMatchObject({ ok: true });
  });

  it('move a corner, kept inside the photo and to four decimals', () => {
    const moved = moveCorner(floor, 2, 1.2, 0.123456);
    expect(moved.corners[2]).toEqual([1, 0.1235]);
    expect(moved.corners[0]).toEqual(floor.corners[0]);
    expect(floor.corners[2]).toEqual([0.95, 0.95]);
    expect(moveCorner(floor, 0, -1, 0).corners[0]).toEqual([0, 0]);
    expect(percent(0.25)).toBe(25);
    expect(percent(0.3333)).toBe(33.3);
  });
});

describe('a scene’s form (V2)', () => {
  it('reads the name, room, photo, place and surfaces', () => {
    expect(scene()).toEqual({
      ok: true,
      body: {
        name: 'Bright living room',
        room: 'living',
        imageId: MEDIA,
        position: 0,
        surfaces: [floor],
      },
    });
    expect(scene({ position: '20', name: '  Calm bedroom ' })).toMatchObject({
      ok: true,
      body: { name: 'Calm bedroom', position: 20 },
    });
    expect(scene({ surfaces: '' })).toMatchObject({ ok: true, body: { surfaces: [] } });
  });

  it('names what is wrong', () => {
    expect(scene({ name: 'A' })).toEqual({ ok: false, error: 'scene_name' });
    expect(scene({ room: 'cellar' })).toEqual({ ok: false, error: 'scene_room' });
    expect(scene({ imageId: 'med_x' })).toEqual({ ok: false, error: 'scene_photo' });
    expect(scene({ position: 'first' })).toEqual({ ok: false, error: 'position' });
    expect(scene({ surfaces: 'not json' })).toEqual({ ok: false, error: 'scene_surfaces' });
  });

  it('checks each surface as core-api will', () => {
    const bad = (change: Partial<SceneSurface> | Record<string, unknown>) =>
      readSurfaces(JSON.stringify([{ ...floor, ...change }]));
    for (const change of [
      { key: 'Floor 1' },
      { label: ' ' },
      { label: 'x'.repeat(41) },
      { kind: 'ceiling' },
      { materials: [] },
      { materials: ['paint'] },
      { materials: ['tile', 'tile'] },
      { corners: floor.corners.slice(0, 3) },
      {
        corners: [
          [0, 0],
          [2, 0],
          [1, 1],
          [0, 1],
        ],
      },
      { widthMm: 100 },
      { heightMm: 3000.5 },
    ]) {
      expect(bad(change), JSON.stringify(change)).toEqual({ ok: false, error: 'scene_surfaces' });
    }
    expect(readSurfaces(JSON.stringify([floor, floor]))).toEqual({
      ok: false,
      error: 'scene_surfaces',
    });
    expect(readSurfaces('{}')).toEqual({ ok: false, error: 'scene_surfaces' });
    expect(readSurfaces(JSON.stringify([null]))).toEqual({ ok: false, error: 'scene_surfaces' });
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...floor, key: `f${i}` }));
    expect(readSurfaces(JSON.stringify(seven))).toEqual({ ok: false, error: 'scene_surfaces' });
    expect(bad({ label: ' Back wall ', kind: 'wall', materials: ['paint'] })).toMatchObject({
      ok: true,
      body: [{ label: 'Back wall' }],
    });
  });

  it('moves only as §3 allows, and labels rooms from the shared list', () => {
    expect(sceneMoves('draft')).toEqual(['active', 'retired']);
    expect(sceneMoves('active')).toEqual(['retired']);
    expect(sceneMoves('retired')).toEqual(['active']);
    expect(isRoom('living')).toBe(true);
    expect(isRoom('cellar')).toBe(false);
    expect(roomLabel('living')).toBe('Living room');
    expect(roomLabel('cellar')).toBe('cellar');
    expect(ROOM_OPTIONS[0]).toEqual({ value: 'whole_home', label: 'Whole home' });
  });
});

describe('a texture’s form (V3)', () => {
  const fields = {
    variantId: '',
    material: 'tile',
    mediaId: MEDIA,
    colour: '#d9cbb5',
    widthMm: '600',
    heightMm: '600',
  };

  it('reads an image with its repeat, or paint with its colour alone', () => {
    expect(readTexture(fields)).toEqual({
      ok: true,
      body: {
        variantId: null,
        material: 'tile',
        mediaId: MEDIA,
        colour: null,
        widthMm: 600,
        heightMm: 600,
      },
    });
    expect(
      readTexture({ ...fields, variantId: VARIANT, material: 'paint', colour: '#D9CBB5' }),
    ).toEqual({
      ok: true,
      body: {
        variantId: VARIANT,
        material: 'paint',
        mediaId: null,
        colour: '#d9cbb5',
        widthMm: null,
        heightMm: null,
      },
    });
  });

  it('names what is wrong', () => {
    expect(readTexture({ ...fields, variantId: 'var_x' })).toEqual({ ok: false, error: 'form' });
    expect(readTexture({ ...fields, material: 'marble' })).toEqual({
      ok: false,
      error: 'texture_material',
    });
    expect(readTexture({ ...fields, material: 'paint', colour: 'beige' })).toEqual({
      ok: false,
      error: 'texture_colour',
    });
    expect(readTexture({ ...fields, mediaId: '' })).toEqual({ ok: false, error: 'texture_image' });
    expect(readTexture({ ...fields, widthMm: '' })).toEqual({ ok: false, error: 'texture_size' });
    expect(readTexture({ ...fields, heightMm: '5001' })).toEqual({
      ok: false,
      error: 'texture_size',
    });
    expect(readTexture({ ...fields, widthMm: '19' })).toEqual({ ok: false, error: 'texture_size' });
  });

  it('is described in words, and refusals become the screens’ codes', () => {
    const base: ProductTexture = {
      id: 'ptx_01JZ00000000000000000000T1',
      variantId: null,
      material: 'wallpaper',
      mediaId: MEDIA,
      colour: null,
      widthMm: 530,
      heightMm: 640,
      image: null,
      updatedAt: '2026-10-23T06:00:00.000Z',
    };
    expect(textureText(base)).toBe('Wallpaper, 530 × 640 mm a repeat');
    expect(textureText({ ...base, material: 'paint', colour: '#9caf88' })).toBe('Paint, #9caf88');
    expect(visualiserError('FORBIDDEN')).toBe('catalogue_forbidden');
    expect(visualiserError('SCENE_INVALID')).toBe('SCENE_INVALID');
  });
});

describe('a save checked before it is sent (V2)', () => {
  const wall = newSurface('wall', ['floor']);

  it('measures and orders the corners as core-api does', () => {
    const square = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(signedArea(square)).toBe(1);
    expect(isConvexClockwise(square)).toBe(true);
    expect(isConvexClockwise([...square].reverse())).toBe(false);
    expect(isConvexClockwise(square.slice(0, 3))).toBe(false);
    expect(CORNER_TAGS).toHaveLength(CORNER_NAMES.length);
  });

  it('passes what core-api takes, and names each surface’s problem', () => {
    expect(surfaceIssues([floor, wall])).toEqual([]);
    const crossed = { ...floor, corners: [...floor.corners].reverse() };
    const tiny = {
      ...wall,
      corners: [
        [0.25, 0.15],
        [0.26, 0.15],
        [0.26, 0.16],
        [0.25, 0.16],
      ],
    };
    expect(surfaceIssues([crossed, tiny])).toEqual([
      'Floor: mark its corners top left, top right, bottom right, bottom left, without crossing.',
      'Wall: it is too small to show; spread its corners.',
    ]);
    expect(surfaceIssues([{ ...floor, widthMm: 100 }])).toEqual([
      'Floor: give a real size of 500 to 30,000 mm each way.',
    ]);
    expect(surfaceIssues([{ ...floor, materials: [] }])).toEqual([
      'Floor: choose at least one material.',
    ]);
    expect(surfaceIssues([floor, { ...wall, key: 'floor' }])).toEqual([
      'Wall: give it its own key of lowercase letters, digits and _.',
    ]);
    expect(surfaceIssues([{ ...floor, label: ' ' }])).toEqual([
      'Surface 1: give it a label of up to 40 characters.',
    ]);
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...floor, key: `f${i}` }));
    expect(surfaceIssues(seven)[0]).toBe('A scene has at most 6 surfaces.');
  });

  it('names core-api’s refusals by surface', () => {
    const details = {
      problems: [
        {
          field: 'surfaces.1.corners',
          code: 'corners_order',
          message: 'Mark the corners in order.',
        },
        { field: 'surfaces', code: 'surfaces_none', message: 'Mark at least one surface first.' },
        { field: 'surfaces.9.size', code: 'surface_size', message: 'Too big.' },
        { field: 3, message: 'not a problem' },
      ],
    };
    expect(sceneProblems(details, [floor, wall])).toEqual([
      'Wall: Mark the corners in order.',
      'Mark at least one surface first.',
      'Too big.',
    ]);
    expect(sceneProblems(undefined, [floor])).toEqual([]);
    expect(sceneProblems({ problems: 'none' }, [floor])).toEqual([]);
  });
});
