// The room visualiser in `web` (docs/design/room-visualiser.md §5, §8): the homography between the
// unit square and a marked surface, painting a surface at its real repeat with mip levels and the
// photo's shading, what may go where and the repeat (V5), the loaders that read nothing on failure,
// and the launcher and visualiser as they render before any drawing.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  determinant,
  invert,
  project,
  squareToQuad,
  type Vec2,
} from '../src/lib/visualiser/homography';
import {
  cornersInPixels,
  failureReason,
  hexRgb,
  mipChain,
  mipLevel,
  NO_CANVAS,
  paintSurface,
  sampleRepeat,
  type Pixels,
} from '../src/lib/visualiser/render';
import {
  askedOf,
  canLay,
  choiceOf,
  describe as describeRoom,
  drawnFrom,
  fillLayout,
  firstLayout,
  inView,
  lay,
  layable,
  optionsFor,
  photoPath,
  placed,
  repeatOf,
  repeatText,
  savedSku,
  textureFor,
  texturePath,
  type Scene,
  type Texture,
  type VisualProduct,
} from '../src/lib/visualiser/scene';
import {
  MAX_RELAYED_BYTES,
  MAX_VISUAL_PRODUCTS,
  photoSource,
  relayImage,
  textureSource,
  visualiserProducts,
  visualiserScenes,
} from '../src/lib/storefront/visualiser';
import { shopReturnPath } from '../src/lib/storefront/paths';

vi.mock('../src/app/actions/storefront', () => ({ saveToBoard: async () => undefined }));
// The own-photo visualiser's actions act as the customer (tested in own-room.test.tsx).
vi.mock('../src/app/actions/own-rooms', () => ({
  saveOwnRoom: async () => undefined,
  createOwnRoom: async () => ({ ok: false, code: 'failed' }),
  readOwnRoom: async () => ({ ok: false, code: 'failed' }),
  markOwnRoom: async () => ({ ok: false, code: 'failed' }),
  deleteOwnRoom: async () => false,
}));

const { Visualiser } = await import('../src/components/storefront/visualiser');
const { VisualiserLauncher } = await import('../src/components/storefront/visualiser-launcher');

const close = (a: number, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);

describe('the homography (§5)', () => {
  const quad: Vec2[] = [
    [120, 300],
    [520, 310],
    [700, 590],
    [20, 580],
  ];

  it('takes the unit square’s corners onto the surface’s, and inverts back', () => {
    const m = squareToQuad(quad)!;
    const square: Vec2[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    square.forEach(([u, v], i) => {
      const [x, y] = project(m, u, v)!;
      close(x, quad[i]![0]);
      close(y, quad[i]![1]);
    });
    const back = invert(m)!;
    const [u, v] = project(back, ...project(m, 0.25, 0.75)!)!;
    close(u, 0.25);
    close(v, 0.75);
  });

  it('is affine for a parallelogram and refuses a degenerate quad', () => {
    const m = squareToQuad([
      [0, 0],
      [10, 0],
      [12, 5],
      [2, 5],
    ])!;
    expect(m[6]).toBe(0);
    expect(m[7]).toBe(0);
    expect(
      squareToQuad([
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
      ]),
    ).toBeNull();
    expect(squareToQuad(quad.slice(0, 3))).toBeNull();
    expect(invert([1, 2, 3, 2, 4, 6, 0, 0, 0])).toBeNull();
    expect(determinant([1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe(1);
    expect(project([1, 0, 0, 0, 1, 0, 0, 0, 0], 1, 1)).toBeNull();
  });
});

/** A flat grey photo, or a texture of two colours in vertical stripes. */
function solid(width: number, height: number, value: number): Pixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) };
}
function stripes(width: number): Pixels {
  const p = solid(width, 1, 0);
  for (let x = 0; x < width; x += 1) {
    const v = x < width / 2 ? 0 : 200;
    p.data.set([v, v, v, 255], x * 4);
  }
  return p;
}

describe('painting a surface (§5, V5)', () => {
  it('halves a texture down to one pixel, averaging', () => {
    const chain = mipChain(stripes(8));
    expect(chain.map((l) => [l.width, l.height])).toEqual([
      [8, 1],
      [4, 1],
      [2, 1],
      [1, 1],
    ]);
    expect(chain.at(-1)!.data[0]).toBe(100);
    expect(mipLevel(0.5, 4)).toBe(0);
    expect(mipLevel(4, 4)).toBe(2);
    expect(mipLevel(1000, 4)).toBe(3);
  });

  it('samples a repeating texture, wrapping at its edges', () => {
    const tex = stripes(8);
    expect(sampleRepeat(tex, 0.1, 0)[0]).toBe(0);
    expect(sampleRepeat(tex, 0.8, 0)[0]).toBe(200);
    expect(sampleRepeat(tex, 1.8, 0.4)[0]).toBe(200);
    // At a stripe's edge the two blend.
    expect(sampleRepeat(tex, 0.5, 0)[0]).toBe(100);
  });

  it('paints only inside the surface, repeating at the real scale', () => {
    const photo = solid(100, 40, 128);
    const target = solid(100, 40, 128);
    const corners = cornersInPixels(
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0.5],
      ],
      100,
      40,
    );
    expect(corners[3]).toEqual([0, 20]);
    const flat: Pixels = { ...target, data: new Uint8ClampedArray(target.data) };
    const painted = paintSurface(
      flat,
      photo,
      [
        [0, 0],
        [100, 0],
        [100, 40],
        [0, 40],
      ],
      { kind: 'texture', mips: mipChain(stripes(8)), repeatX: 4, repeatY: 1 },
    );
    expect(painted).toBe(100 * 40);
    // Four repeats over 100 px: dark for the first 12.5 px of every 25.
    const at = (x: number) => flat.data[(10 * 100 + x) * 4]!;
    expect([at(3), at(20), at(28), at(45), at(78), at(95)]).toEqual([0, 200, 0, 200, 0, 200]);
    // A slanted edge: below the line from (0, 20) to (100, 40) is left as photographed.
    const slanted = paintSurface(target, photo, corners, { kind: 'colour', rgb: [10, 20, 30] });
    expect(slanted).toBeLessThan(100 * 40);
    expect(Array.from(target.data.slice((35 * 100 + 5) * 4, (35 * 100 + 5) * 4 + 3))).toEqual([
      128, 128, 128,
    ]);
    expect(Array.from(target.data.slice((5 * 100 + 5) * 4, (5 * 100 + 5) * 4 + 3))).toEqual([
      10, 20, 30,
    ]);
  });

  it('keeps the photo’s shading and picks coarser mips far away', () => {
    const photo = solid(40, 40, 100);
    // The left half is in shadow.
    for (let y = 0; y < 40; y += 1)
      for (let x = 0; x < 20; x += 1) photo.data.set([40, 40, 40], (y * 40 + x) * 4);
    const target: Pixels = { ...photo, data: new Uint8ClampedArray(photo.data) };
    paintSurface(
      target,
      photo,
      [
        [0, 0],
        [40, 0],
        [40, 40],
        [0, 40],
      ],
      { kind: 'colour', rgb: hexRgb('#c8c8c8') },
    );
    const shade = (x: number) => target.data[(20 * 40 + x) * 4]!;
    expect(shade(5)).toBeLessThan(shade(35));
    expect(hexRgb('#0a14ff')).toEqual([10, 20, 255]);
    expect(hexRgb('nope')).toEqual([0, 0, 0]);
    expect(
      paintSurface(target, photo, cornersInPixels([[0, 0]], 40, 40), {
        kind: 'colour',
        rgb: [0, 0, 0],
      }),
    ).toBe(0);
    // A floor running away: its far edge is narrow, so a texture of many texels per pixel there
    // samples a small mip (the far row averages the stripes to mid grey).
    const floor = solid(64, 64, 128);
    const far = { ...floor, data: new Uint8ClampedArray(floor.data) };
    paintSurface(
      far,
      floor,
      [
        [30, 0],
        [34, 0],
        [64, 64],
        [0, 64],
      ],
      { kind: 'texture', mips: mipChain(stripes(64)), repeatX: 40, repeatY: 40 },
      0,
    );
    const value = far.data[(1 * 64 + 32) * 4]!;
    expect(value).toBeGreaterThan(50);
    expect(value).toBeLessThan(150);
  });
});

const tile = (over: Partial<Texture> = {}): Texture => ({
  variantId: null,
  sku: null,
  material: 'tile',
  colour: null,
  image: {
    url: 'https://media.example/t.png',
    thumb: null,
    medium: 'https://media.example/t.webp',
  },
  widthMm: 600,
  heightMm: 600,
  ...over,
});
const OAK: VisualProduct = {
  id: 'prd_01JZ0000000000000000000OAK',
  slug: 'oak-tile',
  title: 'Oak look tile',
  brand: 'Kajaria',
  textures: [tile(), tile({ variantId: 'var_1', sku: 'OAK-300', widthMm: 300, heightMm: 300 })],
};
const PAPER: VisualProduct = {
  id: 'prd_01JZ000000000000000000PAPR',
  slug: 'leaf-wallpaper',
  title: 'Leaf wallpaper',
  brand: 'Asian Paints',
  textures: [tile({ material: 'wallpaper', widthMm: 530, heightMm: 640 })],
};
const PAINT: VisualProduct = {
  id: 'prd_01JZ000000000000000000PANT',
  slug: 'sage-paint',
  title: 'Sage paint',
  brand: 'Asian Paints',
  textures: [
    tile({ material: 'paint', colour: '#9caf88', image: null, widthMm: null, heightMm: null }),
  ],
};
const NONE: VisualProduct = { ...OAK, slug: 'plain', textures: [] };
const SCENE: Scene = {
  id: 'vsc_01JZ00000000000000000000S1',
  name: 'Bright living room',
  room: 'living',
  image: {
    url: 'https://media.example/room.jpg',
    thumb: 'https://media.example/room.thumb.webp',
    medium: null,
  },
  surfaces: [
    {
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
    },
    {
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
      widthMm: 4000,
      heightMm: 2700,
    },
  ],
};
const [FLOOR, WALL] = SCENE.surfaces as [Scene['surfaces'][0], Scene['surfaces'][0]];

describe('what goes where (§5, V2, V5)', () => {
  it('shows a variant’s own texture, else the product’s', () => {
    expect(textureFor(OAK, 'OAK-300')?.widthMm).toBe(300);
    expect(textureFor(OAK, 'OAK-600')?.widthMm).toBe(600);
    expect(textureFor(OAK, null)?.widthMm).toBe(600);
    expect(textureFor(NONE, null)).toBeNull();
    expect(layable([OAK, NONE, PAPER]).map((p) => p.slug)).toEqual(['oak-tile', 'leaf-wallpaper']);
  });

  it('repeats by the real sizes, and lays only the surface’s materials', () => {
    expect(repeatOf(FLOOR, textureFor(OAK, null)!)).toEqual({ across: 4000 / 600, down: 5 });
    expect(repeatText(4000 / 600)).toBe('6.67');
    expect(repeatText(4000 / 300)).toBe('13.33');
    expect(repeatOf(WALL, PAINT.textures[0]!)).toBeNull();
    expect(canLay(FLOOR, PAPER.textures[0]!)).toBe(false);
    expect(canLay(WALL, PAPER.textures[0]!)).toBe(true);
    expect(optionsFor(FLOOR, [OAK, PAPER, PAINT]).map((o) => o.label)).toEqual([
      'Oak look tile: tile, 600 × 600 mm',
      'Oak look tile (OAK-300): tile, 300 × 300 mm',
    ]);
    expect(optionsFor(WALL, [OAK, PAPER, PAINT]).map((o) => o.value)).toEqual([
      'leaf-wallpaper~',
      'sage-paint~',
    ]);
  });

  it('holds one product per surface, as new layouts', () => {
    const first = firstLayout(SCENE, OAK, 'OAK-300');
    expect(first).toEqual({ floor: { slug: 'oak-tile', sku: 'OAK-300', save: 'OAK-300' } });
    expect(firstLayout(SCENE, PAPER, null)).toEqual({
      back_wall: { slug: 'leaf-wallpaper', sku: null, save: null },
    });
    expect(firstLayout(SCENE, NONE, null)).toEqual({});
    expect(firstLayout(SCENE, null, null)).toEqual({});
    const paper = { slug: 'leaf-wallpaper', sku: null, save: null };
    const both = lay(first, 'back_wall', paper);
    expect(Object.keys(both)).toEqual(['floor', 'back_wall']);
    expect(first).toEqual({ floor: { slug: 'oak-tile', sku: 'OAK-300', save: 'OAK-300' } });
    expect(lay(both, 'floor', null)).toEqual({ back_wall: paper });
    expect(choiceOf('oak-tile~OAK-300', [OAK])).toEqual({
      slug: 'oak-tile',
      sku: 'OAK-300',
      save: 'OAK-300',
    });
    expect(choiceOf('oak-tile~', [OAK])).toEqual({ slug: 'oak-tile', sku: null, save: null });
    expect(choiceOf('', [OAK])).toBeNull();
    expect(choiceOf('plain~', [NONE])).toBeNull();

    const rows = placed(SCENE, both, [OAK, PAPER]);
    expect(rows.map((r) => [r.surface.key, r.product?.slug, r.repeat?.across])).toEqual([
      ['floor', 'oak-tile', 4000 / 300],
      ['back_wall', 'leaf-wallpaper', 4000 / 530],
    ]);
    // A product that does not fit a surface is not shown on it.
    expect(
      placed(SCENE, { back_wall: { slug: 'oak-tile', sku: null, save: null } }, [OAK])[1]!.product,
    ).toBeNull();
    expect(describeRoom(SCENE, rows, 'en')).toBe(
      'Bright living room. Floor: Oak look tile, 13.33 tiles across. Back wall: Leaf wallpaper, 7.55 wallpapers across.',
    );
    expect(describeRoom(SCENE, placed(SCENE, {}, []), 'en')).toBe(
      'Bright living room. Floor: as photographed. Back wall: as photographed.',
    );
    expect(drawnFrom(SCENE.image)).toBe('https://media.example/room.jpg');
    expect(drawnFrom(OAK.textures[0]!.image!)).toBe('https://media.example/t.webp');
  });
});

describe('what a save posts (§1)', () => {
  it('keeps the SKU the page or board asked for when the product’s own texture is shown', () => {
    // The 600 mm variant has no look of its own: the floor shows the product's, a save keeps 600.
    expect(firstLayout(SCENE, OAK, 'OAK-600')).toEqual({
      floor: { slug: 'oak-tile', sku: null, save: 'OAK-600' },
    });
    expect(choiceOf('oak-tile~', [OAK], { 'oak-tile': 'OAK-600' })).toEqual({
      slug: 'oak-tile',
      sku: null,
      save: 'OAK-600',
    });
    // A variant chosen with its own look is what is saved.
    expect(choiceOf('oak-tile~OAK-300', [OAK], { 'oak-tile': 'OAK-600' })?.save).toBe('OAK-300');
    // The product's own look chosen over the asked variant's: the variant is not what is shown.
    expect(savedSku(OAK, null, 'OAK-300')).toBeNull();
    expect(savedSku(OAK, null, null)).toBeNull();
    expect(savedSku(PAPER, null, 'PAPER-1')).toBe('PAPER-1');
    expect(
      askedOf([
        { slug: 'oak-tile', sku: 'OAK-600' },
        { slug: 'leaf-wallpaper', sku: null },
        { slug: 'oak-tile', sku: 'OAK-300' },
      ]),
    ).toEqual({ 'oak-tile': 'OAK-600', 'leaf-wallpaper': null });
  });

  it('opens with every product laid where it fits, the page’s own first', () => {
    // A board lists its newest item first: the wallpaper, then the tile; both are laid.
    expect(fillLayout(SCENE, [PAPER, OAK], { 'oak-tile': 'OAK-600' }, null)).toEqual({
      back_wall: { slug: 'leaf-wallpaper', sku: null, save: null },
      floor: { slug: 'oak-tile', sku: null, save: 'OAK-600' },
    });
    expect(fillLayout(SCENE, [OAK], { 'oak-tile': 'OAK-300' }, 'oak-tile')).toEqual({
      floor: { slug: 'oak-tile', sku: 'OAK-300', save: 'OAK-300' },
    });
    // Two floor products, one floor: the page's own goes first, the other waits for a choice.
    const stone = { ...OAK, slug: 'grey-stone' };
    expect(fillLayout(SCENE, [stone, OAK], {}, 'oak-tile')).toEqual({
      floor: { slug: 'oak-tile', sku: null, save: null },
    });
    expect(fillLayout(SCENE, [stone, OAK], {}, null)).toEqual({
      floor: { slug: 'grey-stone', sku: null, save: null },
    });
    expect(fillLayout(SCENE, [NONE], {}, null)).toEqual({});
  });

  it('is only ever a product the room shows now', () => {
    const oak = { slug: 'oak-tile', sku: null, save: 'OAK-600' };
    const paper = { slug: 'leaf-wallpaper', sku: null, save: null };
    const both = { floor: oak, back_wall: paper };
    const rows = placed(SCENE, both, [OAK, PAPER]);
    expect(inView(rows, both, 'back_wall')).toEqual(paper);
    expect(inView(rows, both, null)).toEqual(oak);
    // The wall back to "as photographed": the floor's product is what is saved.
    const floorOnly = lay(both, 'back_wall', null);
    expect(inView(placed(SCENE, floorOnly, [OAK, PAPER]), floorOnly, 'back_wall')).toEqual(oak);
    // Another room, where the last surface is gone or shows nothing.
    expect(inView(placed(SCENE, {}, [OAK, PAPER]), {}, 'back_wall')).toBeNull();
    // A product that does not fit the surface it was left on is not shown, so not saved.
    const misfit = { back_wall: oak };
    expect(inView(placed(SCENE, misfit, [OAK]), misfit, 'back_wall')).toBeNull();
  });
});

/** A fetch answering with this JSON (or status) and recording what it was asked. */
function answering(status: number, body: unknown) {
  const calls: { url: string; init: unknown }[] = [];
  const fetchImpl = async (url: string, init?: unknown) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
}

describe('the loaders (§6, §7)', () => {
  const API = 'http://core.test';

  it('read the scenes with a surface, cached a minute; anything wrong is none', async () => {
    const empty = { ...SCENE, id: 'vsc_2', surfaces: [] };
    const ok = answering(200, { scenes: [SCENE, empty] });
    expect((await visualiserScenes(API, ok.fetchImpl)).map((s) => s.id)).toEqual([SCENE.id]);
    expect(ok.calls[0]!.url).toBe('http://core.test/v1/catalogue/visualiser/scenes');
    expect(ok.calls[0]!.init).toEqual({ next: { tags: ['visualiser:scenes'], revalidate: 60 } });
    expect(await visualiserScenes(API, answering(503, {}).fetchImpl)).toEqual([]);
    expect(await visualiserScenes(API, answering(200, { scenes: [{ id: 1 }] }).fetchImpl)).toEqual(
      [],
    );
    const failing = async () => Promise.reject(new Error('down'));
    expect(await visualiserScenes(API, failing)).toEqual([]);
  });

  it('read the textures of the slugs asked, at most 24, valid slugs only', async () => {
    const ok = answering(200, { products: [OAK] });
    const slugs = [
      'oak-tile',
      'Bad Slug',
      'oak-tile',
      ...Array.from({ length: 30 }, (_, i) => `p-${i}`),
    ];
    expect(await visualiserProducts(API, slugs, ok.fetchImpl)).toEqual([OAK]);
    const url = new URL(ok.calls[0]!.url);
    expect(url.pathname).toBe('/v1/catalogue/visualiser/textures');
    expect(url.searchParams.getAll('product')).toHaveLength(MAX_VISUAL_PRODUCTS);
    expect(url.searchParams.getAll('product')[0]).toBe('oak-tile');
    expect(await visualiserProducts(API, [], ok.fetchImpl)).toEqual([]);
    expect(ok.calls).toHaveLength(1);
    expect(await visualiserProducts(API, ['oak-tile'], answering(500, {}).fetchImpl)).toEqual([]);
  });

  it('let a board’s visualiser save back to the board', () => {
    const board = '/account/boards/brd_01JZ00000000000000000000B1';
    expect(shopReturnPath(board)).toBe(board);
    expect(shopReturnPath(`${board}?board=saved`)).toBe(`${board}?board=saved`);
    expect(shopReturnPath('/account/boards/brd_x')).toBe('/products');
    expect(shopReturnPath('/account/profile')).toBe('/products');
  });
});

describe('the relay of photos and textures (§6)', () => {
  it('names the site’s own paths, so the canvas reads them without CORS or a CSP exception', () => {
    expect(photoPath(SCENE.id)).toBe(`/api/visualiser/rooms/${SCENE.id}`);
    expect(texturePath('oak-tile', null)).toBe('/api/visualiser/textures/oak-tile');
    expect(texturePath('oak-tile', 'OAK-300')).toBe(
      '/api/visualiser/textures/oak-tile?sku=OAK-300',
    );
  });

  it('passes on only the images Catalogue names for what is on sale', () => {
    expect(photoSource([SCENE], SCENE.id)).toBe('https://media.example/room.jpg');
    expect(photoSource([SCENE], 'vsc_01JZ00000000000000000000XX')).toBeNull();
    expect(textureSource([OAK], 'oak-tile', null)).toBe('https://media.example/t.webp');
    expect(textureSource([OAK], 'oak-tile', 'OAK-300')).toBe('https://media.example/t.webp');
    expect(textureSource([OAK], 'oak-tile', 'OAK-600')).toBeNull();
    expect(textureSource([PAINT], 'sage-paint', null)).toBeNull();
    expect(textureSource([OAK], 'leaf-wallpaper', null)).toBeNull();
  });

  it('relays an image, and refuses anything else', async () => {
    const image =
      (headers: Record<string, string>, status = 200) =>
      async () =>
        new Response('bytes', { status, headers });
    const ok = await relayImage(
      'https://media.example/t.webp',
      image({ 'content-type': 'image/webp' }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(ok.headers.get('cache-control')).toContain('max-age=300');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await ok.text()).toBe('bytes');
    expect((await relayImage(null)).status).toBe(404);
    const html = await relayImage(
      'https://media.example/x',
      image({ 'content-type': 'text/html' }),
    );
    expect(html.status).toBe(502);
    const big = image({
      'content-type': 'image/png',
      'content-length': String(MAX_RELAYED_BYTES + 1),
    });
    expect((await relayImage('https://media.example/big.png', big)).status).toBe(502);
    const missing = image({ 'content-type': 'image/png' }, 404);
    expect((await relayImage('https://media.example/gone.png', missing)).status).toBe(502);
    const down = async () => Promise.reject(new Error('down'));
    expect((await relayImage('https://media.example/t.webp', down)).status).toBe(502);
  });

  it('says why a room could not be drawn', () => {
    expect(failureReason(new DOMException('tainted', 'SecurityError'), 'photo')).toBe('tainted');
    expect(failureReason(new DOMException('other', 'NotSupportedError'), 'photo')).toBe('unknown');
    expect(failureReason(new Error(NO_CANVAS), 'texture')).toBe('canvas');
    expect(failureReason(new Error('could not load /x'), 'photo')).toBe('photo');
    expect(failureReason(new Error('could not load /y'), 'texture')).toBe('texture');
    expect(failureReason('odd', 'photo')).toBe('unknown');
  });
});

describe('the launcher and the visualiser (V7)', () => {
  const props = {
    scenes: [SCENE],
    products: [OAK, PAPER],
    current: 'oak-tile',
    asked: { 'oak-tile': 'OAK-300' },
    boards: [{ id: 'brd_01JZ00000000000000000000B1', name: 'Living room', itemCount: 2 }],
    returnTo: '/products/oak-tile?sku=OAK-300',
  };

  it('is only a button until opened, and nothing without a room or a texture', () => {
    const html = renderToStaticMarkup(<VisualiserLauncher {...props} />);
    expect(html).toContain('See it in a room');
    expect(html).not.toContain('<canvas');
    // A guest with no preset room has nowhere to lay it; a signed-in customer has their own photo.
    expect(renderToStaticMarkup(<VisualiserLauncher {...props} scenes={[]} boards={null} />)).toBe(
      '',
    );
    expect(renderToStaticMarkup(<VisualiserLauncher {...props} products={[NONE]} />)).toBe('');
  });

  it('lays the product first, labels every control, exposes the scale and saves to a board', () => {
    const html = renderToStaticMarkup(<Visualiser {...props} onClose={() => undefined} />);
    expect(html).toMatch(/<h2 id="visualiser-title"[^>]*>See it in a room<\/h2>/);
    expect(html).toContain('role="img"');
    expect(html).toContain(
      'aria-label="Bright living room. Floor: Oak look tile, 13.33 tiles across.',
    );
    expect(html).toContain('data-surface="floor" data-product="oak-tile" data-sku="OAK-300"');
    expect(html).toContain('data-tiles-across="13.33" data-tiles-down="10.00"');
    expect(html).toContain('<label for="visualiser-floor">Floor</label>');
    expect(html).toContain('<label for="visualiser-back_wall">Back wall</label>');
    expect(html).toContain('Leaf wallpaper: wallpaper, 530 × 640 mm');
    expect(html).toContain('name="productSlug" value="oak-tile"');
    expect(html).toContain('name="sku" value="OAK-300"');
    expect(html).toContain('Save Oak look tile to a board');
    expect(html).toContain('<option value="new">A new board…</option>');
    // Labelled by id, so the select's name is just "Board", not its chosen board too.
    expect(html).toContain('<label for="visualiser-board">Board</label>');
    expect(html).toMatch(/<select id="visualiser-board" name="boardId"[ >]/);
    expect(html).toContain('Close the visualiser');
  });

  it('names a new board for a signed-in customer with none yet', () => {
    const html = renderToStaticMarkup(
      <Visualiser {...props} boards={[]} onClose={() => undefined} />,
    );
    expect(html).toContain('name="boardId" value="new"');
    expect(html).toContain('<label for="visualiser-board-name">New board’s name</label>');
    expect(html).toMatch(/<input id="visualiser-board-name"[^>]* name="name"/);
    expect(html).not.toContain('value="guest"');
  });

  it('saves the variant the page asked for when only the product’s own look is shown', () => {
    const html = renderToStaticMarkup(
      <Visualiser {...props} asked={{ 'oak-tile': 'OAK-600' }} onClose={() => undefined} />,
    );
    expect(html).toContain('data-surface="floor" data-product="oak-tile" data-sku=""');
    expect(html).toContain('data-tiles-across="6.67"');
    expect(html).toContain('name="sku" value="OAK-600"');
  });

  it('saves a guest’s choice on this device, and lists rooms when there are several', () => {
    const other = { ...SCENE, id: 'vsc_01JZ00000000000000000000S2', name: 'Calm bedroom' };
    const html = renderToStaticMarkup(
      <Visualiser
        {...props}
        scenes={[SCENE, other]}
        current={null}
        asked={{}}
        boards={null}
        onClose={() => undefined}
      />,
    );
    expect(html).toMatch(/<legend[^>]*>Room<\/legend>/);
    expect(html).toContain('Calm bedroom');
    expect(html).toContain('name="boardId" value="guest"');
    expect(html).toContain('data-product="oak-tile" data-sku=""');
    expect(html).toContain('data-tiles-across="6.67"');
    // The board's other product goes on the wall it fits; the floor's is what a save posts.
    expect(html).toContain('data-surface="back_wall" data-product="leaf-wallpaper"');
    expect(html).toContain('name="productSlug" value="oak-tile"');
    expect(html).toContain('name="sku" value=""');
    expect(html).not.toContain('visualiser-board-name');
  });
});
