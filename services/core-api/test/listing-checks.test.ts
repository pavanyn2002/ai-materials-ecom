// The listing checks (docs/design/listing-extraction.md §8): a price 3× the median of three other
// sellers' comparable offers is flagged for Ops (L2) and shows in their queue; under the sample
// it is not; a fixed price or a take-down clears it (L1); a dismissal holds for the same price
// (L3). A proposal's small, strip-shaped or blurred photos are flagged when it is sent and when
// their measurements land later; deciding the proposal clears them.
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@platform/outbox';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listingFlags } from './schema';
import { createListings, type ListingPorts } from '../src/modules/listings';
import { commerceFixtures } from './commerce-fixtures';
import { ORG_B, startHarness, type Harness } from './harness';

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

const admin = () => h.client('staff-admin');
const OFFENDER = ORG_B;
const seller = (n: number) => `org_${'01M4T'.padEnd(23, '0')}SX${n}`;

/** A tile category compared on finish and size, and two published variants: glossy and matt. */
async function catalogue() {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '6907', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  const category = await admin().POST('/admin/catalogue/categories', {
    body: {
      slug: 'checked-tiles',
      name: 'Checked tiles',
      attributes: [
        {
          key: 'finish',
          label: 'Finish',
          type: 'enum',
          options: ['matt', 'glossy'],
          level: 'variant',
          required: true,
          facet: true,
        },
        { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
        {
          key: 'colour',
          label: 'Colour',
          type: 'text',
          level: 'variant',
          required: false,
          facet: true,
        },
      ],
    } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  const categoryId = category.data!.id;
  const variant = async (slug: string, sku: string, attributes: Record<string, string>) => {
    const made = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug,
        title: slug.replace(/-/g, ' '),
        brand: 'Kajaria',
        description: 'Checked by the listing checks.',
        hsn: '6907',
        attributes: {},
        variants: [{ sku, attributes }],
      } as never,
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const published = await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: made.data!.product.id } },
      body: { status: 'active' },
    });
    expect(published.response.status, JSON.stringify(published.error)).toBe(200);
    return made.data!.product.variants[0]!.id;
  };
  const glossy = await variant('glossy-tile', 'CHK-GLOSSY', {
    finish: 'glossy',
    size: '600x600',
    colour: 'ivory',
  });
  // Another maker's glossy 600 × 600 in another colour: comparable (colour is not required).
  const twin = await variant('glossy-tile-two', 'CHK-GLOSSY-2', {
    finish: 'glossy',
    size: '600 x 600',
    colour: 'grey',
  });
  const matt = await variant('matt-tile', 'CHK-MATT', { finish: 'matt', size: '600x600' });
  for (const orgId of [OFFENDER, seller(1), seller(2), seller(3), seller(4)]) {
    await f.sellerParty(orgId, {}, { approve: true });
  }
  return { categoryId, glossy, twin, matt };
}

/** Ops' price list for a seller (D16): one city-wide offer; its id. */
async function price(sellerOrgId: string, variantId: string, rupees: number, unit = 'BOX') {
  const res = await admin().PUT('/admin/commerce/price-list', {
    body: {
      sellerOrgId,
      city: 'Bengaluru',
      items: [{ variantId, pricePaise: String(rupees * 100), unit } as never],
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.items[0]!.id;
}

const flags = async (query: Record<string, string> = {}) =>
  (await admin().GET('/admin/listings/flags', { params: { query: query as never } })).data!.flags;

const flagsOf = (subjectId: string) =>
  h.service.db.select().from(listingFlags).where(eq(listingFlags.subjectId, subjectId));

describe('the price check (L2)', () => {
  it('flags a price 3× the median of similar offers, and Ops see it in the queue', async () => {
    const { glossy, twin } = await catalogue();
    await price(seller(1), glossy, 1000);
    await price(seller(2), twin, 1100);
    await price(seller(3), glossy, 1200);
    // A seller counts once, at its lowest comparable offer (the 600 × 600 glossy twin).
    await price(seller(1), twin, 9000);
    const offer = await price(OFFENDER, glossy, 3300);
    const queue = await flags();
    expect(queue).toEqual([
      expect.objectContaining({
        subjectKind: 'offer',
        subjectId: offer,
        sellerOrgId: OFFENDER,
        check: 'price_far_above',
        status: 'open',
        detail: expect.objectContaining({
          label: 'glossy tile (CHK-GLOSSY)',
          pricePaise: '330000',
          medianPaise: '110000',
          sellers: 3,
          ratio: 3,
          unit: 'BOX',
        }),
      }),
    ]);
    expect(queue[0]!.productId).toMatch(/^prd_/);
    // Support may read the queue; only catalogue managers dismiss.
    expect((await h.client('staff-support').GET('/admin/listings/flags')).data!.flags).toHaveLength(
      1,
    );
    const refused = await h.client('staff-support').POST('/admin/listings/flags/{id}/dismiss', {
      params: { path: { id: queue[0]!.id } },
      body: { note: 'Looks fine to me.' },
    });
    expect(refused.response.status).toBe(403);
  });

  it('does not flag below the sample, other variants, or prices inside the band', async () => {
    const { glossy, matt } = await catalogue();
    await price(seller(1), glossy, 1000);
    await price(seller(2), glossy, 1100);
    // Matt tiles and a price per piece are not comparable.
    await price(seller(3), matt, 1200);
    await price(seller(4), glossy, 1150, 'PCS');
    await price(OFFENDER, glossy, 5000);
    expect(await flags()).toEqual([]);
    await price(seller(3), glossy, 1200);
    await price(OFFENDER, glossy, 3299);
    expect(await flags()).toEqual([]);
  });

  it('flags a price a third of the median or less', async () => {
    const { glossy } = await catalogue();
    for (const [n, rupees] of [
      [1, 1000],
      [2, 1100],
      [3, 1200],
    ] as const) {
      await price(seller(n), glossy, rupees);
    }
    const offer = await price(OFFENDER, glossy, 300);
    expect((await flags()).map((x) => [x.subjectId, x.check])).toEqual([
      [offer, 'price_far_below'],
    ]);
  });

  it('clears when the price is fixed, holds a dismissal for the same price, and a take-down clears', async () => {
    const { glossy } = await catalogue();
    for (const [n, rupees] of [
      [1, 1000],
      [2, 1100],
      [3, 1200],
    ] as const) {
      await price(seller(n), glossy, rupees);
    }
    const offer = await price(OFFENDER, glossy, 4000);
    const [first] = await flags();
    await price(OFFENDER, glossy, 1100);
    expect(await flags()).toEqual([]);
    expect((await flagsOf(offer)).map((x) => [x.id, x.status])).toEqual([[first!.id, 'cleared']]);

    // Back to ₹4,000: a new flag, which Ops dismiss (audited); the same price again stays quiet.
    await price(OFFENDER, glossy, 4000);
    const [second] = await flags();
    expect(second!.id).not.toBe(first!.id);
    const dismissed = await admin().POST('/admin/listings/flags/{id}/dismiss', {
      params: { path: { id: second!.id } },
      body: { note: 'Imported Italian stock; the price is right.' },
    });
    expect(dismissed.data).toMatchObject({ status: 'dismissed', note: expect.any(String) });
    const twice = await admin().POST('/admin/listings/flags/{id}/dismiss', {
      params: { path: { id: second!.id } },
      body: { note: 'Again.' },
    });
    expect(twice.error).toMatchObject({ error: { code: 'INVALID_TRANSITION' } });
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.aggregateId, second!.id), eq(auditLog.action, 'listings.flag.dismissed')),
      );
    expect(audit).toBeDefined();
    await price(OFFENDER, glossy, 4000);
    expect(await flags()).toEqual([]);

    // A new price is a new finding; Ops take the offer down and it clears.
    await price(OFFENDER, glossy, 4100);
    expect(await flags()).toHaveLength(1);
    const blocked = await admin().POST('/admin/commerce/offers/{offerId}/block', {
      params: { path: { offerId: offer } },
      body: { reason: 'Price far above similar offers.' },
    });
    expect(blocked.response.status, JSON.stringify(blocked.error)).toBe(200);
    expect(await flags()).toEqual([]);
    expect((await flags({ status: 'dismissed' })).map((x) => x.id)).toEqual([second!.id]);
  });
});

describe('a large batch of offers (L4)', () => {
  it('reads one sample and reconciles in one transaction, however many offers', async () => {
    const counts = { transactions: 0, samples: 0 };
    // The database, counting transactions.
    const db = new Proxy(h.service.db, {
      get(target, property) {
        if (property === 'transaction') {
          return (...args: Parameters<Db['transaction']>) => {
            counts.transactions += 1;
            return target.transaction(...args);
          };
        }
        const value = Reflect.get(target, property) as unknown;
        return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
      },
    }) as Db;
    const offers = Array.from({ length: 300 }, () => ({
      id: newId('cpi'),
      sellerOrgId: OFFENDER,
      productId: newId('prd'),
      categoryId: 'cat_bulk',
      title: 'Bulk tile',
      sku: 'BULK-1',
      unit: 'BOX',
      pricePaise: 500_000n,
      live: true,
      attributes: { finish: 'glossy', size: '600x600' },
    }));
    const ports = {
      category: async () => ({
        id: 'cat_bulk',
        name: 'Bulk',
        path: ['cat_bulk'],
        leaf: true,
        active: true,
        attributes: [
          {
            key: 'finish',
            label: 'Finish',
            type: 'text',
            level: 'variant',
            required: true,
            facet: true,
          },
          {
            key: 'size',
            label: 'Size',
            type: 'text',
            level: 'variant',
            required: true,
            facet: true,
          },
        ],
      }),
      offers: async (ids: readonly string[]) => offers.filter((o) => ids.includes(o.id)),
      comparableOffers: async () => {
        counts.samples += 1;
        return [1000, 1100, 1200].map((rupees, i) => ({
          sellerOrgId: seller(i + 1),
          pricePaise: BigInt(rupees * 100),
          attributes: { finish: 'glossy', size: '600x600' },
        }));
      },
    } as unknown as ListingPorts;
    const listings = createListings({ db, clock: h.clock, settings: h.deps.settings, ports });
    const ids = offers.map((o) => o.id);
    await listings.offersChanged(ids);
    expect(counts).toEqual({ transactions: 1, samples: 1 });
    expect(await flags()).toHaveLength(200);
    const [{ open }] = (
      await h.service.db.execute(
        sql`select count(*)::int as open from listing_flags where status = 'open'`,
      )
    ).rows as [{ open: number }];
    expect(open).toBe(300);
    // Checked again: still one transaction, no second flag for the same price (L1).
    await listings.offersChanged(ids);
    expect(counts).toEqual({ transactions: 2, samples: 2 });
    const [{ again }] = (
      await h.service.db.execute(sql`select count(*)::int as again from listing_flags`)
    ).rows as [{ again: number }];
    expect(again).toBe(300);
  });
});

/** A measured product photo of the seller (Media's row as the workers leave it), or unmeasured. */
async function photo(
  quality: { width: number; height: number; sharpness: number } | null,
  status: 'ready' | 'uploaded' = 'ready',
) {
  const id = newId('med');
  const key = `private/product_photo/2026/10/${id}`;
  await h.mediaStore.put(key, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg');
  await h.service.db.execute(
    sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, variants, quality, created_by, created_at, updated_at, expires_at)
        values (${id}, 'product_photo', 'org', ${OFFENDER}, ${key}, 'image/jpeg', 3, ${status},
          ${status === 'ready' ? JSON.stringify({ thumb: `${key}.thumb.webp`, medium: `${key}.medium.webp` }) : null}::jsonb,
          ${quality ? JSON.stringify(quality) : null}::jsonb,
          'usr_01M4T00000000000000SELLER', now(), now(), now() + interval '14 days')`,
  );
  return { id, key };
}

describe('the photo checks on a proposal', () => {
  const propose = (photoIds: string[], model = 'K-600') =>
    h.client('seller-owner').POST('/v1/orgs/{orgId}/proposals', {
      params: { path: { orgId: OFFENDER } },
      body: { title: 'Glossy floor tile', brand: 'Kajaria', model, photoIds },
    });

  it('flags a small, a strip-shaped and a blurred photo when the proposal is sent', async () => {
    const good = await photo({ width: 1600, height: 1200, sharpness: 240 });
    const small = await photo({ width: 480, height: 360, sharpness: 240 });
    const strip = await photo({ width: 3000, height: 800, sharpness: 240 });
    const blurred = await photo({ width: 1600, height: 1200, sharpness: 6.5 });
    const made = await propose([good.id, small.id, strip.id, blurred.id]);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const found = await flags({ subjectId: made.data!.id });
    expect(found.map((x) => [x.mediaId, x.check]).sort()).toEqual(
      [
        [small.id, 'photo_low_resolution'],
        [strip.id, 'photo_odd_shape'],
        [blurred.id, 'photo_blurry'],
      ].sort(),
    );
    expect(found[0]).toMatchObject({
      subjectKind: 'proposal',
      productId: null,
      detail: expect.objectContaining({ label: 'Glossy floor tile' }),
    });

    // Rejecting the proposal clears its flags.
    const rejected = await admin().POST('/admin/catalogue/proposals/{id}/reject', {
      params: { path: { id: made.data!.id } },
      body: { note: 'We stock this already.' },
    });
    expect(rejected.response.status).toBe(200);
    expect(await flags({ subjectId: made.data!.id })).toEqual([]);
  });

  it('checks a photo measured after the proposal was sent', async () => {
    const pending = await photo(null, 'uploaded');
    const made = await propose([pending.id]);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    expect(await flags()).toEqual([]);
    // The workers write the variants and record them with the measurements.
    await h.mediaStore.put(`${pending.key}.thumb.webp`, new Uint8Array(8), 'image/webp');
    await h.mediaStore.put(`${pending.key}.medium.webp`, new Uint8Array(8), 'image/webp');
    const bad = await h.client('svc-workers').POST('/internal/media/{mediaId}/variants', {
      params: { path: { mediaId: pending.id } },
      body: { quality: { width: -1, height: 600, sharpness: 3 } } as never,
    });
    expect(bad.error).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    const recorded = await h.client('svc-workers').POST('/internal/media/{mediaId}/variants', {
      params: { path: { mediaId: pending.id } },
      // The measurements the workers send with the variants (read by the route itself).
      body: { quality: { width: 800, height: 600, sharpness: 3 } } as never,
    });
    expect(recorded.data?.status).toBe('ready');
    expect((await flags()).map((x) => [x.subjectId, x.mediaId, x.check])).toEqual([
      [made.data!.id, pending.id, 'photo_blurry'],
    ]);
  });
});
