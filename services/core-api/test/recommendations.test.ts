// Recommendations (docs/design/recommendations.md §8): the plan's verify. A test week of checkouts
// (delivered, claimed, released, returned, cancelled, sample, project, outside the window and one
// split across two sellers) counted by the nightly job, each stored count equal to an independent
// SQL count over materials_orders; a threshold setting changes the output; the run is once per IST
// day; a paired product archived, out of stock or unpublished is never answered (RC1); complete
// the look; smart collections (RC5, RC6).
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  auditLog,
  catalogueVariants,
  commercePriceItems,
  growthFbtPairs,
  growthFbtRuns,
  materialsOrders,
} from './schema';
import { PROJECT, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures } from './marketplace-fixtures';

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

const recommendations = () => coreModules(h.deps).recommendations;
const WEEK = { day: '2026-10-13', from: '2026-10-05', to: '2026-10-12' };
const ist = (local: string) => new Date(`${local}+05:30`);

const productOf = async (variantId: string) =>
  (
    await h.service.db
      .select({ productId: catalogueVariants.productId })
      .from(catalogueVariants)
      .where(eq(catalogueVariants.id, variantId))
  )[0]!.productId;

/** A product on sale at the anchor seller's BLR-1, tracked stock. */
async function onSale(categoryId: string, slug: string, sku: string, blr1: string) {
  const variantId = await m.f.product(categoryId, slug, '69072100', sku);
  const offerId = await m.offer(SELLER, variantId, blr1, { pricePaise: '50000', stock: 30 });
  return { variantId, offerId, productId: await productOf(variantId) };
}

/**
 * The market, one real paid checkout (its orders are only paid, so never counted) as the row
 * every seeded order copies, and three more products on sale: P1 tiles, P2 adhesive, P3–P5.
 */
async function world() {
  const placed = await m.paidCheckout();
  const template = await m.order(placed.tileOrder);
  const p3 = await onSale(placed.tilesId, 'wall-tile', 'TILE-300-WHT', placed.blr1);
  const p4 = await onSale(placed.adhesivesId, 'tile-grout', 'GRT-1KG', placed.blr1);
  const p5 = await onSale(placed.adhesivesId, 'tile-spacers', 'SPC-3MM', placed.blr1);
  const variants = {
    P1: placed.tiles,
    P2: placed.adhesive,
    P3: p3.variantId,
    P4: p4.variantId,
    P5: p5.variantId,
  };
  const products = {
    P1: await productOf(placed.tiles),
    P2: await productOf(placed.adhesive),
    P3: p3.productId,
    P4: p4.productId,
    P5: p5.productId,
  };
  let n = 0;
  /** A seller order of these products in a checkout, delivered mid-week unless said otherwise. */
  async function order(
    checkoutId: string,
    names: (keyof typeof variants)[],
    extra: Partial<typeof materialsOrders.$inferInsert> = {},
  ) {
    n += 1;
    const line = template.lines[0]!;
    await h.service.db.insert(materialsOrders).values({
      ...template,
      id: `mto_rec_${n}`,
      holdId: `hold_rec_${n}`,
      checkoutId,
      lines: names.map((name, i) => ({ ...line, lineNo: i + 1, variantId: variants[name] })),
      // What a delivered order carries (materials_orders_ck).
      status: 'delivered',
      confirmedAt: ist('2026-10-01T10:00:00'),
      invoiceId: `inv_rec_${n}`,
      invoiceNumber: `INV-${n}`,
      dispatchedAt: ist('2026-10-02T10:00:00'),
      proofOtpVerified: true,
      receivedBy: 'Asha',
      deliveredAt: ist('2026-10-08T10:00:00'),
      releaseAt: ist('2026-10-15T10:00:00'),
      ...extra,
    });
  }
  // Counted (RC2): c1 split across two sellers; the window's first instant counts.
  await order('chk_c1', ['P1']);
  await order('chk_c1', ['P2', 'P3'], { sellerOrgId: 'org_01M4T00000000000000000SEC2' });
  await order('chk_c2', ['P1', 'P2', 'P3', 'P4']);
  await order('chk_c3', ['P1', 'P2', 'P4', 'P5'], { status: 'claimed' });
  await order('chk_c4', ['P1', 'P1', 'P3', 'P4', 'P5'], { status: 'released' });
  await order('chk_c5', ['P1', 'P2', 'P5'], { deliveredAt: ist('2026-10-05T00:00:00') });
  await order('chk_c6', ['P2']);
  // c7: one seller's order delivered, the other's cancelled: only P1 counts.
  await order('chk_c7', ['P1']);
  await order('chk_c7', ['P5'], { status: 'cancelled', deliveredAt: null });
  // Never counted: returned, returning, cancelled, a sample, a project order, outside the week.
  const all: (keyof typeof variants)[] = ['P1', 'P2', 'P3', 'P4', 'P5'];
  await order('chk_x1', all, { status: 'refunded' });
  await order('chk_x2', all, { status: 'returning' });
  await order('chk_x3', all, { status: 'cancelled' });
  await order('chk_x4', all, { sample: true, freightPaise: 0n, freightGstPaise: 0n });
  await order('chk_x5', all, {
    kind: 'project',
    projectId: PROJECT,
    freightPaise: 0n,
    freightGstPaise: 0n,
    contributionPaise: 0n,
  });
  await order('chk_x6', all, { deliveredAt: ist('2026-10-04T23:59:59') });
  await order('chk_x7', all, { deliveredAt: ist('2026-10-12T00:00:00') });
  return { ...placed, products, p3, p4, p5 };
}

/** RC2–RC3 counted again in SQL alone, for the same week. */
async function independentCounts(from: string, to: string) {
  const result = await h.service.db.execute<{
    product_id: string;
    other_product_id: string;
    together: number;
    baskets: number;
  }>(sql`
    with items as (
      select distinct o.checkout_id, v.product_id
      from materials_orders o
      cross join lateral jsonb_array_elements(o.lines) as l
      join catalogue_variants v on v.id = l ->> 'variantId'
      where o.kind = 'marketplace' and not o.sample
        and o.status in ('delivered', 'claimed', 'released')
        and o.delivered_at >= ${ist(`${from}T00:00:00`)} and o.delivered_at < ${ist(`${to}T00:00:00`)}
    ),
    holding as (select product_id, count(*)::int as baskets from items group by product_id)
    select a.product_id, b.product_id as other_product_id, count(*)::int as together, h.baskets
    from items a
    join items b on b.checkout_id = a.checkout_id and b.product_id <> a.product_id
    join holding h on h.product_id = a.product_id
    group by a.product_id, b.product_id, h.baskets`);
  return result.rows;
}

const stored = async () =>
  (await h.service.db.select().from(growthFbtPairs)).map((p) => ({
    product_id: p.productId,
    other_product_id: p.otherProductId,
    together: p.together,
    baskets: p.baskets,
  }));
const key = (p: { product_id: string; other_product_id: string }) =>
  `${p.product_id}>${p.other_product_id}`;
const sorted = <T extends { product_id: string; other_product_id: string }>(rows: T[]) =>
  [...rows].sort((a, b) => key(a).localeCompare(key(b)));

const ask = (productIds: string[], kinds = 'together') =>
  h.client('none').GET('/v1/recommendations', {
    params: { query: { productIds: productIds.join(','), kinds } },
  });

describe('the nightly count (RC2–RC4)', () => {
  it('stores exactly what SQL counts over the week, and a threshold setting changes it', async () => {
    const w = await world();
    const { P1, P2, P3, P4, P5 } = w.products;
    const run = await recommendations().run(WEEK);
    // c1–c7: seven baskets; P1–P2 in four, P1 with P3, P4 and P5 in three each.
    expect(run).toMatchObject({ day: WEEK.day, baskets: 7, pairs: 8 });
    const counted = await independentCounts(WEEK.from, WEEK.to);
    expect(sorted(await stored())).toEqual(sorted(counted.filter((c) => c.together >= 3)));
    expect(await stored()).toContainEqual({
      product_id: P1,
      other_product_id: P2,
      together: 4,
      baskets: 6,
    });
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'growth.fbt.counted'));
    expect(audits).toHaveLength(1);

    // Ops see the numbers behind the rail; support may not.
    const fbt = await h.client('staff-admin').GET('/admin/growth/fbt', {
      params: { query: { productId: P1 } },
    });
    expect(fbt.data, JSON.stringify(fbt.error)).toMatchObject({
      run: { day: WEEK.day, windowFrom: WEEK.from, windowTo: WEEK.to, baskets: 7, pairs: 8 },
    });
    expect(fbt.data!.pairs[0]).toEqual({ productId: P2, together: 4, baskets: 6 });
    expect(
      fbt
        .data!.pairs.map((p) => p.productId)
        .slice(1)
        .sort(),
    ).toEqual([P3, P4, P5].sort());
    const refused = await h.client('staff-support').GET('/admin/growth/fbt', {
      params: { query: { productId: P1 } },
    });
    expect(refused.response.status).toBe(403);

    // Two baskets are enough once an admin says so: the next day's run keeps five more pairs.
    const set = await h.client('staff-settings').POST('/admin/settings/{key}/values', {
      params: { path: { key: 'growth.recommendations.fbt_min_baskets' } },
      body: { value: 2 },
    });
    expect(set.data, JSON.stringify(set.error)).toMatchObject({ status: 'active', value: 2 });
    h.clock.advance(86_400_000);
    const next = await recommendations().run({ ...WEEK, day: '2026-10-14' });
    expect(next).toMatchObject({ pairs: 18 });
    expect(sorted(await stored())).toEqual(sorted(counted.filter((c) => c.together >= 2)));
    expect((await stored()).find((p) => p.product_id === P2 && p.other_product_id === P3)).toEqual({
      product_id: P2,
      other_product_id: P3,
      together: 2,
      baskets: 5,
    });
  });

  it('runs once per IST day from its hour, also when two replicas try at once', async () => {
    await world();
    const [a, b] = await Promise.all([recommendations().run(WEEK), recommendations().run(WEEK)]);
    expect([a, b].filter((r) => r !== null)).toHaveLength(1);
    expect(await recommendations().run(WEEK)).toBeNull();
    expect(await h.service.db.select().from(growthFbtRuns)).toHaveLength(1);

    // The next day: nothing before 02:00 IST, then the 180 days ending yesterday.
    h.clock.set(ist('2026-10-14T01:30:00'));
    expect(await recommendations().runDue()).toBe(0);
    h.clock.set(ist('2026-10-14T02:30:00'));
    expect(await recommendations().runDue()).toBe(1);
    expect(await recommendations().runDue()).toBe(0);
    const [latest] = await h.service.db
      .select()
      .from(growthFbtRuns)
      .where(eq(growthFbtRuns.day, '2026-10-14'));
    // The 180 days hold the week's edges too (x6 and x7).
    expect(latest).toMatchObject({ windowFrom: '2026-04-17', windowTo: '2026-10-14', baskets: 9 });
  });
});

describe('the rails on read (RC1)', () => {
  it('never answers an archived, out-of-stock or unpublished product, nor one asked about', async () => {
    const w = await world();
    const { P1, P2, P3, P4, P5 } = w.products;
    await recommendations().run(WEEK);
    const before = await ask([P1]);
    expect(
      before.data?.together.map((c) => c.id),
      JSON.stringify(before.error),
    ).toEqual([P2, ...[P3, P4, P5].sort()]);
    expect(before.data?.together[0]).toMatchObject({ slug: 'tile-adhesive-20kg', variantCount: 1 });

    const status = (id: string, to: 'archived' | 'draft') =>
      h.client('staff-admin').POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id } },
        body: { status: to },
      });
    expect((await status(P2, 'archived')).response.status).toBe(200);
    expect((await status(P4, 'draft')).response.status).toBe(200);
    await h.service.db
      .update(commercePriceItems)
      .set({ stockOnHand: 0 })
      .where(eq(commercePriceItems.id, w.p3.offerId));
    // The same question is answered from the cache for 30 s, then checked again.
    expect((await ask([P1])).data?.together).toEqual(before.data?.together);
    h.clock.advance(30_000);
    expect((await ask([P1])).data?.together.map((c) => c.id)).toEqual([P5]);
    // Asked products are left out, whatever their pairs say.
    expect((await ask([P1, P5])).data?.together).toEqual([]);
  });

  it('answers 503 rather than unchecked cards when the offers cannot be read', async () => {
    const w = await world();
    await recommendations().run(WEEK);
    await h.service.db.execute(
      sql`alter table commerce_price_items rename to commerce_price_items_away`,
    );
    try {
      const res = await ask([w.products.P1]);
      expect(res.response.status).toBe(503);
      expect(res.error?.error.code).toBe('RECOMMENDATIONS_UNAVAILABLE');
    } finally {
      await h.service.db.execute(
        sql`alter table commerce_price_items_away rename to commerce_price_items`,
      );
    }
  });
});

describe('complete the look', () => {
  it('takes other categories from published collections, then products sharing the room', async () => {
    const set = await m.market();
    const admin = m.f.admin();
    const roomCategory = async (slug: string) => {
      const res = await admin.POST('/admin/catalogue/categories', {
        body: {
          slug,
          name: slug,
          parentId: set.root,
          attributes: [
            {
              key: 'room',
              label: 'Room',
              type: 'multi_enum',
              level: 'product',
              options: ['bathroom', 'kitchen'],
              required: false,
              facet: true,
            },
          ],
        } as never,
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
      return res.data!.id;
    };
    const roomProduct = async (categoryId: string, slug: string, rooms: string[]) => {
      h.clock.advance(60_000);
      const res = await admin.POST('/admin/catalogue/products', {
        body: {
          categoryId,
          slug,
          title: slug,
          brand: 'Jaquar',
          description: 'For the bathroom.',
          hsn: '69072100',
          attributes: { room: rooms },
          variants: [{ sku: slug.toUpperCase(), attributes: {} }],
        } as never,
      });
      expect(res.response.status, JSON.stringify(res.error)).toBe(201);
      const id = res.data!.product.id;
      await admin.POST('/admin/catalogue/products/{id}/status', {
        params: { path: { id } },
        body: { status: 'active' },
      });
      await m.offer(SELLER, res.data!.product.variants[0]!.id, set.blr1, {
        pricePaise: '50000',
        stock: 10,
      });
      return id;
    };
    const fittings = await roomCategory('fittings');
    const mirrors = await roomCategory('mirrors');
    const lights = await roomCategory('lights');
    const f1 = await roomProduct(fittings, 'tap-one', ['bathroom']);
    const f2 = await roomProduct(fittings, 'tap-two', ['bathroom']);
    const l1 = await roomProduct(lights, 'kitchen-light', ['kitchen']);
    const m1 = await roomProduct(mirrors, 'bath-mirror', ['bathroom']);
    const l2 = await roomProduct(lights, 'bath-light', ['bathroom', 'kitchen']);
    const made = await admin.POST('/admin/catalogue/collections', {
      body: { slug: 'bath-refresh', title: 'Bath refresh', productIds: [f1, f2, l1] },
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'published' },
    });
    const look = await ask([f1], 'look');
    // The collection's other category first, then the room's, most recently published first.
    expect(
      look.data?.look.map((c) => c.id),
      JSON.stringify(look.error),
    ).toEqual([l1, l2, m1]);
    expect(look.data?.together).toEqual([]);
  });
});

describe('smart collections (RC5, RC6)', () => {
  async function floorTiles() {
    const set = await m.f.setUp();
    const res = await m.f.admin().POST('/admin/catalogue/categories', {
      body: {
        slug: 'floor-tiles',
        name: 'Floor tiles',
        parentId: set.root,
        attributes: [
          {
            key: 'finish',
            label: 'Finish',
            type: 'enum',
            level: 'variant',
            options: ['matt', 'gloss'],
            required: false,
            facet: true,
          },
        ],
      } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return { id: res.data!.id, root: set.root };
  }
  const rule = {
    category: 'floor-tiles',
    brands: [],
    filters: { finish: ['matt'] },
    minPrice: null,
    maxPrice: '8000',
    sort: 'price_asc' as const,
    limit: 12,
  };

  it('holds a rule checked against the live tree, never products too, and is answered for search', async () => {
    const { id: categoryId } = await floorTiles();
    const admin = m.f.admin();
    const create = (body: Record<string, unknown>) =>
      admin.POST('/admin/catalogue/collections', {
        body: { slug: 'matt-under-80', title: 'Matt floor tiles under ₹80', ...body } as never,
      });

    const bad = await create({
      rule: {
        ...rule,
        filters: { colour: ['red'], finish: ['satin'] },
        minPrice: '9000',
        limit: 2,
      },
    });
    expect(bad.response.status).toBe(422);
    expect(bad.error?.error.code).toBe('RULE_INVALID');
    expect(
      (bad.error?.error.details as { problems: { field: string }[] }).problems.map((p) => p.field),
    ).toEqual(['f.colour', 'f.finish', 'maxPrice', 'limit']);
    const unknown = await create({ rule: { ...rule, category: 'no-such-tiles', filters: {} } });
    expect(unknown.error?.error.code).toBe('RULE_INVALID');

    const made = await create({ rule, categoryIds: [categoryId] });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(made.data).toMatchObject({ rule, productIds: [], ruleStale: false });
    const published = await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'published' },
    });
    expect(published.response.status, JSON.stringify(published.error)).toBe(200);

    // The web resolves it through search at read time, so it follows products and stock (RC6).
    const page = await h.client('none').GET('/v1/catalogue/collections/{slug}', {
      params: { path: { slug: 'matt-under-80' } },
    });
    expect(page.data).toMatchObject({ rule, products: [] });
    const placed = await h.client('none').GET('/v1/catalogue/collections', {
      params: { query: { category: 'floor-tiles' } },
    });
    expect(placed.data?.collections.map((c) => c.slug)).toEqual(['matt-under-80']);

    // Its category archived: Ops' list flags the rule, and it cannot be published again.
    await admin.POST('/admin/catalogue/categories/{id}/status', {
      params: { path: { id: categoryId } },
      body: { status: 'archived' },
    });
    const listed = await admin.GET('/admin/catalogue/collections');
    expect(listed.data?.collections.find((c) => c.slug === 'matt-under-80')?.ruleStale).toBe(true);
    await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'draft' },
    });
    const again = await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'published' },
    });
    expect(again.error?.error.code).toBe('RULE_INVALID');
  });

  it('leaves a stale rule out of public reads rather than letting search widen it (RC6)', async () => {
    const { id: floorId, root } = await floorTiles();
    const admin = m.f.admin();
    const wall = await admin.POST('/admin/catalogue/categories', {
      body: { slug: 'wall-tiles', name: 'Wall tiles', parentId: root, attributes: [] } as never,
    });
    expect(wall.response.status, JSON.stringify(wall.error)).toBe(201);
    const made = await admin.POST('/admin/catalogue/collections', {
      body: {
        slug: 'matt-under-80',
        title: 'Matt floor tiles under ₹80',
        rule,
        categoryIds: [floorId, wall.data!.id],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'published' },
    });
    const onWall = () =>
      h.client('none').GET('/v1/catalogue/collections', {
        params: { query: { category: 'wall-tiles' } },
      });
    const page = () =>
      h.client('none').GET('/v1/catalogue/collections/{slug}', {
        params: { path: { slug: 'matt-under-80' } },
      });
    expect((await onWall()).data?.collections.map((c) => c.slug)).toEqual(['matt-under-80']);
    expect((await page()).response.status).toBe(200);

    // Its category archived, search would drop the unknown category and answer everything.
    await admin.POST('/admin/catalogue/categories/{id}/status', {
      params: { path: { id: floorId } },
      body: { status: 'archived' },
    });
    expect((await onWall()).data?.collections).toEqual([]);
    expect((await page()).response.status).toBe(404);
  });

  it('publishes a saved rule after the limit settings move, and names settings that conflict', async () => {
    await floorTiles();
    const admin = m.f.admin();
    const create = (slug: string) =>
      admin.POST('/admin/catalogue/collections', {
        body: { slug, title: slug, rule } as never,
      });
    const setLimit = (which: 'min' | 'max', value: number) =>
      h.deps.settings.create(
        `catalogue.collections.smart_limit_${which}`,
        { value },
        {
          id: 'usr_01M4T0000000000000SETTINGS',
          permissions: ['config:manage', 'catalogue:manage'],
        },
      );
    const problems = (res: Awaited<ReturnType<typeof create>>) =>
      (res.error?.error.details as { problems: { field: string; code: string }[] }).problems.map(
        (p) => `${p.field}:${p.code}`,
      );

    const made = await create('saved-at-12');
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(await setLimit('min', 20)).toMatchObject({ status: 'active' });
    // A new rule meets the new bounds; the one saved under the old ones still publishes.
    expect(problems(await create('new-at-12'))).toEqual(['limit:out_of_range']);
    const published = await admin.POST('/admin/catalogue/collections/{id}/status', {
      params: { path: { id: made.data!.id } },
      body: { status: 'published' },
    });
    expect(published.response.status, JSON.stringify(published.error)).toBe(200);

    expect(await setLimit('max', 10)).toMatchObject({ status: 'active' });
    expect(problems(await create('in-conflict'))).toEqual(['limit:limits_conflict']);
  });

  it('refuses a rule beside products, in the service and in the table', async () => {
    await floorTiles();
    const tiles = await h.service.db.select().from(catalogueVariants).limit(1);
    const res = await m.f.admin().POST('/admin/catalogue/collections', {
      body: {
        slug: 'mixed',
        title: 'Mixed',
        rule,
        productIds: [tiles[0]!.productId],
      } as never,
    });
    expect(res.error?.error.code).toBe('COLLECTION_INVALID');
    const refused: unknown = await h.service.db
      .execute(
        sql`insert into catalogue_collections (id, slug, title, description, status, product_ids, rule, created_by, created_at, updated_at) values ('col_x', 'x', 'X', '', 'draft', array[${tiles[0]!.productId}], ${JSON.stringify(rule)}::jsonb, 'usr', now(), now())`,
      )
      .catch((err: unknown) => err);
    const cause = (refused as { cause?: { constraint?: string } }).cause;
    expect(cause?.constraint).toBe('catalogue_collections_rule_ck');
  });
});
