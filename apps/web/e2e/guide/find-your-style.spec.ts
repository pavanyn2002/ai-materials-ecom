// The guide's style flow: a customer takes the style quiz and reads their style, then sees a tile
// laid in a room at its real size, switches to its smaller size and saves it to a board. Derived
// from style-quiz.spec.ts (the quiz's photos made through Ops' API, the quiz answered liking
// Scandinavian rooms) and visualiser.spec.ts (a category of sized surfaces, a tile with a texture
// for each size, a scene with a floor, the visualiser opened, switched and saved to a new board).
import { guidePhoto, guideTexture } from '@brand/site-ui/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { coreApi, customerSession, photo, staffToken } from '../stack';
import { catalogueImage, guide, WEB } from './guide-kit';

type Api = ReturnType<typeof coreApi>;

const STYLE = 'scandinavian';
/** The quiz shows at most 3 photos of a style and needs 12, so four styles of three. */
const DECK_STYLES = [STYLE, 'modern', 'industrial', 'boho'];
const PER_STYLE = 3;
const ROOMS = ['living', 'bedroom', 'kitchen'];
const CATEGORY = 'guide-floor-finishes';
const TILE = { slug: 'guide-oak-look-floor-tile', title: 'Oak-look wooden plank tile' };
const BIG = 'GD-OAK-600';
const SMALL = 'GD-OAK-300';
const SCENE = 'Bright living room';

/** The scene's floor (4 × 3 m) and back wall (4 × 2.7 m), as visualiser.spec.ts marks them. */
const FLOOR = {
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
};
const WALL = {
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
};

/**
 * A public file of this purpose, uploaded and processed by Media: a room photo, or for a texture
 * an oak-look tile, so the quiz and the visualiser show real pictures.
 */
async function readyFile(api: Api, token: string, purpose: 'catalogue_image' | 'product_texture') {
  const body = purpose === 'product_texture' ? guideTexture() : guidePhoto();
  const mediaId = await photo(token, purpose, undefined, body);
  await expect(async () => {
    const { data } = await api.GET('/v1/media/{mediaId}', { params: { path: { mediaId } } });
    expect(data?.status).toBe('ready');
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  return mediaId;
}

/** Three active photos for each of four styles, made once and reused (style-quiz.spec.ts). */
async function deckPhotos(api: Api, token: string): Promise<Map<string, string>> {
  const listed = (await api.GET('/admin/growth/style-images')).data?.images ?? [];
  for (const style of DECK_STYLES) {
    const mine = listed.filter((i) => i.style === style && i.status === 'active' && i.url);
    for (let n = mine.length; n < PER_STYLE; n += 1) {
      const mediaId = await readyFile(api, token, 'catalogue_image');
      const added = await api.POST('/admin/growth/style-images', {
        body: { mediaId, style, room: ROOMS[n % ROOMS.length]!, alt: `A ${style} ${ROOMS[n % 3]}` },
      });
      expect(added.response.status, JSON.stringify(added.error)).toBe(201);
    }
  }
  const images = (await api.GET('/admin/growth/style-images')).data?.images ?? [];
  return new Map(images.flatMap((i) => (i.url ? [[i.url, i.style] as const] : [])));
}

/** The sized category, the tile in two sizes with a texture each, and the scene. */
async function visualiserData(api: Api, token: string) {
  await api.POST('/admin/pricing/tax-rates', {
    body: { code: '69072100', rateBps: 1800, effectiveFrom: new Date().toISOString() },
  });
  const listed = (await api.GET('/admin/catalogue/categories')).data?.categories ?? [];
  let categoryId = listed.find((c) => c.slug === CATEGORY)?.id;
  if (!categoryId) {
    const made = await api.POST('/admin/catalogue/categories', {
      body: {
        slug: CATEGORY,
        name: 'Floor finishes',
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
    categoryId = made.data!.id;
  }
  const imported = await api.POST('/admin/catalogue/import', {
    body: {
      dryRun: false,
      products: [
        {
          categoryId,
          slug: TILE.slug,
          title: TILE.title,
          brand: 'Kaveri Ceramics',
          description: 'A matt porcelain plank with the grain and warmth of oak.',
          hsn: '69072100',
          attributes: {},
          imageIds: [await catalogueImage(api, TILE.title)],
          variants: [
            { sku: BIG, attributes: { size: '600 x 600 mm' } },
            { sku: SMALL, attributes: { size: '300 x 300 mm' } },
          ],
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
  const view = await api.GET('/admin/catalogue/products/{id}', {
    params: { path: { id: productId! } },
  });
  const small = view.data?.product.variants.find((v) => v.sku === SMALL)?.id;
  expect(small, 'the 300 mm variant').toBeTruthy();
  const image = await readyFile(api, token, 'product_texture');
  for (const body of [
    { material: 'tile', mediaId: image, widthMm: 600, heightMm: 600 },
    { variantId: small, material: 'tile', mediaId: image, widthMm: 300, heightMm: 300 },
  ]) {
    const set = await api.PUT('/admin/catalogue/products/{id}/textures', {
      params: { path: { id: productId! } },
      body: body as never,
    });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
  }
  const scenes = (await api.GET('/admin/catalogue/visualiser/scenes')).data?.scenes ?? [];
  const found = scenes.find((s) => s.name === SCENE);
  const imageId = found?.imageId ?? (await readyFile(api, token, 'catalogue_image'));
  const scene = {
    name: SCENE,
    room: 'living' as const,
    imageId,
    position: 0,
    surfaces: [FLOOR, WALL],
  };
  const saved = found
    ? await api.PUT('/admin/catalogue/visualiser/scenes/{id}', {
        params: { path: { id: found.id } },
        body: scene,
      })
    : await api.POST('/admin/catalogue/visualiser/scenes', { body: scene });
  expect(saved.data, JSON.stringify(saved.error)).toBeTruthy();
  if (saved.data!.status !== 'active') {
    const live = await api.POST('/admin/catalogue/visualiser/scenes/{id}/status', {
      params: { path: { id: saved.data!.id } },
      body: { status: 'active' },
    });
    expect(live.data?.status, JSON.stringify(live.error)).toBe('active');
  }
}

/** The room drawn on the canvas; a failed draw names its reason (`data-reason`). */
async function drawn(visualiser: Locator) {
  const stage = visualiser.locator('[data-slot="visualiser-stage"]');
  await expect(stage).not.toHaveAttribute('data-state', 'loading');
  const reason = await stage.getAttribute('data-reason');
  expect(await stage.getAttribute('data-state'), `the room was not drawn: ${reason}`).toBe('ready');
}

/** Opens the product page until its visualiser offers the scene (rooms are cached a minute). */
async function openVisualiser(page: Page, path: string): Promise<Locator> {
  const visualiser = page.getByRole('region', { name: 'See it in a room' });
  await expect(async () => {
    await page.goto(path);
    await page.getByRole('button', { name: 'See it in a room' }).click({ timeout: 5_000 });
    await expect(visualiser.getByText(SCENE, { exact: true })).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 150_000, intervals: [2_000, 5_000] });
  const room = visualiser.getByRole('radio', { name: SCENE });
  if (await room.count()) await room.check();
  await drawn(visualiser);
  return visualiser;
}

test('find your style: the style quiz, then a tile seen in a room and saved to a board @materials', async ({
  page,
  context,
}) => {
  test.setTimeout(300_000);
  const shot = guide(page, 'find-your-style');
  const staff = await staffToken();
  const ops = coreApi(staff);
  const styleByUrl = await deckPhotos(ops, staff);
  await visualiserData(ops, staff);
  const token = await customerSession(context, `nisha.kulkarni.${Date.now()}@example.com`, WEB);
  await page.emulateMedia({ reducedMotion: 'reduce' });

  // The quiz: like every Scandinavian room, pass on the rest (style-quiz.spec.ts `takeQuiz`).
  await page.goto('/style?retake=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Find your style' })).toBeVisible();
  await shot(
    'Take the style quiz',
    'Not sure what you like? The quiz shows you photos of rooms one at a time. Like the ones you would live in and pass on the rest.',
  );
  const like = page.getByRole('button', { name: /^Like/ });
  let answered = 0;
  while (await like.isVisible()) {
    const url = await page.locator('[data-slot="style-quiz-card"] img').getAttribute('src');
    const liked = styleByUrl.get(url ?? '') === STYLE;
    await page.getByRole('button', { name: liked ? /^Like/ : /^Pass/ }).click();
    answered += 1;
    await expect(page.getByRole('progressbar')).toHaveAttribute('value', String(answered));
  }
  expect(answered).toBeGreaterThanOrEqual(12);
  await page.getByRole('button', { name: 'See my style' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your style' })).toBeVisible();
  await expect(page.locator('[data-slot="style-result-title"]')).toHaveText('Scandinavian');
  await shot(
    'Read your style',
    'The quiz names your style from the rooms you liked. The platform then shows you products and collections in that style first, and a design request starts with it filled in.',
  );

  await page.goto('/account/style');
  await expect(page.locator('[data-slot="style-result-title"]')).toHaveText('Scandinavian');
  await shot(
    'Keep or change your style',
    'Your style is kept in your account. Take the quiz again whenever your taste changes, or delete it.',
  );

  // The visualiser on the product page (visualiser.spec.ts).
  const visualiser = await openVisualiser(page, `/products/${TILE.slug}?sku=${BIG}`);
  const floor = visualiser.locator('[data-surface="floor"]');
  await expect(floor).toHaveAttribute('data-product', TILE.slug);
  await expect(floor).toHaveAttribute('data-tiles-across', '6.67');
  await shot(
    'See a tile in a room',
    'On a tile’s page, press “See it in a room” to lay it on the floor of a sample room at its real size, so you can judge how it will look.',
    { target: visualiser },
  );

  await visualiser.getByLabel('Floor', { exact: true }).selectOption(`${TILE.slug}~${SMALL}`);
  await expect(floor).toHaveAttribute('data-sku', SMALL);
  await expect(floor).toHaveAttribute('data-tiles-across', '13.33');
  await drawn(visualiser);
  await shot(
    'Try another size',
    'Switch to another size of the same tile and the room is redrawn at once: smaller tiles, more joints.',
    { target: visualiser },
  );

  const name = 'Living room floor';
  const board = visualiser.getByLabel('Board', { exact: true });
  if (await board.count()) await board.selectOption('new');
  await visualiser.getByLabel(/New board’s name/).fill(name);
  await visualiser.getByRole('button', { name: `Save ${TILE.title} to a board` }).click();
  await expect(page).toHaveURL(/[?&]board=saved/);
  const boards = (await coreApi(token).GET('/v1/me/boards')).data?.boards ?? [];
  const made = boards.find((b) => b.name === name);
  expect(made, boards.map((b) => b.name).join(', ')).toBeTruthy();

  await page.goto(`/account/boards/${made!.id}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await shot(
    'Keep it on a board',
    'Save what you like to a board, with the size you chose. Boards collect ideas room by room, and you can put a board’s items in your cart later.',
    { fullPage: true },
  );
});
