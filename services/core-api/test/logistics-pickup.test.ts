// Pickup codes and vehicle classes (docs/design/pickup-otp.md, R2-55) on the mock carrier: pickup
// cannot be confirmed without the driver's code (the carrier's updates wait), the code is per
// shipment and issue and expires, wrong entries are limited, replays are idempotent, the delivery
// OTP is unchanged, and the vehicle class follows the weight bands Ops set.
import { auditLog } from '@platform/db-kit';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import { outboxEvents } from './schema';
import { type CarrierStatus, type TrackingEvent } from '../src/modules/logistics';
import { FREIGHT_SAC } from '../src/modules/pricing';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { ORG_A, startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);
const admin = () => h.client('staff-admin');
const seller = () => h.client('seller-owner');

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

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
  floor: null,
  note: null,
};

let tile = '';

beforeEach(async () => {
  await h.reset();
  await admin().POST('/admin/pricing/tax-rates', {
    body: { code: FREIGHT_SAC.default, rateBps: 1800, effectiveFrom: h.clock.now().toISOString() },
  });
  const category = await admin().POST('/admin/catalogue/categories', {
    body: { slug: 'tiles', name: 'Tiles' } as never,
  });
  expect(category.response.status, JSON.stringify(category.error)).toBe(201);
  // A 25 kg box of tiles, 62 × 62 × 8 cm (15.4 kg volumetric).
  const product = await admin().POST('/admin/catalogue/products', {
    body: {
      categoryId: category.data!.id,
      slug: 'grey-floor-tile',
      title: 'Grey floor tile',
      hsn: '69072100',
      variants: [
        {
          attributes: {},
          sku: 'TILE-600-GRY',
          shippingWeightGrams: 25_000,
          shippingLengthMm: 620,
          shippingWidthMm: 620,
          shippingHeightMm: 80,
        },
      ],
    } as never,
  });
  expect(product.response.status, JSON.stringify(product.error)).toBe(201);
  tile = product.data!.product.variants[0]!.id;
});

/** A quoted shipment of `boxes` tiles, below the e-way bill threshold. */
async function create(
  n: number,
  options: { boxes?: number; kind?: string; sellerOrgId?: string } = {},
) {
  const res = await admin().POST('/admin/logistics/shipments', {
    body: {
      referenceKind: options.kind ?? 'materials_order',
      referenceId: order(n),
      sellerOrgId: options.sellerOrgId ?? SELLER,
      pickup: PICKUP,
      delivery: DELIVERY,
      items: [{ variantId: tile, quantity: options.boxes ?? 2 }],
      declaredValuePaise: '4000000',
    } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

const path = (id: string) => ({ params: { path: { id } } });

async function book(id: string) {
  const res = await admin().POST('/admin/logistics/shipments/{id}/book', {
    ...path(id),
    body: {},
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}

/** A booked shipment and its carrier booking ref. */
async function booked(n: number, options: Parameters<typeof create>[1] = {}) {
  const shipment = await book((await create(n, options)).id);
  const ref = [...h.logistics.bookings].find(([, b]) => b.shipmentId === shipment.id)![0];
  return { shipment, ref };
}

const detail = async (id: string) =>
  (await admin().GET('/admin/logistics/shipments/{id}', path(id))).data!;

const enter = (id: string, code: string, as = seller(), orgId = SELLER) =>
  as.POST('/v1/orgs/{orgId}/shipments/{id}/pickup', {
    params: { path: { orgId, id } },
    body: { code },
  });

const reissue = (id: string, as = seller(), orgId = SELLER) =>
  as.POST('/v1/orgs/{orgId}/shipments/{id}/pickup-code', { params: { path: { orgId, id } } });

/** Another six digits than `code`. */
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

const event = (ref: string, status: CarrierStatus, at: string): TrackingEvent => ({
  eventId: `${ref}:${status}`,
  providerRef: ref,
  status,
  at: new Date(at),
  location: 'Bengaluru',
  note: null,
});

async function hook(events: TrackingEvent[]) {
  const { body, headers } = h.logistics.webhook(events, h.clock.now());
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/webhooks/logistics/mock',
    payload: body,
    headers,
  });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { applied: number }).applied;
}

const audits = async (id: string) =>
  h.service.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.aggregateId, id))
    .orderBy(asc(auditLog.createdAt));
const logistics = () => coreModules(h.deps).logistics;

describe('no pickup without the code (P1, P6)', () => {
  it("holds the carrier's updates until the seller's staff enter the driver's code", async () => {
    const { shipment, ref } = await booked(1);
    expect(shipment).toMatchObject({
      status: 'booked',
      vehicleClass: 'three_wheeler',
      pickupCode: {
        required: true,
        state: 'active',
        expiresAt: '2026-10-16T18:30:00.000Z',
        attemptsLeft: 5,
        issuesLeft: 4,
        confirmedAt: null,
      },
    });
    // The carrier was asked for the vehicle and gave its driver code 1 until Friday night IST.
    expect(h.logistics.bookings.get(ref)?.vehicleClass).toBe('three_wheeler');
    expect(h.logistics.pickupIssues.get(ref)).toEqual({
      issue: 1,
      expiresAt: new Date('2026-10-16T18:30:00.000Z'),
    });

    // The carrier says it collected and moved on: nothing moves without the code.
    h.clock.set(new Date('2026-10-15T13:00:00.000Z'));
    expect(
      await hook([
        event(ref, 'picked_up', '2026-10-15T05:30:00.000Z'),
        event(ref, 'in_transit', '2026-10-15T12:30:00.000Z'),
      ]),
    ).toBe(0);
    let seen = await detail(shipment.id);
    expect(seen.status).toBe('booked');
    expect(seen.timeline.map((e) => e.outcome)).toEqual(['pending', 'pending']);
    expect(await f.events('logistics.shipment.picked_up.v1')).toEqual([]);
    // The retry job leaves them to the code; Ops see the pickup among what needs a person.
    h.clock.advance(5 * 60_000);
    expect(await logistics().tracking.retryPending()).toBe(0);
    expect(
      (await logistics().shipments.needingAttention(['materials_order'])).map((r) => [
        r.shipment.id,
        r.kind,
        r.since.toISOString(),
      ]),
    ).toEqual([[shipment.id, 'pickup_unconfirmed', '2026-10-15T05:30:00.000Z']]);
    // The poll's copies of the same updates change nothing either.
    await logistics().tracking.poll(await logistics().shipments.get(shipment.id));
    expect((await detail(shipment.id)).status).toBe('booked');

    // The seller's member enters the driver's code: collected, and the held updates applied.
    const code = h.logistics.driverCode(ref);
    const res = await enter(shipment.id, code, h.client('seller-member'));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data).toMatchObject({
      shipmentId: shipment.id,
      vehicleClass: 'three_wheeler',
      pickupCode: { state: 'confirmed', confirmedAt: h.clock.now().toISOString() },
    });
    expect(res.data!.status).toBe('in_transit');
    seen = await detail(shipment.id);
    expect(seen.status).toBe('in_transit');
    expect(seen.pickedUpAt).toBe(h.clock.now().toISOString());
    expect(seen.timeline.every((e) => e.outcome === 'applied')).toBe(true);
    expect(await f.events('logistics.shipment.picked_up.v1')).toEqual([
      expect.objectContaining({ shipmentId: shipment.id, at: h.clock.now().toISOString() }),
    ]);
    expect(await logistics().shipments.needingAttention(['materials_order'])).toEqual([]);

    // The drop keeps R1's delivery OTP: an OTP-only proof still delivers it.
    h.logistics.proofMethod = 'otp';
    expect(await hook([event(ref, 'delivered', '2026-10-16T08:30:00.000Z')])).toBe(1);
    expect(await detail(shipment.id)).toMatchObject({
      status: 'delivered',
      proof: { method: 'otp', otpVerified: true },
    });

    // The code is never stored, audited or published (P2).
    const rows = await audits(shipment.id);
    expect(rows.map((a) => a.action)).toEqual([
      'logistics.shipment.quoted',
      'logistics.shipment.booked',
      'logistics.shipment.picked_up',
      'logistics.shipment.in_transit',
      'logistics.shipment.delivered',
    ]);
    expect(rows[2]!.after).toMatchObject({ from: 'booked', via: 'pickup_code', issue: 1 });
    const outbox = await h.service.db.select().from(outboxEvents);
    for (const text of [JSON.stringify(rows), JSON.stringify(outbox), JSON.stringify(seen)]) {
      expect(text).not.toContain(`"${code}"`);
    }
  });

  it('refuses a cancelled pickup, and asks no code of a return or a booking made before', async () => {
    const { shipment, ref } = await booked(1);
    const cancelled = await admin().POST('/admin/logistics/shipments/{id}/cancel', {
      ...path(shipment.id),
      body: { reason: 'The buyer cancelled before pickup.' },
    });
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    const late = await enter(shipment.id, h.logistics.driverCode(ref));
    expect(late.error?.error.code).toBe('INVALID_TRANSITION');

    // A return's pickup is at the customer's site: R1's flow, no code.
    const back = await booked(2, { kind: 'seller_order_return' });
    expect(back.shipment.pickupCode).toMatchObject({ required: false, state: 'not_required' });
    expect(h.logistics.pickupIssues.has(back.ref)).toBe(false);
    expect(await hook([event(back.ref, 'picked_up', '2026-10-15T05:30:00.000Z')])).toBe(1);
    expect((await detail(back.shipment.id)).status).toBe('picked_up');
    const none = await enter(back.shipment.id, '000000');
    expect(none.error?.error.code).toBe('PICKUP_CODE_NOT_REQUIRED');

    // A booking from before R2-55 (no code required) moves on the carrier's word, as in R1.
    const old = await booked(3);
    await h.service.db.execute(
      sql`update logistics_shipments set pickup_code_required = false where id = ${old.shipment.id}`,
    );
    expect(await hook([event(old.ref, 'picked_up', '2026-10-15T05:30:00.000Z')])).toBe(1);

    // A replacement's pickup keeps R1's flow until Seller Hub and Ops show its code (Q8).
    const swap = await booked(4, { kind: 'seller_order_replacement' });
    expect(swap.shipment.pickupCode).toMatchObject({ required: false, state: 'not_required' });
    expect(h.logistics.pickupIssues.has(swap.ref)).toBe(false);
  });

  it('refuses to cancel once the carrier says it has the goods, until the code is in', async () => {
    const { shipment, ref } = await booked(1);
    h.clock.set(new Date('2026-10-15T13:00:00.000Z'));
    expect(await hook([event(ref, 'picked_up', '2026-10-15T05:30:00.000Z')])).toBe(0);
    const cancel = await admin().POST('/admin/logistics/shipments/{id}/cancel', {
      ...path(shipment.id),
      body: { reason: 'The buyer cancelled.' },
    });
    expect(cancel.error?.error.code).toBe('SHIPMENT_PICKED_UP');
    expect((await detail(shipment.id)).status).toBe('booked');
    // The carrier booking stands: it was not cancelled at the carrier either.
    expect(h.logistics.cancelled.has(ref)).toBe(false);
  });
});

describe('wrong codes are limited (P4, P5)', () => {
  it('counts each wrong entry, locks the code at five, and a new code starts afresh', async () => {
    const { shipment, ref } = await booked(1);
    const code = h.logistics.driverCode(ref);
    for (let left = 4; left >= 1; left -= 1) {
      const res = await enter(shipment.id, wrong(code));
      expect(res.response.status).toBe(422);
      expect(res.error?.error).toMatchObject({
        code: 'PICKUP_CODE_INVALID',
        details: { attemptsLeft: left },
      });
    }
    const fifth = await enter(shipment.id, wrong(code));
    expect(fifth.response.status).toBe(409);
    expect(fifth.error?.error.code).toBe('PICKUP_CODE_LOCKED');
    // Locked: even the right code is refused now, and nothing more is counted.
    expect((await enter(shipment.id, code)).error?.error.code).toBe('PICKUP_CODE_LOCKED');
    expect((await detail(shipment.id)).pickupCode).toMatchObject({
      state: 'locked',
      attemptsLeft: 0,
    });
    const refused = (await audits(shipment.id)).filter(
      (a) => a.action === 'logistics.shipment.pickup_code_refused',
    );
    expect(refused.map((a) => a.after)).toEqual(
      [1, 2, 3, 4, 5].map((attempt) => ({ issue: 1, attempt, locked: attempt === 5 })),
    );

    // The seller asks for a new code: the driver gets issue 2; the old one is dead.
    const fresh = await reissue(shipment.id);
    expect(fresh.response.status, JSON.stringify(fresh.error)).toBe(200);
    expect(fresh.data!.pickupCode).toMatchObject({
      state: 'active',
      attemptsLeft: 5,
      issuesLeft: 3,
    });
    const second = h.logistics.driverCode(ref);
    expect(second).not.toBe(code);
    expect((await enter(shipment.id, code)).error?.error.code).toBe('PICKUP_CODE_INVALID');
    const ok = await enter(shipment.id, second);
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
    expect(ok.data!.status).toBe('picked_up');
  });

  it('gives at most five codes a shipment, and keeps the current one when the carrier is down', async () => {
    const { shipment, ref } = await booked(1);
    h.logistics.failNext('issuePickupCode');
    const down = await reissue(shipment.id);
    expect(down.response.status).toBe(503);
    const current = h.logistics.driverCode(ref);
    expect((await detail(shipment.id)).pickupCode.issuesLeft).toBe(4);
    for (let n = 2; n <= 5; n += 1) {
      expect((await reissue(shipment.id)).response.status).toBe(200);
    }
    expect(h.logistics.pickupIssues.get(ref)?.issue).toBe(5);
    const more = await reissue(shipment.id);
    expect(more.error?.error.code).toBe('PICKUP_CODE_LIMIT');
    expect((await enter(shipment.id, current)).error?.error.code).toBe('PICKUP_CODE_INVALID');
    expect((await enter(shipment.id, h.logistics.driverCode(ref))).response.status).toBe(200);
    const issued = (await audits(shipment.id)).filter(
      (a) => a.action === 'logistics.shipment.pickup_code_issued',
    );
    expect(issued.map((a) => (a.after as { issue: number }).issue)).toEqual([2, 3, 4, 5]);
  });
});

describe('the code is per shipment and expires (P2, P3)', () => {
  it("refuses another shipment's code", async () => {
    const one = await booked(1);
    const two = await booked(2);
    const codeOne = h.logistics.driverCode(one.ref);
    const codeTwo = h.logistics.driverCode(two.ref);
    expect(codeOne).not.toBe(codeTwo);
    expect((await enter(one.shipment.id, codeTwo)).error?.error.code).toBe('PICKUP_CODE_INVALID');
    expect((await enter(two.shipment.id, codeTwo)).response.status).toBe(200);
    expect((await enter(one.shipment.id, codeOne)).response.status).toBe(200);
  });

  it('expires at the end of the day after the pickup day; a new code lives from today', async () => {
    const { shipment, ref } = await booked(1);
    const code = h.logistics.driverCode(ref);
    // Friday 16 October, 23:59:59 IST: still good to the second; midnight IST it is not.
    h.clock.set(new Date('2026-10-16T18:30:00.000Z'));
    const res = await enter(shipment.id, code);
    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('PICKUP_CODE_EXPIRED');
    // An expired code is not an attempt.
    expect((await detail(shipment.id)).pickupCode).toMatchObject({
      state: 'expired',
      attemptsLeft: 5,
    });

    // The pickup slipped to Monday the 19th: the new code lives to Tuesday night IST.
    h.clock.set(new Date('2026-10-19T04:00:00.000Z'));
    const fresh = await reissue(shipment.id);
    expect(fresh.data!.pickupCode.expiresAt).toBe('2026-10-20T18:30:00.000Z');
    expect((await enter(shipment.id, h.logistics.driverCode(ref))).response.status).toBe(200);
  });
});

describe('replays and who may enter it', () => {
  it('answers the same code again as the shipment stands, once collected', async () => {
    const { shipment, ref } = await booked(1);
    const code = h.logistics.driverCode(ref);
    const first = await enter(shipment.id, code);
    const again = await enter(shipment.id, code);
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    expect(again.data).toEqual(first.data);
    expect(await f.events('logistics.shipment.picked_up.v1')).toHaveLength(1);
    expect(
      (await audits(shipment.id)).filter((a) => a.action === 'logistics.shipment.picked_up'),
    ).toHaveLength(1);
    // Another code after the pickup is refused, and nothing is counted.
    expect((await enter(shipment.id, wrong(code))).error?.error.code).toBe(
      'PICKUP_ALREADY_CONFIRMED',
    );
    expect((await reissue(shipment.id)).error?.error.code).toBe('PICKUP_ALREADY_CONFIRMED');
  });

  it("lets Ops enter a code a seller reads out, never another seller's staff", async () => {
    const { shipment, ref } = await booked(1);
    const code = h.logistics.driverCode(ref);
    // Not this org's shipment, the wrong org, or no permission.
    const theirs = await booked(2, { sellerOrgId: ORG_A });
    expect(
      (await enter(theirs.shipment.id, h.logistics.driverCode(theirs.ref))).response.status,
    ).toBe(404);
    expect((await reissue(theirs.shipment.id)).response.status).toBe(404);
    expect((await enter(shipment.id, code, h.client('org-owner'), SELLER)).response.status).toBe(
      403,
    );
    expect((await enter(shipment.id, code, h.client('seller-books'))).response.status).toBe(403);
    const support = await h.client('staff-support').POST('/admin/logistics/shipments/{id}/pickup', {
      ...path(shipment.id),
      body: { code },
    });
    expect(support.response.status).toBe(403);
    // A code of the wrong shape never reaches the check.
    const shape = await admin().POST('/admin/logistics/shipments/{id}/pickup', {
      ...path(shipment.id),
      body: { code: '12345' },
    });
    expect(shape.response.status).toBe(400);
    expect((await detail(shipment.id)).pickupCode.attemptsLeft).toBe(5);

    const ops = await admin().POST('/admin/logistics/shipments/{id}/pickup', {
      ...path(shipment.id),
      body: { code },
    });
    expect(ops.response.status, JSON.stringify(ops.error)).toBe(200);
    expect(ops.data).toMatchObject({ status: 'picked_up', pickupCode: { state: 'confirmed' } });
    const [row] = (await audits(shipment.id)).filter(
      (a) => a.action === 'logistics.shipment.picked_up',
    );
    expect(row?.actorType).toBe('staff');
    const opsNew = await admin().POST('/admin/logistics/shipments/{id}/pickup-code', {
      ...path(theirs.shipment.id),
    });
    expect(opsNew.response.status, JSON.stringify(opsNew.error)).toBe(200);
    expect(opsNew.data!.pickupCode.issuesLeft).toBe(3);
  });
});

describe('the vehicle class follows the weight bands (P7)', () => {
  const quote = async (boxes: number) => {
    const res = await h.client().POST('/v1/logistics/quote', {
      body: {
        deliveryPincode: '560038',
        items: [{ sellerOrgId: SELLER, variantId: tile, quantity: boxes }],
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return res.data!.consignments[0]!;
  };

  it('names the vehicle on the quote and fixes it on the shipment, by the bands Ops set', async () => {
    await f.sellerParty();
    // 25 kg is over a two-wheeler's 20 kg; 21 boxes (525 kg) over a three-wheeler's 500 kg.
    expect(await quote(1)).toMatchObject({
      chargeableWeightGrams: 25_000,
      vehicleClass: 'three_wheeler',
    });
    expect((await quote(21)).vehicleClass).toBe('mini_truck');
    expect((await quote(20)).vehicleClass).toBe('three_wheeler');
    const before = await create(1, { boxes: 1 });
    expect(before.vehicleClass).toBe('three_wheeler');

    const bands = await admin().GET('/admin/logistics/vehicle-bands', {});
    expect(bands.data).toEqual({
      twoWheelerMaxGrams: 20_000,
      threeWheelerMaxGrams: 500_000,
      isDefault: true,
      defaults: { twoWheelerMaxGrams: 20_000, threeWheelerMaxGrams: 500_000 },
      updatedAt: null,
    });
    const bad = await admin().PUT('/admin/logistics/vehicle-bands', {
      body: { twoWheelerMaxGrams: 30_000, threeWheelerMaxGrams: 30_000 },
    });
    expect(bad.error?.error.code).toBe('VEHICLE_BANDS_INVALID');
    const forbidden = await h.client('staff-support').PUT('/admin/logistics/vehicle-bands', {
      body: { twoWheelerMaxGrams: 30_000, threeWheelerMaxGrams: 600_000 },
    });
    expect(forbidden.response.status).toBe(403);
    const set = await admin().PUT('/admin/logistics/vehicle-bands', {
      body: { twoWheelerMaxGrams: 30_000, threeWheelerMaxGrams: 600_000 },
    });
    expect(set.response.status, JSON.stringify(set.error)).toBe(200);
    expect(set.data).toMatchObject({ isDefault: false, twoWheelerMaxGrams: 30_000 });
    // The bands are values on the settings register now (configuration.md S3), audited there.
    const activated = async () =>
      (
        await h.service.db
          .select()
          .from(auditLog)
          .where(eq(auditLog.action, 'settings.value.activated'))
          .orderBy(asc(auditLog.createdAt))
      ).map((a) => {
        const after = a.after as { key: string; value: unknown };
        return [after.key, after.value];
      });
    expect(await activated()).toEqual([
      ['logistics.vehicles.two_wheeler_max_grams', 30_000],
      ['logistics.vehicles.three_wheeler_max_grams', 600_000],
    ]);

    expect((await quote(1)).vehicleClass).toBe('two_wheeler');
    expect((await quote(21)).vehicleClass).toBe('three_wheeler');
    // A shipment keeps the vehicle it was quoted with (L1).
    expect((await detail(before.id)).vehicleClass).toBe('three_wheeler');
    expect((await create(2, { boxes: 1 })).vehicleClass).toBe('two_wheeler');

    // Raising both past the three-wheeler's old band: one transaction, checked together.
    const raised = await admin().PUT('/admin/logistics/vehicle-bands', {
      body: { twoWheelerMaxGrams: 700_000, threeWheelerMaxGrams: 900_000 },
    });
    expect(raised.response.status, JSON.stringify(raised.error)).toBe(200);
    expect((await activated()).slice(2)).toEqual([
      ['logistics.vehicles.two_wheeler_max_grams', 700_000],
      ['logistics.vehicles.three_wheeler_max_grams', 900_000],
    ]);
    // The console's own edit is checked against the other band (configuration.md §2 groups).
    await expect(
      h.deps.settings.create(
        'logistics.vehicles.two_wheeler_max_grams',
        { value: 900_000 },
        { id: 'usr_logistics_ops', permissions: ['logistics:manage'] },
      ),
    ).rejects.toMatchObject({ code: 'SETTING_INVALID' });
  });

  it('holds P1 in the database too', async () => {
    // A shipment that needs its code cannot be moved past `booked` behind the module's back.
    const { shipment } = await booked(1);
    await expect(
      h.service.db.execute(
        sql`update logistics_shipments set status = 'picked_up' where id = ${shipment.id}`,
      ),
    ).rejects.toThrow();
    await expect(
      h.service.db.execute(
        sql`update logistics_shipments set pickup_code_attempts = 5 where id = ${shipment.id}`,
      ),
    ).rejects.toThrow();
  });
});
