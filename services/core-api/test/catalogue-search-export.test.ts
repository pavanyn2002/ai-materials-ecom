// The search export (docs/design/search.md §4, catalogue.md §4): findable products as search
// documents with their versions, by id or a page, for the search service's client only.
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mediaObjects } from './schema';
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
const indexer = () => h.client('svc-search');

const FACETS = [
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
    key: 'thickness',
    label: 'Thickness',
    type: 'number' as const,
    unit: 'mm',
    level: 'variant' as const,
    required: false,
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
const OUTDOOR = {
  key: 'outdoor',
  label: 'Outdoor',
  type: 'boolean' as const,
  level: 'product' as const,
  required: false,
  facet: true,
};

async function category(slug: string, name: string, extra: Record<string, unknown> = {}) {
  const res = await admin().POST('/admin/catalogue/categories', {
    body: { slug, name, ...extra } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data as { id: string; slug: string };
}

async function readyImage(): Promise<string> {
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

const variant = (sku: string, finish: string, thickness?: number) => ({
  sku,
  attributes: { finish, size: '600 x 600', ...(thickness === undefined ? {} : { thickness }) },
  gtin: null,
  mrpPaise: null,
  netQuantity: null,
  netQuantityUnit: null,
});

async function product(categoryId: string, slug: string, extra: Record<string, unknown> = {}) {
  const res = await admin().POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug,
      title: 'Vitrified floor tile, Statuario',
      brand: 'Kajaria',
      description: 'A large-format glazed vitrified tile.',
      hsn: '69072100',
      attributes: { material: 'vitrified', outdoor: true },
      variants: [
        variant(`${slug.toUpperCase()}-G`, 'glossy', 9),
        variant(`${slug.toUpperCase()}-M`, 'matt', 9),
      ],
      ...extra,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.product;
}

const setStatus = async (id: string, status: 'draft' | 'active' | 'archived') => {
  const res = await admin().POST('/admin/catalogue/products/{id}/status', {
    params: { path: { id } },
    body: { status },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.product;
};

const byIds = (ids: string[]) =>
  indexer().GET('/internal/catalogue/search-documents', {
    params: { query: { ids: ids.join(',') } },
  });
const page = (query: { after?: string; limit?: number; categoryId?: string } = {}) =>
  indexer().GET('/internal/catalogue/search-documents', { params: { query } });

async function tree() {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  const surfaces = await category('surfaces', 'Surfaces', { attributes: [OUTDOOR] });
  const tiles = await category('floor-tiles', 'Floor tiles', {
    parentId: surfaces.id,
    attributes: FACETS,
  });
  return { surfaces, tiles };
}

// The search documents are the products catalogue's, Materials' (editions.md §2.2): where the default edition has it.
describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.products'))(
  'GET /internal/catalogue/search-documents',
  () => {
    it('is for the search service only (catalogue:export, service clients)', async () => {
      const anon = await h.client().GET('/internal/catalogue/search-documents', {
        params: { query: {} },
      });
      expect(anon.response.status).toBe(401);
      for (const token of ['staff-admin', 'staff-exporter', 'svc-workers']) {
        const res = await h.client(token).GET('/internal/catalogue/search-documents', {
          params: { query: {} },
        });
        expect(res.response.status, token).toBe(403);
      }
      expect((await page()).response.status).toBe(200);
    });

    it('builds a document from the product, its active variants, category path and first ready image', async () => {
      const { surfaces, tiles } = await tree();
      const photo = await readyImage();
      const created = await product(tiles.id, 'statuario', { imageIds: [photo] });
      // A variant left out of a save is discontinued: its values and SKU leave the document.
      const saved = await admin().PUT('/admin/catalogue/products/{id}', {
        params: { path: { id: created.id } },
        body: {
          categoryId: tiles.id,
          slug: 'statuario',
          title: 'Vitrified floor tile, Statuario',
          brand: 'Kajaria',
          description: 'A large-format glazed vitrified tile.',
          hsn: '69072100',
          attributes: { material: 'vitrified', outdoor: true },
          imageIds: [photo],
          variants: [variant('STATUARIO-G', 'glossy', 9), variant('STATUARIO-X', 'glossy', 12)],
          version: created.version,
        } as never,
      });
      expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
      const active = await setStatus(created.id, 'active');

      const res = await byIds([created.id]);
      expect(res.response.status, JSON.stringify(res.error)).toBe(200);
      expect(res.data).toEqual({
        documents: [
          {
            id: created.id,
            slug: 'statuario',
            version: active.version,
            title: 'Vitrified floor tile, Statuario',
            brand: 'Kajaria',
            description: 'A large-format glazed vitrified tile.',
            category: { id: tiles.id, slug: 'floor-tiles', name: 'Floor tiles' },
            categoryPath: [surfaces.id, tiles.id],
            categoryNames: ['Surfaces', 'Floor tiles'],
            facets: {
              outdoor: [true],
              material: ['vitrified'],
              finish: ['glossy'],
              thickness: [9, 12],
            },
            skus: ['STATUARIO-G', 'STATUARIO-X'],
            image: {
              id: photo,
              url: expect.stringContaining(photo),
              thumb: expect.stringMatching(/thumb\.webp$/),
              medium: expect.stringMatching(/medium\.webp$/),
            },
            publishedAt: h.clock.now().toISOString(),
          },
        ],
        gone: [],
        next: null,
      });
    });

    it('answers drafts, archived and unknown ids as gone, with the version to delete at (S1, S2)', async () => {
      const { tiles } = await tree();
      const draft = await product(tiles.id, 'draft-tile');
      const archived = await product(tiles.id, 'old-tile');
      await setStatus(archived.id, 'active');
      const gone = await setStatus(archived.id, 'archived');
      const unknown = newId('prd');

      const res = await byIds([draft.id, archived.id, unknown]);
      expect(res.data?.documents).toEqual([]);
      expect(res.data?.gone).toEqual(
        expect.arrayContaining([
          { id: draft.id, version: draft.version },
          { id: archived.id, version: gone.version },
          { id: unknown, version: null },
        ]),
      );
      expect(res.data?.gone).toHaveLength(3);
    });

    it('pages findable products by id, at most 200 at a time, optionally under one category', async () => {
      const { surfaces, tiles } = await tree();
      const other = await category('walls', 'Walls', { parentId: surfaces.id, attributes: FACETS });
      const ids: string[] = [];
      for (const [i, slug] of ['a-tile', 'b-tile', 'c-tile'].entries()) {
        const p = await product(i === 2 ? other.id : tiles.id, slug);
        await setStatus(p.id, 'active');
        ids.push(p.id);
      }
      await product(tiles.id, 'still-draft');
      const sorted = [...ids].sort();

      const first = await page({ limit: 2 });
      expect(first.data?.documents.map((d) => d.id)).toEqual(sorted.slice(0, 2));
      expect(first.data?.next).toBe(sorted[1]);
      const second = await page({ limit: 2, after: first.data!.next! });
      expect(second.data?.documents.map((d) => d.id)).toEqual(sorted.slice(2));
      expect(second.data?.next).toBeNull();

      const underTiles = await page({ categoryId: tiles.id });
      expect(underTiles.data?.documents.map((d) => d.id).sort()).toEqual(ids.slice(0, 2).sort());
      const underSurfaces = await page({ categoryId: surfaces.id });
      expect(underSurfaces.data?.documents).toHaveLength(3);

      expect((await page({ limit: 201 })).response.status).toBe(400);
      const tooMany = Array.from({ length: 201 }, () => newId('prd'));
      expect((await byIds(tooMany)).response.status).toBe(400);
      const both = await indexer().GET('/internal/catalogue/search-documents', {
        params: { query: { ids: ids[0]!, after: ids[0]! } },
      });
      expect(both.response.status).toBe(400);
    });
  },
);
