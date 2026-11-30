// R2-11's room visualiser (docs/design/room-visualiser.md §8): Ops' data through the admin API (a
// scene with a floor and a wall; a tile whose 300 mm variant has its own texture, and a wallpaper).
// On the product page nothing of the visualiser loads before its button (V7): no canvas, no scene
// photo, no texture. Opened, it lays the tile on the floor at its real scale (6.67 across a 4 m
// floor), switches the floor to the 300 mm variant (13.33 across), and saves that to a new board.
// On a board holding both products the visualiser opens with the tile on the floor and the
// wallpaper on the wall (7.55 across); with the tile taken off, it saves the wallpaper to another
// board. Axe finds no serious violation.
//
// Needs the local stack after the smoke run (global setup). The canvas reads the photos and
// textures through the site's own relay (/api/visualiser/…), so no CORS or CSP exception is needed.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { noSeriousViolations } from './journey';
import { coreApi, customerSession, photo, staffToken } from './stack';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const CATEGORY = 'e2e-visualiser-surfaces';
const TILE = { slug: 'e2e-visualiser-tile', title: 'E2E visualiser oak tile' };
const PAPER = { slug: 'e2e-visualiser-wallpaper', title: 'E2E visualiser leaf wallpaper' };
const BIG = 'E2E-VIS-TILE-600';
const SMALL = 'E2E-VIS-TILE-300';
const SCENE = 'E2E visualiser living room';
const CUSTOMER = 'visualiser@example.com';

type Api = ReturnType<typeof coreApi>;

/** The floor (4 × 3 m) and the back wall (4 × 2.7 m) of the scene. */
const SURFACES = [
  {
    key: 'floor',
    label: 'Floor',
    kind: 'floor' as const,
    materials: ['tile' as const, 'laminate' as const],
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
    kind: 'wall' as const,
    materials: ['wallpaper' as const, 'paint' as const],
    corners: [
      [0.3, 0.1],
      [0.7, 0.1],
      [0.7, 0.55],
      [0.3, 0.55],
    ],
    widthMm: 4000,
    heightMm: 2700,
  },
];

/** A public file of this purpose, uploaded and processed by Media (its variants made). */
async function readyFile(api: Api, token: string, purpose: 'catalogue_image' | 'product_texture') {
  const mediaId = await photo(token, purpose);
  await expect(async () => {
    const { data } = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
    expect(data?.status).toBe('ready');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  return mediaId;
}

/** A leaf category whose products' variants differ by size, made once. */
async function category(api: Api): Promise<string> {
  const listed = (await api.GET('/admin/catalogue/categories')).data?.categories ?? [];
  const found = listed.find((c) => c.slug === CATEGORY);
  if (found) return found.id;
  const made = await api.POST('/admin/catalogue/categories', {
    body: {
      slug: CATEGORY,
      name: 'Visualiser surfaces (e2e)',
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
  });
  expect(made.data, JSON.stringify(made.error)).toBeTruthy();
  return made.data!.id;
}

/** The tile (two sizes) and the wallpaper, imported (or updated) and live; their ids. */
async function products(api: Api) {
  const now = new Date().toISOString();
  for (const code of ['69072100', '4814']) {
    await api.POST('/admin/pricing/tax-rates', {
      body: { code, rateBps: 1800, effectiveFrom: now },
    });
  }
  const categoryId = await category(api);
  const product = (
    slug: string,
    title: string,
    hsn: string,
    variants: { sku: string; size: string }[],
  ) => ({
    categoryId,
    slug,
    title,
    brand: 'E2E',
    description: 'Made by the visualiser spec.',
    hsn,
    attributes: {},
    imageIds: [],
    variants: variants.map((v) => ({ sku: v.sku, attributes: { size: v.size } })),
  });
  const imported = await api.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        product(TILE.slug, TILE.title, '69072100', [
          { sku: BIG, size: '600 x 600 mm' },
          { sku: SMALL, size: '300 x 300 mm' },
        ]),
        product(PAPER.slug, PAPER.title, '4814', [{ sku: 'E2E-VIS-PAPER', size: '0.53 x 10 m' }]),
      ] as never,
    },
  });
  const ids = (imported.data?.results ?? []).map((r) => r.productId);
  expect(ids.every(Boolean), JSON.stringify(imported.data ?? imported.error)).toBe(true);
  for (const id of ids) {
    await api.POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: id! } },
      body: { status: 'active' },
    });
  }
  return { tile: ids[0]!, paper: ids[1]! };
}

/** Each product's texture (the tile's own, its 300 mm variant's, the wallpaper's), set again. */
async function textures(api: Api, token: string, ids: { tile: string; paper: string }) {
  const view = await api.GET('/admin/catalogue/products/{id}', {
    params: { path: { id: ids.tile } },
  });
  const small = view.data?.product.variants.find((v) => v.sku === SMALL)?.id;
  expect(small, 'the 300 mm variant').toBeTruthy();
  const image = await readyFile(api, token, 'product_texture');
  for (const [productId, body] of [
    [ids.tile, { material: 'tile', mediaId: image, widthMm: 600, heightMm: 600 }],
    [ids.tile, { variantId: small, material: 'tile', mediaId: image, widthMm: 300, heightMm: 300 }],
    [ids.paper, { material: 'wallpaper', mediaId: image, widthMm: 530, heightMm: 640 }],
  ] as const) {
    const set = await api.PUT('/admin/catalogue/products/{id}/textures', {
      params: { path: { id: productId } },
      body: body as never,
    });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
  }
}

/** The scene, on the site, with its two surfaces (made once, marked again each run). */
async function scene(api: Api, token: string) {
  const listed = (await api.GET('/admin/catalogue/visualiser/scenes')).data?.scenes ?? [];
  const found = listed.find((s) => s.name === SCENE);
  const imageId = found?.imageId ?? (await readyFile(api, token, 'catalogue_image'));
  const body = { name: SCENE, room: 'living' as const, imageId, position: 0, surfaces: SURFACES };
  const saved = found
    ? await api.PUT('/admin/catalogue/visualiser/scenes/{id}', {
        params: { path: { id: found.id } },
        body,
      })
    : await api.POST('/admin/catalogue/visualiser/scenes', { body });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  if (saved.data!.status !== 'active') {
    const live = await api.POST('/admin/catalogue/visualiser/scenes/{id}/status', {
      params: { path: { id: saved.data!.id } },
      body: { status: 'active' },
    });
    expect(live.data?.status, JSON.stringify(live.error)).toBe('active');
  }
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  const token = await staffToken();
  const api = coreApi(token);
  const ids = await products(api);
  await textures(api, token, ids);
  await scene(api, token);
});

/** The room drawn on the canvas; a failed draw names its reason (`data-reason`). */
async function drawn(visualiser: Locator) {
  const stage = visualiser.locator('[data-slot="visualiser-stage"]');
  await expect(stage).not.toHaveAttribute('data-state', 'loading');
  const reason = await stage.getAttribute('data-reason');
  expect(await stage.getAttribute('data-state'), `the room was not drawn: ${reason}`).toBe('ready');
}

/** The open visualiser, in our scene. */
async function openVisualiser(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'See it in a room' }).click();
  const visualiser = page.getByRole('region', { name: 'See it in a room' });
  await expect(visualiser).toBeVisible();
  const room = visualiser.getByRole('radio', { name: SCENE });
  if (await room.count()) await room.check();
  await drawn(visualiser);
  return visualiser;
}

/**
 * Opens the page until its visualiser offers our scene (the site caches its rooms a minute, and a
 * signed-in customer gets the button without any room, for a photo of their own), then opens the
 * page afresh with the visualiser closed. `fresh` runs just before that last visit.
 */
async function withVisualiser(page: Page, path: string, fresh?: () => void) {
  await expect(async () => {
    await page.goto(path);
    await page.getByRole('button', { name: 'See it in a room' }).click({ timeout: 5_000 });
    const visualiser = page.getByRole('region', { name: 'See it in a room' });
    await expect(visualiser.getByText(SCENE, { exact: true })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 150_000, intervals: [2_000, 5_000] });
  // Off the page first, so none of the open visualiser's requests is counted as the next load's.
  await page.goto('about:blank');
  fresh?.();
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'See it in a room' })).toBeVisible();
}

/** Saves what the visualiser shows to a new board of this name. */
async function saveToNewBoard(visualiser: Locator, title: string, name: string) {
  const board = visualiser.getByLabel('Board', { exact: true });
  if (await board.count()) await board.selectOption('new');
  await visualiser.getByLabel(/New board’s name/).fill(name);
  await visualiser.getByRole('button', { name: `Save ${title} to a board` }).click();
}

test('the product page lays the tile at its size, switches to its variant and saves it @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const token = await customerSession(context, CUSTOMER, WEB);
  const seen: string[] = [];
  page.on('request', (request) => seen.push(request.url()));
  await withVisualiser(page, `/products/${TILE.slug}?sku=${BIG}`, () => seen.splice(0));

  // V7: nothing of the visualiser loads with the page; the LCP is the page's own.
  await expect(page.locator('canvas')).toHaveCount(0);
  const media = (
    await coreApi(token).GET('/v1/catalogue/visualiser/textures', {
      params: { query: { product: TILE.slug } },
    })
  ).data?.products[0]?.textures.flatMap((t) => (t.image ? [t.image.medium ?? t.image.url] : []));
  expect(media?.length).toBeGreaterThan(0);
  expect(seen.filter((url) => media!.includes(url))).toEqual([]);
  expect(seen.filter((url) => url.includes('/api/visualiser/'))).toEqual([]);
  const lcpInVisualiser = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        new PerformanceObserver((list) => {
          const last = list.getEntries().at(-1) as
            (PerformanceEntry & { element?: Element }) | undefined;
          resolve(Boolean(last?.element?.closest('[data-slot="visualiser-launch"]')));
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(() => resolve(false), 2_000);
      }),
  );
  expect(lcpInVisualiser).toBe(false);

  const visualiser = await openVisualiser(page);
  const floor = visualiser.locator('[data-surface="floor"]');
  // V5: a 600 mm tile repeats 4000 / 600 times across the 4 m floor, 3000 / 600 down.
  await expect(floor).toHaveAttribute('data-product', TILE.slug);
  await expect(floor).toHaveAttribute('data-tiles-across', '6.67');
  await expect(floor).toHaveAttribute('data-tiles-down', '5.00');
  await expect(visualiser.getByRole('img')).toHaveAttribute(
    'aria-label',
    /Floor: E2E visualiser oak tile, 6\.67 tiles across/,
  );

  // Switching to the 300 mm variant halves the tile, so twice as many fit.
  await visualiser.getByLabel('Floor', { exact: true }).selectOption(`${TILE.slug}~${SMALL}`);
  await expect(floor).toHaveAttribute('data-sku', SMALL);
  await expect(floor).toHaveAttribute('data-tiles-across', '13.33');
  await drawn(visualiser);
  await noSeriousViolations(page);

  const name = `Visualiser ${Date.now().toString(36)}`;
  await saveToNewBoard(visualiser, TILE.title, name);
  await expect(page).toHaveURL(/[?&]board=saved/);
  const boards = (await coreApi(token).GET('/v1/me/boards')).data?.boards ?? [];
  const made = boards.find((b) => b.name === name);
  expect(made, boards.map((b) => b.name).join(', ')).toBeTruthy();
  const board = await coreApi(token).GET('/v1/me/boards/{boardId}', {
    params: { path: { boardId: made!.id } },
  });
  expect(board.data?.items.map((i) => [i.productSlug, i.sku])).toEqual([[TILE.slug, SMALL]]);
});

test('a board places two products on two surfaces and saves one to another board @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  const token = await customerSession(context, CUSTOMER, WEB);
  const made = await coreApi(token).POST('/v1/me/boards', {
    body: {
      name: `Room ideas ${Date.now().toString(36)}`,
      items: [{ productSlug: TILE.slug, sku: BIG }, { productSlug: PAPER.slug }],
    },
  });
  expect(made.data, JSON.stringify(made.error)).toBeTruthy();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withVisualiser(page, `/account/boards/${made.data!.board.id}`);

  const visualiser = await openVisualiser(page);
  const floor = visualiser.locator('[data-surface="floor"]');
  const wall = visualiser.locator('[data-surface="back_wall"]');
  // Both of the board's products are laid where they fit: the tile on the floor, the wallpaper on
  // the wall (the board lists the wallpaper first, as it was saved last).
  await expect(floor).toHaveAttribute('data-product', TILE.slug);
  await expect(floor).toHaveAttribute('data-tiles-across', '6.67');
  await expect(wall).toHaveAttribute('data-product', PAPER.slug);
  // A 530 mm wide roll across the 4 m wall, 640 mm repeats down its 2.7 m.
  await expect(wall).toHaveAttribute('data-tiles-across', '7.55');
  await expect(wall).toHaveAttribute('data-tiles-down', '4.22');
  await expect(floor).toHaveAttribute('data-product', TILE.slug);
  await drawn(visualiser);
  await noSeriousViolations(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `page wider than the screen by ${overflow}px`).toBeLessThanOrEqual(0);

  // Closing gives focus back to the button; reopening keeps working.
  await visualiser.getByRole('button', { name: 'Close the visualiser' }).click();
  await expect(page.getByRole('button', { name: 'See it in a room' })).toBeFocused();
  const again = await openVisualiser(page);
  // With the tile taken off the floor, the wallpaper is what the room shows, so it is saved.
  await again.getByLabel('Floor', { exact: true }).selectOption('');
  await expect(again.locator('[data-surface="floor"]')).toHaveAttribute('data-product', '');
  await expect(again.locator('[data-surface="back_wall"]')).toHaveAttribute(
    'data-product',
    PAPER.slug,
  );

  const name = `Walls ${Date.now().toString(36)}`;
  await saveToNewBoard(again, PAPER.title, name);
  await expect(page).toHaveURL(new RegExp(`/account/boards/${made.data!.board.id}\\?board=saved`));
  await expect(page.getByText('Saved to your board.')).toBeVisible();
  const boards = (await coreApi(token).GET('/v1/me/boards')).data?.boards ?? [];
  const saved = boards.find((b) => b.name === name);
  expect(saved?.itemCount).toBe(1);
  const board = await coreApi(token).GET('/v1/me/boards/{boardId}', {
    params: { path: { boardId: saved!.id } },
  });
  expect(board.data?.items.map((i) => i.productSlug)).toEqual([PAPER.slug]);
});
