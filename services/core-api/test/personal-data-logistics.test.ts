// Logistics' part in data rights (docs/design/data-rights.md §6): the export holds the person's
// side of their shipments only; erasure erases their name, contact and address lines (the delivery
// address of an order, the pickup address of a return) and who took delivery, keeps the seller's
// side and every other person's shipment, and holds the shipments for tax; a second erasure
// changes nothing.
import { ERASED_TEXT, HOLD_REASONS, statutoryUntil } from '@platform/contracts/data-rights';
import { asc } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  logisticsPersonalData,
  logisticsShipments,
  type ReferenceKind,
  type ShipmentReference,
} from '../src/modules/logistics';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const A = 'usr_01M4T0000000000000000000LA';
const B = 'usr_01M4T0000000000000000000LB';

const SELLER_SIDE = {
  name: 'Kaveri Building Supplies',
  line1: '14 Old Madras Road',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560016',
  contactName: 'Store desk',
  contactPhone: '9800000001',
};
const site = (who: string, phone: string) => ({
  name: `${who} Home`,
  line1: `${who} House, 4 Lavelle Road`,
  line2: 'Ashok Nagar',
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560001',
  contactName: who,
  contactPhone: phone,
});

async function shipment(id: string, kind: ReferenceKind, referenceId: string, person: string) {
  const now = h.clock.now();
  const theirSite = site(person, person === 'Meera' ? '9900000101' : '9900000202');
  const toSite = kind !== 'seller_order_return';
  await h.service.db.insert(logisticsShipments).values({
    id,
    referenceKind: kind,
    referenceId,
    sellerOrgId: 'org_01M4T00000000000000000SELR',
    provider: 'mock',
    providerRef: `ref_${id}`,
    awb: `AWB${id}`,
    status: 'delivered',
    pickupPincode: toSite ? SELLER_SIDE.pincode : theirSite.pincode,
    deliveryPincode: toSite ? theirSite.pincode : SELLER_SIDE.pincode,
    pickupAddress: toSite ? SELLER_SIDE : theirSite,
    deliveryAddress: toSite
      ? { ...theirSite, floor: '3', note: 'Ring twice' }
      : { ...SELLER_SIDE, floor: null, note: null },
    items: [{ variantId: 'var_1', quantity: 2 }],
    parcels: [],
    weightGrams: 20_000,
    chargeableWeightGrams: 20_000,
    declaredValuePaise: 1_180_000n,
    carrierRatePaise: 50_000n,
    marginBps: 1000,
    freightPaise: 55_000n,
    freightGstRateBps: 1800,
    freightGstPaise: 9_900n,
    freightTotalPaise: 64_900n,
    leadDays: 1,
    transitDays: 2,
    readyDate: '2026-10-01',
    pickupDate: '2026-10-02',
    promisedDate: '2026-10-04',
    bookedAt: now,
    deliveredAt: now,
    podMethod: 'otp',
    podOtpVerified: true,
    podReceivedBy: person,
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

const REFS: Record<string, ShipmentReference[]> = {
  [A]: [
    { kind: 'seller_order', id: 'mor_A1' },
    { kind: 'seller_order_return', id: 'ret_A1' },
  ],
  [B]: [{ kind: 'seller_order', id: 'mor_B1' }],
};
const part = () =>
  logisticsPersonalData({
    db: h.service.db,
    clock: h.clock,
    references: async (userId) => REFS[userId] ?? [],
  });
const all = () =>
  h.service.db.select().from(logisticsShipments).orderBy(asc(logisticsShipments.id));

describe('logistics’ personal data', () => {
  it('exports and erases the person’s side of their shipments only', async () => {
    await shipment('shp_A1', 'seller_order', 'mor_A1', 'Meera');
    await shipment('shp_A2', 'seller_order_return', 'ret_A1', 'Meera');
    await shipment('shp_B1', 'seller_order', 'mor_B1', 'Arjun');

    const exported = await part().export(A);
    const text = JSON.stringify(exported);
    expect(exported.shipments).toHaveLength(2);
    expect(text).toContain('9900000101');
    expect(text).not.toContain('Arjun');
    expect(text).not.toContain(SELLER_SIDE.line1);
    expect(await part().blockers(A)).toEqual([]);

    const before = await all();
    const outcome = await part().erase(A, { requestId: 'dsr_1', at: h.clock.now() });
    expect(outcome).toMatchObject({ deleted: {}, detached: { shipments: 2 } });
    expect(outcome.held).toEqual([
      {
        dataClass: 'shipments',
        reason: HOLD_REASONS.tax,
        count: 2,
        until: statutoryUntil(h.clock.now()).toISOString(),
      },
    ]);

    const after = await all();
    const [delivery, pickup, other] = after;
    expect(delivery!.deliveryAddress).toEqual({
      name: ERASED_TEXT,
      line1: ERASED_TEXT,
      line2: null,
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
      contactName: ERASED_TEXT,
      contactPhone: ERASED_TEXT,
      floor: null,
      note: null,
    });
    expect(delivery!.pickupAddress).toEqual(SELLER_SIDE);
    expect(delivery!.podReceivedBy).toBe(ERASED_TEXT);
    expect(delivery!.version).toBe(2);
    expect(pickup!.pickupAddress).toMatchObject({ name: ERASED_TEXT, contactPhone: ERASED_TEXT });
    expect(pickup!.deliveryAddress).toEqual({ ...SELLER_SIDE, floor: null, note: null });
    // B's shipment and every amount are untouched.
    expect(other).toEqual(before[2]);
    expect(after.map((s) => s.freightTotalPaise)).toEqual(before.map((s) => s.freightTotalPaise));

    const again = await part().erase(A, { requestId: 'dsr_1', at: h.clock.now() });
    expect(again.detached).toEqual({ shipments: 0 });
    expect(await all()).toEqual(after);
  });

  it('has nothing to do for a person with no orders', async () => {
    expect(await part().export(B.replace('LB', 'LC'))).toEqual({ shipments: [] });
    const outcome = await part().erase(B.replace('LB', 'LC'), {
      requestId: 'dsr_2',
      at: h.clock.now(),
    });
    expect(outcome).toEqual({ deleted: {}, detached: { shipments: 0 }, held: [] });
  });
});
