// Vehicles, store pickup and proof of handover in Seller Hub (handover.md; plan TD-19): the
// forms' readers (the vehicle sent, the collector and only the last four of their document, the
// receiver and a signature, a pickup that did not happen) and the words for a vehicle check, a
// booking and a handover.
import { describe, expect, it } from 'vitest';
import {
  bookingFacts,
  collectorFrom,
  deliveryExtrasFrom,
  handoverLine,
  pickupFailedFrom,
  vehicleCheckLine,
  vehicleFrom,
  type Booking,
  type Handover,
  type VehicleCheck,
} from '../src/lib/handover';
import { ERRORS, NOTICES } from '../src/lib/messages';

const MEDIA = 'med_01M4T000000000000000000X01';

describe('the forms’ readers', () => {
  it('reads the vehicle sent and the seller’s confirmation', () => {
    expect(vehicleFrom('truck', 'on')).toEqual({ vehicleClass: 'truck', vehicleConfirmed: true });
    expect(vehicleFrom('', null)).toEqual({});
    expect(vehicleFrom('bus', 'off')).toEqual({});
  });

  it('keeps only the last four of the document shown, and refuses a whole number', () => {
    expect(collectorFrom('', '', '')).toEqual({ ok: true, value: undefined });
    expect(collectorFrom(' Ravi ', 'driving_licence', 'k1 23')).toEqual({
      ok: true,
      value: { name: 'Ravi', idKind: 'driving_licence', idLast4: 'K123' },
    });
    expect(collectorFrom('Ravi', '', '')).toEqual({ ok: true, value: { name: 'Ravi' } });
    expect(collectorFrom('Ravi', 'aadhaar', '1234 5678 9012')).toEqual({
      ok: false,
      error: 'collector_id',
    });
    expect(collectorFrom('Ravi', 'aadhaar', '')).toEqual({ ok: false, error: 'collector_id' });
    expect(collectorFrom('R', '', '')).toEqual({ ok: false, error: 'collector' });
  });

  it('reads the receiver and a signature', () => {
    expect(deliveryExtrasFrom('site_staff', [MEDIA])).toEqual({
      receiverRole: 'site_staff',
      signatureMediaId: MEDIA,
    });
    expect(deliveryExtrasFrom('boss', ['nope'])).toEqual({});
  });

  it('reads a pickup that did not happen', () => {
    expect(pickupFailedFrom('collector_absent', ' Nobody came. ')).toEqual({
      ok: true,
      value: { outcome: 'collector_absent', note: 'Nobody came.' },
    });
    expect(pickupFailedFrom('lost', 'Nobody came.')).toEqual({ ok: false, error: 'pickup_failed' });
    expect(pickupFailedFrom('code_failed', 'no')).toEqual({ ok: false, error: 'pickup_failed' });
  });

  it('has words for each code it sends back', () => {
    for (const code of ['collector', 'collector_id', 'pickup_failed', 'VEHICLE_UNSUITABLE']) {
      expect(ERRORS[code]).toBeTruthy();
    }
    expect(NOTICES.pickup_failed_reported).toBeTruthy();
  });
});

describe('the words', () => {
  const check = (over: Partial<VehicleCheck>): VehicleCheck => ({
    status: 'fits',
    needed: 'three_wheeler',
    vehicle: null,
    siteLargest: 'mini_truck',
    load: { weightGrams: 200_000, volumeLitres: 180, longestMm: 400, heaviestPieceGrams: 20_000 },
    reasons: [],
    ...over,
  });

  it('says what a load needs and what to look at', () => {
    expect(vehicleCheckLine(check({}))).toEqual({
      tone: 'done',
      text: 'Needs a three-wheeler (200 kg, 180 litres, longest 400 mm); the site takes up to a mini truck.',
    });
    expect(
      vehicleCheckLine(
        check({ status: 'review', siteLargest: null, reasons: ['site_not_stated'] }),
      ),
    ).toMatchObject({ tone: 'you', text: expect.stringContaining('Check before it leaves') });
    expect(
      vehicleCheckLine(
        check({ status: 'unsuitable', needed: 'truck', reasons: ['site_too_small'] }),
      ).tone,
    ).toBe('problem');
  });

  it('shows a booking and a handover with the document’s last four only', () => {
    const booking: Booking = {
      orderId: 'mto_1',
      slotDate: '2026-11-15',
      slotFrom: '10:00',
      slotTo: '12:00',
      collector: 'other',
      collectorName: 'Ravi Kumar',
      collectorPhone: '9876543210',
      collectorId: { kind: 'driving_licence', last4: 'K123' },
      vehicleClass: 'pickup_truck',
      vehicleNumber: 'KA01AB1234',
      changesLeft: 3,
      cancelledAt: null,
      version: 1,
      vehicle: null,
    };
    expect(bookingFacts(booking).map((f) => f.key)).toEqual(['slot', 'who', 'id', 'vehicle']);
    expect(bookingFacts(booking)[2]!.value).toBe('Driving licence ending K123');
    const handover: Handover = {
      id: 'hov_1',
      orderId: 'mto_1',
      dispatchId: null,
      kind: 'pickup',
      method: 'code',
      handedByType: 'seller',
      handedBy: 'usr_1',
      receivedBy: 'Ravi Kumar',
      receiverRole: 'collector',
      collectorId: { kind: 'driving_licence', last4: 'K123' },
      place: 'counter',
      placeRef: null,
      where: null,
      photoIds: [],
      signatureMediaId: null,
      codeVerified: true,
      at: '2026-11-15T05:00:00.000Z',
      dispute: null,
    };
    expect(handoverLine(handover)).toContain('Collected at the counter');
    expect(handoverLine(handover)).toContain('ending K123, by code.');
  });
});
