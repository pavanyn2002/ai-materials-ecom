// The room visualiser through the API (docs/design/room-visualiser.md §8): Ops' scenes and textures
// are permission-checked and audited (V6); a scene goes active only with a ready photo and a
// surface (V1), its surfaces checked (V2); a texture is paint or an image with its size (V3) and
// the storefront sees only live products, active variants and ready images (V4).
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueVariants, mediaObjects } from './schema';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const admin = () => h.client('staff-admin');
const support = () => h.client('staff-support');
const anon = () => h.client();

/** A platform file as Media leaves it: ready with its variants, or still being processed. */
async function media(
  purpose: 'catalogue_image' | 'product_texture',
  status: 'ready' | 'uploaded' = 'ready',
): Promise<string> {
  const id = newId('med');
  const key = `public/${purpose}/2026/10/${id}`;
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose,
    ownerKind: 'platform',
    ownerId: '',
    storageKey: key,
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    status,
    variants:
      status === 'ready' ? { thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` } : null,
    createdBy: 'usr_test',
    createdAt: h.clock.now(),
    updatedAt: h.clock.now(),
  });
  return id;
}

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
  materials: ['wallpaper' as const, 'paint' as const, 'tile' as const],
  corners: [
    [0.3, 0.1],
    [0.7, 0.1],
    [0.7, 0.55],
    [0.3, 0.55],
  ],
  widthMm: 4000,
  heightMm: 2700,
};

const audits = (action: string) =>
  h.service.db.select().from(auditLog).where(like(auditLog.action, action));

async function scene(body: Record<string, unknown> = {}) {
  const res = await admin().POST('/admin/catalogue/visualiser/scenes', {
    body: {
      name: 'Bright living room',
      room: 'living',
      imageId: await media('catalogue_image'),
      surfaces: [FLOOR, WALL],
      ...body,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const setScene = (id: string, status: 'draft' | 'active' | 'retired') =>
  admin().POST('/admin/catalogue/visualiser/scenes/{id}/status', {
    params: { path: { id } },
    body: { status },
  });

/** An active product with two sizes of tile, in a live category. */
async function tiles(slug = 'oak-look-tile') {
  const now = h.clock.now().toISOString();
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: now },
  });
  const categories = await admin().GET('/admin/catalogue/categories');
  const found = categories.data?.categories.find((c) => c.slug === 'floor-tiles');
  const categoryId =
    found?.id ??
    (
      await admin().POST('/admin/catalogue/categories', {
        body: {
          slug: 'floor-tiles',
          name: 'Floor tiles',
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
  const made = await admin().POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug,
      title: 'Oak look floor tile',
      brand: 'Kajaria',
      hsn: '69072100',
      variants: [
        { sku: `${slug.toUpperCase()}-600`, attributes: { size: '600 x 600' } },
        { sku: `${slug.toUpperCase()}-300`, attributes: { size: '300 x 300' } },
      ],
    } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  const product = made.data!.product;
  const active = await admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id: product.id } },
    body: { status: 'active' },
  });
  expect(active.response.status, JSON.stringify(active.error)).toBe(200);
  return {
    id: product.id,
    slug,
    big: product.variants[0]!.id,
    small: product.variants[1]!.id,
  };
}

const setTexture = (productId: string, body: Record<string, unknown>) =>
  admin().PUT('/admin/catalogue/products/{id}/textures', {
    params: { path: { id: productId } },
    body: body as never,
  });

const publicTextures = (...slugs: string[]) =>
  anon().GET('/v1/catalogue/visualiser/textures', {
    params: { query: { product: slugs.length === 1 ? slugs[0]! : slugs } },
  });

/** Scenes and textures show the products catalogue, Materials' (editions.md §2.2): where the default edition has it. */
const describeProducts = describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.products'));

describeProducts('Ops’ scenes (V1, V2, V6)', () => {
  it('are permission-checked and audited, made as drafts', async () => {
    const imageId = await media('catalogue_image');
    const body = { name: 'Kitchen', room: 'kitchen' as const, imageId, surfaces: [FLOOR] };
    expect(
      (await anon().POST('/admin/catalogue/visualiser/scenes', { body })).response.status,
    ).toBe(401);
    expect(
      (await support().POST('/admin/catalogue/visualiser/scenes', { body })).response.status,
    ).toBe(403);
    expect((await support().GET('/admin/catalogue/visualiser/scenes')).response.status).toBe(200);
    expect(
      (await h.client('household-owner').GET('/admin/catalogue/visualiser/scenes')).response.status,
    ).toBe(403);

    const made = await scene();
    expect(made).toMatchObject({
      status: 'draft',
      room: 'living',
      image: { url: expect.any(String), thumb: expect.any(String) },
    });
    expect(made.surfaces.map((s) => s.key)).toEqual(['floor', 'back_wall']);
    expect(await audits('catalogue.scene.created')).toHaveLength(1);
  });

  it('checks the surfaces and keeps corners to four decimals', async () => {
    const reversed = await admin().POST('/admin/catalogue/visualiser/scenes', {
      body: {
        name: 'Wrong way round',
        room: 'living',
        imageId: await media('catalogue_image'),
        surfaces: [{ ...FLOOR, corners: [...FLOOR.corners].reverse() }],
      },
    });
    expect(reversed.response.status).toBe(422);
    expect(reversed.error?.error.code).toBe('SCENE_INVALID');
    expect(JSON.stringify(reversed.error?.error.details)).toContain('corners_order');

    const paintedFloor = await admin().POST('/admin/catalogue/visualiser/scenes', {
      body: {
        name: 'Painted floor',
        room: 'living',
        imageId: await media('catalogue_image'),
        surfaces: [{ ...FLOOR, materials: ['paint'] }],
      },
    });
    expect(paintedFloor.error?.error.code).toBe('SCENE_INVALID');

    const notAPhoto = await admin().POST('/admin/catalogue/visualiser/scenes', {
      body: { name: 'Texture', room: 'living', imageId: await media('product_texture') },
    });
    expect(notAPhoto.error?.error.code).toBe('MEDIA_UNKNOWN');

    const precise = await scene({
      surfaces: [
        {
          ...FLOOR,
          corners: [
            [0.300004, 0.55],
            [0.7, 0.55],
            [0.95, 0.95],
            [0.05, 0.95],
          ],
        },
      ],
    });
    expect(precise.surfaces[0]!.corners[0]).toEqual([0.3, 0.55]);
  });

  it('go active only with a ready photo and a surface, then retire and come back', async () => {
    const empty = await scene({ surfaces: [] });
    expect((await setScene(empty.id, 'active')).error?.error.code).toBe('SCENE_INVALID');

    const unready = await scene({ imageId: await media('catalogue_image', 'uploaded') });
    expect(unready.image).toBeNull();
    const refused = await setScene(unready.id, 'active');
    expect(refused.response.status).toBe(409);
    expect(refused.error?.error.code).toBe('SCENE_PHOTO_NOT_READY');

    const made = await scene();
    expect((await setScene(made.id, 'active')).data?.status).toBe('active');
    // An active scene's edit must keep it showable (V1).
    const emptied = await admin().PUT('/admin/catalogue/visualiser/scenes/{id}', {
      params: { path: { id: made.id } },
      body: { name: made.name, room: 'living', imageId: made.imageId, surfaces: [] },
    });
    expect(emptied.error?.error.code).toBe('SCENE_INVALID');
    const renamed = await admin().PUT('/admin/catalogue/visualiser/scenes/{id}', {
      params: { path: { id: made.id } },
      body: {
        name: 'Sunny living room',
        room: 'living',
        imageId: made.imageId,
        position: 5,
        surfaces: [WALL],
      },
    });
    expect(renamed.data).toMatchObject({
      name: 'Sunny living room',
      position: 5,
      status: 'active',
    });

    expect((await setScene(made.id, 'draft')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await setScene(made.id, 'retired')).data?.status).toBe('retired');
    expect((await setScene(made.id, 'active')).data?.status).toBe('active');
    expect(await audits('catalogue.scene.status_changed')).toHaveLength(3);
    expect(await audits('catalogue.scene.updated')).toHaveLength(1);

    const missing = await admin().GET('/admin/catalogue/visualiser/scenes/{id}', {
      params: { path: { id: newId('vsc') } },
    });
    expect(missing.response.status).toBe(404);
  });

  it('shows the storefront only active scenes with a ready photo, in Ops’ order', async () => {
    const second = await scene({ name: 'B bedroom', room: 'master_bedroom', position: 20 });
    const first = await scene({ name: 'A living room', position: 10 });
    const draft = await scene({ name: 'Draft room' });
    const retired = await scene({ name: 'Old room' });
    for (const s of [first, second, retired]) await setScene(s.id, 'active');
    await setScene(retired.id, 'retired');

    const res = await anon().GET('/v1/catalogue/visualiser/scenes');
    expect(res.response.status).toBe(200);
    expect(res.data?.scenes.map((s) => s.id)).toEqual([first.id, second.id]);
    expect(res.data?.scenes.map((s) => s.id)).not.toContain(draft.id);
    expect(res.data?.scenes[0]).toMatchObject({
      name: 'A living room',
      image: { medium: expect.stringContaining('.medium.webp') },
      surfaces: [{ key: 'floor', widthMm: 4000 }, { key: 'back_wall' }],
    });
  });
});

describeProducts('products’ textures (V3, V4, V6)', () => {
  it('set a product’s and a variant’s texture, replace and remove them, audited', async () => {
    const p = await tiles();
    const texture = await media('product_texture');
    const body = { material: 'tile', mediaId: texture, widthMm: 600, heightMm: 600 };
    expect(
      (
        await support().PUT('/admin/catalogue/products/{id}/textures', {
          params: { path: { id: p.id } },
          body: body as never,
        })
      ).response.status,
    ).toBe(403);

    const own = await setTexture(p.id, body);
    expect(own.response.status, JSON.stringify(own.error)).toBe(200);
    expect(own.data).toMatchObject({
      variantId: null,
      widthMm: 600,
      image: { url: expect.any(String) },
    });
    const replaced = await setTexture(p.id, { ...body, widthMm: 1200, heightMm: 600 });
    expect(replaced.data?.id).toBe(own.data?.id);
    const small = await setTexture(p.id, {
      ...body,
      variantId: p.small,
      mediaId: await media('product_texture'),
      widthMm: 300,
      heightMm: 300,
    });
    expect(small.data?.variantId).toBe(p.small);

    const listed = await support().GET('/admin/catalogue/products/{id}/textures', {
      params: { path: { id: p.id } },
    });
    expect(listed.data?.textures.map((t) => [t.variantId, t.widthMm])).toEqual([
      [null, 1200],
      [p.small, 300],
    ]);
    expect(await audits('catalogue.texture.set')).toHaveLength(3);

    const removed = await admin().DELETE('/admin/catalogue/products/{id}/textures/{textureId}', {
      params: { path: { id: p.id, textureId: small.data!.id } },
    });
    expect(removed.response.status).toBe(204);
    const again = await admin().DELETE('/admin/catalogue/products/{id}/textures/{textureId}', {
      params: { path: { id: p.id, textureId: small.data!.id } },
    });
    expect(again.response.status).toBe(404);
    expect(await audits('catalogue.texture.removed')).toHaveLength(1);
  });

  it('refuse a mixed shape, another product’s variant, and a file that is not a texture', async () => {
    const p = await tiles();
    const other = await tiles('grey-stone-tile');
    const texture = await media('product_texture');
    const mixed = await setTexture(p.id, {
      material: 'paint',
      colour: '#d9cbb5',
      mediaId: texture,
    });
    expect(mixed.error?.error.code).toBe('TEXTURE_INVALID');
    const sizeless = await setTexture(p.id, { material: 'tile', mediaId: texture });
    expect(sizeless.error?.error.code).toBe('TEXTURE_INVALID');
    const foreign = await setTexture(p.id, {
      material: 'tile',
      mediaId: texture,
      widthMm: 600,
      heightMm: 600,
      variantId: other.big,
    });
    expect(foreign.error?.error.code).toBe('VARIANT_UNKNOWN');
    const photo = await setTexture(p.id, {
      material: 'tile',
      mediaId: await media('catalogue_image'),
      widthMm: 600,
      heightMm: 600,
    });
    expect(photo.error?.error.code).toBe('MEDIA_UNKNOWN');
    const nobody = await setTexture(newId('prd'), { material: 'paint', colour: '#d9cbb5' });
    expect(nobody.response.status).toBe(404);
    const painted = await setTexture(p.id, { material: 'paint', colour: '#d9cbb5' });
    expect(painted.data).toMatchObject({ material: 'paint', image: null, widthMm: null });
  });

  it('show the storefront only live products, active variants and ready images', async () => {
    const p = await tiles();
    const draft = await tiles('draft-tile');
    await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: draft.id } },
      body: { status: 'draft' },
    });
    await setTexture(p.id, {
      material: 'tile',
      mediaId: await media('product_texture'),
      widthMm: 600,
      heightMm: 600,
    });
    await setTexture(p.id, {
      variantId: p.small,
      material: 'tile',
      mediaId: await media('product_texture'),
      widthMm: 300,
      heightMm: 300,
    });
    await setTexture(p.id, {
      variantId: p.big,
      material: 'tile',
      mediaId: await media('product_texture', 'uploaded'),
      widthMm: 600,
      heightMm: 600,
    });
    await setTexture(draft.id, { material: 'paint', colour: '#d9cbb5' });

    const res = await publicTextures(p.slug, draft.slug, 'no-such-product');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.products.map((x) => x.slug)).toEqual([p.slug]);
    const textures = res.data!.products[0]!.textures;
    expect(textures.map((t) => [t.sku, t.widthMm])).toEqual([
      [null, 600],
      [`${p.slug.toUpperCase()}-300`, 300],
    ]);
    expect(textures[0]!.image?.medium).toContain('.medium.webp');

    // A discontinued variant's texture goes; the product's own stays.
    await h.service.db
      .update(catalogueVariants)
      .set({ status: 'discontinued' })
      .where(eq(catalogueVariants.id, p.small));
    const after = await publicTextures(p.slug);
    expect(after.data?.products[0]?.textures.map((t) => t.sku)).toEqual([null]);
  });
});

describe('the product_texture purpose (media.md §2.1)', () => {
  it('is uploaded by catalogue staff only', async () => {
    const body = { purpose: 'product_texture' as const, contentType: 'image/png', sizeBytes: 100 };
    const ok = await admin().POST('/v1/media/uploads', { body });
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(201);
    const refused = await support().POST('/v1/media/uploads', { body });
    expect(refused.error?.error.code).toBe('MEDIA_UPLOADER_NOT_ALLOWED');
    const customer = await h.client('household-owner').POST('/v1/media/uploads', { body });
    expect(customer.error?.error.code).toBe('MEDIA_UPLOADER_NOT_ALLOWED');
  });
});
