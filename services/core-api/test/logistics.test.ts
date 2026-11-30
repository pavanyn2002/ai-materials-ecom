// Logistics (docs/design/logistics.md): the plan's verify on the mock carrier (the promise before
// checkout → a quoted shipment → pickup booked with its e-way bill → tracking → proof of delivery),
// the e-way bill threshold, the webhook's signature, replays and out-of-order updates, the poll
// fallback, deliveries waiting for their proof, cancellation, Ops' settings and permissions.
import { createHmac } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, coreModules } from '../src/app';
import { logisticsTrackingEvents, mediaObjects } from './schema';
import {
  createLogistics,
  LogisticsUnavailableError,
  type CarrierStatus,
  type TrackingEvent,
} from '../src/modules/logistics';
import { FREIGHT_MARGIN, FREIGHT_SAC } from '../src/modules/pricing';
import { commerceFixtures, SELLER, SELLER_GSTIN } from './commerce-fixtures';
import { ORG_C, startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);
const admin = () => h.client('staff-admin');
const guest = () => h.client();

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

/** The harness's mock carrier signs with this; it starts on Tuesday 13 October 2026, 11:30 IST. */
const SECRET = 'logistics-webhook-secret-0000';
const order = (n: number) => `mto_01M4T000000000000000000${String(n).padStart(3, '0')}`;
const PICKUP = {
  name: 'Kaveri Building Supplies',
  line1: '14 Old Madras Road',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560016',
  contactName: 'Dispatch desk',
  contactPhone: '9876543210',
};
const DELIVERY = {
  name: 'Asha Rao',
  line1: '22 Indiranagar 2nd Stage',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560038',
  contactName: 'Asha Rao',
  contactPhone: '9123456780',
  floor: '3rd floor, no lift',
  note: null,
};
/** ₹60,000 of tiles plus 18% GST: ₹70,800, above the e-way bill threshold. */
const INVOICE = {
  number: 'SP/2627/000001',
  date: '2026-10-13',
  supplierGstin: SELLER_GSTIN,
  recipientGstin: null,
  lines: [
    {
      hsn: '69072100',
      description: 'Grey floor tile',
      quantity: 60,
      unit: 'BOX',
      taxablePaise: '6000000',
      gstRateBps: 1800,
    },
  ],
  cgstPaise: '540000',
  sgstPaise: '540000',
  igstPaise: '0',
};

let rootId = '';
let tile = '';
let adhesive = '';

async function category(slug: string, parentId?: string) {
  const res = await admin().POST('/admin/catalogue/categories', {
    body: { slug, name: slug, ...(parentId ? { parentId } : {}) } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

async function product(categoryId: string, slug: string, variant: Record<string, unknown>) {
  const res = await admin().POST('/admin/catalogue/products', {
    body: {
      categoryId,
      slug,
      title: slug.replace(/-/g, ' '),
      hsn: '69072100',
      variants: [{ attributes: {}, ...variant }],
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.product.variants[0]!;
}

beforeEach(async () => {
  await h.reset();
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: FREIGHT_SAC.default, rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  rootId = await category('materials');
  const tiles = await category('tiles', rootId);
  const adhesives = await category('adhesives', rootId);
  // A 25 kg box of tiles, 62 × 62 × 8 cm; adhesive has no shipping facts of its own.
  tile = (
    await product(tiles, 'grey-floor-tile', {
      sku: 'TILE-600-GRY',
      shippingWeightGrams: 25_000,
      shippingLengthMm: 620,
      shippingWidthMm: 620,
      shippingHeightMm: 80,
    })
  ).id;
  adhesive = (await product(adhesives, 'tile-adhesive', { sku: 'ADH-20KG' })).id;
  // Every material defaults to a 20 kg sack, 40 × 30 × 15 cm (Q8).
  const set = await admin().PUT('/admin/logistics/parcel-defaults/{categoryId}', {
    params: { path: { categoryId: rootId } },
    body: { weightGrams: 20_000, lengthMm: 400, widthMm: 300, heightMm: 150 },
  });
  expect(set.response.status, JSON.stringify(set.error)).toBe(200);
  // The seller: its registered address (PIN 560016) is where goods are collected.
  await f.sellerParty();
});

async function create(n: number, extra: Record<string, unknown> = {}) {
  const res = await admin().POST('/admin/logistics/shipments', {
    body: {
      referenceKind: 'materials_order',
      referenceId: order(n),
      sellerOrgId: SELLER,
      pickup: PICKUP,
      delivery: DELIVERY,
      items: [
        { variantId: tile, quantity: 2 },
        { variantId: adhesive, quantity: 1 },
      ],
      declaredValuePaise: '7080000',
      ...extra,
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const path = (id: string) => ({ params: { path: { id } } });

async function book(id: string, body: Record<string, unknown> = { invoice: INVOICE }) {
  const res = await admin().POST('/admin/logistics/shipments/{id}/book', {
    ...path(id),
    body: body as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const detail = async (id: string) =>
  (await admin().GET('/admin/logistics/shipments/{id}', path(id))).data!;

/**
 * The seller's staff enter the driver's pickup code (pickup-otp.md P1): the goods are collected
 * and the carrier's updates move the shipment from here on.
 */
async function handOver(id: string) {
  const ref = [...h.logistics.bookings].find(([, b]) => b.shipmentId === id)![0];
  const res = await h.client('seller-owner').POST('/v1/orgs/{orgId}/shipments/{id}/pickup', {
    params: { path: { orgId: SELLER, id } },
    body: { code: h.logistics.driverCode(ref) },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const event = (
  ref: string,
  status: CarrierStatus,
  at: string,
  eventId = `${ref}:${status}`,
): TrackingEvent => ({
  eventId,
  providerRef: ref,
  status,
  at: new Date(at),
  location: 'Bengaluru',
  note: status === 'failed' ? 'Site locked' : null,
});

/** Posts a signed webhook as the mock carrier would, at the harness's time. */
function hook(
  events: TrackingEvent[],
  options: { at?: Date; tamper?: boolean; provider?: string } = {},
) {
  const { body, headers } = h.logistics.webhook(events, options.at ?? h.clock.now());
  return h.app.inject({
    method: 'POST',
    url: `/v1/webhooks/logistics/${options.provider ?? 'mock'}`,
    payload: body,
    headers: options.tamper ? { ...headers, 'x-mock-signature': '00'.repeat(32) } : headers,
  });
}

async function applied(events: TrackingEvent[]) {
  const res = await hook(events);
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { applied: number }).applied;
}

const outbox = (type: string) => f.events(type);
const logistics = () => coreModules(h.deps).logistics;

describe("the plan's verify on the mock", () => {
  it('shows the promise before checkout, books with an e-way bill, tracks and proves delivery', async () => {
    // The promise before checkout: Tuesday's order is ready Wednesday, collected Thursday and,
    // one day in transit within Bengaluru, delivered Friday.
    const quote = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [
          { sellerOrgId: SELLER, variantId: tile, quantity: 2 },
          { sellerOrgId: SELLER, variantId: adhesive, quantity: 1 },
        ],
      },
    });
    expect(quote.response.status, JSON.stringify(quote.error)).toBe(200);
    // 70 kg actual against 15.9 kg volumetric: 140 slabs of 500 g, ₹40 + ₹20 a slab, 18% GST.
    expect(quote.data).toEqual({
      deliveryPincode: '560038',
      serviceable: true,
      freightTotalPaise: '335120',
      consignments: [
        {
          sellerOrgId: SELLER,
          serviceable: true,
          pickupDate: '2026-10-15',
          promisedDate: '2026-10-16',
          transitDays: 1,
          chargeableWeightGrams: 70_000,
          freightPaise: '284000',
          freightGstPaise: '51120',
          freightTotalPaise: '335120',
          // 70 kg is over a two-wheeler's 20 kg (pickup-otp.md P7).
          vehicleClass: 'three_wheeler',
        },
      ],
      items: [
        { sellerOrgId: SELLER, variantId: tile, quantity: 2, promisedDate: '2026-10-16' },
        { sellerOrgId: SELLER, variantId: adhesive, quantity: 1, promisedDate: '2026-10-16' },
      ],
    });

    // The order is placed: a quoted shipment with the freight and promise fixed (L1).
    const quoted = await create(1);
    expect(quoted).toMatchObject({
      status: 'quoted',
      provider: 'mock',
      awb: null,
      freight: {
        carrierRatePaise: '284000',
        marginBps: 0,
        freightPaise: '284000',
        totalPaise: '335120',
      },
      readyDate: '2026-10-14',
      pickupDate: '2026-10-15',
      promisedDate: '2026-10-16',
      delivery: { floor: '3rd floor, no lift', contactPhone: '9123456780' },
    });
    expect(quoted.parcels.map((p) => p.source)).toEqual(['variant', 'category']);

    // The seller accepts: above ₹50,000 the carrier generates the e-way bill, then books.
    const booked = await book(quoted.id);
    expect(booked.status).toBe('booked');
    expect(booked.ewayBillNumber).toMatch(/^\d{12}$/);
    expect(booked.invoiceNumber).toBe(INVOICE.number);
    expect(booked.awb).toMatch(/^MK\d{10}$/);
    expect(booked.freight.totalPaise).toBe('335120');
    const ref = [...h.logistics.bookings.keys()][0]!;
    expect(h.logistics.bookings.get(ref)).toMatchObject({
      shipmentId: quoted.id,
      pickupDate: '2026-10-15',
      ewayBillNumber: booked.ewayBillNumber,
    });

    // Tracking: each update arrives as the carrier sends it.
    const steps: [CarrierStatus, string][] = [
      ['picked_up', '2026-10-15T05:30:00.000Z'],
      ['in_transit', '2026-10-15T12:30:00.000Z'],
      ['out_for_delivery', '2026-10-16T03:30:00.000Z'],
      ['delivered', '2026-10-16T08:30:00.000Z'],
    ];
    for (const [status, at] of steps) {
      h.clock.set(new Date(at));
      // The driver gives the seller's staff the pickup code at the door (pickup-otp.md P1).
      if (status === 'picked_up') await handOver(quoted.id);
      expect(await applied([event(ref, status, at)])).toBe(1);
      expect((await detail(quoted.id)).status).toBe(status);
    }

    // Proof of delivery (L6): the carrier's photo in Media as the platform's proof photo.
    const done = await detail(quoted.id);
    expect(done).toMatchObject({
      status: 'delivered',
      pickedUpAt: '2026-10-15T05:30:00.000Z',
      deliveredAt: '2026-10-16T08:30:00.000Z',
      proof: { method: 'photo', receivedBy: 'R. Kumar (site supervisor)', otpVerified: true },
    });
    expect(done.timeline.map((e) => [e.status, e.outcome, e.via])).toEqual(
      steps.map(([status]) => [status, 'applied', 'webhook']),
    );
    const photoId = done.proof!.photos[0]!.id;
    const [photo] = await h.service.db
      .select()
      .from(mediaObjects)
      .where(eq(mediaObjects.id, photoId));
    expect(photo).toMatchObject({
      purpose: 'proof_photo',
      ownerKind: 'platform',
      status: 'uploaded',
    });
    // Commerce's delivery takes platform proof photos, so the wiring can pass these on (§6).
    expect(await coreModules(h.deps).media.platformProofPhotosOf([photoId])).toContain(photoId);

    // Each step published, ids and dates only.
    expect(await outbox('logistics.shipment.booked.v1')).toEqual([
      {
        shipmentId: quoted.id,
        referenceKind: 'materials_order',
        referenceId: order(1),
        sellerOrgId: SELLER,
        pickupDate: '2026-10-15',
        promisedDate: '2026-10-16',
        ewayBillGenerated: true,
      },
    ]);
    expect(await outbox('logistics.shipment.picked_up.v1')).toHaveLength(1);
    expect(await outbox('logistics.shipment.out_for_delivery.v1')).toHaveLength(1);
    expect(await outbox('logistics.shipment.delivered.v1')).toEqual([
      expect.objectContaining({ shipmentId: quoted.id, at: steps[3]![1], proof: 'photo' }),
    ]);
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, quoted.id))
      .orderBy(asc(auditLog.createdAt));
    expect(audits.map((a) => a.action)).toEqual([
      'logistics.shipment.quoted',
      'logistics.shipment.booked',
      'logistics.shipment.picked_up',
      'logistics.shipment.in_transit',
      'logistics.shipment.out_for_delivery',
      'logistics.shipment.delivered',
    ]);
    // The addresses and the receiver never reach the audit log (§2).
    expect(JSON.stringify(audits)).not.toContain('9123456780');
    expect(JSON.stringify(audits)).not.toContain('R. Kumar');
  });
});

describe('the e-way bill (L3, D9)', () => {
  it('is not generated at or below ₹50,000', async () => {
    const atThreshold = await create(1, { declaredValuePaise: '5000000' });
    const booked = await book(atThreshold.id, {});
    expect(booked).toMatchObject({
      status: 'booked',
      ewayBillNumber: null,
      ewayBillValidUntil: null,
    });
    expect((await outbox('logistics.shipment.booked.v1'))[0]).toMatchObject({
      ewayBillGenerated: false,
    });
  });

  it('is required a paisa above, from the invoice, whose value must be the consignment', async () => {
    const above = await create(1, { declaredValuePaise: '5000001' });
    const missing = await admin().POST('/admin/logistics/shipments/{id}/book', {
      ...path(above.id),
      body: {},
    });
    expect(missing.response.status).toBe(422);
    expect(missing.error?.error.code).toBe('EWAY_BILL_INVOICE_REQUIRED');
    const mismatch = await admin().POST('/admin/logistics/shipments/{id}/book', {
      ...path(above.id),
      body: { invoice: INVOICE } as never,
    });
    expect(mismatch.error?.error.code).toBe('INVOICE_MISMATCH');
    expect((await detail(above.id)).status).toBe('quoted');

    const full = await create(2);
    const booked = await book(full.id);
    expect(booked.ewayBillValidUntil).not.toBeNull();
    // Booking again returns the shipment as it is.
    expect((await book(full.id)).ewayBillNumber).toBe(booked.ewayBillNumber);
  });

  it("takes the seller's own e-way bill instead, if it has 12 digits", async () => {
    const shipment = await create(1);
    const bad = await admin().POST('/admin/logistics/shipments/{id}/book', {
      ...path(shipment.id),
      body: { ewayBillNumber: '12345' },
    });
    expect(bad.error?.error.code).toBe('EWAY_BILL_INVALID');
    const booked = await book(shipment.id, { ewayBillNumber: '331001234567' });
    expect(booked.ewayBillNumber).toBe('331001234567');
    expect((await outbox('logistics.shipment.booked.v1'))[0]).toMatchObject({
      ewayBillGenerated: false,
    });
  });
});

describe('the promise (L2)', () => {
  it('skips a Sunday and a listed holiday', async () => {
    // Friday 16 October: ready Saturday; Sunday is off and Monday a holiday, so the pickup is
    // Tuesday and delivery Wednesday.
    h.clock.set(new Date('2026-10-16T06:00:00.000Z'));
    const holiday = await admin().PUT('/admin/logistics/holidays/{date}', {
      params: { path: { date: '2026-10-19' } },
      body: { name: 'Local holiday' },
    });
    expect(holiday.response.status, JSON.stringify(holiday.error)).toBe(200);
    const quote = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [{ sellerOrgId: SELLER, variantId: tile, quantity: 1 }],
      },
    });
    expect(quote.data!.consignments[0]).toMatchObject({
      pickupDate: '2026-10-20',
      promisedDate: '2026-10-21',
    });
  });

  it('moves later when the seller accepts after the quoted pickup day, audited', async () => {
    const shipment = await create(1, { declaredValuePaise: '100000' });
    // Accepted Friday: the earliest pickup is Saturday, one day in transit: Monday (Sunday off).
    h.clock.set(new Date('2026-10-16T06:00:00.000Z'));
    const booked = await book(shipment.id, {});
    expect(booked).toMatchObject({ pickupDate: '2026-10-17', promisedDate: '2026-10-19' });
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'logistics.shipment.booked'));
    expect(audit!.after).toMatchObject({ promiseSlippedFrom: '2026-10-16' });
  });
});

describe('freight (L1, Q6)', () => {
  it('adds the platform margin in basis points, in paise, with GST on it', async () => {
    // The margin is the `fees.freight.margin_bps` setting (configuration.md §10 S2).
    const base = h.deps.settings;
    const at: typeof base.at = (d, when, scope) =>
      (d.key === FREIGHT_MARGIN.key ? 1250 : base.at(d, when, scope)) as never;
    const withMargin = coreModules({ ...h.deps, settings: { ...base, at } }).logistics;
    const quote = await withMargin.quotes.quote({
      deliveryPincode: '560038',
      consignments: [{ sellerOrgId: SELLER, items: [{ variantId: tile, quantity: 2 }] }],
    });
    // 50 kg: 100 slabs, ₹2,040 at cost; 12.5% margin ₹255; 18% GST on ₹2,295.
    expect(quote.consignments[0]!.freight).toEqual({
      carrierRatePaise: 204_000n,
      marginBps: 1250n,
      marginPaise: 25_500n,
      freightPaise: 229_500n,
      gstRateBps: 1800n,
      gstPaise: 41_310n,
      totalPaise: 270_810n,
    });
  });
});

describe('quotes and shipments that cannot go', () => {
  it('says when the carrier does not serve the PIN code, and refuses a shipment there', async () => {
    const quote = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560099',
        items: [{ sellerOrgId: SELLER, variantId: tile, quantity: 1 }],
      },
    });
    expect(quote.data).toMatchObject({
      serviceable: false,
      freightTotalPaise: '0',
      consignments: [{ serviceable: false, promisedDate: null, freightTotalPaise: null }],
      items: [{ promisedDate: null }],
    });
    const res = await admin().POST('/admin/logistics/shipments', {
      body: {
        referenceKind: 'materials_order',
        referenceId: order(1),
        sellerOrgId: SELLER,
        pickup: PICKUP,
        delivery: { ...DELIVERY, pincode: '560099' },
        items: [{ variantId: tile, quantity: 1 }],
        declaredValuePaise: '100000',
      } as never,
    });
    expect(res.error?.error.code).toBe('NOT_SERVICEABLE');
  });

  it('refuses goods without a weight and a seller without an address', async () => {
    const elsewhere = await category('hardware');
    const loose = (await product(elsewhere, 'loose-hinge', { sku: 'HINGE-1' })).id;
    const unknown = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [{ sellerOrgId: SELLER, variantId: loose, quantity: 1 }],
      },
    });
    expect(unknown.response.status).toBe(422);
    expect(unknown.error?.error.code).toBe('PARCEL_UNKNOWN');
    const noSeller = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [{ sellerOrgId: ORG_C, variantId: tile, quantity: 1 }],
      },
    });
    expect(noSeller.error?.error.code).toBe('PICKUP_UNKNOWN');
  });

  it('makes one shipment per live reference', async () => {
    const first = await create(1);
    expect((await create(1)).id).toBe(first.id);
    const listed = await admin().GET('/admin/logistics/shipments', {
      params: { query: { referenceId: order(1) } },
    });
    expect(listed.data!.shipments.map((s) => s.id)).toEqual([first.id]);
  });

  it('quotes a cart, not the marketplace: ten sellers at most, and real items', async () => {
    const sellers = Array.from({ length: 11 }, (_, i) => ({
      sellerOrgId: `org_01M4T0000000000000000000${String(i).padStart(2, '0')}`,
      variantId: tile,
      quantity: 1,
    }));
    const many = await guest().POST('/v1/logistics/quote', {
      body: { deliveryPincode: '560038', items: sellers },
    });
    expect(many.response.status).toBe(400);
    // Anyone may ask: a quantity past the bound before R3-31 is refused at the route.
    const huge = await guest().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [{ sellerOrgId: SELLER, variantId: tile, quantity: 100_001 }],
      },
    });
    expect(huge.response.status).toBe(400);
    await expect(
      logistics().quotes.quote({
        deliveryPincode: '560038',
        consignments: [{ sellerOrgId: SELLER, items: [] }],
      }),
    ).rejects.toMatchObject({ code: 'ITEMS_INVALID' });
    await expect(
      logistics().quotes.quote({
        deliveryPincode: '560038',
        consignments: [{ sellerOrgId: SELLER, items: [{ variantId: tile, quantity: 0.5 }] }],
      }),
    ).rejects.toMatchObject({ code: 'ITEMS_INVALID' });
  });
});

describe('the tracking webhook (L5, L7)', () => {
  it('refuses a bad signature, an old timestamp, another provider and a bad body', async () => {
    const shipment = await book((await create(1)).id);
    const ref = [...h.logistics.bookings.keys()][0]!;
    const picked = [event(ref, 'picked_up', '2026-10-15T05:30:00.000Z')];
    expect((await hook(picked, { tamper: true })).statusCode).toBe(401);
    const stale = new Date(h.clock.now().getTime() - 10 * 60_000);
    expect((await hook(picked, { at: stale })).statusCode).toBe(401);
    expect((await hook(picked, { provider: 'other-carrier' })).statusCode).toBe(404);
    const body = '{"events":[{"status":"teleported"}]}';
    const timestamp = String(h.clock.now().getTime());
    const signature = createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex');
    const bad = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/logistics/mock',
      payload: body,
      headers: {
        'content-type': 'application/json',
        'x-mock-timestamp': timestamp,
        'x-mock-signature': signature,
      },
    });
    expect(bad.statusCode).toBe(400);
    expect((await detail(shipment.id)).status).toBe('booked');
    // A booking we do not know is acknowledged and changes nothing.
    expect(
      await applied([event('mock_unknown_20261015_1', 'picked_up', '2026-10-15T05:30:00.000Z')]),
    ).toBe(0);
  });

  it('applies a replay once and never moves back in time', async () => {
    const shipment = await book((await create(1)).id);
    const ref = [...h.logistics.bookings.keys()][0]!;
    await handOver(shipment.id);
    // Out for delivery arrives first: the shipment moves straight there (a webhook was lost).
    expect(await applied([event(ref, 'out_for_delivery', '2026-10-16T03:30:00.000Z')])).toBe(1);
    // The older in-transit update comes late: recorded, not applied.
    expect(await applied([event(ref, 'in_transit', '2026-10-15T12:30:00.000Z')])).toBe(0);
    expect((await detail(shipment.id)).status).toBe('out_for_delivery');
    const delivered = [event(ref, 'delivered', '2026-10-16T08:30:00.000Z')];
    expect(await applied(delivered)).toBe(1);
    // The same webhook again: nothing changes, nothing is published twice.
    expect(await applied(delivered)).toBe(0);
    expect(await applied([event(ref, 'failed', '2026-10-16T09:00:00.000Z')])).toBe(0);
    const done = await detail(shipment.id);
    expect(done.status).toBe('delivered');
    expect(done.timeline.map((e) => [e.status, e.outcome])).toEqual([
      ['in_transit', 'stale'],
      ['out_for_delivery', 'applied'],
      ['delivered', 'applied'],
      ['failed', 'ignored'],
    ]);
    expect(await outbox('logistics.shipment.picked_up.v1')).toHaveLength(1);
    expect(await outbox('logistics.shipment.delivered.v1')).toHaveLength(1);
  });

  it('records a failed attempt with the carrier note, then the reattempt', async () => {
    const shipment = await book((await create(1)).id);
    const ref = [...h.logistics.bookings.keys()][0]!;
    await handOver(shipment.id);
    expect(
      await applied([
        event(ref, 'out_for_delivery', '2026-10-16T03:30:00.000Z'),
        event(ref, 'failed', '2026-10-16T06:30:00.000Z'),
      ]),
    ).toBe(2);
    expect(await detail(shipment.id)).toMatchObject({
      status: 'failed',
      failureNote: 'Site locked',
    });
    expect(await outbox('logistics.shipment.failed.v1')).toHaveLength(1);
    expect(
      await applied([event(ref, 'out_for_delivery', '2026-10-17T03:30:00.000Z', 'retry')]),
    ).toBe(1);
    expect((await detail(shipment.id)).status).toBe('out_for_delivery');
  });
});

describe('the poll fallback (§7)', () => {
  it('delivers a shipment whose webhooks never came', async () => {
    const shipment = await book((await create(1, { declaredValuePaise: '100000' })).id);
    await handOver(shipment.id);
    // Friday 16:00 IST: the mock carrier delivered at 14:00; no webhook arrived.
    h.clock.set(new Date('2026-10-16T10:30:00.000Z'));
    expect(await logistics().sweep()).toBe(4);
    const done = await detail(shipment.id);
    expect(done).toMatchObject({ status: 'delivered', proof: { method: 'photo' } });
    expect(new Set(done.timeline.map((e) => e.via))).toEqual(new Set(['poll']));
    // Nothing left to ask about.
    h.clock.advance(60 * 60_000);
    expect(await logistics().sweep()).toBe(0);
  });

  it('polls one shipment on demand for Ops', async () => {
    const shipment = await book((await create(1, { declaredValuePaise: '100000' })).id);
    // Collected at 11:00 IST against the code; at 18:30 IST the carrier is in transit.
    h.clock.set(new Date('2026-10-15T05:30:00.000Z'));
    await handOver(shipment.id);
    h.clock.set(new Date('2026-10-15T13:00:00.000Z'));
    const res = await admin().POST('/admin/logistics/shipments/{id}/poll', path(shipment.id));
    expect(res.data!.status).toBe('in_transit');
  });

  it('does not let one refused booking hold up the rest', async () => {
    const first = await book((await create(1, { declaredValuePaise: '100000' })).id);
    const second = await book((await create(2, { declaredValuePaise: '100000' })).id);
    await handOver(first.id);
    await handOver(second.id);
    // 18:30 IST: the carrier has each in transit (its pickup update repeats the code's state).
    h.clock.set(new Date('2026-10-15T13:00:00.000Z'));
    h.logistics.refuseNext('track');
    expect(await logistics().sweep()).toBe(2);
    const statuses = [(await detail(first.id)).status, (await detail(second.id)).status];
    expect(statuses.sort()).toEqual(['in_transit', 'picked_up']);
    // The refused one is asked again once its 30 minutes are up.
    h.clock.advance(31 * 60_000);
    expect(await logistics().sweep()).toBe(2);
    expect((await detail(first.id)).status).toBe('in_transit');
    expect((await detail(second.id)).status).toBe('in_transit');
  });
});

describe('proof of delivery (L6, Q7)', () => {
  it('waits when the proof cannot be fetched, and the job applies it later', async () => {
    const shipment = await book((await create(1, { declaredValuePaise: '100000' })).id);
    const ref = [...h.logistics.bookings.keys()][0]!;
    await handOver(shipment.id);
    h.logistics.failNext('proofOfDelivery');
    expect(
      await applied([event(ref, 'delivered', '2026-10-16T08:30:00.000Z', 'wh-delivered')]),
    ).toBe(0);
    expect((await detail(shipment.id)).status).toBe('picked_up');
    const [waiting] = await h.service.db
      .select()
      .from(logisticsTrackingEvents)
      .where(eq(logisticsTrackingEvents.eventId, 'wh-delivered'));
    expect(waiting!.outcome).toBe('pending');
    h.clock.advance(2 * 60_000);
    expect(await logistics().tracking.retryPending()).toBe(1);
    expect(await detail(shipment.id)).toMatchObject({
      status: 'delivered',
      proof: { method: 'photo' },
    });
    // The goods left the seller once, by the code, with the carrier's pickup update lost.
    expect(await outbox('logistics.shipment.picked_up.v1')).toHaveLength(1);
  });

  it('keeps newer deliveries moving while more than 50 wait for a proof that never comes', async () => {
    const stuck = await book((await create(1, { declaredValuePaise: '100000' })).id);
    const fresh = await book((await create(2, { declaredValuePaise: '100000' })).id);
    await handOver(stuck.id);
    await handOver(fresh.id);
    const refOf = (id: string) =>
      [...h.logistics.bookings].find(([, booking]) => booking.shipmentId === id)![0];
    const stuckRef = refOf(stuck.id);
    // 51 deliveries of one shipment whose carrier never has the proof, older than the fresh one.
    const now = h.clock.now();
    const pending = (shipmentId: string, eventId: string, at: Date) => ({
      id: newId('trk'),
      shipmentId,
      provider: 'mock',
      eventId,
      status: 'delivered' as const,
      at,
      location: null,
      note: null,
      via: 'webhook' as const,
      outcome: 'pending' as const,
      receivedAt: new Date(now.getTime() - 10 * 60_000),
    });
    await h.service.db
      .insert(logisticsTrackingEvents)
      .values([
        ...Array.from({ length: 51 }, (_, i) =>
          pending(stuck.id, `stuck-${i}`, new Date(Date.parse('2026-10-15T08:00:00.000Z') + i)),
        ),
        pending(fresh.id, 'fresh-delivered', new Date('2026-10-16T08:30:00.000Z')),
      ]);
    const provider = {
      ...h.logistics,
      proofOfDelivery: async (ref: string) => {
        if (ref === stuckRef) throw new LogisticsUnavailableError('proofOfDelivery');
        return h.logistics.proofOfDelivery(ref);
      },
    };
    const tracking = createLogistics({
      ...coreModules(h.deps).logisticsDeps,
      provider,
    }).tracking;
    // The oldest 50 are tried first and stay pending; the next run reaches the fresh one.
    await tracking.retryPending();
    h.clock.advance(2 * 60_000);
    await tracking.retryPending();
    expect((await detail(fresh.id)).status).toBe('delivered');
    expect((await detail(stuck.id)).status).toBe('picked_up');
  });

  it("stores a carrier's photo only when its bytes are what its type says", async () => {
    const media = coreModules(h.deps).media;
    const ingest = (bytes: Uint8Array, contentType: string) =>
      media.ingest({ purpose: 'proof_photo', bytes, contentType, createdBy: 'logistics:mock' });
    await expect(
      ingest(new TextEncoder().encode('<html></html>'), 'image/png'),
    ).rejects.toMatchObject({ code: 'MEDIA_MISMATCH' });
    await expect(ingest(new Uint8Array([0x47, 0x49, 0x46]), 'image/gif')).rejects.toMatchObject({
      code: 'MEDIA_TYPE_NOT_ALLOWED',
    });
  });

  it("takes the carrier's OTP check when it has no photo", async () => {
    const shipment = await book((await create(1, { declaredValuePaise: '100000' })).id);
    const ref = [...h.logistics.bookings.keys()][0]!;
    await handOver(shipment.id);
    h.logistics.proofMethod = 'otp';
    expect(await applied([event(ref, 'delivered', '2026-10-16T08:30:00.000Z')])).toBe(1);
    expect((await detail(shipment.id)).proof).toEqual({
      method: 'otp',
      receivedBy: 'R. Kumar (site supervisor)',
      otpVerified: true,
      photos: [],
    });
    expect((await outbox('logistics.shipment.delivered.v1'))[0]).toMatchObject({ proof: 'otp' });
  });
});

describe('cancelling (§3)', () => {
  it('cancels before pickup, at the carrier once booked, and frees the reference', async () => {
    const quoted = await create(1);
    const cancel = (id: string) =>
      admin().POST('/admin/logistics/shipments/{id}/cancel', {
        ...path(id),
        body: { reason: 'Customer cancelled the order' },
      });
    expect((await cancel(quoted.id)).data!.status).toBe('cancelled');
    expect(h.logistics.cancelled.size).toBe(0);
    const again = await create(1);
    expect(again.id).not.toBe(quoted.id);
    const booked = await book(again.id);
    expect((await cancel(booked.id)).data).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Customer cancelled the order',
    });
    expect(h.logistics.cancelled.size).toBe(1);
    expect(await outbox('logistics.shipment.cancelled.v1')).toHaveLength(2);
    // A cancelled shipment is not booked again.
    const rebook = await admin().POST('/admin/logistics/shipments/{id}/book', {
      ...path(booked.id),
      body: { invoice: INVOICE } as never,
    });
    expect(rebook.response.status).toBe(409);
    expect(rebook.error?.error.code).toBe('INVALID_TRANSITION');
  });

  it('refuses once the goods have left the seller', async () => {
    const shipment = await book((await create(1)).id);
    await handOver(shipment.id);
    const res = await admin().POST('/admin/logistics/shipments/{id}/cancel', {
      ...path(shipment.id),
      body: { reason: 'Too late now' },
    });
    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('SHIPMENT_PICKED_UP');
  });
});

describe("Ops' settings", () => {
  it('keeps the holiday list, audited', async () => {
    const date = { params: { path: { date: '2026-11-09' } } };
    await admin().PUT('/admin/logistics/holidays/{date}', { ...date, body: { name: 'Diwali' } });
    await admin().PUT('/admin/logistics/holidays/{date}', { ...date, body: { name: 'Deepavali' } });
    const listed = await admin().GET('/admin/logistics/holidays', {
      params: { query: { year: 2026 } },
    });
    expect(listed.data!.holidays.map((d) => [d.date, d.name])).toEqual([
      ['2026-11-09', 'Deepavali'],
    ]);
    expect((await admin().DELETE('/admin/logistics/holidays/{date}', date)).data).toEqual({
      removed: true,
    });
    expect((await admin().DELETE('/admin/logistics/holidays/{date}', date)).response.status).toBe(
      404,
    );
    const audits = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, '2026-11-09'));
    expect(audits.map((a) => a.action).sort()).toEqual([
      'logistics.holiday.removed',
      'logistics.holiday.set',
      'logistics.holiday.set',
    ]);
  });

  it('keeps parcel defaults for categories that exist', async () => {
    const listed = await admin().GET('/admin/logistics/parcel-defaults');
    expect(listed.data!.defaults).toEqual([
      expect.objectContaining({ categoryId: rootId, weightGrams: 20_000 }),
    ]);
    const unknown = await admin().PUT('/admin/logistics/parcel-defaults/{categoryId}', {
      params: { path: { categoryId: 'cat_01M4T000000000000000000X99' } },
      body: { weightGrams: 1, lengthMm: 1, widthMm: 1, heightMm: 1 },
    });
    expect(unknown.response.status).toBe(404);
  });
});

describe('catalogue variants carry shipping facts (§2)', () => {
  it('stores them with the variant and refuses a size given in part', async () => {
    const boards = await category('boards', rootId);
    const view = await product(boards, 'plywood-sheet', {
      sku: 'PLY-18MM',
      shippingWeightGrams: 32_000,
      shippingLengthMm: 2_440,
      shippingWidthMm: 1_220,
      shippingHeightMm: 18,
    });
    expect(view).toMatchObject({
      shippingWeightGrams: 32_000,
      shippingLengthMm: 2_440,
      shippingWidthMm: 1_220,
      shippingHeightMm: 18,
    });
    const facts = await coreModules(h.deps).catalogue.variantFacts([tile, adhesive]);
    expect(facts.find((v) => v.id === tile)!.shipping).toEqual({
      weightGrams: 25_000,
      lengthMm: 620,
      widthMm: 620,
      heightMm: 80,
    });
    expect(facts.find((v) => v.id === adhesive)!.shipping).toEqual({
      weightGrams: null,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
    });
    const tiles = await category('wall-tiles', rootId);
    const partial = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId: tiles,
        slug: 'wall-tile',
        title: 'Wall tile',
        hsn: '69072100',
        variants: [{ sku: 'WALL-1', attributes: {}, shippingLengthMm: 300 }],
      } as never,
    });
    expect(partial.response.status).toBe(400);
    expect(partial.error?.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('permissions and configuration', () => {
  it('lets support read shipments but not change them, and outsiders neither', async () => {
    const shipment = await create(1);
    const support = h.client('staff-support');
    expect(
      (await support.GET('/admin/logistics/shipments/{id}', path(shipment.id))).response.status,
    ).toBe(200);
    const cancel = await support.POST('/admin/logistics/shipments/{id}/cancel', {
      ...path(shipment.id),
      body: { reason: 'Not mine to cancel' },
    });
    expect(cancel.response.status).toBe(403);
    const outsider = h.client('outsider');
    expect((await outsider.GET('/admin/logistics/shipments', {})).response.status).toBe(403);
  });

  it('answers 503 and its webhook 404 without a carrier', async () => {
    const off = await buildApp({ ...h.deps, logistics: undefined });
    try {
      const quote = await off.inject({
        method: 'POST',
        url: '/v1/logistics/quote',
        payload: {
          deliveryPincode: '560038',
          items: [{ sellerOrgId: SELLER, variantId: tile, quantity: 1 }],
        },
      });
      expect(quote.statusCode, quote.body).toBe(503);
      expect(quote.json()).toMatchObject({ error: { code: 'LOGISTICS_UNAVAILABLE' } });
      const { body, headers } = h.logistics.webhook([]);
      const res = await off.inject({
        method: 'POST',
        url: '/v1/webhooks/logistics/mock',
        payload: body,
        headers,
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.close();
    }
  });
});
