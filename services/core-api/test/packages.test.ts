// Service packages through the API (docs/design/packages.md): the plan's verify (a package
// quote's total is rate × quantity with its snapshot; a rate-card change never alters a sent
// quote), city availability, drafts and versions, permissions and idempotent quotes.
import { sql } from 'drizzle-orm';
import { DEFAULT_EDITION, partOn } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;

/** Service packages are the services catalogue's, Projects' (editions.md §2.2): where the default edition has it. */
const describeServices = describe.runIf(partOn(DEFAULT_EDITION, 'catalogue.services'));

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
const customer = () => h.client('household-owner');
const anon = () => h.client();

/** Tiling with two work items, platform rates in Bengaluru, and an active package. */
async function setUp(options: { publish?: boolean } = {}) {
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: '995454', rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  await admin().POST('/admin/catalogue/services', {
    body: { code: 'tiling', name: 'Tiling', trade: 'tiling', sacCode: '995454' } as never,
  });
  const item = async (name: string, unit: string) =>
    (
      await admin().POST('/admin/catalogue/services/{code}/work-items', {
        params: { path: { code: 'tiling' } },
        body: { name, unit, includesMaterials: false } as never,
      })
    ).data!.id;
  const floor = await item('Floor tiling, labour only', 'sqft');
  const grout = await item('Grouting', 'sqft');
  const card = (
    await admin().POST('/admin/pricing/rate-cards', {
      body: { name: 'Bengaluru', city: 'Bengaluru' },
    })
  ).data!.id;
  const rate = (workItemId: string, ratePaise: string) =>
    admin().POST('/admin/pricing/rate-cards/{cardId}/rates', {
      params: { path: { cardId: card } },
      body: { workItemId, ratePaise },
    });
  await rate(floor, '4000');
  await rate(grout, '500');
  const created = await admin().POST('/admin/catalogue/packages', {
    body: {
      slug: 'floor-tiling',
      serviceCode: 'tiling',
      name: 'Floor tiling',
      summary: 'Labour and grouting, per sq ft of floor.',
      kind: 'measured',
      unit: 'sqft',
      minQuantity: '50',
      maxQuantity: '2000',
      lines: [
        { workItemId: floor, perUnit: '1' },
        { workItemId: grout, perUnit: '1' },
      ],
    },
  });
  expect(created.response.status, JSON.stringify(created.error)).toBe(201);
  const id = created.data!.id;
  if (options.publish !== false) {
    const published = await admin().POST('/admin/catalogue/packages/{id}/status', {
      params: { path: { id } },
      body: { status: 'active' },
    });
    expect(published.data).toMatchObject({ status: 'active', version: 1 });
  }
  return { id, floor, grout, card, rate };
}

const quote = (body: { city: string; quantity: string }, key?: string) =>
  customer().POST('/v1/packages/{slug}/quotes', {
    params: { path: { slug: 'floor-tiling' } },
    body,
    ...(key ? { headers: { 'idempotency-key': key } } : {}),
  });

type Snapshot = {
  lines: { quantity: string; rateId: string; ratePaise: string; amountPaise: string }[];
  totals: { taxablePaise: string; gstPaise: string; totalPaise: string };
};

describeServices('the plan’s verify', () => {
  it('prices a quote as rate × quantity, frozen with its snapshot against later rate changes', async () => {
    const { floor, rate } = await setUp();
    const first = await quote({ city: 'Bengaluru', quantity: '120.5' });
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    const snapshot = first.data!.snapshot as unknown as Snapshot;
    // 120.5 × (₹40 + ₹5) = ₹5,422.50, plus 18% GST = ₹6,398.55.
    expect(snapshot.lines.map((l) => l.amountPaise)).toEqual(['482000', '60250']);
    expect(snapshot.totals).toMatchObject({ taxablePaise: '542250', totalPaise: '639855' });
    expect(first.data).toMatchObject({
      totalPaise: '639855',
      packageVersion: 1,
      quantity: '120.5',
    });

    // A new rate changes the next quote, never the first.
    h.clock.advance(60_000);
    await rate(floor, '4400');
    const second = await quote({ city: 'Bengaluru', quantity: '120.5' });
    expect(second.data?.totalPaise).toBe('696731');
    const again = await customer().GET('/v1/package-quotes/{id}', {
      params: { path: { id: first.data!.id } },
    });
    expect(again.data).toEqual(first.data);
    // The database refuses to change it.
    const tampered = await h.service.db
      .execute(sql`update catalogue_package_quotes set total_paise = 1`)
      .catch((error: unknown) => error);
    expect(String((tampered as { cause?: unknown }).cause)).toMatch(/frozen/);
  });
});

describeServices('the public site', () => {
  it('lists packages only where every line has a rate, and previews without a snapshot', async () => {
    await setUp();
    const listed = await anon().GET('/v1/packages', { params: { query: { city: 'Bengaluru' } } });
    expect(listed.data?.packages).toEqual([
      expect.objectContaining({
        slug: 'floor-tiling',
        perUnitPaise: '4500',
        fromTotalPaise: '265500',
      }),
    ]);
    const elsewhere = await anon().GET('/v1/packages', { params: { query: { city: 'Pune' } } });
    expect(elsewhere.data?.packages).toEqual([]);
    const price = await anon().GET('/v1/packages/{slug}/price', {
      params: { path: { slug: 'floor-tiling' }, query: { city: 'Bengaluru', quantity: '100' } },
    });
    expect((price.data?.price as unknown as Snapshot).totals.totalPaise).toBe('531000');
    const notOffered = await quote({ city: 'Pune', quantity: '100' });
    expect(notOffered.error?.error.code).toBe('PACKAGE_NOT_OFFERED');
    const tooSmall = await quote({ city: 'Bengaluru', quantity: '10' });
    expect(tooSmall.error?.error.code).toBe('QUANTITY_OUT_OF_RANGE');
  });

  // R1-52: every package is priced on each call, so the public routes are limited per client.
  it('limits each client, and only that client, to 240 reads a minute', async () => {
    const list = (client: string) =>
      h.app.inject({
        method: 'GET',
        url: '/v1/packages?city=Pune',
        headers: { 'x-forwarded-for': client },
      });
    for (let i = 0; i < 240; i += 1) expect((await list('203.0.113.50')).statusCode).toBe(200);
    expect((await list('203.0.113.50')).statusCode).toBe(429);
    expect((await list('203.0.113.51')).statusCode).toBe(200);
  });
});

describeServices('Ops', () => {
  it('edits drafts only, raises the version on each publish, and checks fixed packages', async () => {
    const { id, floor } = await setUp();
    const body = {
      slug: 'floor-tiling',
      serviceCode: 'tiling',
      name: 'Floor tiling, labour',
      summary: 'Labour only.',
      kind: 'measured' as const,
      unit: 'sqft' as const,
      minQuantity: '50',
      maxQuantity: '2000',
      lines: [{ workItemId: floor, perUnit: '1' }],
    };
    const live = await admin().PUT('/admin/catalogue/packages/{id}', {
      params: { path: { id } },
      body,
    });
    expect(live.error?.error.code).toBe('PACKAGE_NOT_DRAFT');
    const status = (to: 'draft' | 'active' | 'archived') =>
      admin().POST('/admin/catalogue/packages/{id}/status', {
        params: { path: { id } },
        body: { status: to },
      });
    await status('draft');
    expect((await quote({ city: 'Bengaluru', quantity: '100' })).response.status).toBe(404);
    expect(
      (await admin().PUT('/admin/catalogue/packages/{id}', { params: { path: { id } }, body })).data
        ?.name,
    ).toBe('Floor tiling, labour');
    expect((await status('active')).data?.version).toBe(2);
    const fixed = await admin().POST('/admin/catalogue/packages', {
      body: {
        ...body,
        slug: 'tap-fix',
        kind: 'fixed',
        unit: 'nos',
        minQuantity: '1',
        maxQuantity: '2',
      },
    });
    expect(fixed.error?.error.code).toBe('PACKAGE_INVALID');
    const foreign = await admin().POST('/admin/catalogue/packages', {
      body: {
        ...body,
        slug: 'foreign',
        lines: [{ workItemId: 'wki_01M4T000000000000000000000', perUnit: '1' }],
      },
    });
    expect(foreign.error?.error.code).toBe('PACKAGE_INVALID');
  });

  it('quotes for a lead, keeps quotes to their customer, and replays a retried quote', async () => {
    const { id } = await setUp();
    const unknownLead = await admin().POST('/admin/catalogue/packages/{id}/quotes', {
      params: { path: { id } },
      body: { city: 'Bengaluru', quantity: '80', leadId: 'led_01M4T000000000000000000001' },
    });
    expect(unknownLead.response.status).toBe(404);
    const lead = await admin().POST('/admin/crm/leads', {
      body: { channel: 'walk_in', name: 'Ravi', phone: '9900000008', city: 'Bengaluru' },
    });
    const forLead = await admin().POST('/admin/catalogue/packages/{id}/quotes', {
      params: { path: { id } },
      body: { city: 'Bengaluru', quantity: '80', leadId: lead.data!.lead.id },
    });
    expect(forLead.response.status, JSON.stringify(forLead.error)).toBe(201);
    const mine = await quote(
      { city: 'Bengaluru', quantity: '80' },
      '00000000-0000-4000-8000-000000000003',
    );
    const retry = await quote(
      { city: 'Bengaluru', quantity: '80' },
      '00000000-0000-4000-8000-000000000003',
    );
    expect(retry.data?.id).toBe(mine.data?.id);
    const stranger = await h.client('org-owner').GET('/v1/package-quotes/{id}', {
      params: { path: { id: mine.data!.id } },
    });
    expect(stranger.response.status).toBe(404);
    const staff = await h.client('staff-support').GET('/admin/catalogue/package-quotes/{id}', {
      params: { path: { id: forLead.data!.id } },
    });
    expect(staff.response.status).toBe(200);
    const denied = await customer().POST('/admin/catalogue/packages', { body: {} as never });
    expect(denied.response.status).toBe(403);
  });
});
