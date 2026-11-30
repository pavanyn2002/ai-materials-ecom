// Catalogue through the API (docs/design/catalogue.md §3–§7): permissions, the tree rules, the
// plan's verify (required variant attributes, BIS under a Quality Control Order, the quality
// score), versions, SKUs, audit and events, public reads and the Ops import.
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueCollections, catalogueVariants, mediaObjects, outboxEvents } from './schema';
import { createCatalogueService, seedCatalogue, SEED_CATEGORIES } from '../src/modules/catalogue';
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
const anon = () => h.client();

const TILE_ATTRIBUTES = [
  {
    key: 'material',
    label: 'Material',
    type: 'enum' as const,
    options: ['ceramic', 'vitrified'],
    level: 'product' as const,
    required: true,
    facet: true,
  },
  {
    key: 'finish',
    label: 'Finish',
    type: 'enum' as const,
    options: ['matt', 'glossy'],
    level: 'variant' as const,
    required: true,
    facet: true,
  },
  {
    key: 'size',
    label: 'Size',
    type: 'text' as const,
    level: 'variant' as const,
    required: true,
    facet: false,
  },
];

async function category(
  slug: string,
  extra: Record<string, unknown> = {},
): Promise<{ id: string; slug: string }> {
  const res = await admin().POST('/admin/catalogue/categories', {
    body: { slug, name: slug.replace('-', ' '), ...extra } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data as { id: string; slug: string };
}

async function taxRate(code: string) {
  const res = await admin().POST('/admin/pricing/tax-rates', {
    body: { code, rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  expect(res.response.status).toBe(201);
}

/** A ready, platform-owned catalogue image, as Media leaves it after the variants job. */
async function image(): Promise<string> {
  const id = newId('med');
  const key = `public/catalogue_image/2026/10/${id}`;
  await h.service.db.insert(mediaObjects).values({
    id,
    purpose: 'catalogue_image',
    ownerKind: 'platform',
    ownerId: '',
    storageKey: key,
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    status: 'ready',
    variants: { thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` },
    createdBy: 'usr_test',
    createdAt: h.clock.now(),
    updatedAt: h.clock.now(),
  });
  return id;
}

const variant = (sku: string, finish = 'glossy', size = '600 x 600') => ({
  sku,
  attributes: { finish, size },
  gtin: null,
  mrpPaise: '150000',
  netQuantity: '1.440',
  netQuantityUnit: 'm2' as const,
});

const tile = (categoryId: string, slug = 'statuario-600', extra: Record<string, unknown> = {}) => ({
  categoryId,
  slug,
  title: 'Vitrified floor tile, Statuario',
  brand: 'Kajaria',
  description: 'A large-format glazed vitrified tile for floors.',
  hsn: '69072100',
  attributes: { material: 'vitrified' },
  genericName: 'Floor tile',
  manufacturerName: 'Kajaria Ceramics Ltd',
  manufacturerAddress: 'Plot 1, Industrial Area, Morbi, Gujarat 363642',
  countryOfOrigin: 'IN',
  consumerCare: 'care@example.com, 1800 000 0000',
  variants: [variant('KAJ-STAT-600')],
  ...extra,
});

async function product(body: ReturnType<typeof tile>) {
  const res = await admin().POST('/admin/catalogue/products', { body: body as never });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const setStatus = (id: string, status: 'draft' | 'active' | 'archived') =>
  admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id } },
    body: { status },
  });

async function tilesCategory() {
  return category('tiles', { attributes: TILE_ATTRIBUTES, legalMetrology: true });
}

describe('permissions', () => {
  it('need catalogue:read to read and catalogue:manage to change; storefront reads are public', async () => {
    expect((await anon().GET('/admin/catalogue/categories')).response.status).toBe(401);
    expect((await h.client('org-owner').GET('/admin/catalogue/categories')).response.status).toBe(
      403,
    );
    expect(
      (await h.client('staff-support').GET('/admin/catalogue/categories')).response.status,
    ).toBe(200);
    const denied = await h.client('staff-support').POST('/admin/catalogue/categories', {
      body: { slug: 'tiles', name: 'Tiles' } as never,
    });
    expect(denied.response.status).toBe(403);
    expect((await anon().GET('/v1/catalogue/categories')).response.status).toBe(200);
  });
});

describe('the category tree (I6)', () => {
  it('nests three deep, keeps keys unique along the ancestry, and holds products in leaves', async () => {
    const root = await category('surfaces', { attributes: [TILE_ATTRIBUTES[0]] });
    const mid = await category('wall-surfaces', { parentId: root.id });
    const leaf = await category('wall-tiles', { parentId: mid.id });
    const deeper = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'too-deep', name: 'Too deep', parentId: leaf.id } as never,
    });
    expect(deeper.error?.error.code).toBe('CATEGORY_TOO_DEEP');

    const inherited = await admin().POST('/admin/catalogue/categories', {
      body: {
        slug: 'floor',
        name: 'Floor',
        parentId: root.id,
        attributes: [TILE_ATTRIBUTES[0]],
      } as never,
    });
    expect(inherited.error?.error.code).toBe('CATEGORY_INVALID');

    const parentTakesChildKey = await admin().PUT('/admin/catalogue/categories/{id}', {
      params: { path: { id: mid.id } },
      body: { slug: 'wall-surfaces', name: 'Wall', attributes: [TILE_ATTRIBUTES[0]] } as never,
    });
    expect(parentTakesChildKey.error?.error.code).toBe('CATEGORY_INVALID');

    await taxRate('6907');
    const inMid = await admin().POST('/admin/catalogue/products', {
      body: tile(mid.id) as never,
    });
    expect(inMid.error?.error.code).toBe('CATEGORY_NOT_LEAF');
    await product(tile(leaf.id));
    const childOfLeaf = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'sub', name: 'Sub', parentId: leaf.id } as never,
    });
    expect(childOfLeaf.error?.error.code).toBe('CATEGORY_TOO_DEEP');
    const tilesCat = await tilesCategory();
    await product(tile(tilesCat.id, 'other', { variants: [variant('OTHER-1')] }));
    const childOfTiles = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'sub', name: 'Sub', parentId: tilesCat.id } as never,
    });
    expect(childOfTiles.error?.error.code).toBe('CATEGORY_HAS_PRODUCTS');

    const taken = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'tiles', name: 'Again' } as never,
    });
    expect(taken.error?.error.code).toBe('SLUG_TAKEN');
    const halfBis = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'half', name: 'Half', bisScheme: 'licence' } as never,
    });
    expect(halfBis.error?.error.code).toBe('CATEGORY_INVALID');
  });

  it('archives only when nothing active hangs below, and restores under an active parent', async () => {
    await taxRate('6907');
    const root = await category('surfaces');
    const tiles = await category('tiles', {
      parentId: root.id,
      attributes: TILE_ATTRIBUTES,
    });
    const created = await product(tile(tiles.id));
    expect((await setStatus(created.product.id, 'active')).response.status).toBe(200);
    const archive = (id: string, status: 'active' | 'archived' = 'archived') =>
      admin().POST('/admin/catalogue/categories/{id}/status', {
        params: { path: { id } },
        body: { status },
      });
    expect((await archive(tiles.id)).error?.error.code).toBe('CATEGORY_IN_USE');
    expect((await archive(root.id)).error?.error.code).toBe('CATEGORY_IN_USE');
    await setStatus(created.product.id, 'archived');
    expect((await archive(tiles.id)).data?.status).toBe('archived');
    expect((await archive(tiles.id)).data?.status).toBe('archived');
    expect((await archive(root.id)).data?.status).toBe('archived');
    expect((await archive(tiles.id, 'active')).error?.error.code).toBe('CATEGORY_ARCHIVED');
    const underArchived = await admin().POST('/admin/catalogue/categories', {
      body: { slug: 'new', name: 'New', parentId: root.id } as never,
    });
    expect(underArchived.error?.error.code).toBe('CATEGORY_ARCHIVED');
    expect((await archive(root.id, 'active')).data?.status).toBe('active');
    expect((await archive(tiles.id, 'active')).data?.status).toBe('active');
    expect((await anon().GET('/v1/catalogue/categories')).data?.categories).toHaveLength(2);
  });
});

describe('publishing (I1–I5), the plan verify', () => {
  it('refuses a variant without its required attributes', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const bare = { ...variant('KAJ-STAT-601'), attributes: { finish: 'matt' } };
    const created = await product(
      tile(tiles.id, 'statuario', { variants: [variant('KAJ-STAT-600'), bare] }),
    );
    expect(created.problems).toEqual([
      {
        field: 'variants.KAJ-STAT-601.attributes.size',
        code: 'attribute_missing',
        message: 'Size is required.',
      },
    ]);
    const refused = await setStatus(created.product.id, 'active');
    expect(refused.response.status).toBe(422);
    expect(refused.error?.error).toMatchObject({
      code: 'PRODUCT_INVALID',
      details: { problems: [{ field: 'variants.KAJ-STAT-601.attributes.size' }] },
    });
  });

  it('refuses a product in a Quality Control Order category without a valid BIS licence', async () => {
    await taxRate('4412');
    const plywood = await category('plywood', {
      bisScheme: 'licence',
      bisStandard: 'IS 303',
      attributes: [
        {
          key: 'thickness',
          label: 'Thickness',
          type: 'number',
          unit: 'mm',
          level: 'variant',
          required: true,
          facet: true,
        },
      ],
    });
    const ply = (extra: Record<string, unknown>) => ({
      categoryId: plywood.id,
      slug: 'bwp-ply-18',
      title: 'BWP marine plywood 18 mm',
      hsn: '4412',
      variants: [{ sku: 'PLY-BWP-18', attributes: { thickness: 18 } }],
      ...extra,
    });
    const created = await product(ply({}) as never);
    const refused = await setStatus(created.product.id, 'active');
    expect(refused.error?.error).toMatchObject({
      code: 'PRODUCT_INVALID',
      details: { problems: [{ field: 'bisNumber', code: 'bis_missing' }] },
    });

    const expired = await admin().PUT('/admin/catalogue/products/{id}', {
      params: { path: { id: created.product.id } },
      body: {
        ...ply({ bisNumber: 'CM/L-1234567', bisValidUntil: '2026-10-12' }),
        version: 1,
      } as never,
    });
    expect(expired.data?.problems.map((p) => p.code)).toEqual(['bis_expired']);
    expect((await setStatus(created.product.id, 'active')).error?.error.code).toBe(
      'PRODUCT_INVALID',
    );

    const valid = await admin().PUT('/admin/catalogue/products/{id}', {
      params: { path: { id: created.product.id } },
      body: {
        ...ply({ bisNumber: 'CM/L-1234567', bisValidUntil: '2027-10-12' }),
        version: 2,
      } as never,
    });
    expect(valid.data?.problems).toEqual([]);
    const published = await setStatus(created.product.id, 'active');
    expect(published.data?.product).toMatchObject({ status: 'active', version: 4 });
    const page = await anon().GET('/v1/catalogue/products/{slug}', {
      params: { path: { slug: 'bwp-ply-18' } },
    });
    expect(page.data?.bis).toEqual({
      scheme: 'licence',
      standard: 'IS 303',
      number: 'CM/L-1234567',
      validUntil: '2027-10-12',
    });
    expect(page.data?.declarations).toBeNull();
  });

  it('explains each quality deduction', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const created = await product(tile(tiles.id));
    expect(created.quality).toEqual({
      score: 55,
      deductions: [
        { code: 'no_images', points: 30, message: 'Add photos: there are none.' },
        {
          code: 'short_description',
          points: 10,
          message: 'Describe the product in at least 120 characters.',
        },
        {
          code: 'no_barcode',
          points: 5,
          message: 'Add barcodes (GTIN) so sellers match the right variant.',
        },
      ],
    });
    const photo = await image();
    const better = await admin().PUT('/admin/catalogue/products/{id}', {
      params: { path: { id: created.product.id } },
      body: {
        ...tile(tiles.id, 'statuario-600', {
          imageIds: [photo],
          description: 'd'.repeat(130),
          variants: [{ ...variant('KAJ-STAT-600'), gtin: '8901234567890' }],
        }),
        version: 1,
      } as never,
    });
    expect(better.data?.quality).toEqual({
      score: 90,
      deductions: [{ code: 'few_images', points: 10, message: 'Add 2 more photos.' }],
    });
  });

  it('needs a GST rate for the HSN, found by its 6- or 4-digit prefix', async () => {
    const tiles = await tilesCategory();
    const created = await product(tile(tiles.id));
    expect(created.problems).toEqual([
      { field: 'hsn', code: 'hsn_rate_missing', message: 'No GST rate for HSN 69072100.' },
    ]);
    await taxRate('6907');
    expect((await setStatus(created.product.id, 'active')).data?.problems).toEqual([]);
  });
});

describe('product writes (I2, I8)', () => {
  it('checks the version, keeps SKUs to one product, and discontinues left-out variants', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const first = await product(tile(tiles.id));
    const id = first.product.id;
    const save = (version: number, extra: Record<string, unknown>) =>
      admin().PUT('/admin/catalogue/products/{id}', {
        params: { path: { id } },
        body: { ...tile(tiles.id, 'statuario-600', extra), version } as never,
      });

    const large = variant('KAJ-STAT-800', 'matt', '800 x 800');
    const two = await save(1, { variants: [variant('KAJ-STAT-600'), large] });
    expect(two.data?.product.variants.map((v) => [v.sku, v.status])).toEqual([
      ['KAJ-STAT-600', 'active'],
      ['KAJ-STAT-800', 'active'],
    ]);
    expect((await save(1, {})).error?.error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { version: 2 },
    });
    const one = await save(2, { variants: [large] });
    expect(one.data?.product.variants.map((v) => [v.sku, v.status])).toEqual([
      ['KAJ-STAT-800', 'active'],
      ['KAJ-STAT-600', 'discontinued'],
    ]);

    const other = await admin().POST('/admin/catalogue/products', {
      body: tile(tiles.id, 'other', { variants: [variant('KAJ-STAT-600')] }) as never,
    });
    expect(other.error?.error.code).toBe('SKU_TAKEN');
    const slugTaken = await admin().POST('/admin/catalogue/products', {
      body: tile(tiles.id, 'statuario-600', { variants: [variant('NEW-SKU-1')] }) as never,
    });
    expect(slugTaken.error?.error.code).toBe('SLUG_TAKEN');
    const badImage = await admin().POST('/admin/catalogue/products', {
      body: tile(tiles.id, 'pic', { imageIds: [newId('med')], variants: [] }) as never,
    });
    expect(badImage.error?.error.code).toBe('CATALOGUE_IMAGE_INVALID');

    // Active products stay valid: a save that breaks them is refused.
    expect((await setStatus(id, 'active')).response.status).toBe(200);
    const broken = await save(4, { attributes: {} });
    expect(broken.error?.error).toMatchObject({
      code: 'PRODUCT_INVALID',
      details: { problems: [{ field: 'attributes.material', code: 'attribute_missing' }] },
    });
    expect((await setStatus(id, 'active')).error?.error.code).toBe('INVALID_TRANSITION');

    const events = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'catalogue.product.changed.v1'));
    const data = events.map((e) => (e.envelope as { data: unknown }).data);
    expect(data).toEqual([
      { productId: id, categoryId: tiles.id, status: 'draft', version: 1 },
      { productId: id, categoryId: tiles.id, status: 'draft', version: 2 },
      { productId: id, categoryId: tiles.id, status: 'draft', version: 3 },
      { productId: id, categoryId: tiles.id, status: 'active', version: 4 },
    ]);
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'catalogue.product.%'));
    expect(audit.map((a) => a.action)).toEqual([
      'catalogue.product.created',
      'catalogue.product.updated',
      'catalogue.product.updated',
      'catalogue.product.status_changed',
    ]);
    const categoryEvents = await h.service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'catalogue.category.changed.v1'));
    expect(categoryEvents).toHaveLength(1);
  });

  it('never deletes or moves a variant (database guard)', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    await product(tile(tiles.id));
    const refusal = (pattern: RegExp) => ({
      cause: expect.objectContaining({ message: expect.stringMatching(pattern) }),
    });
    await expect(h.service.db.delete(catalogueVariants)).rejects.toMatchObject(
      refusal(/not deleted/),
    );
    await expect(
      h.service.db.update(catalogueVariants).set({ sku: 'OTHER-SKU' }),
    ).rejects.toMatchObject(refusal(/keeps its product/));
  });

  it('lists newest change first with problem counts and quality', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const a = await product(tile(tiles.id, 'a-tile'));
    h.clock.advance(1000);
    const b = await product(tile(tiles.id, 'b-tile', { variants: [] }));
    const list = await admin().GET('/admin/catalogue/products', {
      params: { query: { categoryId: tiles.id } },
    });
    expect(list.data?.products.map((p) => [p.id, p.problemCount, p.qualityScore])).toEqual([
      [b.product.id, 1, 60],
      [a.product.id, 0, 55],
    ]);
    expect(list.data?.next).toBeNull();
    const cursor = `${h.clock.now().toISOString()}|${b.product.id}`;
    const after = await admin().GET('/admin/catalogue/products', {
      params: { query: { cursor } },
    });
    expect(after.data?.products.map((p) => p.id)).toEqual([a.product.id]);
    const bad = await admin().GET('/admin/catalogue/products', {
      params: { query: { cursor: 'nonsense' } },
    });
    expect(bad.error?.error.code).toBe('CURSOR_INVALID');
    const missing = await admin().GET('/admin/catalogue/products/{id}', {
      params: { path: { id: newId('prd') } },
    });
    expect(missing.response.status).toBe(404);
  });
});

describe('the storefront (public reads)', () => {
  it('shows active products with ready images and declarations; drafts and archived are 404', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const photo = await image();
    const created = await product(tile(tiles.id, 'statuario-600', { imageIds: [photo] }));
    const page = () =>
      anon().GET('/v1/catalogue/products/{slug}', { params: { path: { slug: 'statuario-600' } } });
    expect((await page()).response.status).toBe(404);
    await setStatus(created.product.id, 'active');

    const shown = (await page()).data!;
    expect(shown).toMatchObject({
      title: 'Vitrified floor tile, Statuario',
      path: [{ slug: 'tiles', name: 'tiles' }],
      attributes: { material: 'vitrified' },
      declarations: { manufacturerName: 'Kajaria Ceramics Ltd', countryOfOrigin: 'IN' },
      bis: null,
      variants: [
        {
          // The buy box and the cart are keyed by the variant id (storefront.md §4).
          id: expect.stringMatching(/^var_/),
          sku: 'KAJ-STAT-600',
          mrpPaise: '150000',
          netQuantity: '1.440',
          netQuantityUnit: 'm2',
        },
      ],
    });
    expect(shown.images).toEqual([
      expect.objectContaining({
        id: photo,
        thumb: expect.stringMatching(/thumb\.webp$/),
        medium: expect.stringMatching(/medium\.webp$/),
      }),
    ]);
    expect(shown.attributeDefs.map((d) => [d.key, d.level])).toEqual([
      ['material', 'product'],
      ['finish', 'variant'],
      ['size', 'variant'],
    ]);

    const tree = await anon().GET('/v1/catalogue/categories');
    expect(tree.data?.categories).toEqual([
      expect.objectContaining({
        slug: 'tiles',
        facets: [
          expect.objectContaining({ key: 'material', options: ['ceramic', 'vitrified'] }),
          expect.objectContaining({ key: 'finish' }),
        ],
      }),
    ]);
    const listed = await anon().GET('/v1/catalogue/categories/{slug}/products', {
      params: { path: { slug: 'tiles' } },
    });
    expect(listed.data).toEqual({
      products: [
        expect.objectContaining({
          slug: 'statuario-600',
          variantCount: 1,
          image: expect.objectContaining({ id: photo }),
        }),
      ],
      next: null,
    });

    await setStatus(created.product.id, 'archived');
    expect((await page()).response.status).toBe(404);
    const missing = await anon().GET('/v1/catalogue/categories/{slug}/products', {
      params: { path: { slug: 'no-such' } },
    });
    expect(missing.response.status).toBe(404);
  });

  it('pages a category and its subcategories, 24 at a time', async () => {
    await taxRate('6907');
    const root = await category('surfaces');
    const tiles = await category('tiles', { parentId: root.id, attributes: TILE_ATTRIBUTES });
    const rows = Array.from({ length: 25 }, (_, i) =>
      tile(tiles.id, `tile-${i}`, { variants: [variant(`TILE-${i}`)] }),
    );
    const imported = await admin().POST('/admin/catalogue/import', {
      body: { products: rows } as never,
    });
    for (const r of imported.data!.results) await setStatus(r.productId!, 'active');
    const list = (cursor?: string) =>
      anon().GET('/v1/catalogue/categories/{slug}/products', {
        params: { path: { slug: 'surfaces' }, query: cursor ? { cursor } : {} },
      });
    const first = await list();
    expect(first.data?.products).toHaveLength(24);
    const second = await list(first.data!.next!);
    expect(second.data?.products).toHaveLength(1);
    expect(second.data?.next).toBeNull();
  });
});

describe('the Ops import (D16)', () => {
  it('dry-runs, creates drafts, re-runs idempotently and reports failed rows', async () => {
    await taxRate('6907');
    const tiles = await tilesCategory();
    const rows = [
      tile(tiles.id, 'a-tile', { variants: [variant('A-1')] }),
      tile(tiles.id, 'b-tile', { variants: [variant('B-1')], attributes: {} }),
    ];
    const run = (dryRun: boolean, products: unknown[] = rows) =>
      admin().POST('/admin/catalogue/import', { body: { dryRun, products } as never });
    const count = async () =>
      (await h.service.db.execute(sql`select count(*)::int as n from catalogue_products`)).rows[0];

    const dry = await run(true);
    expect(dry.data?.results.map((r) => [r.slug, r.outcome, r.problems.length])).toEqual([
      ['a-tile', 'create', 0],
      ['b-tile', 'create', 1],
    ]);
    expect(await count()).toEqual({ n: 0 });

    const real = await run(false);
    expect(real.data?.results.map((r) => [r.slug, r.outcome])).toEqual([
      ['a-tile', 'created'],
      ['b-tile', 'created'],
    ]);
    const again = await run(false);
    expect(again.data?.results.map((r) => r.outcome)).toEqual(['updated', 'updated']);
    expect(await count()).toEqual({ n: 2 });

    const clash = await run(false, [
      tile(tiles.id, 'c-tile', { variants: [variant('A-1')] }),
      tile(tiles.id, 'd-tile', { variants: [variant('D-1')] }),
    ]);
    expect(clash.data?.results.map((r) => [r.slug, r.outcome, r.error?.code ?? null])).toEqual([
      ['c-tile', 'failed', 'SKU_TAKEN'],
      ['d-tile', 'created', null],
    ]);
    expect((await run(true, [rows[0], rows[0]])).error?.error.code).toBe('IMPORT_INVALID');
  });
});

describe('the seed tree', () => {
  it('creates the PRD categories once', async () => {
    const service = createCatalogueService({
      db: h.service.db,
      clock: h.clock,
      ports: {
        gstRate: async () => undefined,
        publicImages: async () => [],
        productPhotos: async () => new Set(),
        adoptProductPhotos: async () => [],
        discardAdopted: async () => undefined,
        activeTrade: async () => true,
      },
    });
    expect(await seedCatalogue(service, { userId: 'system' })).toBe(SEED_CATEGORIES.length);
    expect(await seedCatalogue(service, { userId: 'system' })).toBe(0);
    const tree = await anon().GET('/v1/catalogue/categories');
    expect(tree.data?.categories.map((c) => c.slug)).toEqual(SEED_CATEGORIES.map((c) => c.slug));
  });
});

describe('collections’ style and room tags (style-quiz.md §2)', () => {
  const service = () =>
    createCatalogueService({
      db: h.service.db,
      clock: h.clock,
      ports: {
        gstRate: async () => undefined,
        publicImages: async () => [],
        productPhotos: async () => new Set(),
        adoptProductPhotos: async () => [],
        discardAdopted: async () => undefined,
        activeTrade: async () => true,
        checkStyleTags: async () => undefined,
      },
    });
  const input = (styles: string[], rooms: string[]) => ({
    slug: 'tagged',
    title: 'Tagged',
    description: '',
    productIds: [],
    styles,
    rooms,
  });

  it('are at most three each, in the service and the table', async () => {
    const actor = { userId: 'usr_ops' };
    await expect(
      service().collections.create(input(['a1', 'b1', 'c1', 'd1'], []), actor),
    ).rejects.toMatchObject({ code: 'COLLECTION_INVALID' });
    await expect(
      service().collections.create(input([], ['a1', 'b1', 'c1', 'd1']), actor),
    ).rejects.toMatchObject({ code: 'COLLECTION_INVALID' });
    const made = await service().collections.create(input(['a1', 'a1', 'b1', 'c1'], []), actor);
    expect(made.styles).toEqual(['a1', 'b1', 'c1']);
    await expect(
      h.service.db
        .update(catalogueCollections)
        .set({ rooms: ['a1', 'b1', 'c1', 'd1'] })
        .where(eq(catalogueCollections.id, made.id)),
    ).rejects.toThrow();
  });
});
