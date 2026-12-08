// FG-13 in Network and Catalogue (docs/design/buyer-extras.md DL8–DL14): a seller's brand
// letter uploaded, verified by Ops and badging its listings, refused for a brand on the platform
// and withdrawn; a buyer's missing-product requests and Ops' answers; likely duplicates found and
// merged (variants moved, the twin discontinued, offers moved or left, collections rewritten, the
// old slug redirected, the merged product frozen).
import { newId } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cataloguePersonalData } from '../src/modules/catalogue';
import {
  catalogueProductRequests,
  catalogueProducts,
  catalogueVariants,
  commercePriceItems,
} from './schema';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const seller = () => h.client('seller-owner');
const ops = () => h.client('staff-ops');
const admin = () => h.client('staff-admin');
const at = (orgId: string) => ({ params: { path: { orgId } } });
const day = (offsetDays: number) =>
  new Date(h.clock.now().getTime() + 330 * 60_000 + offsetDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** A letter file Media keeps for the seller, as an upload leaves it. */
async function letterFile(orgId: string = SELLER): Promise<string> {
  const id = newId('med');
  await h.service.db.execute(
    sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, created_by, created_at, updated_at)
        values (${id}, 'brand_letter', 'org', ${orgId}, ${`private/brand_letter/2026/10/${id}`}, 'application/pdf', 1000, 'ready', 'usr_s', now(), now())`,
  );
  return id;
}

const upload = async (extra: Record<string, unknown> = {}) =>
  seller().POST('/v1/orgs/{orgId}/brand-letters', {
    ...at(SELLER),
    body: {
      brand: 'Kajaria',
      role: 'distributor',
      stateCodes: ['29'],
      fileId: await letterFile(),
      issuedOn: day(-30),
      validUntil: day(300),
      ...extra,
    } as never,
  });

describe('brand-authorisation letters (DL8–DL10)', () => {
  it('a verified letter badges the seller’s listings of the brand until withdrawn', async () => {
    const set = await m.market();
    const badges = async () =>
      (
        await h.client().GET('/v1/commerce/variants/{variantId}/buy-box', {
          params: { path: { variantId: set.tiles }, query: { city: 'Bengaluru' } },
        })
      ).data?.authorised;

    const res = await upload();
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data).toMatchObject({ brand: 'Kajaria', status: 'pending', role: 'distributor' });
    expect(await badges()).toEqual([]);
    // One live letter a brand.
    expect((await upload()).error?.error.code).toBe('LETTER_EXISTS');

    const queue = await ops().GET('/admin/network/brand-letters', {});
    expect(queue.data!.letters.map((l) => l.letter.id)).toEqual([res.data!.id]);
    const verified = await ops().POST('/admin/network/brand-letters/{letterId}/decision', {
      params: { path: { letterId: res.data!.id } },
      body: { decision: 'verify', note: 'Letter on the maker’s letterhead, signed.' },
    });
    expect(verified.data?.status, JSON.stringify(verified.error)).toBe('verified');
    expect(await badges()).toEqual([
      { sellerOrgId: SELLER, role: 'distributor', brand: 'Kajaria' },
    ]);

    // Past its last day it badges no more.
    h.clock.advance(302 * 86_400_000);
    expect(await badges()).toEqual([]);
    h.clock.advance(-302 * 86_400_000);

    const withdrawn = await seller().POST('/v1/orgs/{orgId}/brand-letters/{letterId}/withdraw', {
      params: { path: { orgId: SELLER, letterId: res.data!.id } },
    });
    expect(withdrawn.data?.status).toBe('withdrawn');
    expect(await badges()).toEqual([]);
    const mine = await seller().GET('/v1/orgs/{orgId}/brand-letters', at(SELLER));
    expect(mine.data!.letters).toHaveLength(1);
  });

  it('refuses a bad letter, another’s file and a brand on the platform', async () => {
    await m.market();
    expect((await upload({ validUntil: day(-1) })).error).toMatchObject({
      error: { code: 'LETTER_INVALID', details: { problem: 'expired' } },
    });
    expect((await upload({ stateCodes: ['99'] })).error?.error.code).toBe('LETTER_INVALID');
    expect((await upload({ fileId: await letterFile(SELLER_TWO) })).error?.error.code).toBe(
      'FILE_NOT_FOUND',
    );
    // Another seller's letters are not this one's to read.
    const other = await seller().GET('/v1/orgs/{orgId}/brand-letters', at(SELLER_TWO));
    expect(other.response.status).toBe(403);
    // A brand claimed on the platform decides its own channel.
    await h.service.db.execute(
      sql`insert into network_brands (id, org_id, name, name_key, trademark_number, status, created_by, created_at, updated_at)
          values (${newId('brn')}, ${SELLER_TWO}, 'Kajaria', 'kajaria', '1234567', 'pending', 'usr_x', now(), now())`,
    );
    expect((await upload()).error?.error.code).toBe('BRAND_ON_PLATFORM');
  });
});

describe('missing-product requests (DL11)', () => {
  it('a buyer asks, Ops answer once, and the buyer sees the answer', async () => {
    const set = await m.market();
    const customer = m.customer();
    const asked = await customer.POST('/v1/catalogue/product-requests', {
      body: {
        name: 'Anti-skid  bathroom tile 300x300',
        brand: 'Somany',
        link: 'https://maker.example/p/123',
      },
    });
    expect(asked.response.status, JSON.stringify(asked.error)).toBe(201);
    expect(asked.data).toMatchObject({ name: 'Anti-skid bathroom tile 300x300', status: 'open' });
    const bad = await customer.POST('/v1/catalogue/product-requests', {
      body: { name: 'Something', link: 'http://maker.example' },
    });
    expect(bad.error?.error.code).toBe('LINK_INVALID');

    const queue = await admin().GET('/admin/catalogue/product-requests', {});
    expect(queue.data!.requests.map((r) => r.id)).toEqual([asked.data!.id]);
    const [tiles] = await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, set.tiles));
    const added = await admin().POST('/admin/catalogue/product-requests/{requestId}/decision', {
      params: { path: { requestId: asked.data!.id } },
      body: { decision: 'added', productId: tiles!.productId },
    });
    expect(added.data?.status, JSON.stringify(added.error)).toBe('added');
    const twice = await admin().POST('/admin/catalogue/product-requests/{requestId}/decision', {
      params: { path: { requestId: asked.data!.id } },
      body: { decision: 'declined', note: 'Not stocked in the city.' },
    });
    expect(twice.error?.error.code).toBe('REQUEST_ANSWERED');
    const mine = await customer.GET('/v1/catalogue/product-requests');
    expect(mine.data!.requests[0]).toMatchObject({
      status: 'added',
      productSlug: 'grey-floor-tile',
    });
    // Nobody else's requests show; a buyer cannot answer.
    expect(
      (await h.client('outsider').GET('/v1/catalogue/product-requests')).data!.requests,
    ).toEqual([]);
    expect((await customer.GET('/admin/catalogue/product-requests', {})).response.status).toBe(403);
  });

  it('exports a person’s requests and deletes them on erasure, nobody else’s (data-rights.md §6)', async () => {
    const row = (id: string, customerId: string, name: string) => ({
      id,
      customerId,
      name,
      description: 'For the guest bathroom',
      link: 'https://maker.example/p/1',
      status: 'open' as const,
      createdAt: new Date('2026-12-01T10:00:00Z'),
    });
    await h.service.db
      .insert(catalogueProductRequests)
      .values([
        row('cpr_a1', 'usr_asker', 'Anti-skid tile'),
        row('cpr_a2', 'usr_asker', 'Brass tap'),
        row('cpr_b1', 'usr_other', 'Teak door'),
      ]);
    const part = cataloguePersonalData({ db: h.service.db });
    expect(part.name).toBe('core-api.catalogue');
    const records = await part.export('usr_asker');
    expect(records['productRequests']).toHaveLength(2);
    expect(records['packageQuotes']).toEqual([]);
    expect(records['productRequests']![0]).toMatchObject({
      id: 'cpr_a1',
      name: 'Anti-skid tile',
      description: 'For the guest bathroom',
    });
    expect(JSON.stringify(records)).not.toContain('Teak door');
    expect(await part.blockers('usr_asker')).toEqual([]);

    const context = { requestId: 'prq_1', at: new Date() };
    expect(await part.erase('usr_asker', context)).toEqual({
      deleted: { productRequests: 2 },
      detached: {},
      held: [],
    });
    // Idempotent, and the other person's request is untouched.
    expect((await part.erase('usr_asker', context)).deleted).toEqual({ productRequests: 0 });
    const left = await h.service.db.select().from(catalogueProductRequests);
    expect(left.map((r) => r.id)).toEqual(['cpr_b1']);
  });

  it('keeps a person to the open requests allowed', async () => {
    await m.market();
    for (let i = 0; i < 10; i++) {
      const res = await m.customer().POST('/v1/catalogue/product-requests', {
        body: { name: `Product number ${i}` },
      });
      expect(res.response.status).toBe(201);
    }
    const over = await m.customer().POST('/v1/catalogue/product-requests', {
      body: { name: 'One too many' },
    });
    expect(over.error?.error.code).toBe('REQUEST_LIMIT');
  });
});

describe('duplicate products and their merge (DL12–DL14)', () => {
  it('finds a duplicate, merges it and redirects its page', async () => {
    const set = await m.market();
    const [kept] = await h.service.db
      .select()
      .from(catalogueProducts)
      .innerJoin(catalogueVariants, eq(catalogueVariants.productId, catalogueProducts.id))
      .where(eq(catalogueVariants.id, set.tiles));
    // The same tile listed twice, under a near-identical title.
    const dup = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId: kept!.catalogue_products.categoryId,
        slug: 'grey-floor-tile-2',
        title: 'Grey  floor tile!',
        brand: 'kajaria',
        description: 'For the smoke-tested floor.',
        hsn: '69072100',
        attributes: {},
        variants: [{ sku: 'TILE-600-GRY-B', attributes: {} }],
      } as never,
    });
    expect(dup.response.status, JSON.stringify(dup.error)).toBe(201);
    const dupId = dup.data!.product.id;
    const dupVariant = dup.data!.product.variants[0]!.id;
    await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: dupId } },
      body: { status: 'active' },
    });
    // The anchor seller offers both at BLR-1 (it stays); the second seller only the duplicate.
    const clashing = await m.offer(SELLER, dupVariant, set.blr1, { pricePaise: '99000', stock: 5 });
    const moving = await m.offer(SELLER_TWO, dupVariant, set.blr2, {
      pricePaise: '98000',
      stock: 5,
    });

    const groups = await admin().GET('/admin/catalogue/duplicates');
    expect(groups.data!.groups.map((g) => g.map((p) => p.id).sort())).toEqual([
      [kept!.catalogue_products.id, dupId].sort(),
    ]);

    const merged = await admin().POST('/admin/catalogue/products/{id}/merge', {
      params: { path: { id: kept!.catalogue_products.id } },
      body: { duplicateId: dupId },
    });
    expect(merged.data, JSON.stringify(merged.error)).toEqual({
      keptId: kept!.catalogue_products.id,
      duplicateId: dupId,
      moved: 1,
      discontinued: 1,
      offersMoved: 1,
      offersLeft: 1,
    });
    const [variant] = await h.service.db
      .select()
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, dupVariant));
    expect(variant).toMatchObject({
      productId: kept!.catalogue_products.id,
      status: 'discontinued',
    });
    const offers = await h.service.db.select().from(commercePriceItems);
    expect(offers.find((o) => o.id === moving)?.variantId).toBe(set.tiles);
    expect(offers.find((o) => o.id === clashing)?.variantId).toBe(dupVariant);
    const [gone] = await h.service.db
      .select()
      .from(catalogueProducts)
      .where(eq(catalogueProducts.id, dupId));
    expect(gone).toMatchObject({ status: 'archived', mergedIntoId: kept!.catalogue_products.id });

    const redirect = await h.client().GET('/v1/catalogue/product-redirects/{slug}', {
      params: { path: { slug: 'grey-floor-tile-2' } },
    });
    expect(redirect.data).toEqual({ slug: 'grey-floor-tile' });
    const none = await h.client().GET('/v1/catalogue/product-redirects/{slug}', {
      params: { path: { slug: 'grey-floor-tile' } },
    });
    expect(none.response.status).toBe(404);

    // The merged product never changes again, and is not merged twice.
    const revived = await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: dupId } },
      body: { status: 'draft' },
    });
    expect(revived.error?.error.code).toBe('PRODUCT_MERGED');
    const again = await admin().POST('/admin/catalogue/products/{id}/merge', {
      params: { path: { id: kept!.catalogue_products.id } },
      body: { duplicateId: dupId },
    });
    expect(again.error).toMatchObject({
      error: { code: 'MERGE_INVALID', details: { problem: 'already_merged' } },
    });
    expect((await admin().GET('/admin/catalogue/duplicates')).data!.groups).toEqual([]);
  });

  it('refuses a merge across categories, and to anyone without the catalogue', async () => {
    const set = await m.market();
    const ids = await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(sql`${catalogueVariants.id} in (${set.tiles}, ${set.adhesive})`);
    const [a, b] = ids.map((r) => r.productId);
    const res = await admin().POST('/admin/catalogue/products/{id}/merge', {
      params: { path: { id: a! } },
      body: { duplicateId: b! },
    });
    expect(res.error).toMatchObject({
      error: { code: 'MERGE_INVALID', details: { problem: 'other_category' } },
    });
    const denied = await ops().POST('/admin/catalogue/products/{id}/merge', {
      params: { path: { id: a! } },
      body: { duplicateId: b! },
    });
    expect(denied.response.status).toBe(403);
  });
});
