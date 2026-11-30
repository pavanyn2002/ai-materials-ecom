// Price watch and the price-variation term (docs/design/price-watch.md; TP-07): the weekly index
// of tiles in Bengaluru from paid orders (W1), the store's marketplace orders as much as projects'
// orders, a watch whose sweep alerts once on a 14% rise and not again in the week (W3), another
// person's watch absent; a contracted project's vendor proposes a variation term (off until
// switched on), the customer agrees, and both read the variation beyond the band (V1, V2). Nothing
// here moves money.
import { DEFAULT_EDITION, newId, partOn } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, commercePriceAlerts, configValues, materialsOrders } from './schema';
import { coreModules } from '../src/app';
import { commerceFixtures, PROJECT } from './commerce-fixtures';
import { ORG_A, startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

/**
 * These start from a project's materials order (the fixture places one from a project's list) and
 * the term is a contracted project's: the links between the products (editions.md §5 L11, E-D10),
 * so they run where the default edition has them, Combined. The index itself reads every paid
 * order on the platform (W1); the store's own orders are below, wherever the store is.
 */
const describeLinked = describe.runIf(
  partOn(DEFAULT_EDITION, 'link.projectMaterials') && partOn(DEFAULT_EDITION, 'link.priceTerm'),
);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const db = () => h.service.db;
const customer = () => h.client('household-owner');
const vendor = () => h.client('org-owner');
const outsider = () => h.client('outsider');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const DAY = 86_400_000;

async function setting(key: string, value: unknown) {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope: 'default',
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

/**
 * Another paid order like `from`, by another buyer and seller, priced now, its first line (the
 * tiles, 10 boxes) at `unitPaise` a box: what other people's orders leave in the table.
 */
async function another(from: string, buyer: string, seller: string, unitPaise: bigint) {
  const id = newId('mto');
  await db().execute(
    sql`create temporary table if not exists pw_copy as select * from materials_orders limit 0`,
  );
  await db().execute(sql`delete from pw_copy`);
  await db().execute(sql`insert into pw_copy select * from materials_orders where id = ${from}`);
  await db().execute(
    sql`update pw_copy set id = ${id}, customer_id = ${buyer}, seller_org_id = ${seller},
        hold_id = ${`hold_${id}`}, intent_id = ${`pi_${id}`}, priced_at = ${h.clock.now()},
        created_at = ${h.clock.now()},
        lines = jsonb_set(lines, '{0,taxablePaise}', to_jsonb(${String(unitPaise * 10n)}::text))`,
  );
  await db().execute(sql`insert into materials_orders select * from pw_copy`);
}

const tilesOf = async (orderId: string) => {
  const [row] = await db()
    .select({ lines: materialsOrders.lines })
    .from(materialsOrders)
    .where(eq(materialsOrders.id, orderId));
  return row!.lines[0]!.variantId;
};

const history = (variantId: string, city = 'bengaluru') =>
  customer().GET('/v1/commerce/price-history', {
    params: { query: { variantId, city, weeks: 26 } },
  });

/** Where the store is (Materials, Combined): its marketplace orders feed the index alone. */
const describeShop = describe.runIf(partOn(DEFAULT_EDITION, 'commerce'));

/** A paid marketplace order of 10 boxes of the variant at `unitPaise` a box, priced now. */
async function shopOrder(
  variantId: string,
  buyer: string,
  seller: string,
  unitPaise: bigint,
  city = 'Bengaluru',
) {
  const id = newId('mto');
  const taxable = unitPaise * 10n;
  const gst = (taxable * 18n) / 100n;
  await db()
    .insert(materialsOrders)
    .values({
      id,
      kind: 'marketplace',
      checkoutId: `chk_${id}`,
      deliveryMode: 'seller',
      customerId: buyer,
      sellerOrgId: seller,
      addressId: 'adr_01M4T000000000000000ADDR01',
      city,
      pincode: '560038',
      siteStateCode: '29',
      lines: [
        {
          lineNo: 1,
          listItemId: null,
          priceItemId: 'cpi_01M4T0000000000000000000P9',
          variantId,
          sku: 'TILE-1',
          description: 'Floor tiles',
          categoryId: 'cat_01M4T0000000000000000000C9',
          hsn: '6907',
          unit: 'BOX',
          quantity: 10,
          unitPricePaise: String(unitPaise),
          taxablePaise: String(taxable),
          gstRateBps: 1800,
          gstPaise: String(gst),
          totalPaise: String(taxable + gst),
        },
      ],
      taxablePaise: taxable,
      gstPaise: gst,
      amountPaise: taxable + gst,
      sellerStateCode: '29',
      interstate: false,
      pricingVersion: 1,
      pricedAt: h.clock.now(),
      intentId: `pi_${id}`,
      holdId: `hold_${id}`,
      status: 'paid',
      // A paid marketplace order waits for the seller to accept it (M4).
      acceptBy: new Date(h.clock.now().getTime() + DAY),
      version: 1,
      createdAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
}

describeShop('the index from the store’s own orders (W1)', () => {
  it('shows a week of marketplace orders, with no project anywhere', async () => {
    await f.admin().POST('/admin/pricing/tax-rates', {
      body: { code: '69072100', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
    });
    const VARIANT = await f.product(await f.category('tiles'), 'grey-tile', '69072100', 'TILE-1');
    await shopOrder(VARIANT, 'usr_buyer1', 'org_01M4T0000000000000SELLER1', 100_000n);
    await shopOrder(VARIANT, 'usr_buyer2', 'org_01M4T0000000000000SELLER2', 105_000n);
    // Another city's order is another index.
    await shopOrder(VARIANT, 'usr_buyer3', 'org_01M4T0000000000000SELLER3', 900_000n, 'Mysuru');
    const withheld = await history(VARIANT);
    expect(withheld.response.status, JSON.stringify(withheld.error)).toBe(200);
    expect(withheld.data!.points).toEqual([
      expect.objectContaining({ shown: false, medianPaise: null, orders: 2 }),
    ]);
    await shopOrder(VARIANT, 'usr_buyer3', 'org_01M4T0000000000000SELLER3', 110_000n);
    expect((await history(VARIANT)).data!.points).toEqual([
      expect.objectContaining({ shown: true, medianPaise: '105000', orders: 3 }),
    ]);
    // A watch starts from it, as from any other point.
    const started = await customer().POST('/v1/price-watches', {
      body: { variantId: VARIANT, city: 'Bengaluru', thresholdBps: 500 },
    });
    expect(started.response.status, JSON.stringify(started.error)).toBe(201);
    expect(started.data).toMatchObject({ baselinePaise: '105000' });
  });
});

describeLinked('the index and a watch (W1–W3)', () => {
  it('shows a week with enough orders, alerts once on a move and keeps each person’s own', async () => {
    const order = await f.paid();
    const tiles = await tilesOf(order.id);
    // One order alone is withheld (W1): no price at all.
    const alone = await history(tiles);
    expect(alone.data!.points).toEqual([
      expect.objectContaining({ shown: false, medianPaise: null, orders: 1 }),
    ]);
    await another(order.id, 'usr_buyer2', 'org_01M4T0000000000000SELLER2', 105_000n);
    await another(order.id, 'usr_buyer3', 'org_01M4T0000000000000SELLER3', 110_000n);
    const shown = await history(tiles);
    expect(shown.data!.points).toEqual([
      expect.objectContaining({ shown: true, medianPaise: '105000', orders: 3 }),
    ]);

    // A watch starts from that point.
    const started = await customer().POST('/v1/price-watches', {
      body: { variantId: tiles, city: 'Bengaluru', thresholdBps: 500, label: 'Floor tiles' },
    });
    expect(started.response.status, JSON.stringify(started.error)).toBe(201);
    expect(started.data).toMatchObject({ baselinePaise: '105000', status: 'active' });
    expect(
      code(
        await customer().POST('/v1/price-watches', {
          body: { variantId: tiles, city: 'bengaluru', thresholdBps: 500 },
        }),
      ),
    ).toBe('WATCH_EXISTS');
    expect(
      (
        await outsider().POST('/v1/price-watches/{id}/stop', {
          params: { path: { id: started.data!.id } },
        })
      ).response.status,
    ).toBe(404);

    // Next week three orders at ₹1,200 a box: a 14.28% rise alerts once.
    h.clock.advance(8 * DAY);
    for (const [buyer, seller] of [
      ['usr_buyer2', 'org_01M4T0000000000000SELLER2'],
      ['usr_buyer3', 'org_01M4T0000000000000SELLER3'],
      ['usr_buyer4', 'org_01M4T0000000000000SELLER2'],
    ] as const) {
      await another(order.id, buyer, seller, 120_000n);
    }
    const commerce = coreModules(h.deps).commerce;
    expect(await commerce.priceWatch.sweep()).toBe(1);
    // Checked within the day: nothing due; a day on, the same week alerts no more (W3).
    expect(await commerce.priceWatch.sweep()).toBe(0);
    h.clock.advance(DAY + 1_000);
    expect(await commerce.priceWatch.sweep()).toBe(1);
    const alerts = await db().select().from(commercePriceAlerts);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ fromPaise: 105_000n, toPaise: 120_000n, changeBps: 1428 });

    const mine = await customer().GET('/v1/price-watches');
    expect(mine.data!.watches[0]).toMatchObject({ baselinePaise: '120000', label: 'Floor tiles' });
    expect(mine.data!.alerts).toHaveLength(1);
    expect((await outsider().GET('/v1/price-watches')).data!.alerts).toHaveLength(0);
    const read = await customer().POST('/v1/price-watches/alerts/{id}/read', {
      params: { path: { id: alerts[0]!.id } },
    });
    expect(read.data!.readAt).not.toBeNull();
    const stopped = await customer().POST('/v1/price-watches/{id}/stop', {
      params: { path: { id: started.data!.id } },
    });
    expect(stopped.data!.status).toBe('stopped');
  });
});

describeLinked('the price-variation term (V1–V3)', () => {
  it('is off until switched on; the vendor proposes, the customer agrees, both read the variation', async () => {
    const order = await f.paid();
    const tiles = await tilesOf(order.id);
    await another(order.id, 'usr_buyer2', 'org_01M4T0000000000000SELLER2', 120_000n);
    await another(order.id, 'usr_buyer3', 'org_01M4T0000000000000SELLER3', 120_000n);
    const path = { params: { path: { orgId: ORG_A, projectId: PROJECT } } };
    const body = {
      bandBps: 500,
      lines: [
        { label: 'Floor tiles', variantId: tiles, quantity: 20, unit: 'BOX', basePaise: '100000' },
      ],
    };
    expect(
      code(
        await vendor().POST('/v1/orgs/{orgId}/projects/{projectId}/price-term', { ...path, body }),
      ),
    ).toBe('PRICE_TERMS_OFF');
    await setting('commerce.price_variation.enabled', true);
    const proposed = await vendor().POST('/v1/orgs/{orgId}/projects/{projectId}/price-term', {
      ...path,
      body,
    });
    expect(proposed.response.status, JSON.stringify(proposed.error)).toBe(200);
    expect(
      code(
        await vendor().POST('/v1/orgs/{orgId}/projects/{projectId}/price-term', { ...path, body }),
      ),
    ).toBe('TERM_OPEN');
    const mine = { params: { path: { projectId: PROJECT } } };
    expect(
      (await outsider().GET('/v1/projects/{projectId}/price-term', mine)).response.status,
    ).toBe(404);
    const agreed = await customer().POST('/v1/projects/{projectId}/price-term/agree', mine);
    expect(agreed.response.status, JSON.stringify(agreed.error)).toBe(200);
    // The index is ₹1,200 (median of 1,000, 1,200, 1,200); the band's upper edge ₹1,050: ₹150 a
    // box beyond it, ₹3,000 for 20 boxes, owed to the vendor once a change both sign says so.
    expect(agreed.data!.terms[0]).toMatchObject({
      status: 'agreed',
      totalPaise: '300000',
      lines: [
        expect.objectContaining({
          indexPaise: '120000',
          variation: expect.objectContaining({ perUnitPaise: '15000' }),
        }),
      ],
    });
    const actions = (await db().select({ action: auditLog.action }).from(auditLog)).map(
      (r) => r.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(['commerce.price_term.proposed', 'commerce.price_term.agreed']),
    );
  });
});
