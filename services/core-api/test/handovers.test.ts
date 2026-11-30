// Vehicle suitability, store pickup and proof of handover (docs/design/handover.md; plan
// TD-19): a load checked against the vehicle and the site at checkout and refused when the
// business says so; the supplier's own vehicle checked before it leaves, a changed load checked
// again; a pickup booked with who collects, handed over only to them (an identity document's last
// four, never the whole number), a failed pickup and a disputed handover owned by Ops; every
// handover kept with who, when, where and its proof, a photo or signature proving one only.
// Other sellers and buyers are refused throughout.
import { randomUUID } from 'node:crypto';
import { istDate, newId } from '@platform/kernel';
import { and, eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceHandovers,
  commerceOrderExceptions,
  commerceSiteFacts,
  configValues,
  outboxEvents,
} from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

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
  // A site's facts go with no order: the harness's reset leaves them.
  await h.service.db.delete(commerceSiteFacts);
});

type Client = ReturnType<Harness['client']>;
type Res<T = Record<string, unknown>> = { response: Response; error?: unknown; data?: T };
const buyer = () => m.customer();
const outsider = () => h.client('outsider');
const seller = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const details = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details;

/** Any route by its template, path parameters and body. */
const call = <T = Record<string, unknown>>(
  who: Client,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  query?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(query ? { query } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

const sold = (id: string, orgId: string = SELLER) => ({ orgId, id });
const step = (path: string, id: string, body?: unknown, who: Client = seller()) =>
  call(who, 'POST', `/v1/orgs/{orgId}/seller-orders/{id}/${path}`, sold(id), body);
const mine = (checkoutId: string, orderId: string) => ({ id: checkoutId, orderId });

/** A value of the register from a minute ago, as an activation leaves it; `scope` as given. */
async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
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

/** The household's own site: who unloads, the floor, the largest vehicle that reaches it. */
async function siteFacts(largestVehicle: string, floor = 0, lift = 'goods') {
  const res = await buyer().PUT('/v1/addresses/{addressId}/site-facts', {
    params: { path: { addressId: SITE } },
    body: { unloadingBy: 'buyer', floor, lift, largestVehicle, version: 0 } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

/** The seller's own delivery of `quantity` 20 kg sacks of tiles to the household, accepted. */
async function ownDelivery(quantity: number, market?: Awaited<ReturnType<typeof m.market>>) {
  const set = market ?? (await m.market());
  await m.addToCart(set.tiles, quantity);
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  expect((await m.order(id)).deliveryMode).toBe('seller');
  const accepted = await step('accept', id, { promisedDate: '2026-10-20' });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { ...set, checkout, id };
}

const handoversOf = async (checkoutId: string, orderId: string, who: Client = buyer()) =>
  call<{ handovers: Record<string, unknown>[] }>(
    who,
    'GET',
    '/v1/checkouts/{id}/orders/{orderId}/handovers',
    mine(checkoutId, orderId),
  );
const openKinds = async (orderId: string) =>
  (
    await db()
      .select()
      .from(commerceOrderExceptions)
      .where(eq(commerceOrderExceptions.orderId, orderId))
  )
    .filter((e) => e.status === 'open')
    .map((e) => e.kind)
    .sort();

describe('a load checked against the vehicle and the site at checkout (V5, V7)', () => {
  it('shows each consignment’s check, and refuses a misfit when the policy says so', async () => {
    const set = await m.market();
    // 30 sacks: 600 kg, more than a three-wheeler takes.
    await m.addToCart(set.tiles, 30, set.tileOffer);
    const cart = async () =>
      (await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } })).data!;
    const before = (await cart()).consignments[0]!;
    expect(before.freight).toMatchObject({
      vehicleClass: 'mini_truck',
      vehicle: {
        status: 'review',
        needed: 'mini_truck',
        vehicle: 'mini_truck',
        siteLargest: null,
        load: { weightGrams: 600_000, volumeLitres: 540, longestMm: 400 },
        reasons: ['site_not_stated'],
      },
    });
    // The site takes nothing larger than a three-wheeler.
    await siteFacts('three_wheeler');
    expect((await cart()).consignments[0]!.freight!.vehicle).toMatchObject({
      status: 'unsuitable',
      siteLargest: 'three_wheeler',
      reasons: ['site_too_small', 'vehicle_too_large_for_site'],
    });
    // Warned only, by default: the checkout goes ahead and the order keeps its check.
    const placed = await m.checkOut();
    const order = placed.checkout.orders[0]!;
    const fulfilment = await buyer().GET('/v1/checkouts/{id}/orders/{orderId}/fulfilment', {
      params: { path: mine(placed.checkout.id, order.id) },
    });
    expect(fulfilment.data!.freight.vehicle).toMatchObject({ status: 'unsuitable' });

    // A policy that refuses: the same cart cannot be checked out.
    await setting('commerce.vehicles.checkout_policy', 'refuse');
    await m.addToCart(set.tiles, 30, set.tileOffer);
    const refused = await buyer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT },
    });
    expect(code(refused)).toBe('VEHICLE_UNSUITABLE');
    expect(details(refused)).toMatchObject({
      consignments: [
        { sellerOrgId: SELLER, reasons: ['site_too_small', 'vehicle_too_large_for_site'] },
      ],
    });
    // Off: nothing is checked or shown.
    await setting('commerce.vehicles.checkout_policy', 'off');
    expect((await cart()).consignments[0]!.freight!.vehicle).toBeNull();
  });

  it('picks a larger vehicle by the load’s size, not its weight alone', async () => {
    const set = await m.market();
    // A long piece: the sacks' category ships 3 m lengths of 2 kg now.
    const parcel = await m.admin().PUT('/admin/logistics/parcel-defaults/{categoryId}', {
      params: { path: { categoryId: set.root } },
      body: { weightGrams: 2_000, lengthMm: 3_000, widthMm: 100, heightMm: 100 },
    });
    expect(parcel.response.status, JSON.stringify(parcel.error)).toBe(200);
    await m.addToCart(set.tiles, 2, set.tileOffer);
    const cart = (await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } })).data!;
    // 4 kg is a two-wheeler's by weight; 3 m needs the truck.
    expect(cart.consignments[0]!.freight).toMatchObject({
      vehicleClass: 'truck',
      vehicle: { needed: 'truck', vehicle: 'truck' },
    });
    await setting('logistics.vehicles.size_check', false);
    const byWeight = (await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } }))
      .data!;
    expect(byWeight.consignments[0]!.freight!.vehicleClass).toBe('two_wheeler');
  });

  it('sends a vehicle that carries a load over a tonne, past the weight bands’ mini truck', async () => {
    const set = await m.market();
    // 60 sacks: 1,200 kg in about 1,100 litres. The bands stop at the mini truck (1,000 kg).
    await m.addToCart(set.tiles, 60, set.tileOffer);
    await siteFacts('truck');
    const cart = (await buyer().GET('/v1/cart', { params: { query: { addressId: SITE } } })).data!;
    expect(cart.consignments[0]!.freight).toMatchObject({
      vehicleClass: 'pickup_truck',
      vehicle: { status: 'fits', needed: 'pickup_truck', vehicle: 'pickup_truck', reasons: [] },
    });
  });
});

describe('the supplier’s own vehicle before it leaves (V8)', () => {
  it('records the check, and under a strict policy refuses a misfit and asks for a review', async () => {
    const { id, checkout } = await ownDelivery(10);
    const preview = await step('vehicle-check', id, { vehicleClass: 'two_wheeler' });
    expect(preview.response.status, JSON.stringify(preview.error)).toBe(200);
    expect(preview.data!['check']).toMatchObject({
      status: 'unsuitable',
      needed: 'three_wheeler',
      reasons: ['site_not_stated', 'vehicle_too_small'],
    });
    // A changed load is checked again: one sack goes by two-wheeler.
    const part = await step('vehicle-check', id, {
      lines: [{ lineNo: 1, quantity: 1 }],
      vehicleClass: 'two_wheeler',
    });
    expect(part.data!['check']).toMatchObject({
      needed: 'two_wheeler',
      reasons: ['site_not_stated'],
    });
    const path = '/v1/orgs/{orgId}/seller-orders/{id}/vehicle-check';
    expect((await call(sellerTwo(), 'POST', path, sold(id, SELLER_TWO), {})).response.status).toBe(
      404,
    );
    expect((await call(sellerTwo(), 'POST', path, sold(id), {})).response.status).toBe(403);

    await setting('commerce.vehicles.dispatch_policy', 'refuse', `party:${SELLER}`);
    const small = await step('dispatch', id, { vehicleClass: 'two_wheeler' });
    expect(code(small)).toBe('VEHICLE_UNSUITABLE');
    expect(details(small)).toMatchObject({ needed: 'three_wheeler', vehicle: 'two_wheeler' });
    const unseen = await step('dispatch', id, { vehicleClass: 'three_wheeler' });
    expect(code(unseen)).toBe('VEHICLE_REVIEW_REQUIRED');
    expect((await m.order(id)).status).toBe('confirmed');
    const sent = await step('dispatch', id, {
      vehicleClass: 'three_wheeler',
      vehicleConfirmed: true,
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
    expect((await m.order(id)).status).toBe('dispatched');
    const checked = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.seller_order.vehicle_checked'));
    expect(checked.map((a) => a.after)).toEqual([
      expect.objectContaining({
        status: 'review',
        vehicle: 'three_wheeler',
        confirmed: true,
        policy: 'refuse',
        part: false,
      }),
    ]);
    expect(checkout.id).toBeTruthy();
  });

  it('checks each part with what it carries', async () => {
    const { id } = await ownDelivery(10);
    await setting('commerce.vehicles.dispatch_policy', 'refuse', `party:${SELLER}`);
    const part = (quantity: number) => {
      const who = seller();
      return (who.POST as unknown as (p: string, o: unknown) => Promise<Res>).call(
        who,
        '/v1/orgs/{orgId}/seller-orders/{id}/parts',
        {
          params: { path: sold(id), header: { 'idempotency-key': randomUUID() } },
          body: {
            lines: [{ lineNo: 1, quantity }],
            vehicleClass: 'two_wheeler',
            vehicleConfirmed: true,
          },
        },
      );
    };
    // Five sacks are 100 kg: not a two-wheeler's; one sack is.
    expect(code(await part(5))).toBe('VEHICLE_UNSUITABLE');
    const one = await part(1);
    expect(one.response.status, JSON.stringify(one.error)).toBe(200);
    expect((await m.order(id)).status).toBe('dispatched');
  });

  it('asks which vehicle goes under a strict policy, even when the load fits the site', async () => {
    // One sack to a site a three-wheeler reaches: it fits, whatever goes. The market sets up the
    // household's address, so its facts come after it and before the checkout freezes them.
    const set = await m.market();
    await siteFacts('three_wheeler');
    const { id } = await ownDelivery(1, set);
    await setting('commerce.vehicles.dispatch_policy', 'refuse', `party:${SELLER}`);
    const unnamed = await step('dispatch', id, {});
    expect(code(unnamed)).toBe('VEHICLE_INVALID');
    expect((await m.order(id)).status).toBe('confirmed');
    const sent = await step('dispatch', id, { vehicleClass: 'two_wheeler' });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);
  });

  it('records a part’s check with the part: none for a part refused, none again on a replay', async () => {
    const { id } = await ownDelivery(10);
    await setting('commerce.receiving.max_parts', 1);
    const part = (quantity: number, key: string) => {
      const who = seller();
      return (who.POST as unknown as (p: string, o: unknown) => Promise<Res>).call(
        who,
        '/v1/orgs/{orgId}/seller-orders/{id}/parts',
        {
          params: { path: sold(id), header: { 'idempotency-key': key } },
          body: {
            lines: [{ lineNo: 1, quantity }],
            vehicleClass: 'two_wheeler',
            vehicleConfirmed: true,
          },
        },
      );
    };
    const checks = async () =>
      (
        await db()
          .select()
          .from(auditLog)
          .where(eq(auditLog.action, 'commerce.seller_order.vehicle_checked'))
      ).length;
    // Warned only: five sacks go on a two-wheeler, and the check is recorded with the part.
    const key = randomUUID();
    const first = await part(5, key);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(await checks()).toBe(1);
    // The same request again is the part already sent, even once the policy refuses misfits.
    await setting('commerce.vehicles.dispatch_policy', 'refuse', `party:${SELLER}`);
    const replay = await part(5, key);
    expect(replay.response.status, JSON.stringify(replay.error)).toBe(200);
    // A second part passes its check and is refused after it (one part allowed): no record.
    expect(code(await part(1, randomUUID()))).toBe('PARTS_LIMIT');
    expect(await checks()).toBe(1);
  });

  it('checks a part of at most what each line has', async () => {
    const { id } = await ownDelivery(2);
    const huge = await step('vehicle-check', id, { lines: [{ lineNo: 1, quantity: 10 ** 12 }] });
    expect(huge.response.status).toBe(422);
    expect(code(huge)).toBe('PART_INVALID');
    const more = await step('vehicle-check', id, { lines: [{ lineNo: 1, quantity: 3 }] });
    expect(code(more)).toBe('PART_INVALID');
  });

  it('counts the vehicle checks apart from the hour’s handover changes', async () => {
    const { id } = await ownDelivery(1);
    await setting('commerce.handover.writes_per_hour', 10);
    // Earlier tests in this file checked vehicles within the hour too: they count.
    const statuses: number[] = [];
    for (let n = 0; n < 12; n += 1) {
      statuses.push((await step('vehicle-check', id, {})).response.status);
    }
    expect(statuses.at(-1)).toBe(429);
    // The seller's changes have their own hour: this one is refused as no pickup, not limited.
    const report = await step('pickup-failed', id, {
      outcome: 'collector_absent',
      note: 'Nobody came.',
    });
    expect(code(report)).toBe('NOT_A_PICKUP');
  });
});

describe('proof of handover (H1–H6)', () => {
  it('keeps who, when, where and the proof, shown to the buyer, the seller and Ops only', async () => {
    const { id, checkout, ...set } = await ownDelivery(4);
    expect((await step('dispatch', id, {})).response.status).toBe(200);
    const [photo, signature] = [await m.proof(), await m.proof()];
    const delivered = await step('deliver', id, {
      proofPhotoIds: [photo],
      receivedBy: 'Ravi, site store',
      signatureMediaId: signature,
      receiverRole: 'site_staff',
      where: { lat: 12.97159876, lng: 77.59456789 },
    });
    expect(delivered.response.status, JSON.stringify(delivered.error)).toBe(200);
    const seen = await handoversOf(checkout.id, id);
    expect(seen.response.status, JSON.stringify(seen.error)).toBe(200);
    expect(seen.data!.handovers).toEqual([
      expect.objectContaining({
        orderId: id,
        dispatchId: null,
        kind: 'delivery',
        method: 'signature',
        handedByType: 'seller',
        receivedBy: 'Ravi, site store',
        receiverRole: 'site_staff',
        place: 'site',
        placeRef: SITE,
        where: { lat: 12.971599, lng: 77.594568 },
        photoIds: [photo],
        signatureMediaId: signature,
        codeVerified: false,
        dispute: null,
      }),
    ]);
    const bySeller = await call<{ handovers: unknown[] }>(
      seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/handovers',
      sold(id),
    );
    expect(bySeller.data!.handovers).toHaveLength(1);
    const byOps = await call<{ handovers: unknown[] }>(
      m.admin(),
      'GET',
      '/admin/seller-orders/{id}/handovers',
      { id },
    );
    expect(byOps.data!.handovers).toHaveLength(1);
    expect((await handoversOf(checkout.id, id, outsider())).response.status).toBe(404);
    expect(
      (
        await call(sellerTwo(), 'GET', '/v1/orgs/{orgId}/seller-orders/{id}/handovers', {
          orgId: SELLER,
          id,
        })
      ).response.status,
    ).toBe(403);
    // Kept as written.
    await expect(
      db()
        .update(commerceHandovers)
        .set({ method: 'photo' })
        .where(eq(commerceHandovers.orderId, id)),
    ).rejects.toThrow();

    // The same signature cannot prove another delivery.
    const other = await ownDelivery(1, set);
    expect((await step('dispatch', other.id, {})).response.status).toBe(200);
    const reused = await step('deliver', other.id, {
      proofPhotoIds: [await m.proof()],
      receivedBy: 'Ravi',
      signatureMediaId: signature,
    });
    expect(code(reused)).toBe('PROOF_PHOTOS_INVALID');
    expect((await m.order(other.id)).status).toBe('dispatched');
    // A signature is its own image, never one of the delivery's photos.
    const both = await m.proof();
    const same = await step('deliver', other.id, {
      proofPhotoIds: [both],
      receivedBy: 'Ravi',
      signatureMediaId: both,
    });
    expect(code(same)).toBe('SIGNATURE_INVALID');
    expect((await m.order(other.id)).status).toBe('dispatched');
    // Nor a signature the seller did not upload.
    const theirs = await step('deliver', other.id, {
      proofPhotoIds: [await m.proof()],
      receivedBy: 'Ravi',
      signatureMediaId: await m.sitePhoto(),
    });
    expect(code(theirs)).toBe('SIGNATURE_INVALID');
  });

  it('asks for the receiver’s signature when the setting says so', async () => {
    const { id } = await ownDelivery(2);
    await setting('commerce.handover.signature_required', true);
    expect((await step('dispatch', id, {})).response.status).toBe(200);
    const unsigned = await step('deliver', id, {
      proofPhotoIds: [await m.proof()],
      receivedBy: 'Ravi',
    });
    expect(code(unsigned)).toBe('SIGNATURE_REQUIRED');
  });

  it('is disputed by the buyer within the window, once, and Ops own it', async () => {
    const { id, checkout } = await ownDelivery(2);
    expect((await step('dispatch', id, {})).response.status).toBe(200);
    expect(
      (await step('deliver', id, { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi' })).response
        .status,
    ).toBe(200);
    const [handover] = (await handoversOf(checkout.id, id)).data!.handovers;
    const dispute = (who: Client = buyer(), reason = 'Nobody named Ravi works at our site.') =>
      call<{ handovers: { dispute: unknown }[] }>(
        who,
        'POST',
        '/v1/checkouts/{id}/orders/{orderId}/handovers/{handoverId}/dispute',
        { ...mine(checkout.id, id), handoverId: handover!['id'] as string },
        { reason },
      );
    expect((await dispute(outsider())).response.status).toBe(404);
    const first = await dispute();
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data!.handovers[0]!.dispute).toMatchObject({
      reason: 'Nobody named Ravi works at our site.',
    });
    expect(await openKinds(id)).toContain('handover_disputed');
    // Once: the same dispute again changes nothing.
    expect((await dispute()).response.status).toBe(200);
    expect(
      (
        await db()
          .select()
          .from(commerceOrderExceptions)
          .where(eq(commerceOrderExceptions.orderId, id))
      ).filter((e) => e.kind === 'handover_disputed'),
    ).toHaveLength(1);
    // FG-10 H6: the supplier is told once, without the buyer's words.
    const told = await told_('commerce.seller_order.handover_disputed.v1');
    expect(told).toEqual([expect.objectContaining({ orderId: id, handoverId: handover!['id'] })]);
    expect(JSON.stringify(told)).not.toContain('Ravi');
  });

  it('refuses a dispute after the window', async () => {
    const { id, checkout } = await ownDelivery(2);
    expect((await step('dispatch', id, {})).response.status).toBe(200);
    expect(
      (await step('deliver', id, { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi' })).response
        .status,
    ).toBe(200);
    const [handover] = (await handoversOf(checkout.id, id)).data!.handovers;
    h.clock.advance(73 * 3_600_000);
    const late = await call(
      buyer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/handovers/{handoverId}/dispute',
      { ...mine(checkout.id, id), handoverId: handover!['id'] as string },
      { reason: 'This was not delivered to us at all.' },
    );
    expect(code(late)).toBe('DISPUTE_WINDOW_CLOSED');
  });
});

describe('store pickup: a slot, who collects, and the counter (P1–P6)', () => {
  /** The household collecting 10 sacks at BLR-1, paid and accepted. */
  async function pickupOrder() {
    const set = await m.market();
    await m.addToCart(set.tiles, 10, set.tileOffer);
    const placed = await m.checkOut({ pickupLocationIds: [set.blr1] });
    await m.pay(placed.checkout);
    const id = placed.checkout.orders[0]!.id;
    await m.accept(id);
    return { set, checkout: placed.checkout, id };
  }
  const codeOf = async (orderId: string) =>
    (await m.events('commerce.seller_order.ready_for_pickup.v1'))
      .filter((e) => e['orderId'] === orderId)
      .at(-1)!['code'] as string;
  const tomorrow = () => istDate(new Date(h.clock.now().getTime() + 86_400_000));
  const book = (checkoutId: string, id: string, body: Record<string, unknown>, who = buyer()) =>
    call<{ booking: Record<string, unknown> | null }>(
      who,
      'PUT',
      '/v1/checkouts/{id}/orders/{orderId}/pickup-booking',
      mine(checkoutId, id),
      { slotDate: tomorrow(), slotFrom: '10:00', slotTo: '12:00', ...body },
    );
  const RAVI = {
    collector: 'other',
    collectorName: 'Ravi Kumar',
    collectorPhone: '9123400000',
    idKind: 'driving_licence',
    idLast4: 'UU42',
  };

  it('hands over only to the collector the buyer named, by their document', async () => {
    const { checkout, id } = await pickupOrder();
    // Never the whole number.
    const whole = await book(checkout.id, id, { ...RAVI, idLast4: 'KA0120230001234' });
    expect(whole.response.status).toBe(400);
    const booked = await book(checkout.id, id, { ...RAVI, vehicleClass: 'two_wheeler' });
    expect(booked.response.status, JSON.stringify(booked.error)).toBe(200);
    expect(booked.data!.booking).toMatchObject({
      collector: 'other',
      collectorName: 'Ravi Kumar',
      collectorId: { kind: 'driving_licence', last4: 'UU42' },
      changesLeft: 3,
      version: 1,
      // 200 kg on a two-wheeler: the buyer is told.
      vehicle: { status: 'unsuitable', needed: 'three_wheeler', reasons: ['vehicle_too_small'] },
    });
    expect((await book(checkout.id, id, RAVI, outsider())).response.status).toBe(404);
    // The seller reads the booking, another seller cannot.
    const atCounter = await call<{ booking: Record<string, unknown> }>(
      seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/pickup-booking',
      sold(id),
    );
    expect(atCounter.data!.booking).toMatchObject({ collectorName: 'Ravi Kumar' });
    // A stale version is refused.
    expect(code(await book(checkout.id, id, { ...RAVI, version: 7 }))).toBe('BOOKING_CHANGED');

    expect((await step('ready-for-pickup', id)).response.status).toBe(200);
    const pickupCode = await codeOf(id);
    const wrongDoc = await step('picked-up', id, {
      code: pickupCode,
      collector: { name: 'Someone', idKind: 'driving_licence', idLast4: 'K999' },
    });
    expect(code(wrongDoc)).toBe('COLLECTOR_NOT_AUTHORIZED');
    expect(details(wrongDoc)).toMatchObject({ attemptsLeft: 4 });
    expect((await m.order(id)).status).toBe('dispatched');
    const taken = await step('picked-up', id, {
      code: pickupCode,
      collector: { name: 'Ravi Kumar', idKind: 'driving_licence', idLast4: 'uu42' },
    });
    expect(taken.response.status, JSON.stringify(taken.error)).toBe(200);
    expect((await m.order(id)).status).toBe('delivered');
    const [handover] = (await handoversOf(checkout.id, id)).data!.handovers;
    expect(handover).toMatchObject({
      kind: 'pickup',
      method: 'code',
      place: 'counter',
      receivedBy: 'Ravi Kumar',
      receiverRole: 'collector',
      collectorId: { kind: 'driving_licence', last4: 'UU42' },
      codeVerified: true,
    });
    // Nothing of the collector in the audit log.
    const audits = await db()
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'commerce.seller_order.%'));
    expect(JSON.stringify(audits)).not.toContain('Ravi');
    expect(JSON.stringify(audits)).not.toContain('UU42');
    expect(JSON.stringify(audits)).not.toContain('9123400000');
  });

  it('changes a booking a limited number of times, and may be cancelled', async () => {
    const { checkout, id } = await pickupOrder();
    await setting('commerce.pickup.rebookings', 1);
    expect((await book(checkout.id, id, { collector: 'self' })).response.status).toBe(200);
    // The same booking sent twice uses up no change.
    const again = await book(checkout.id, id, { collector: 'self' });
    expect(again.data!.booking).toMatchObject({ version: 1, changesLeft: 1 });
    const later = { collector: 'self', slotFrom: '14:00', slotTo: '15:00' };
    // A change names the version it read.
    expect(code(await book(checkout.id, id, later))).toBe('BOOKING_CHANGED');
    const moved = await book(checkout.id, id, { ...later, version: 1 });
    expect(moved.data!.booking).toMatchObject({ slotFrom: '14:00', changesLeft: 0, version: 2 });
    expect(code(await book(checkout.id, id, { collector: 'self', version: 2 }))).toBe(
      'BOOKING_CHANGES_USED',
    );
    // Outside the counter's hours.
    await setting('commerce.pickup.rebookings', 5);
    expect(
      code(
        await book(checkout.id, id, {
          collector: 'self',
          slotFrom: '20:00',
          slotTo: '21:00',
          version: 2,
        }),
      ),
    ).toBe('BOOKING_INVALID');
    const cancelled = await call<{ booking: Record<string, unknown> }>(
      buyer(),
      'DELETE',
      '/v1/checkouts/{id}/orders/{orderId}/pickup-booking',
      mine(checkout.id, id),
    );
    expect(cancelled.data!.booking).toMatchObject({ version: 3 });
    expect(cancelled.data!.booking['cancelledAt']).not.toBeNull();
    // Booked again within the changes left, naming the cancelled booking's version.
    expect(code(await book(checkout.id, id, { collector: 'self' }))).toBe('BOOKING_CHANGED');
    const rebooked = await book(checkout.id, id, { collector: 'self', version: 3 });
    expect(rebooked.data!.booking).toMatchObject({ cancelledAt: null, version: 4 });
    // FG-10 H6: the supplier heard of each booking and move (the replay told nothing), the day
    // and window only.
    const booked = await told_('commerce.seller_order.pickup_booked.v1');
    expect(booked.map((b) => [b['slotFrom'], b['changed']])).toEqual([
      [expect.any(String), false],
      ['14:00', true],
      [expect.any(String), true],
    ]);
  });

  it('keeps who collected when the delivery fails once and the counter tries again', async () => {
    const { checkout, id } = await pickupOrder();
    expect((await book(checkout.id, id, RAVI)).response.status).toBe(200);
    expect((await step('ready-for-pickup', id)).response.status).toBe(200);
    const pickupCode = await codeOf(id);
    // The delivery's own transaction fails once, after the code and the document were checked.
    await db().execute(
      sql.raw(`create function td19_delivery_down() returns trigger language plpgsql as $$
        begin
          if NEW.status = 'delivered' then raise exception 'delivery down'; end if;
          return NEW;
        end $$`),
    );
    await db().execute(
      sql.raw(`create trigger td19_delivery_down before update on materials_orders
        for each row execute function td19_delivery_down()`),
    );
    try {
      const failed = await step('picked-up', id, {
        code: pickupCode,
        collector: { name: 'Ravi Kumar', idKind: 'driving_licence', idLast4: 'UU42' },
      });
      expect(failed.response.status).toBeGreaterThanOrEqual(500);
    } finally {
      await db().execute(sql.raw('drop trigger td19_delivery_down on materials_orders'));
      await db().execute(sql.raw('drop function td19_delivery_down()'));
    }
    expect((await m.order(id)).status).toBe('dispatched');
    // The clerk tries again with the code alone: the handover still names Ravi and his document.
    const again = await step('picked-up', id, { code: pickupCode });
    expect(again.response.status, JSON.stringify(again.error)).toBe(200);
    expect((await m.order(id)).status).toBe('delivered');
    const { handovers } = (await handoversOf(checkout.id, id)).data!;
    expect(handovers).toEqual([
      expect.objectContaining({
        kind: 'pickup',
        receivedBy: 'Ravi Kumar',
        receiverRole: 'collector',
        collectorId: { kind: 'driving_licence', last4: 'UU42' },
        codeVerified: true,
      }),
    ]);
  });

  it('refuses an unbooked pickup when the supplier asks for bookings', async () => {
    const { checkout, id } = await pickupOrder();
    await setting('commerce.pickup.booking_required', true, `party:${SELLER}`);
    expect((await step('ready-for-pickup', id)).response.status).toBe(200);
    const pickupCode = await codeOf(id);
    expect(code(await step('picked-up', id, { code: pickupCode }))).toBe('PICKUP_NOT_BOOKED');
    expect((await book(checkout.id, id, { collector: 'self' })).response.status).toBe(200);
    expect((await step('picked-up', id, { code: pickupCode })).response.status).toBe(200);
  });

  it('reports a pickup nobody came for to Ops, once, cleared when collected', async () => {
    const { id } = await pickupOrder();
    expect(
      code(await step('pickup-failed', id, { outcome: 'collector_absent', note: 'Nobody came.' })),
    ).toBe('ORDER_INVALID_STATE');
    expect((await step('ready-for-pickup', id)).response.status).toBe(200);
    const failed = await step('pickup-failed', id, {
      outcome: 'collector_absent',
      note: 'Nobody came in the slot.',
    });
    expect(failed.response.status, JSON.stringify(failed.error)).toBe(200);
    expect(await openKinds(id)).toEqual(['recipient_unavailable']);
    await step('pickup-failed', id, { outcome: 'collector_absent', note: 'Nobody came again.' });
    expect(await openKinds(id)).toEqual(['recipient_unavailable']);
    expect(
      (
        await step(
          'pickup-failed',
          id,
          { outcome: 'code_failed', note: 'Code locked.' },
          sellerTwo(),
        )
      ).response.status,
    ).toBe(403);
    const exceptions = await db()
      .select()
      .from(commerceOrderExceptions)
      .where(
        and(
          eq(commerceOrderExceptions.orderId, id),
          eq(commerceOrderExceptions.kind, 'recipient_unavailable'),
        ),
      );
    expect(exceptions[0]!.note).toBe('Pickup: Nobody came in the slot.');
  });
});

/** The outbox's events of a type, as their data (FG-10). */
async function told_(type: string) {
  return (await db().select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
    (e) => (e.envelope as { data: Record<string, unknown> }).data,
  );
}
