// The own-photo visualiser in `web` (docs/design/own-photo-visualiser.md §5, §8): the floor marked
// by hand in any order becomes the renderer's surface with its real size, so a product lies at its
// scale (V5) in the customer's own photo; the AR preview is offered only where WebXR says it can
// be; the photo goes up as the customer's private room photo and comes back only to them through
// the site's own relay, never cached beyond their browser; and the visualiser takes the photo in.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arSupported, floorPatch, PATCH_MM, xrOf } from '../src/lib/visualiser/ar';
import {
  areaOf,
  convexClockwise,
  finding,
  floorSurface,
  foundFloor,
  layoutEntries,
  markProblem,
  orderCorners,
  ownPhotoPath,
  ownRoomOf,
  ownScene,
  pointOn,
  wallSurface,
  type OwnRoom,
  type Point,
} from '../src/lib/visualiser/own-room';
import { placed, scenePhotoPath, type VisualProduct } from '../src/lib/visualiser/scene';

const fake = vi.hoisted(() => ({ token: vi.fn(), get: vi.fn(), post: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://web.example' }) }));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  coreApi: () => ({ GET: fake.get, POST: fake.post }),
}));
vi.mock('../src/app/actions/storefront', () => ({ saveToBoard: async () => undefined }));
vi.mock('../src/app/actions/own-rooms', () => ({
  saveOwnRoom: async () => undefined,
  createOwnRoom: async () => ({ ok: false, code: 'failed' }),
  readOwnRoom: async () => ({ ok: false, code: 'failed' }),
  markOwnRoom: async () => ({ ok: false, code: 'failed' }),
  deleteOwnRoom: async () => false,
}));

const { GET: relayOwn } = await import('../src/app/api/visualiser/own/[id]/route');
const { POST: upload } = await import('../src/app/api/uploads/route');
const { Visualiser } = await import('../src/components/storefront/visualiser');
const { VisualiserLauncher } = await import('../src/components/storefront/visualiser-launcher');
const { OwnRoomPanel } = await import('../src/components/storefront/own-room');
const { ArPreview } = await import('../src/components/storefront/ar-preview');

const ROOM_ID = 'orm_01JZ0000000000000000000RM1';
/** The floor's corners as the customer tapped them: near-left first, in no order. */
const TAPPED: Point[] = [
  [0.05, 0.95],
  [0.7, 0.55],
  [0.95, 0.95],
  [0.3, 0.55],
];
const ORDERED: Point[] = [
  [0.3, 0.55],
  [0.7, 0.55],
  [0.95, 0.95],
  [0.05, 0.95],
];
const WALL: Point[] = [
  [0.3, 0.1],
  [0.7, 0.1],
  [0.7, 0.55],
  [0.3, 0.55],
];

const room = (over: Partial<OwnRoom> = {}): OwnRoom => ({
  id: ROOM_ID,
  photo: { ready: true },
  segmentation: 'found',
  found: [
    { kind: 'floor', corners: ORDERED },
    { kind: 'wall', corners: WALL },
  ],
  surfaces: [],
  layout: [],
  boardId: null,
  expiresAt: '2026-11-24T06:00:00.000Z',
  ...over,
});

const OAK: VisualProduct = {
  id: 'prd_01JZ0000000000000000000OAK',
  slug: 'oak-tile',
  title: 'Oak look tile',
  brand: 'Kajaria',
  textures: [
    {
      variantId: null,
      sku: null,
      material: 'tile',
      colour: null,
      image: { url: 'https://media.example/oak.jpg', thumb: null, medium: null },
      widthMm: 600,
      heightMm: 600,
    },
  ],
};

describe('marking the floor by hand (R3)', () => {
  it('puts four taps in any order into the renderer’s order, far edge first', () => {
    expect(orderCorners(TAPPED)).toEqual(ORDERED);
    expect(orderCorners([...TAPPED].reverse())).toEqual(ORDERED);
    expect(convexClockwise(ORDERED)).toBe(true);
    expect(convexClockwise([...ORDERED].reverse())).toBe(false);
    expect(areaOf(ORDERED)).toBeCloseTo(0.26, 5);
    expect(orderCorners(TAPPED.slice(0, 3))).toEqual(TAPPED.slice(0, 3));
  });

  it('says what is wrong before anything is sent', () => {
    expect(markProblem(TAPPED, 4000, 3000)).toBeNull();
    expect(markProblem(TAPPED.slice(0, 3), 4000, 3000)).toBe('corners');
    expect(
      markProblem(
        [
          [0.5, 0.5],
          [0.51, 0.5],
          [0.51, 0.51],
          [0.5, 0.51],
        ],
        4000,
        3000,
      ),
    ).toBe('small');
    expect(
      markProblem(
        [
          [0.1, 0.1],
          [0.9, 0.1],
          [0.5, 0.2],
          [0.5, 0.9],
        ],
        4000,
        3000,
      ),
    ).toBe('shape');
    expect(markProblem(TAPPED, 400, 3000)).toBe('size');
    expect(markProblem(TAPPED, 4000, 3000.5)).toBe('size');
  });

  it('lays a 600 mm tile 6.67 times across a 4 m floor marked on the customer’s photo (V5)', () => {
    const floor = floorSurface(TAPPED, 4000, 3000, 'en');
    expect(floor).toMatchObject({ key: 'floor', kind: 'floor', widthMm: 4000, heightMm: 3000 });
    expect(floor.corners).toEqual(ORDERED);
    const marked = room({ surfaces: [floor] });
    const scene = ownScene(marked, 0, 'en')!;
    expect(scene).toMatchObject({ id: ROOM_ID, name: 'Your room', own: true });
    expect(scenePhotoPath(scene)).toBe(`/api/visualiser/own/${ROOM_ID}`);
    expect(ownScene(marked, 1, 'en')?.name).toBe('Your room 2');
    expect(ownScene(room(), 0, 'en')).toBeNull();
    const [row] = placed(scene, { floor: { slug: 'oak-tile', sku: null, save: null } }, [OAK]);
    expect(row?.repeat?.across).toBeCloseTo(6.6667, 3);
    expect(row?.repeat?.down).toBeCloseTo(5, 6);
  });

  it('takes the wall found behind the floor as wide as the floor, as tall as the customer says', () => {
    expect(wallSurface(room(), 4000, 2700, 'en')).toMatchObject({
      key: 'back_wall',
      kind: 'wall',
      widthMm: 4000,
      heightMm: 2700,
      corners: WALL,
    });
    expect(wallSurface(room({ found: [] }), 4000, 2700, 'en')).toBeNull();
    expect(
      wallSurface(
        room({ found: [{ kind: 'wall', corners: [...WALL].reverse() }] }),
        4000,
        2700,
        'en',
      ),
    ).toBeNull();
    expect(foundFloor(room())).toEqual(ORDERED);
    expect(foundFloor(room({ found: [] }))).toEqual([]);
  });

  it('reads a tap as fractions of the photo, and the room’s answer only when it is one', () => {
    expect(pointOn({ left: 10, top: 20, width: 200, height: 100 }, 110, 70)).toEqual([0.5, 0.5]);
    expect(pointOn({ left: 0, top: 0, width: 100, height: 100 }, 150, -5)).toEqual([1, 0]);
    expect(ownRoomOf(room())).toEqual(room());
    expect(ownRoomOf({ ...room(), id: 'vsc_1' })).toBeNull();
    expect(finding(room({ segmentation: 'requested' }))).toBe(true);
    expect(finding(room())).toBe(false);
    expect(ownPhotoPath(ROOM_ID)).toBe(`/api/visualiser/own/${ROOM_ID}`);
    expect(layoutEntries({ floor: { slug: 'oak-tile', sku: null, save: 'OAK-600' } })).toEqual([
      { surfaceKey: 'floor', productSlug: 'oak-tile', sku: 'OAK-600' },
    ]);
  });
});

describe('AR on WebXR browsers only (R7)', () => {
  it('is offered only when the browser says immersive AR is supported', async () => {
    expect(await arSupported(undefined)).toBe(false);
    expect(await arSupported({})).toBe(false);
    const xr = (answer: Promise<boolean>) => ({
      xr: { isSessionSupported: () => answer, requestSession: async () => ({}) },
    });
    expect(await arSupported(xr(Promise.resolve(true)))).toBe(true);
    expect(await arSupported(xr(Promise.resolve(false)))).toBe(false);
    expect(await arSupported(xr(Promise.reject(new Error('blocked'))))).toBe(false);
    expect(xrOf({ xr: { isSessionSupported: 1 } })).toBeNull();
  });

  it('lays a two-metre patch at the product’s real size', () => {
    const patch = floorPatch(PATCH_MM, { widthMm: 600, heightMm: 400 });
    expect(patch.repeat.across).toBeCloseTo(3.3333, 3);
    expect(patch.repeat.down).toBe(5);
    expect(Array.from(patch.positions.slice(0, 3))).toEqual([-1, 0, -1]);
    expect(patch.uvs[4]).toBeCloseTo(3.3333, 3);
    expect(Array.from(patch.indices)).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('renders nothing to press before the check, so other browsers see no broken button', () => {
    const html = renderToStaticMarkup(
      <ArPreview
        textureSrc="/api/visualiser/textures/oak-tile"
        widthMm={600}
        heightMm={600}
        title="Oak"
      />,
    );
    expect(html).toContain('data-ar="checking"');
    expect(html).not.toContain('<button type="button" class="button button--quiet');
  });
});

describe('the photo’s way in and out (R1)', () => {
  const WEB = 'https://web.example';
  beforeEach(() => {
    fake.token.mockReset().mockResolvedValue('tok');
    fake.get.mockReset();
    fake.post.mockReset();
    vi.unstubAllGlobals();
  });

  it('uploads as the customer’s room photo only when asked, and refuses other purposes', async () => {
    const post = (query: string) =>
      new Request(`${WEB}/api/uploads${query}`, {
        method: 'POST',
        headers: { origin: WEB, 'content-type': 'image/png', 'content-length': '4' },
        body: new Uint8Array(4),
      });
    const refused = await upload(post('?purpose=kyc_document'));
    expect(refused.status).toBe(400);
    fake.post.mockResolvedValueOnce({ response: { status: 422 }, error: { error: { code: 'X' } } });
    await upload(post('?purpose=room_photo'));
    expect(fake.post).toHaveBeenCalledWith('/v1/media/uploads', {
      body: { purpose: 'room_photo', contentType: 'image/png', sizeBytes: 4 },
    });
  });

  it('relays the owner’s photo from its signed link, private and never stored', async () => {
    fake.get.mockResolvedValue({
      data: { photo: { mediumUrl: 'https://bucket.example/signed?x=1' } },
    });
    const media = vi.fn(
      async () =>
        new Response(new Uint8Array(3), {
          status: 200,
          headers: { 'content-type': 'image/webp', 'content-length': '3' },
        }),
    );
    vi.stubGlobal('fetch', media);
    const res = await relayOwn(new Request(`${WEB}/api/visualiser/own/${ROOM_ID}`), {
      params: Promise.resolve({ id: ROOM_ID }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(media).toHaveBeenCalledWith('https://bucket.example/signed?x=1', { cache: 'no-store' });
    expect(fake.get).toHaveBeenCalledWith('/v1/me/rooms/{roomId}', {
      params: { path: { roomId: ROOM_ID } },
    });
  });

  it('answers 404 to anyone but the owner, with no session, or for no such room', async () => {
    const ask = (id: string) =>
      relayOwn(new Request(`${WEB}/api/visualiser/own/${id}`), {
        params: Promise.resolve({ id }),
      });
    expect((await ask('vsc_01JZ00000000000000000000S1')).status).toBe(404);
    fake.get.mockResolvedValue({ data: undefined, response: { status: 404 } });
    const notOwner = await ask(ROOM_ID);
    expect([notOwner.status, notOwner.headers.get('cache-control')]).toEqual([
      404,
      'private, no-store',
    ]);
    fake.token.mockResolvedValue(undefined);
    fake.get.mockClear();
    expect((await ask(ROOM_ID)).status).toBe(404);
    expect(fake.get).not.toHaveBeenCalled();
  });
});

describe('the visualiser takes the customer’s own room', () => {
  const props = {
    scenes: [],
    products: [OAK],
    current: 'oak-tile',
    asked: {},
    boards: [{ id: 'brd_01JZ00000000000000000000B1', name: 'Living room', itemCount: 2 }],
    returnTo: '/products/oak-tile',
  };

  it('opens for a signed-in customer even without a preset room, ready for their photo', () => {
    expect(renderToStaticMarkup(<VisualiserLauncher {...props} />)).toContain('See it in a room');
    expect(renderToStaticMarkup(<VisualiserLauncher {...props} boards={null} />)).toBe('');
    const html = renderToStaticMarkup(<Visualiser {...props} onClose={() => undefined} />);
    expect(html).toContain('Your own room');
    expect(html).toContain('Take a photo of your room');
    expect(html).toMatch(/<input type="file" accept="image\/\*" capture="environment"/);
    expect(html).toContain('Choose a photo of your room');
    expect(html).toContain('We delete it after 30 days unless you save it to a board.');
    expect(html).not.toContain('<canvas');
  });

  it('shows a saved room as it was laid, and saves the room whole to a board', () => {
    const floor = floorSurface(TAPPED, 4000, 3000, 'en');
    const saved = room({
      surfaces: [floor],
      layout: [{ surfaceKey: 'floor', productSlug: 'oak-tile', sku: null }],
      boardId: 'brd_01JZ00000000000000000000B1',
      expiresAt: null,
    });
    const html = renderToStaticMarkup(
      <Visualiser {...props} current={null} ownRooms={[saved]} onClose={() => undefined} />,
    );
    expect(html).toMatch(/<p[^>]*>Your room<\/p>/);
    expect(html).toContain('data-surface="floor" data-product="oak-tile" data-sku=""');
    expect(html).toContain('data-tiles-across="6.67" data-tiles-down="5.00"');
    expect(html).toContain(`name="roomId" value="${ROOM_ID}"`);
    expect(html).toContain('Save your room to a board');
    expect(html).toContain('<label for="visualiser-room-board">Board</label>');
    expect(html).toContain('Mark the floor again');
    expect(html).toContain('data-ar="checking"');
  });

  it('tells a guest to sign in for their own room', () => {
    const scene = ownScene(room({ surfaces: [floorSurface(TAPPED, 4000, 3000, 'en')] }), 0, 'en')!;
    const html = renderToStaticMarkup(
      <Visualiser
        {...props}
        scenes={[{ ...scene, own: false, id: 'vsc_01JZ00000000000000000000S1' }]}
        boards={null}
        onClose={() => undefined}
      />,
    );
    expect(html).toContain('Sign in to see it in a photo of your own room.');
    expect(html).toContain('name="boardId" value="guest"');
  });

  it('marks a room again from its floor, with every control labelled', () => {
    const marked = room({ surfaces: [floorSurface(TAPPED, 4000, 3000, 'en')] });
    const html = renderToStaticMarkup(
      <OwnRoomPanel existing={marked} onMarked={() => undefined} onDeleted={() => undefined} />,
    );
    expect(html).toContain('data-corners="4"');
    expect(html).toContain(`<img src="/api/visualiser/own/${ROOM_ID}" alt=""/>`);
    expect(html).toContain('aria-label="Your room photo: tap to mark a corner of the floor"');
    expect(html).toContain('<label for="own-room-width">Floor width, left to right (mm)</label>');
    expect(html).toContain('value="4000"');
    expect(html).toContain('Also lay the back wall we found');
    expect(html).toMatch(/<legend[^>]*>First corner<\/legend>/);
    expect(html).toContain('Lay it in my room');
    expect(html).toContain('Delete this photo');
  });
});
