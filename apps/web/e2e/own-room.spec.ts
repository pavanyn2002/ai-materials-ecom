// R3-04's own-photo visualiser (docs/design/own-photo-visualiser.md §8), the plan's verify: a
// signed-in customer uploads a photo of their room on a tile's page, marks the floor's four
// corners by hand and gives its size; the tile is laid at its scale (a 600 mm tile 6.67 times
// across a 4 m floor), drawn on the canvas, and the room is saved to a new board with the tile.
// The photo is read by its owner alone: through the site's relay (private, never stored) and from
// Media; anyone else gets 404. Axe finds no serious violation while marking or once laid.
//
// Needs the local stack after the smoke run (global setup), with workers making the photo's
// variants. Surface finding may or may not have answered by the time the floor is marked: the
// marks by hand win either way.
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { coreApi, customerSession, photo, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const CATEGORY = 'e2e-own-room-floors';
const TILE = { slug: 'e2e-own-room-tile', title: 'E2E own room stone tile', sku: 'E2E-OWN-600' };
const CUSTOMER = 'own-room@example.com';
const STRANGER = 'own-room-other@example.com';

type Api = ReturnType<typeof coreApi>;

/** A plain PNG photo of a "room": a light wall above a darker floor, `width` × `height`. */
function roomPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    const floor = y > height * 0.55;
    for (let x = 0; x < width; x += 1) {
      const shade = floor
        ? 120 + Math.round((y / height) * 60)
        : 225 - Math.round((x / width) * 20);
      row.set([shade, shade - 10, shade - 25], 1 + x * 3);
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A public file of this purpose, uploaded and processed by Media (its variants made). */
async function readyFile(api: Api, token: string) {
  const mediaId = await photo(token, 'product_texture');
  await expect(async () => {
    const { data } = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
    expect(data?.status).toBe('ready');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  return mediaId;
}

/** The tile, live, with its texture of one 600 mm repeat (made once, set again each run). */
async function tile(api: Api, token: string) {
  const now = new Date().toISOString();
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: now },
  });
  const listed = (await api.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const categoryId =
    listed.find((c) => c.slug === CATEGORY)?.id ??
    (
      await api.POST('/admin/catalogue/categories', {
        body: {
          slug: CATEGORY,
          name: 'Own room floors (e2e)',
          attributes: [
            {
              key: 'size',
              label: 'Size',
              type: 'text',
              level: 'variant',
              required: true,
              facet: false,
            },
          ],
        } as never,
      })
    ).data!.id;
  const imported = await api.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        {
          categoryId,
          slug: TILE.slug,
          title: TILE.title,
          brand: 'E2E',
          description: 'Made by the own-room spec.',
          hsn: '69072100',
          attributes: {},
          imageIds: [],
          variants: [{ sku: TILE.sku, attributes: { size: '600 x 600 mm' } }],
        },
      ] as never,
    },
  });
  const productId = imported.data?.results[0]?.productId;
  expect(productId, JSON.stringify(imported.data ?? imported.error)).toBeTruthy();
  await api.POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: productId! } },
    body: { status: 'active' },
  });
  const set = await api.PUT('/admin/catalogue/products/{id}/textures', {
    params: { path: { id: productId! } },
    body: { material: 'tile', mediaId: await readyFile(api, token), widthMm: 600, heightMm: 600 },
  });
  expect(set.response.status, JSON.stringify(set.error)).toBe(200);
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const token = await staffToken();
  await tile(coreApi(token), token);
});

/** The room drawn on the canvas; a failed draw names its reason (`data-reason`). */
async function drawn(visualiser: Locator) {
  const stage = visualiser.locator('[data-slot="visualiser-stage"]');
  await expect(stage).not.toHaveAttribute('data-state', 'loading', { timeout: 30_000 });
  const reason = await stage.getAttribute('data-reason');
  expect(await stage.getAttribute('data-state'), `the room was not drawn: ${reason}`).toBe('ready');
}

/** Opens the page until the visualiser's button is there (the site caches its facts a minute). */
async function withVisualiser(page: Page, path: string) {
  await expect(async () => {
    await page.goto(path);
    await expect(page.getByRole('button', { name: 'See it in a room' })).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: 120_000, intervals: [2_000, 5_000] });
}

test('a hand-marked floor in the customer’s own photo lays the tile at its scale and saves @materials', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(240_000);
  const token = await customerSession(context, CUSTOMER, WEB);
  await withVisualiser(page, `/products/${TILE.slug}`);
  await page.getByRole('button', { name: 'See it in a room' }).click();
  const visualiser = page.getByRole('region', { name: 'See it in a room' });
  await expect(visualiser).toBeVisible();
  const start = visualiser.getByRole('button', { name: 'Use a photo of your room' });
  if (await start.count()) await start.click();

  // Upload (the "take a photo" input opens the camera on a phone; here the file is chosen).
  await visualiser.getByLabel('Choose a photo of your room').setInputFiles({
    name: 'my-room.png',
    mimeType: 'image/png',
    buffer: roomPng(640, 480),
  });
  const marking = visualiser.locator('[data-slot="own-room-mark"]');
  await expect(marking).toBeVisible({ timeout: 90_000 });
  const shot = marking.getByRole('button', { name: /Your room photo/ });
  const img = shot.locator('img');
  await expect(img).toHaveJSProperty('complete', true);
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await noSeriousViolations(page);

  // By hand: whatever was found, start again and tap the four corners, near-left first.
  await marking.getByRole('button', { name: 'Start the corners again' }).click();
  await expect(marking).toHaveAttribute('data-corners', '0');
  const box = (await shot.boundingBox())!;
  for (const [x, y] of [
    [0.05, 0.95],
    [0.3, 0.55],
    [0.7, 0.55],
    [0.95, 0.95],
  ] as const) {
    await shot.click({ position: { x: box.width * x, y: box.height * y } });
  }
  await expect(marking).toHaveAttribute('data-corners', '4');
  await marking.getByLabel(/Floor width/).fill('4000');
  await marking.getByLabel(/Floor depth/).fill('3000');
  const wall = marking.getByLabel('Also lay the back wall we found');
  if (await wall.count()) await wall.uncheck();
  await marking.getByRole('button', { name: 'Lay it in my room' }).click();

  // The room is now the customer's own photo, with the tile on the marked floor at its scale.
  await expect(visualiser).toHaveAttribute('data-scene', /^orm_/);
  const roomId = (await visualiser.getAttribute('data-scene'))!;
  const floor = visualiser.locator('[data-surface="floor"]');
  await expect(floor).toHaveAttribute('data-product', TILE.slug);
  await expect(floor).toHaveAttribute('data-tiles-across', '6.67');
  await expect(floor).toHaveAttribute('data-tiles-down', '5.00');
  await expect(visualiser.getByRole('img', { name: /^Your room\./ })).toHaveAttribute(
    'aria-label',
    /Floor: E2E own room stone tile, 6\.67 tiles across/,
  );
  await drawn(visualiser);
  await noSeriousViolations(page);

  // The photo is the owner's alone: the relay answers them, privately, and nobody else.
  const own = await page.request.get(`/api/visualiser/own/${roomId}`);
  expect(own.status()).toBe(200);
  expect(own.headers()['content-type']).toMatch(/^image\//);
  expect(own.headers()['cache-control']).toBe('private, no-store');
  const stranger = await browser.newContext();
  const strangerToken = await customerSession(stranger, STRANGER, WEB);
  const theirs = await stranger.request.get(`${WEB}/api/visualiser/own/${roomId}`);
  expect(theirs.status()).toBe(404);
  const room = await coreApi(token).GET('/v1/me/rooms/{roomId}', {
    params: { path: { roomId } },
  });
  expect(room.data?.expiresAt, 'unsaved, it is to be deleted').toBeTruthy();
  const mediaId = room.data!.mediaId;
  const byStranger = await coreApi(strangerToken).GET('/v1/media/{mediaId}', {
    params: { path: { mediaId } },
  });
  expect(byStranger.response.status).toBe(404);
  const byStaff = await coreApi(await staffToken()).GET('/v1/media/{mediaId}', {
    params: { path: { mediaId } },
  });
  expect(byStaff.response.status).toBe(404);
  await stranger.close();

  // Saved to a new board: the room as laid, the tile on the board, the photo kept.
  const name = `My room ${Date.now().toString(36)}`;
  const board = visualiser.getByLabel('Board', { exact: true });
  if (await board.count()) await board.selectOption('new');
  await visualiser.getByLabel(/New board’s name/).fill(name);
  await visualiser.getByRole('button', { name: 'Save your room to a board' }).click();
  await expect(page).toHaveURL(/[?&]board=room_saved/);
  await expect(page.getByText('Your room is saved to the board')).toBeVisible();
  const boards = (await coreApi(token).GET('/v1/me/boards')).data?.boards ?? [];
  const made = boards.find((b) => b.name === name);
  expect(made, boards.map((b) => b.name).join(', ')).toBeTruthy();
  const items = await coreApi(token).GET('/v1/me/boards/{boardId}', {
    params: { path: { boardId: made!.id } },
  });
  expect(items.data?.items.map((i) => i.productSlug)).toEqual([TILE.slug]);
  const saved = await coreApi(token).GET('/v1/me/rooms', {
    params: { query: { boardId: made!.id } },
  });
  expect(saved.data?.rooms.map((r) => [r.id, r.expiresAt, r.layout])).toEqual([
    [roomId, null, [{ surfaceKey: 'floor', productSlug: TILE.slug, sku: TILE.sku }]],
  ]);

  // The board shows the room again, laid as it was saved.
  await page.goto(`/account/boards/${made!.id}`);
  await page.getByRole('button', { name: 'See it in a room' }).click();
  const again = page.getByRole('region', { name: 'See it in a room' });
  const mine = again.getByRole('radio', { name: 'Your room' });
  if (await mine.count()) await mine.check();
  await expect(again.locator('[data-surface="floor"]')).toHaveAttribute(
    'data-tiles-across',
    '6.67',
  );
  await drawn(again);

  // Tidy: the room and its photo deleted at the owner's word.
  const removed = await coreApi(token).DELETE('/v1/me/rooms/{roomId}', {
    params: { path: { roomId } },
  });
  expect(removed.response.status).toBe(204);
});
