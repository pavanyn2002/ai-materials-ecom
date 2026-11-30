// Logistics rules (docs/design/logistics.md §1–§3): working days, the promise, freight, parcels,
// the shipment state machine and how a carrier event is decided. Pure, so no database.
import { isAppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  chargeableGrams,
  decideEvent,
  deliveryPromise,
  invoiceValuePaise,
  isWorkingDay,
  priceFreight,
  resolveParcels,
  SHIPMENT,
  volumetricGrams,
  type ParcelSize,
} from '../src/modules/logistics';

const NONE = new Set<string>();

describe('working days (L2)', () => {
  it('skips Sundays and listed holidays', () => {
    expect(isWorkingDay('2026-10-17', NONE)).toBe(true); // a Saturday
    expect(isWorkingDay('2026-10-18', NONE)).toBe(false); // a Sunday
    expect(isWorkingDay('2026-10-20', new Set(['2026-10-20']))).toBe(false);
  });

  it('counts working days after a date, across a Sunday and a holiday', () => {
    expect(addWorkingDays('2026-10-16', 0, NONE)).toBe('2026-10-16');
    expect(addWorkingDays('2026-10-16', 1, NONE)).toBe('2026-10-17');
    expect(addWorkingDays('2026-10-17', 1, NONE)).toBe('2026-10-19');
    expect(addWorkingDays('2026-10-17', 2, new Set(['2026-10-19']))).toBe('2026-10-21');
    // Across a month and a year end.
    expect(addWorkingDays('2026-12-31', 1, NONE)).toBe('2027-01-01');
  });

  it('refuses a negative count', () => {
    expect(() => addWorkingDays('2026-10-16', -1, NONE)).toThrow();
  });
});

describe('the delivery promise (L2)', () => {
  it('is the lead days, a pickup the next working day, then transit', () => {
    // Friday: ready Saturday, pickup Monday (Sunday off), then two working days.
    expect(
      deliveryPromise({ today: '2026-10-16', leadDays: 1, transitDays: 2, holidays: NONE }),
    ).toEqual({ readyDate: '2026-10-17', pickupDate: '2026-10-19', promisedDate: '2026-10-21' });
  });

  it('moves past a holiday on the way', () => {
    const holidays = new Set(['2026-10-20']);
    expect(deliveryPromise({ today: '2026-10-16', leadDays: 1, transitDays: 2, holidays })).toEqual(
      { readyDate: '2026-10-17', pickupDate: '2026-10-19', promisedDate: '2026-10-22' },
    );
  });

  it('never picks up on a Sunday or a holiday, even when ready that day', () => {
    // Saturday with nothing to wait for: pickup is Monday unless Monday is a holiday.
    const holidays = new Set(['2026-10-19']);
    expect(deliveryPromise({ today: '2026-10-17', leadDays: 0, transitDays: 1, holidays })).toEqual(
      { readyDate: '2026-10-17', pickupDate: '2026-10-20', promisedDate: '2026-10-21' },
    );
  });

  it('follows the working week and pickup gap the register sets (configuration.md S3)', () => {
    // A Monday-to-Friday week: Friday's goods are ready Monday, picked up two days later.
    const holidays = Object.assign(new Set<string>(), {
      workingWeek: ['mon', 'tue', 'wed', 'thu', 'fri'] as const,
    });
    expect(isWorkingDay('2026-10-17', holidays)).toBe(false); // a Saturday
    expect(
      deliveryPromise({
        today: '2026-10-16',
        leadDays: 1,
        transitDays: 1,
        holidays,
        pickupAfterDays: 2,
      }),
    ).toEqual({ readyDate: '2026-10-19', pickupDate: '2026-10-21', promisedDate: '2026-10-22' });
    // A seven-day week works Sundays too.
    const always = Object.assign(new Set<string>(), {
      workingWeek: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const,
    });
    expect(addWorkingDays('2026-10-17', 1, always)).toBe('2026-10-18');
  });
});

describe('freight (L1)', () => {
  it('is the carrier rate at cost by default, with GST on it', () => {
    expect(priceFreight({ carrierRatePaise: 12_000n, marginBps: 0n, gstRateBps: 1800n })).toEqual({
      carrierRatePaise: 12_000n,
      marginBps: 0n,
      marginPaise: 0n,
      freightPaise: 12_000n,
      gstRateBps: 1800n,
      gstPaise: 2_160n,
      totalPaise: 14_160n,
    });
  });

  it('adds a margin in basis points, half-up to the paisa', () => {
    // 12.5% of ₹123.45 is 1543.125 paise: 1543.
    const freight = priceFreight({
      carrierRatePaise: 12_345n,
      marginBps: 1250n,
      gstRateBps: 1800n,
    });
    expect(freight.marginPaise).toBe(1_543n);
    expect(freight.freightPaise).toBe(13_888n);
    // 18% of 13888 is 2499.84: 2500.
    expect(freight.gstPaise).toBe(2_500n);
    expect(freight.totalPaise).toBe(freight.freightPaise + freight.gstPaise);
  });

  it('refuses a margin out of range', () => {
    expect(() =>
      priceFreight({ carrierRatePaise: 100n, marginBps: 10_001n, gstRateBps: 0n }),
    ).toThrow();
  });
});

describe('parcels', () => {
  const tile: ParcelSize = { weightGrams: 25_000, lengthMm: 620, widthMm: 620, heightMm: 80 };
  const box: ParcelSize = { weightGrams: 2_000, lengthMm: 300, widthMm: 300, heightMm: 300 };

  it("takes the variant's own weight and size", () => {
    const parcels = resolveParcels(
      [{ variantId: 'var_a', quantity: 3 }],
      new Map([
        [
          'var_a',
          {
            categoryPath: ['cat_tiles'],
            shipping: { ...tile },
          },
        ],
      ]),
      new Map(),
    );
    expect(parcels).toEqual([{ variantId: 'var_a', count: 3, ...tile, source: 'variant' }]);
  });

  it("falls back to the nearest category's default", () => {
    const parcels = resolveParcels(
      [{ variantId: 'var_b', quantity: 2 }],
      new Map([
        [
          'var_b',
          {
            categoryPath: ['cat_leaf', 'cat_root'],
            shipping: { weightGrams: null, lengthMm: null, widthMm: null, heightMm: null },
          },
        ],
      ]),
      new Map([
        ['cat_root', tile],
        ['cat_leaf', box],
      ]),
    );
    expect(parcels).toEqual([{ variantId: 'var_b', count: 2, ...box, source: 'category' }]);
  });

  it('refuses a variant with no weight and no default, naming it', () => {
    try {
      resolveParcels(
        [{ variantId: 'var_c', quantity: 1 }],
        new Map([
          [
            'var_c',
            {
              categoryPath: ['cat_x'],
              shipping: { weightGrams: null, lengthMm: null, widthMm: null, heightMm: null },
            },
          ],
        ]),
        new Map(),
      );
      expect.unreachable();
    } catch (error) {
      expect(isAppError(error) && error.code).toBe('PARCEL_UNKNOWN');
    }
  });

  it('refuses a variant the catalogue does not have', () => {
    expect(() =>
      resolveParcels([{ variantId: 'var_gone', quantity: 1 }], new Map(), new Map()),
    ).toThrow(/var_gone/);
  });

  it('bills the greater of actual and volumetric weight, in 500 g slabs', () => {
    const light = [{ variantId: 'v', count: 2, source: 'variant' as const, ...box }];
    // 30 cm cube: 5.4 kg volumetric each, against 2 kg actual.
    expect(volumetricGrams(light)).toBe(10_800);
    expect(chargeableGrams(light)).toBe(11_000);
    const heavy = [{ variantId: 'v', count: 1, source: 'variant' as const, ...tile }];
    expect(chargeableGrams(heavy)).toBe(25_000);
    const tiny = [
      {
        variantId: 'v',
        count: 1,
        source: 'variant' as const,
        weightGrams: 10,
        lengthMm: 10,
        widthMm: 10,
        heightMm: 10,
      },
    ];
    expect(chargeableGrams(tiny)).toBe(500);
  });
});

describe('the shipment state machine (L4)', () => {
  it('books, carries and delivers', () => {
    expect(SHIPMENT.can('quoted', 'booked')).toBe(true);
    expect(SHIPMENT.can('booked', 'picked_up')).toBe(true);
    expect(SHIPMENT.can('picked_up', 'in_transit')).toBe(true);
    expect(SHIPMENT.can('in_transit', 'out_for_delivery')).toBe(true);
    expect(SHIPMENT.can('out_for_delivery', 'delivered')).toBe(true);
    // A lost webhook: later states are reachable directly.
    expect(SHIPMENT.can('booked', 'delivered')).toBe(true);
    // A failed attempt is tried again, or returned.
    expect(SHIPMENT.can('failed', 'out_for_delivery')).toBe(true);
    expect(SHIPMENT.can('failed', 'returned')).toBe(true);
  });

  it('refuses moves that cannot happen', () => {
    expect(() => SHIPMENT.assert('quoted', 'picked_up')).toThrow(/Cannot move/);
    expect(SHIPMENT.can('booked', 'returned')).toBe(false);
    expect(SHIPMENT.can('picked_up', 'cancelled')).toBe(false);
    for (const terminal of ['delivered', 'cancelled', 'returned'] as const) {
      for (const to of SHIPMENT.states) expect(SHIPMENT.can(terminal, to)).toBe(false);
    }
  });
});

describe('deciding a carrier event (L5)', () => {
  const at = (iso: string) => new Date(iso);
  const t1 = at('2026-10-19T05:30:00.000Z');
  const t2 = at('2026-10-19T12:30:00.000Z');

  it('moves forward', () => {
    expect(
      decideEvent({ status: 'booked', lastEventAt: null }, { status: 'picked_up', at: t1 }),
    ).toEqual({ outcome: 'applied', move: 'picked_up' });
  });

  it('records an older event without moving back', () => {
    expect(
      decideEvent({ status: 'delivered', lastEventAt: t2 }, { status: 'in_transit', at: t1 }),
    ).toEqual({ outcome: 'ignored', move: null });
    expect(
      decideEvent(
        { status: 'out_for_delivery', lastEventAt: t2 },
        { status: 'in_transit', at: t1 },
      ),
    ).toEqual({ outcome: 'stale', move: null });
  });

  it('keeps the same state as a timeline entry, and notes as notes', () => {
    expect(
      decideEvent({ status: 'in_transit', lastEventAt: t1 }, { status: 'in_transit', at: t2 }),
    ).toEqual({ outcome: 'applied', move: null });
    expect(
      decideEvent({ status: 'in_transit', lastEventAt: t1 }, { status: 'info', at: t2 }),
    ).toEqual({ outcome: 'applied', move: null });
  });

  it('ignores what the machine refuses', () => {
    expect(
      decideEvent({ status: 'booked', lastEventAt: null }, { status: 'returned', at: t1 }),
    ).toEqual({ outcome: 'ignored', move: null });
    expect(
      decideEvent({ status: 'quoted', lastEventAt: null }, { status: 'picked_up', at: t1 }),
    ).toEqual({ outcome: 'ignored', move: null });
  });
});

describe('invoice value', () => {
  it('is the taxable value plus every GST', () => {
    expect(
      invoiceValuePaise({
        lines: [{ taxablePaise: 5_000_000n }, { taxablePaise: 100_000n }],
        cgstPaise: 459_000n,
        sgstPaise: 459_000n,
        igstPaise: 0n,
      }),
    ).toBe(6_018_000n);
  });
});
