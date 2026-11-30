// Commerce's category hook (docs/design/seller-hub.md S2, §6, Q3): a seller offers a variant only
// in a category Ops approved for it (an approved category covers everything below it), on every
// path offers are made: a saved offer, a file row, and R1-11's city-wide price list. Sellers that
// already sold before approvals existed keep their categories through the migration's grant.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { auditLog } from '@platform/db-kit';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commercePriceItems, networkSellerCategories } from './schema';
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

const sellerPath = { params: { path: { orgId: SELLER } } };

/** Tiles and adhesive under materials, with an unapproved seller and a Bengaluru location. */
async function market() {
  const set = await f.setUp();
  // Start from no approvals: setUp approves the anchor seller's materials.
  await h.service.db.delete(networkSellerCategories);
  const location = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    ...sellerPath,
    body: {
      code: 'BLR-1',
      name: 'Bengaluru warehouse',
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(location.response.status, JSON.stringify(location.error)).toBe(201);
  return { ...set, locationId: location.data!.id };
}

const save = (variantId: string, locationId: string) =>
  f.seller().PUT('/v1/orgs/{orgId}/offers', {
    ...sellerPath,
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX' } as never,
  });

describe('the category hook (S2)', () => {
  it('refuses an offer outside the seller’s categories, and takes one under an approved one', async () => {
    const { tiles, adhesive, root, tilesId, locationId } = await market();
    const refused = await save(tiles, locationId);
    expect(refused.response.status).toBe(422);
    expect(refused.error?.error.code).toBe('CATEGORY_NOT_APPROVED');
    // Approving tiles covers the tile, not the adhesive; approving materials covers both.
    await f.approveCategories(SELLER, [tilesId]);
    expect((await save(tiles, locationId)).response.status).toBe(200);
    expect((await save(adhesive, locationId)).error?.error.code).toBe('CATEGORY_NOT_APPROVED');
    await f.approveCategories(SELLER, [root]);
    expect((await save(adhesive, locationId)).response.status).toBe(200);
    // Ops saving for the seller meet the same rule.
    await h.service.db.delete(networkSellerCategories);
    const ops = await f.admin().PUT('/admin/commerce/offers', {
      body: {
        sellerOrgId: SELLER,
        variantId: tiles,
        locationId,
        pricePaise: '90000',
        unit: 'BOX',
      } as never,
    });
    expect(ops.error?.error.code).toBe('CATEGORY_NOT_APPROVED');
  });

  it('reports an unapproved category on its own file row, and applies the others', async () => {
    const { tilesId } = await market();
    await f.approveCategories(SELLER, [tilesId]);
    const res = await f.seller().POST('/v1/orgs/{orgId}/offers/sync', {
      ...sellerPath,
      body: {
        csv: 'sku,location_code,price\nTILE-600-GRY,BLR-1,1000\nADH-20,BLR-1,400\n',
        dryRun: false,
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data!.results.map((r) => [r.sku, r.outcome, r.problems.map((p) => p.code)])).toEqual(
      [
        ['TILE-600-GRY', 'created', []],
        ['ADH-20', 'failed', ['category_not_approved']],
      ],
    );
    expect(res.data!.results[1]!.problems[0]).toMatchObject({ field: 'sku' });
  });

  it('refuses Ops an anchor seller’s city-wide price outside its categories', async () => {
    const { tiles, adhesive, adhesivesId } = await market();
    const put = () =>
      f.admin().PUT('/admin/commerce/price-list', {
        body: {
          sellerOrgId: SELLER,
          city: 'Bengaluru',
          items: [
            { variantId: tiles, pricePaise: '100000', unit: 'BOX' },
            { variantId: adhesive, pricePaise: '40000', unit: 'BAG' },
          ],
        },
      });
    const refused = await put();
    expect(refused.response.status).toBe(422);
    expect(refused.error?.error.code).toBe('CATEGORY_NOT_APPROVED');
    expect(refused.error?.error.message).toContain('TILE-600-GRY');
    await f.approveCategories(SELLER, [adhesivesId]);
    expect((await put()).error?.error.message).not.toContain('ADH-20');
  });
});

describe('the one-off grant for sellers that sold before approvals (Q3)', () => {
  it('approves the category of every active offer, once, audited as the system', async () => {
    const { adhesive, tilesId, adhesivesId } = await market();
    // The anchor seller's R1-11 price list from before the hook: tiles live, adhesive withdrawn.
    await h.service.db
      .update(commercePriceItems)
      .set({ status: 'withdrawn' })
      .where(eq(commercePriceItems.variantId, adhesive));
    // The grant as the migration runs it (migrations/0050_marketplace_orders.sql), twice.
    const migration = readFileSync(
      fileURLToPath(new URL('../migrations/0050_marketplace_orders.sql', import.meta.url)),
      'utf8',
    );
    const grant = migration
      .split('--> statement-breakpoint')
      .find((statement) => statement.includes('INSERT INTO network_seller_categories'));
    expect(grant).toBeDefined();
    await h.service.db.execute(sql.raw(grant!));
    await h.service.db.execute(sql.raw(grant!));
    const rows = await h.service.db
      .select()
      .from(networkSellerCategories)
      .where(eq(networkSellerCategories.orgId, SELLER));
    expect(rows.map((r) => [r.categoryId, r.status, r.decidedBy])).toEqual([
      [tilesId, 'approved', 'system'],
    ]);
    expect(rows.some((r) => r.categoryId === adhesivesId)).toBe(false);
    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(
        and(
          eq(auditLog.action, 'network.seller_category.approved'),
          eq(auditLog.actorType, 'system'),
        ),
      );
    expect(audited.map((a) => a.aggregateId)).toEqual([`${SELLER}:${tilesId}`]);
  });
});
