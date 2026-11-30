// Pickup codes and vehicle classes (docs/design/pickup-otp.md P1–P7): the bands, the code's
// expiry and state, its digest bound to shipment and issue, and the carrier's updates held for a
// shipment waiting for its code. Pure, so no database.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decideEvent,
  DEFAULT_VEHICLE_BANDS,
  needsPickupCode,
  pickupCodeDigest,
  pickupCodeExpiry,
  pickupCodeMatches,
  pickupState,
  pickupView,
  REFERENCE_KINDS,
  VEHICLE_CLASSES,
  vehicleBandsProblems,
  vehicleClassFor,
  type PickupFacts,
} from '../src/modules/logistics';

/** 32 zero bytes, base64: a low-entropy test key. */
const KEY = Buffer.alloc(32).toString('base64');
const SHIPMENT = 'shp_01M4T000000000000000000S01';
const OTHER = 'shp_01M4T000000000000000000S02';

describe('the vehicle class follows the weight bands (P7)', () => {
  it.each([
    [1, 'two_wheeler'],
    [500, 'two_wheeler'],
    [20_000, 'two_wheeler'],
    [20_001, 'three_wheeler'],
    [70_000, 'three_wheeler'],
    [500_000, 'three_wheeler'],
    [500_001, 'mini_truck'],
    [1_500_000, 'mini_truck'],
    [10_000_000, 'mini_truck'],
  ] as const)('%i g goes by %s with the default bands', (grams, vehicle) => {
    expect(vehicleClassFor(grams, DEFAULT_VEHICLE_BANDS)).toBe(vehicle);
  });

  it('is the smallest class whose band holds the weight, for any valid bands', () => {
    const bands = fc
      .tuple(fc.integer({ min: 1, max: 1_000_000 }), fc.integer({ min: 1, max: 1_000_000 }))
      .map(([two, extra]) => ({ twoWheelerMaxGrams: two, threeWheelerMaxGrams: two + extra }));
    fc.assert(
      fc.property(bands, fc.integer({ min: 1, max: 5_000_000 }), (b, grams) => {
        expect(vehicleBandsProblems(b)).toEqual([]);
        const vehicle = vehicleClassFor(grams, b);
        const expected =
          grams <= b.twoWheelerMaxGrams
            ? 'two_wheeler'
            : grams <= b.threeWheelerMaxGrams
              ? 'three_wheeler'
              : 'mini_truck';
        expect(vehicle).toBe(expected);
      }),
    );
  });

  it('never sends a smaller vehicle for a heavier consignment', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000_000 }),
        fc.integer({ min: 0, max: 5_000_000 }),
        (grams, more) => {
          const rank = (g: number) =>
            VEHICLE_CLASSES.indexOf(vehicleClassFor(g, DEFAULT_VEHICLE_BANDS));
          expect(rank(grams + more)).toBeGreaterThanOrEqual(rank(grams));
        },
      ),
    );
  });

  it('refuses bands that overlap, are empty or exceed two tonnes', () => {
    expect(vehicleBandsProblems(DEFAULT_VEHICLE_BANDS)).toEqual([]);
    expect(vehicleBandsProblems({ twoWheelerMaxGrams: 0, threeWheelerMaxGrams: 10 })).toHaveLength(
      1,
    );
    expect(
      vehicleBandsProblems({ twoWheelerMaxGrams: 20_000, threeWheelerMaxGrams: 20_000 }),
    ).toHaveLength(1);
    expect(
      vehicleBandsProblems({ twoWheelerMaxGrams: 20_000, threeWheelerMaxGrams: 2_000_001 }),
    ).toHaveLength(1);
    expect(vehicleBandsProblems({ twoWheelerMaxGrams: 1.5, threeWheelerMaxGrams: 10 })).not.toEqual(
      [],
    );
  });
});

describe('which pickups need a code (P1)', () => {
  it("is every pickup at a seller's location, never a return's from the site", () => {
    expect(REFERENCE_KINDS.filter(needsPickupCode)).toEqual(['materials_order', 'seller_order']);
    // A replacement's pickup keeps R1's flow for now (Q8).
    expect(needsPickupCode('seller_order_replacement')).toBe(false);
    expect(needsPickupCode('seller_order_return')).toBe(false);
  });
});

describe("the code's expiry (P3)", () => {
  it('ends at midnight IST after the day following the pickup day', () => {
    // Pickup Thursday 15 October: valid through Friday 16th, 23:59:59 IST.
    expect(pickupCodeExpiry('2026-10-15', '2026-10-13').toISOString()).toBe(
      '2026-10-16T18:30:00.000Z',
    );
  });

  it('counts from today when the pickup has slipped past its day', () => {
    expect(pickupCodeExpiry('2026-10-15', '2026-10-20').toISOString()).toBe(
      '2026-10-21T18:30:00.000Z',
    );
  });
});

const facts = (over: Partial<PickupFacts> = {}): PickupFacts => ({
  status: 'booked',
  pickupCodeRequired: true,
  pickupCodeIssue: 1,
  pickupCodeExpiresAt: new Date('2026-10-16T18:30:00.000Z'),
  pickupCodeAttempts: 0,
  pickupCodeLockedAt: null,
  pickupConfirmedAt: null,
  ...over,
});

describe("the pickup's state", () => {
  const now = new Date('2026-10-15T05:00:00.000Z');

  it('is active, expired at its instant, locked or confirmed', () => {
    expect(pickupState(facts(), now)).toBe('active');
    expect(pickupState(facts(), new Date('2026-10-16T18:30:00.000Z'))).toBe('expired');
    expect(pickupState(facts({ pickupCodeLockedAt: now, pickupCodeAttempts: 5 }), now)).toBe(
      'locked',
    );
    // Confirmed wins over an expiry that has since passed.
    expect(
      pickupState(facts({ pickupConfirmedAt: now }), new Date('2026-11-01T00:00:00.000Z')),
    ).toBe('confirmed');
    expect(pickupState(facts({ pickupCodeRequired: false }), now)).toBe('not_required');
  });

  it('shows the attempts and codes left, never the code', () => {
    const view = pickupView(facts({ pickupCodeAttempts: 2, pickupCodeIssue: 3 }), now);
    expect(view).toEqual({
      required: true,
      state: 'active',
      expiresAt: new Date('2026-10-16T18:30:00.000Z'),
      attemptsLeft: 3,
      issuesLeft: 2,
      confirmedAt: null,
    });
    expect(pickupView(facts({ pickupCodeRequired: false }), now)).toMatchObject({
      required: false,
      expiresAt: null,
      attemptsLeft: 0,
      issuesLeft: 0,
    });
  });
});

describe("the code's digest (P2)", () => {
  const stored = (id: string, issue: number, code: string) => ({
    id,
    pickupCodeIssue: issue,
    pickupCodeDigest: pickupCodeDigest(KEY, id, issue, code),
  });

  it('matches its own shipment and issue only', () => {
    const s = stored(SHIPMENT, 2, '042917');
    expect(pickupCodeMatches(KEY, s, '042917')).toBe(true);
    expect(pickupCodeMatches(KEY, s, '042918')).toBe(false);
    // The same code for another shipment, or the earlier issue's digest, never matches.
    expect(pickupCodeMatches(KEY, { ...s, id: OTHER }, '042917')).toBe(false);
    expect(pickupCodeMatches(KEY, { ...s, pickupCodeIssue: 1 }, '042917')).toBe(false);
    // Another key (a leaked table without core-api's key) does not match either.
    expect(pickupCodeMatches(Buffer.alloc(32, 1).toString('base64'), s, '042917')).toBe(false);
  });

  it('never matches a code of the wrong shape or a shipment without a code', () => {
    const s = stored(SHIPMENT, 1, '000000');
    expect(pickupCodeMatches(KEY, s, '00000')).toBe(false);
    expect(pickupCodeMatches(KEY, s, '0000000')).toBe(false);
    expect(pickupCodeMatches(KEY, { ...s, pickupCodeDigest: null }, '000000')).toBe(false);
    expect(pickupCodeMatches(KEY, { ...s, pickupCodeDigest: 'abc' }, '000000')).toBe(false);
  });

  it('is a keyed hash, not the code', () => {
    const digest = pickupCodeDigest(KEY, SHIPMENT, 1, '123456');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toContain('123456');
  });
});

describe("the carrier's updates for a shipment waiting for its code (P6)", () => {
  const at = new Date('2026-10-15T05:30:00.000Z');

  it('are held, but for a note', () => {
    const waiting = { status: 'booked' as const, lastEventAt: null, awaitingPickupCode: true };
    for (const status of ['picked_up', 'in_transit', 'delivered', 'failed'] as const) {
      expect(decideEvent(waiting, { status, at })).toEqual({ outcome: 'pending', move: null });
    }
    expect(decideEvent(waiting, { status: 'info', at })).toEqual({
      outcome: 'applied',
      move: null,
    });
  });

  it('apply as before once the code is in, or when none is needed', () => {
    expect(
      decideEvent(
        { status: 'booked', lastEventAt: null, awaitingPickupCode: false },
        {
          status: 'picked_up',
          at,
        },
      ),
    ).toEqual({ outcome: 'applied', move: 'picked_up' });
    expect(
      decideEvent({ status: 'picked_up', lastEventAt: null }, { status: 'picked_up', at }),
    ).toEqual({ outcome: 'applied', move: null });
  });

  it('are still ignored on a cancelled shipment', () => {
    expect(
      decideEvent(
        { status: 'cancelled', lastEventAt: null, awaitingPickupCode: true },
        {
          status: 'picked_up',
          at,
        },
      ),
    ).toEqual({ outcome: 'ignored', move: null });
  });
});
