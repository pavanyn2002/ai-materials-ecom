// The carrier adapters (docs/design/logistics.md §6): the deterministic mock, and the contract
// every adapter must meet, the logistics partner's too once it is chosen at procurement (Q1).
import { fixedClock } from '@platform/kernel';
import { fakeClock } from '@platform/testing';
import { describe, expect, it } from 'vitest';
import {
  LogisticsUnavailableError,
  MOCK_PARCEL_ZONES,
  mockLogistics,
  mockPickupCode,
  type DeliveryAddress,
  type EwayBillInvoice,
  type LogisticsProvider,
  type ShipAddress,
} from '../src/modules/logistics';

const SECRET = 'logistics-webhook-secret-0000';
const NOW = new Date('2026-10-16T06:00:00.000Z');
const SHIPMENT = 'shp_01M4T000000000000000000S01';

const pickup: ShipAddress = {
  name: 'Kaveri Building Supplies',
  line1: '14 Old Madras Road',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560016',
  contactName: 'Dispatch desk',
  contactPhone: '9876543210',
};
const delivery: DeliveryAddress = {
  name: 'Site',
  line1: '22 Indiranagar 2nd Stage',
  line2: null,
  city: 'Bengaluru',
  state: 'KA',
  pincode: '560038',
  contactName: 'Asha',
  contactPhone: '9123456780',
  floor: '3rd floor, no lift',
  note: null,
};
const parcels = [{ count: 4, weightGrams: 2_000, lengthMm: 300, widthMm: 300, heightMm: 300 }];
const invoice: EwayBillInvoice = {
  number: 'SP/2627/000001',
  date: '2026-10-16',
  supplierGstin: '29AAECK1234M1Z2',
  recipientGstin: null,
  lines: [
    {
      hsn: '69072100',
      description: 'Grey floor tile',
      quantity: 60,
      unit: 'BOX',
      taxablePaise: 6_000_000n,
      gstRateBps: 1800,
    },
  ],
  cgstPaise: 540_000n,
  sgstPaise: 540_000n,
  igstPaise: 0n,
};

describe('the mock carrier', () => {
  const mock = () => mockLogistics({ secret: SECRET, clock: fixedClock(NOW) });

  it('serves PIN codes not ending in 99, faster the nearer they are', async () => {
    const m = mock();
    expect(await m.serviceability('560016', '560038')).toEqual({
      serviceable: true,
      transitDays: 1,
    });
    expect((await m.serviceability('560016', '562101')).transitDays).toBe(2);
    expect((await m.serviceability('560016', '500001')).transitDays).toBe(3);
    expect((await m.serviceability('560016', '110001')).transitDays).toBe(5);
    expect(await m.serviceability('560016', '560099')).toEqual({
      serviceable: false,
      transitDays: null,
    });
  });

  it('rates the chargeable weight in 500 g slabs by zone', async () => {
    const m = mock();
    // Four 30 cm cubes: 21.6 kg volumetric against 8 kg actual: 44 slabs of 500 g.
    const local = await m.rate({
      pickupPincode: '560016',
      deliveryPincode: '560038',
      parcels,
      declaredValuePaise: 0n,
    });
    // A goods carrier's card: ₹99 and 75 paise a slab within the city, ₹499 and ₹4 nationally.
    expect(local).toEqual({
      ratePaise: 9_900n + 44n * 75n,
      chargeableWeightGrams: 22_000,
      transitDays: 1,
    });
    const national = await m.rate({
      pickupPincode: '560016',
      deliveryPincode: '110001',
      parcels,
      declaredValuePaise: 0n,
    });
    expect(national.ratePaise).toBe(49_900n + 44n * 400n);
    await expect(
      m.rate({
        pickupPincode: '560016',
        deliveryPincode: '560099',
        parcels,
        declaredValuePaise: 0n,
      }),
    ).rejects.toMatchObject({ code: 'NOT_SERVICEABLE' });
  });

  it('keeps freight a small share of a heavy order on its default card, or rates a parcel card', async () => {
    // Four boxes of floor tiles, 20 kg each, across Bengaluru: ₹219 before GST.
    const tiles = [{ count: 4, weightGrams: 20_000, lengthMm: 620, widthMm: 620, heightMm: 60 }];
    const order = { pickupPincode: '560016', deliveryPincode: '560038', declaredValuePaise: 0n };
    const freight = await mock().rate({ ...order, parcels: tiles });
    expect(freight.ratePaise).toBe(9_900n + 160n * 75n);
    const parcel = await mockLogistics({
      secret: SECRET,
      clock: fixedClock(NOW),
      zones: MOCK_PARCEL_ZONES,
    }).rate({ ...order, parcels: tiles });
    expect(parcel).toEqual({
      ratePaise: 4_000n + 160n * 2_000n,
      chargeableWeightGrams: 80_000,
      transitDays: 1,
    });
  });

  it('books once per shipment and replays a fixed day of tracking', async () => {
    const clock = fakeClock(NOW);
    const m = mockLogistics({ secret: SECRET, clock });
    const input = {
      shipmentId: SHIPMENT,
      pickup,
      delivery,
      parcels,
      declaredValuePaise: 7_080_000n,
      pickupDate: '2026-10-17',
      transitDays: 1,
      ewayBillNumber: '123456789012',
      invoiceNumber: invoice.number,
      vehicleClass: 'three_wheeler' as const,
    };
    const booking = await m.book(input);
    expect(await m.book(input)).toEqual(booking);
    expect(booking.awb).toMatch(/^MK\d{10}$/);
    expect(m.bookings.get(booking.providerRef)?.ewayBillNumber).toBe('123456789012');
    expect(await m.track(booking.providerRef)).toEqual([]);
    // 11:00 IST on the pickup day, then 18:00; arrival the next day, out at 09:00, delivered 14:00.
    clock.set(new Date('2026-10-17T13:00:00.000Z'));
    expect((await m.track(booking.providerRef)).map((e) => e.status)).toEqual([
      'picked_up',
      'in_transit',
    ]);
    clock.set(new Date('2026-10-18T09:00:00.000Z'));
    const day = await m.track(booking.providerRef);
    expect(day.map((e) => [e.status, e.at.toISOString()])).toEqual([
      ['picked_up', '2026-10-17T05:30:00.000Z'],
      ['in_transit', '2026-10-17T12:30:00.000Z'],
      ['out_for_delivery', '2026-10-18T03:30:00.000Z'],
      ['delivered', '2026-10-18T08:30:00.000Z'],
    ]);
    expect(new Set(day.map((e) => e.eventId)).size).toBe(4);
    await m.cancel(booking.providerRef);
    expect(await m.track(booking.providerRef)).toEqual([]);
  });

  it("issues the driver's pickup code: six digits per booking and issue, from the secret", async () => {
    const m = mock();
    const expiresAt = new Date('2026-10-18T18:30:00.000Z');
    const issue = (providerRef: string, n: number) =>
      m.issuePickupCode({ providerRef, shipmentId: SHIPMENT, issue: n, expiresAt });
    const first = await issue('mock_a_20261017_1', 1);
    expect(first.code).toMatch(/^\d{6}$/);
    // Deterministic, so a restart or a test works it out as the driver reads it.
    expect(await issue('mock_a_20261017_1', 1)).toEqual(first);
    expect(first.code).toBe(mockPickupCode(SECRET, 'mock_a_20261017_1', 1));
    expect(m.driverCode('mock_a_20261017_1')).toBe(first.code);
    // Another issue or another booking is another code; another secret too.
    const codes = new Set([
      first.code,
      (await issue('mock_a_20261017_1', 2)).code,
      (await issue('mock_b_20261017_1', 1)).code,
      mockPickupCode('another-webhook-secret-00', 'mock_a_20261017_1', 1),
    ]);
    expect(codes.size).toBe(4);
    expect(m.driverCode('mock_a_20261017_1')).toBe(mockPickupCode(SECRET, 'mock_a_20261017_1', 2));
    m.failNext('issuePickupCode');
    await expect(issue('mock_a_20261017_1', 3)).rejects.toBeInstanceOf(LogisticsUnavailableError);
  });

  it('gives the proof as a photo, or as an OTP alone', async () => {
    const m = mock();
    const photo = await m.proofOfDelivery('mock_x');
    expect(photo.method).toBe('photo');
    expect([...photo.photos[0]!.bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    m.proofMethod = 'otp';
    const otp = await m.proofOfDelivery('mock_x');
    expect(otp).toMatchObject({ method: 'otp', otpVerified: true, photos: [] });
  });

  it('generates the same 12-digit e-way bill for the same shipment and invoice', async () => {
    const m = mock();
    const input = {
      shipmentId: SHIPMENT,
      invoice,
      fromPincode: '560016',
      toPincode: '560038',
      declaredValuePaise: 7_080_000n,
      transitDays: 1,
    };
    const first = await m.generateEwayBill(input);
    expect(first.ewayBillNumber).toMatch(/^\d{12}$/);
    expect(await m.generateEwayBill(input)).toEqual(first);
    // A day per transit day plus one, to midnight IST.
    expect(first.validUntil.toISOString()).toBe('2026-10-18T18:29:59.000Z');
    const other = await m.generateEwayBill({
      ...input,
      shipmentId: 'shp_01M4T000000000000000000S02',
    });
    expect(other.ewayBillNumber).not.toBe(first.ewayBillNumber);
  });

  it('signs its webhooks and refuses bad signatures and old timestamps (L7)', () => {
    const m = mock();
    const event = {
      eventId: 'e1',
      providerRef: 'mock_x',
      status: 'picked_up' as const,
      at: NOW,
      location: 'Bengaluru hub',
      note: null,
    };
    const { body, headers } = m.webhook([event]);
    expect(m.verifyWebhook(body, headers, NOW)).toBe(true);
    expect(m.parseWebhook(body)).toEqual([event]);
    expect(m.verifyWebhook(`${body} `, headers, NOW)).toBe(false);
    expect(m.verifyWebhook(body, { ...headers, 'x-mock-signature': 'ab' }, NOW)).toBe(false);
    expect(m.verifyWebhook(body, {}, NOW)).toBe(false);
    const later = new Date(NOW.getTime() + 6 * 60_000);
    expect(m.verifyWebhook(body, headers, later)).toBe(false);
    expect(() => m.parseWebhook('{"events":[{"status":"lost"}]}')).toThrow();
  });

  it('fails on demand, as a carrier outage', async () => {
    const m = mock();
    m.failNext('serviceability');
    await expect(m.serviceability('560016', '560038')).rejects.toBeInstanceOf(
      LogisticsUnavailableError,
    );
    expect((await m.serviceability('560016', '560038')).serviceable).toBe(true);
    m.down = true;
    await expect(m.track('mock_x')).rejects.toBeInstanceOf(LogisticsUnavailableError);
  });
});

/** What every carrier adapter must do. */
function contract(name: string, make: () => LogisticsProvider, enabled: boolean) {
  describe.skipIf(!enabled)(`${name} meets the logistics contract`, () => {
    it('answers serviceability for a metro pair', async () => {
      const answer = await make().serviceability('560016', '560038');
      expect(typeof answer.serviceable).toBe('boolean');
    });

    it('refuses an unsigned webhook before parsing it', () => {
      expect(make().verifyWebhook('{"events":[]}', {}, new Date())).toBe(false);
    });
  });
}

contract('the mock', () => mockLogistics({ secret: SECRET, clock: fixedClock(NOW) }), true);
