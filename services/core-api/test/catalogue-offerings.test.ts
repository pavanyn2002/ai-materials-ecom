// Services, work items and collections through the API (docs/design/catalogue.md slice B):
// trades and SAC rates, fixed units, archive rules, published collections and public reads.
import { auditLog } from '@platform/db-kit';
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueServices, catalogueWorkItems } from './schema';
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

async function taxRate(code: string) {
  const res = await admin().POST('/admin/pricing/tax-rates', {
    body: { code, rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  expect(res.response.status).toBe(201);
}

const tiling = { code: 'tiling', name: 'Tiling', trade: 'tiling', sacCode: '995454' };

async function service() {
  await taxRate('995454');
  const res = await admin().POST('/admin/catalogue/services', { body: tiling as never });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

const workItem = (name: string, extra: Record<string, unknown> = {}) =>
  admin().POST('/admin/catalogue/services/{code}/work-items', {
    params: { path: { code: 'tiling' } },
    body: { name, unit: 'sqft', includesMaterials: false, ...extra } as never,
  });

// Services and work items are Projects' catalogue, collections of products Materials' (editions.md
// §2.2): each runs where the default edition has it.
describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.services'))('services and work items', () => {
  it('need a known trade and a SAC with a GST rate; codes are unique', async () => {
    const noRate = await admin().POST('/admin/catalogue/services', { body: tiling as never });
    expect(noRate.error?.error.code).toBe('SAC_RATE_MISSING');
    const badTrade = await admin().POST('/admin/catalogue/services', {
      body: { ...tiling, trade: 'juggling' } as never,
    });
    // Trades are data (services-and-pages.md S3): a code nobody added is refused.
    expect(badTrade.error?.error.code).toBe('SERVICE_INVALID');
    const created = await service();
    expect(created).toMatchObject({ code: 'tiling', status: 'active', workItems: [] });
    const again = await admin().POST('/admin/catalogue/services', { body: tiling as never });
    expect(again.error?.error.code).toBe('CONFLICT');
    const renamed = await admin().PUT('/admin/catalogue/services/{code}', {
      params: { path: { code: 'tiling' } },
      body: { name: 'Floor and wall tiling', trade: 'tiling', sacCode: '995454' } as never,
    });
    expect(renamed.data?.name).toBe('Floor and wall tiling');
    const missing = await admin().PUT('/admin/catalogue/services/{code}', {
      params: { path: { code: 'painting' } },
      body: { name: 'Painting', trade: 'painting', sacCode: '995454' } as never,
    });
    expect(missing.response.status).toBe(404);
  });

  it('keeps a work item unit and materials flag, and archives services only when empty', async () => {
    await service();
    const labour = await workItem('Floor tiling, labour only');
    expect(labour.data).toMatchObject({ unit: 'sqft', includesMaterials: false, status: 'active' });
    expect((await workItem('Floor tiling, labour only')).error?.error.code).toBe('CONFLICT');
    await workItem('Skirting, supply and fix', { unit: 'rft', includesMaterials: true });

    const id = labour.data!.id;
    const edit = (body: Record<string, unknown>) =>
      admin().PUT('/admin/catalogue/work-items/{id}', {
        params: { path: { id } },
        body: { name: 'Floor tiling, labour', status: 'active', ...body } as never,
      });
    expect((await edit({})).data?.name).toBe('Floor tiling, labour');
    await expect(
      h.service.db.update(catalogueWorkItems).set({ unit: 'sqm' }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/keeps its service/) }),
    });
    await expect(h.service.db.delete(catalogueServices)).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/not deleted/) }),
    });

    const status = (s: 'active' | 'archived') =>
      admin().POST('/admin/catalogue/services/{code}/status', {
        params: { path: { code: 'tiling' } },
        body: { status: s },
      });
    expect((await status('archived')).error?.error.code).toBe('SERVICE_IN_USE');
    const all = (await admin().GET('/admin/catalogue/services')).data!.services[0]!.workItems;
    for (const item of all) {
      await admin().PUT('/admin/catalogue/work-items/{id}', {
        params: { path: { id: item.id } },
        body: { name: item.name, status: 'archived' },
      });
    }
    expect((await status('archived')).data?.status).toBe('archived');
    expect((await status('archived')).data?.status).toBe('archived');
    expect((await workItem('Wall tiling')).error?.error.code).toBe('SERVICE_ARCHIVED');
    expect((await edit({})).error?.error.code).toBe('SERVICE_ARCHIVED');
    expect((await anon().GET('/v1/catalogue/services')).data?.services).toEqual([]);
    expect((await status('active')).data?.status).toBe('active');

    const unknown = await admin().PUT('/admin/catalogue/work-items/{id}', {
      params: { path: { id: newId('wki') } },
      body: { name: 'x y', status: 'active' },
    });
    expect(unknown.response.status).toBe(404);
    const audit = await h.service.db
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'catalogue.%'));
    expect(audit.length).toBeGreaterThan(5);
  });

  it('shows active services with active work items publicly, without the SAC', async () => {
    await service();
    await workItem('Floor tiling, labour only');
    const archived = await workItem('Old item');
    await admin().PUT('/admin/catalogue/work-items/{id}', {
      params: { path: { id: archived.data!.id } },
      body: { name: 'Old item', status: 'archived' },
    });
    const listed = await anon().GET('/v1/catalogue/services');
    expect(listed.data?.services).toEqual([
      expect.objectContaining({
        code: 'tiling',
        workItems: [expect.objectContaining({ name: 'Floor tiling, labour only' })],
      }),
    ]);
    expect(listed.data?.services[0]).not.toHaveProperty('sacCode');
  });
});

describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.products'))('collections', () => {
  async function activeProduct(slug: string) {
    const categories = await admin().GET('/admin/catalogue/categories');
    let categoryId = categories.data?.categories.find((c) => c.slug === 'tiles')?.id;
    if (!categoryId) {
      const created = await admin().POST('/admin/catalogue/categories', {
        body: { slug: 'tiles', name: 'Tiles' } as never,
      });
      categoryId = created.data!.id;
    }
    const product = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug,
        title: `Tile ${slug}`,
        hsn: '6907',
        variants: [{ sku: slug.toUpperCase() }],
      } as never,
    });
    const id = product.data!.product.id;
    const published = await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id } },
      body: { status: 'active' },
    });
    expect(published.response.status, JSON.stringify(published.error)).toBe(200);
    return id;
  }

  it('publish only active products and show those still active, in order', async () => {
    await taxRate('6907');
    const a = await activeProduct('tile-a');
    const b = await activeProduct('tile-b');
    const empty = await admin().POST('/admin/catalogue/collections', {
      body: { slug: 'bathroom-edit', title: 'The bathroom edit' } as never,
    });
    const id = empty.data!.id;
    const setStatus = (status: 'draft' | 'published' | 'archived') =>
      admin().POST('/admin/catalogue/collections/{id}/status', {
        params: { path: { id } },
        body: { status },
      });
    expect((await setStatus('published')).error?.error.code).toBe('COLLECTION_EMPTY');

    const unknown = await admin().PUT('/admin/catalogue/collections/{id}', {
      params: { path: { id } },
      body: { slug: 'bathroom-edit', title: 'The bathroom edit', productIds: [newId('prd')] },
    });
    expect(unknown.error?.error.code).toBe('PRODUCT_UNKNOWN');
    const filled = await admin().PUT('/admin/catalogue/collections/{id}', {
      params: { path: { id } },
      body: { slug: 'bathroom-edit', title: 'The bathroom edit', productIds: [b, a] },
    });
    expect(filled.data?.productIds).toEqual([b, a]);

    const page = () =>
      anon().GET('/v1/catalogue/collections/{slug}', {
        params: { path: { slug: 'bathroom-edit' } },
      });
    expect((await page()).response.status).toBe(404);
    expect((await setStatus('published')).data?.status).toBe('published');
    expect((await page()).data?.products.map((p) => p.id)).toEqual([b, a]);

    await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: b } },
      body: { status: 'draft' },
    });
    expect((await page()).data?.products.map((p) => p.id)).toEqual([a]);
    const withDraft = await admin().PUT('/admin/catalogue/collections/{id}', {
      params: { path: { id } },
      body: { slug: 'bathroom-edit', title: 'The bathroom edit', productIds: [b, a] },
    });
    expect(withDraft.error?.error.code).toBe('COLLECTION_INVALID');

    const clash = await admin().POST('/admin/catalogue/collections', {
      body: { slug: 'bathroom-edit', title: 'Again' } as never,
    });
    expect(clash.error?.error.code).toBe('SLUG_TAKEN');
    expect((await setStatus('archived')).data?.status).toBe('archived');
    expect((await setStatus('published')).error?.error.code).toBe('INVALID_TRANSITION');
    expect((await page()).response.status).toBe(404);
    expect((await admin().GET('/admin/catalogue/collections')).data?.collections).toHaveLength(1);
  });
});
