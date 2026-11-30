// Categories under a BIS Quality Control Order (FG-04, bis-rera-listings.md): the setting names them
// by slug, so a category Ops make with one of those slugs (or below it) is under the Order: Ops'
// category list shows it, a seller's proposal in it gives a BIS number of the Order's scheme in
// force, the number goes with the draft product, and a product in it is published only with one.
import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueProducts } from './schema';
import { BIS_QCO_CATEGORIES } from '../src/modules/catalogue';
import { configValues } from '../src/modules/settings';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const LICENCE = 'CM/L-7600012345';
/** A year after the harness's start (2026-10-13). */
const VALID_UNTIL = '2027-10-12';

const propose = (categoryId: string, extra: Record<string, unknown> = {}) =>
  f.seller().POST('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId: SELLER } },
    body: {
      title: 'UltraTech OPC 53 grade cement, 50 kg',
      brand: 'UltraTech',
      model: 'OPC 53',
      categoryId,
      hsn: '25232930',
      ...extra,
    } as never,
  });

/** A value of the register from a minute ago, as a second person's activation leaves it. */
async function qcos(value: unknown) {
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key: BIS_QCO_CATEGORIES.key,
    scope: 'default',
    value,
    validFrom: from,
    status: 'active',
    approval: 'two',
    createdBy: 'system',
    createdAt: from,
    activatedBy: 'system',
    activatedAt: from,
  });
  await h.deps.settings.reload();
}

describe('a category under a BIS Quality Control Order (FG-04)', () => {
  it('is named by the setting’s slug, for itself and every category below it', async () => {
    const cement = await f.category('cement');
    const opc = await f.category('opc-cement', cement);
    const tiles = await f.category('tiles');
    const listed = await f.admin().GET('/admin/catalogue/categories');
    const bis = (id: string) => listed.data!.categories.find((c) => c.id === id)!.bis;
    expect(bis(cement)).toEqual({
      scheme: 'licence',
      standard: 'IS 269',
      order: 'Cement (Quality Control) Order, 2003',
    });
    expect(bis(opc)).toEqual(bis(cement));
    expect(bis(tiles)).toBeNull();

    // A change of the setting reaches the tree at once: cement left out, tiles under one.
    await qcos([{ slug: 'tiles', scheme: 'registration', standard: 'IS 15622', order: 'A test' }]);
    const after = await f.admin().GET('/admin/catalogue/categories');
    const now = (id: string) => after.data!.categories.find((c) => c.id === id)!.bis;
    expect(now(cement)).toBeNull();
    expect(now(tiles)).toEqual({ scheme: 'registration', standard: 'IS 15622', order: 'A test' });
  });

  it('asks a seller’s proposal for the BIS licence, carries it to the draft product', async () => {
    const cement = await f.category('cement');
    const none = await propose(cement);
    expect(none.response.status).toBe(422);
    expect(none.error).toMatchObject({ error: { code: 'PROPOSAL_BIS' } });
    // A CRS registration is not the ISI licence the Cement Order asks for; nor one run out.
    expect(
      (await propose(cement, { bisNumber: 'R-12345678', bisValidUntil: VALID_UNTIL })).error,
    ).toMatchObject({ error: { code: 'PROPOSAL_BIS' } });
    expect(
      (await propose(cement, { bisNumber: LICENCE, bisValidUntil: '2026-10-01' })).error,
    ).toMatchObject({ error: { code: 'PROPOSAL_BIS' } });

    const made = await propose(cement, { bisNumber: LICENCE, bisValidUntil: VALID_UNTIL });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data).toMatchObject({ bisNumber: LICENCE, bisValidUntil: VALID_UNTIL });

    const accepted = await f.admin().POST('/admin/catalogue/proposals/{id}/accept', {
      params: { path: { id: made.data!.id } },
      body: { categoryId: cement, slug: 'ultratech-opc-53', hsn: '25232930' },
    });
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    const [product] = await h.service.db
      .select()
      .from(catalogueProducts)
      .where(eq(catalogueProducts.id, accepted.data!.productId!));
    expect(product).toMatchObject({ bisNumber: LICENCE, bisValidUntil: VALID_UNTIL });
  });

  it('takes a proposal outside an Order without a number, and a number only of either scheme', async () => {
    const tiles = await f.category('tiles');
    expect((await propose(tiles)).response.status).toBe(201);
    const wrong = await f.seller().POST('/v1/orgs/{orgId}/proposals', {
      params: { path: { orgId: SELLER } },
      body: {
        title: 'Matte grey floor tile',
        brand: 'Kajaria',
        model: 'K-600-MG',
        categoryId: tiles,
        bisNumber: 'ISI-123',
        bisValidUntil: VALID_UNTIL,
      } as never,
    });
    expect(wrong.error).toMatchObject({ error: { code: 'PROPOSAL_BIS' } });
  });

  it('publishes a product in it only with a licence in force', async () => {
    const cement = await f.category('cement');
    const made = await f.admin().POST('/admin/catalogue/products', {
      body: {
        categoryId: cement,
        slug: 'opc-53-cement',
        title: 'OPC 53 cement',
        brand: 'UltraTech',
        description: 'Ordinary Portland cement, 53 grade.',
        hsn: '25232930',
        attributes: {},
        variants: [{ sku: 'OPC-53-50KG', attributes: {} }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const publish = () =>
      f.admin().POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id: made.data!.product.id } },
        body: { status: 'active' },
      });
    const refused = await publish();
    expect(refused.response.status).toBe(422);
    expect(JSON.stringify(refused.error)).toContain('bis_missing');
  });
});
