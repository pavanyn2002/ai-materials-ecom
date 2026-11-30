// Shared set-up for the marketplace tests (docs/design/marketplace-orders.md): R1-11's catalogue
// and anchor seller, a second seller, each with a Bengaluru location (a pickup contact) and a
// located offer with stock, freight's GST rate and a parcel default for the mock carrier; then a
// customer's checkout of both, paid in one intent, accepted, and carried by the mock carrier.
import { randomUUID } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { and, asc, eq, isNull, like } from 'drizzle-orm';
import { expect } from 'vitest';
import { coreModules } from '../src/app';
import { logisticsShipments, materialsOrders, outboxEvents } from './schema';
import { pickupState } from '../src/modules/logistics';
import { FREIGHT_SAC } from '../src/modules/pricing';
import { commerceFixtures, SELLER, SITE } from './commerce-fixtures';
import type { Harness } from './harness';

/** Ops entering a pickup code a seller reads out (pickup-otp.md Q2). */
const OPS = { type: 'staff' as const, id: 'usr_01M4T0000000000000000STAFF' };

/** A second seller in Bengaluru (Network verified, payout account active). */
export const SELLER_TWO = 'org_01M4T00000000000000000SEC2';
export const CONTACT = { name: 'Asha Rao', phone: '9123456780' };

export function marketplaceFixtures(harness: () => Harness) {
  const h = harness;
  const f = commerceFixtures(h);
  const commerce = () => coreModules(h().deps).commerce;
  const logistics = () => coreModules(h().deps).logistics;
  /** Logistics' events already handed to Commerce, by envelope id. */
  const relayed = new Set<string>();

  async function location(sellerOrgId: string, code: string, pincode: string) {
    const res = await f.admin().POST('/admin/commerce/locations', {
      body: {
        sellerOrgId,
        code,
        name: `${code} warehouse`,
        line1: '1 Industrial Area',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode,
        pickupContact: { name: 'Dispatch desk', phone: '9876543210' },
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!.id;
  }

  async function offer(
    sellerOrgId: string,
    variantId: string,
    locationId: string,
    terms: Record<string, unknown>,
  ) {
    const res = await f.admin().PUT('/admin/commerce/offers', {
      body: { sellerOrgId, variantId, locationId, unit: 'BOX', ...terms } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return res.data!.offer.id;
  }

  /**
   * The market: the anchor seller's tiles at BLR-1 (₹1,000 a box, 60 in stock) and the second
   * seller's adhesive at BLR-2 (₹400 a bag, 20 in stock), both delivered by the platform.
   */
  async function market() {
    const set = await f.setUp();
    await f.admin().POST('/admin/pricing/tax-rates', {
      body: {
        code: FREIGHT_SAC.default,
        rateBps: 1800,
        effectiveFrom: h().clock.now().toISOString(),
      },
    });
    // Every material ships as a 20 kg sack, 40 × 30 × 15 cm, by default (logistics.md Q8).
    const parcel = await f.admin().PUT('/admin/logistics/parcel-defaults/{categoryId}', {
      params: { path: { categoryId: set.root } },
      body: { weightGrams: 20_000, lengthMm: 400, widthMm: 300, heightMm: 150 },
    });
    expect(parcel.response.status, JSON.stringify(parcel.error)).toBe(200);
    await f.sellerParty(
      SELLER_TWO,
      { legalName: 'Second Seller LLP', gstin: '29AABCS1234Q1Z5' },
      { approve: true },
    );
    const blr1 = await location(SELLER, 'BLR-1', '560058');
    const blr2 = await location(SELLER_TWO, 'BLR-2', '560068');
    const tileOffer = await offer(SELLER, set.tiles, blr1, { pricePaise: '100000', stock: 60 });
    const adhesiveOffer = await offer(SELLER_TWO, set.adhesive, blr2, {
      pricePaise: '40000',
      unit: 'BAG',
      stock: 20,
    });
    return { ...set, blr1, blr2, tileOffer, adhesiveOffer };
  }

  const customer = () => f.customer();

  async function addToCart(variantId: string, quantity: number, offerId?: string) {
    const res = await customer().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, ...(offerId ? { offerId } : { city: 'Bengaluru' }) },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return res.data!;
  }

  async function checkOut(extra: Record<string, unknown> = {}) {
    const res = await customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT, floor: '3rd floor, no lift', ...extra },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!;
  }

  const order = async (id: string) =>
    (await h().service.db.select().from(materialsOrders).where(eq(materialsOrders.id, id)))[0]!;

  /** Payments' event about a seller order's hold, as the consumer applies it. */
  const paymentEvent = (type: string, data: Record<string, unknown>) =>
    commerce().handleEvent({ type, data: { purpose: 'order', ...data } } as unknown as KnownEvent);

  /** The one capture: every share's hold is held (Payments emits one event per hold). */
  async function pay(checkout: { orders: { id: string }[] }) {
    for (const { id } of checkout.orders) {
      const row = await order(id);
      await paymentEvent('payments.hold.held.v1', { holdId: row.holdId, purposeRef: id });
    }
  }

  /** The two-seller checkout: 10 boxes of tiles and 5 bags of adhesive, paid. */
  async function paidCheckout() {
    const set = await market();
    await addToCart(set.tiles, 10, set.tileOffer);
    await addToCart(set.adhesive, 5, set.adhesiveOffer);
    const placed = await checkOut();
    await pay(placed.checkout);
    const ids = placed.checkout.orders.map((o) => o.id);
    const bySeller = Object.fromEntries(
      await Promise.all(ids.map(async (id) => [(await order(id)).sellerOrgId, id] as const)),
    );
    return { ...set, placed, tileOrder: bySeller[SELLER]!, adhesiveOrder: bySeller[SELLER_TWO]! };
  }

  /** The seller (or, for the second seller, Ops for it) accepts: the pickup is booked. */
  async function accept(id: string) {
    const row = await order(id);
    const res =
      row.sellerOrgId === SELLER
        ? await f.seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
            params: { path: { orgId: SELLER, id } },
            body: {},
          })
        : await f.admin().POST('/admin/seller-orders/{id}/accept', {
            params: { path: { id } },
            body: {},
          });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return order(id);
  }

  /** Logistics' events since the last relay, handed to Commerce as the consumer would. */
  async function relay() {
    const rows = await h()
      .service.db.select()
      .from(outboxEvents)
      .where(like(outboxEvents.type, 'logistics.shipment.%'))
      .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id));
    for (const row of rows) {
      if (relayed.has(row.id)) continue;
      relayed.add(row.id);
      await commerce().handleEvent(row.envelope as KnownEvent);
    }
  }

  /**
   * The driver's code entered for every pickup waiting for one (pickup-otp.md P1), as the
   * seller's staff do at the door; a code past its day is renewed first.
   */
  async function handOver() {
    const waiting = await h()
      .service.db.select()
      .from(logisticsShipments)
      .where(
        and(
          eq(logisticsShipments.status, 'booked'),
          eq(logisticsShipments.pickupCodeRequired, true),
          isNull(logisticsShipments.pickupConfirmedAt),
        ),
      );
    const { pickups } = logistics();
    for (const shipment of waiting) {
      if (pickupState(shipment, h().clock.now()) !== 'active') {
        await pickups.reissue(shipment.id, OPS);
      }
      await pickups.confirm(shipment.id, h().logistics.driverCode(shipment.providerRef!), OPS);
    }
  }

  /**
   * The mock carrier's day, by its poll at `at` (logistics.md §6), and its events relayed; the
   * pickups waiting for their code are handed over first.
   */
  async function carry(at: string) {
    await handOver();
    h().clock.set(new Date(at));
    await logistics().sweep();
    await relay();
  }

  const events = (type: string) => f.events(type);

  return {
    ...f,
    f,
    commerce,
    logistics,
    market,
    location,
    offer,
    addToCart,
    checkOut,
    order,
    paymentEvent,
    pay,
    paidCheckout,
    accept,
    relay,
    handOver,
    carry,
    events,
    reset: () => relayed.clear(),
  };
}
