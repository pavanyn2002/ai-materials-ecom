// Shared transport's rules (docs/design/shared-transport.md S4–S9, S12; plan TD-24), pure: the
// largest-remainder allocation that always adds up to the trip's freight, the combined load and
// the vehicle that carries it within the fill, the largest allowed and the site, the timing, the
// pickup order and windows, every reason a trip is not offered, each share's GST, and a stop's
// and a trip's status from their orders.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sharedTransportRules } from '../src/modules/commerce';
import { DEFAULT_VEHICLE_CAPACITIES, type Load } from '../src/modules/logistics';

const {
  allocate,
  combineLoads,
  DEFAULT_TRIP_RULES,
  orderStops,
  priceTrip,
  shapeTrip,
  shareGst,
  stopStatus,
  tripStatus,
  tripVehicle,
  windowsFor,
} = sharedTransportRules;
const CAPS = DEFAULT_VEHICLE_CAPACITIES;
const RULES = DEFAULT_TRIP_RULES;

const load = (kg: number, litres = kg, longestMm = 600): Load => ({
  weightGrams: kg * 1_000,
  volumeLitres: litres,
  longestMm,
  heaviestPieceGrams: 20_000,
});
type Candidate = Parameters<typeof shapeTrip>[0]['candidates'][number];
const stop = (key: string, over: Partial<Candidate> = {}): Candidate => ({
  key,
  sellerOrgId: `org_${key}`,
  locationId: `slo_${key}`,
  city: 'Bengaluru',
  pincode: '560058',
  load: load(200),
  leadDays: 1,
  valuePaise: 1_000_000n,
  ownFreightPaise: 50_000n,
  ...over,
});
const SITE = { city: 'Bengaluru', pincode: '560001', largestVehicle: null };
const shape = (candidates: Candidate[], over: Partial<Parameters<typeof shapeTrip>[0]> = {}) =>
  shapeTrip({ candidates, site: SITE, capacities: CAPS, rules: RULES, ...over });

describe('the largest-remainder allocation (S9)', () => {
  it('shares by the basis, the paise left to the largest remainders, ties to the earlier stop', () => {
    expect(allocate(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocate(100n, [2n, 1n])).toEqual([67n, 33n]);
    expect(allocate(10_001n, [200n, 100n, 100n])).toEqual([5_001n, 2_500n, 2_500n]);
    expect(allocate(7n, [3n, 3n, 1n])).toEqual([3n, 3n, 1n]);
    expect(allocate(0n, [5n, 9n])).toEqual([0n, 0n]);
  });

  it('shares equally when every basis is zero', () => {
    expect(allocate(10n, [0n, 0n, 0n])).toEqual([4n, 3n, 3n]);
  });

  it('refuses a negative total or basis, or no stops', () => {
    expect(() => allocate(-1n, [1n])).toThrow();
    expect(() => allocate(1n, [1n, -1n])).toThrow();
    expect(() => allocate(1n, [])).toThrow();
  });

  it('always adds up to the total exactly, never negative, within a paisa of the exact share', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 100_000_000_000n }),
        fc.array(fc.bigInt({ min: 0n, max: 10_000_000_000n }), { minLength: 1, maxLength: 12 }),
        (total, bases) => {
          const shares = allocate(total, bases);
          expect(shares).toHaveLength(bases.length);
          expect(shares.reduce((a, b) => a + b, 0n)).toBe(total);
          const sum = bases.reduce((a, b) => a + b, 0n);
          const used = sum === 0n ? bases.map(() => 1n) : bases;
          const all = sum === 0n ? BigInt(bases.length) : sum;
          shares.forEach((share, i) => {
            expect(share >= 0n).toBe(true);
            const floor = (total * used[i]!) / all;
            expect(share === floor || share === floor + 1n).toBe(true);
          });
        },
      ),
    );
  });

  it('is the same however often it is asked, and a larger basis never takes less', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10_000_000n }),
        fc.array(fc.bigInt({ min: 1n, max: 1_000_000n }), { minLength: 2, maxLength: 8 }),
        (total, bases) => {
          const shares = allocate(total, bases);
          expect(allocate(total, bases)).toEqual(shares);
          bases.forEach((a, i) =>
            bases.forEach((b, j) => {
              if (a > b) expect(shares[i]! >= shares[j]!).toBe(true);
            }),
          );
        },
      ),
    );
  });
});

describe('the combined load and its vehicle (S5)', () => {
  it('adds weights and volumes and keeps the longest and heaviest piece', () => {
    expect(
      combineLoads([
        { weightGrams: 200_000, volumeLitres: 180, longestMm: 400, heaviestPieceGrams: 20_000 },
        { weightGrams: 90_000, volumeLitres: 120, longestMm: 6_000, heaviestPieceGrams: 9_000 },
      ]),
    ).toEqual({
      weightGrams: 290_000,
      volumeLitres: 300,
      longestMm: 6_000,
      heaviestPieceGrams: 20_000,
    });
  });

  it('takes the smallest vehicle within the fill of its weight and volume and its length', () => {
    // 300 kg: a three-wheeler (500 kg, 90% = 450).
    expect(tripVehicle(load(300), CAPS, 9_000, 'truck')).toBe('three_wheeler');
    // 460 kg is past 90% of a three-wheeler: a mini truck.
    expect(tripVehicle(load(460), CAPS, 9_000, 'truck')).toBe('mini_truck');
    // At 100% it still fits the three-wheeler.
    expect(tripVehicle(load(460), CAPS, 10_000, 'truck')).toBe('three_wheeler');
    // A 6 m pipe needs the truck, however light.
    expect(tripVehicle(load(50, 50, 6_000), CAPS, 9_000, 'truck')).toBe('truck');
  });

  it('never goes past the largest allowed', () => {
    expect(tripVehicle(load(1_200), CAPS, 9_000, 'mini_truck')).toBeNull();
    expect(tripVehicle(load(800), CAPS, 9_000, 'mini_truck')).toBe('mini_truck');
  });
});

describe('the pickup order and windows (S7)', () => {
  it('collects furthest from the site first, ties by supplier and origin', () => {
    const ordered = orderStops(
      [
        { key: 'b', pincode: '560010' },
        { key: 'a', pincode: '560099' },
        { key: 'c', pincode: '560010' },
      ],
      '560001',
    );
    expect(ordered.map((s) => s.key)).toEqual(['a', 'b', 'c']);
  });

  it('gives each stop its window in turn, all ending by the last hour', () => {
    expect(windowsFor(3, 9, 60, 17)).toEqual([
      { from: '09:00', to: '10:00' },
      { from: '10:00', to: '11:00' },
      { from: '11:00', to: '12:00' },
    ]);
    expect(windowsFor(2, 9, 45, 17)).toEqual([
      { from: '09:00', to: '09:45' },
      { from: '09:45', to: '10:30' },
    ]);
    expect(windowsFor(9, 9, 60, 17)).toBeNull();
    expect(windowsFor(8, 9, 60, 17)).toHaveLength(8);
  });
});

describe('whether a trip can be shaped (S4–S7)', () => {
  it('shapes two stops into one vehicle with their windows and the slowest lead days', () => {
    const result = shape([
      stop('a', { pincode: '560010', leadDays: 1 }),
      stop('b', { pincode: '560068', leadDays: 2, load: load(100) }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.shape.vehicle).toBe('three_wheeler');
    expect(result.shape.leadDays).toBe(2);
    expect(result.shape.stops.map((s) => [s.key, s.seq, s.windowFrom, s.windowTo])).toEqual([
      ['b', 1, '09:00', '10:00'],
      ['a', 2, '10:00', '11:00'],
    ]);
  });

  it('says every reason it cannot', () => {
    expect(shape([stop('a')])).toEqual({ ok: false, reasons: ['too_few_suppliers'] });
    expect(shape([stop('a'), stop('b', { city: 'Mysuru' })])).toEqual({
      ok: false,
      reasons: ['pickup_out_of_city', 'too_few_suppliers'],
    });
    expect(shape(['a', 'b', 'c', 'd', 'e'].map((k) => stop(k)))).toMatchObject({
      ok: false,
      reasons: ['too_many_stops'],
    });
    expect(shape([stop('a'), stop('b', { load: null })])).toEqual({
      ok: false,
      reasons: ['load_unknown'],
    });
    expect(shape([stop('a', { load: load(5_000) }), stop('b', { load: load(5_000) })])).toEqual({
      ok: false,
      reasons: ['over_capacity'],
    });
    expect(
      shape([stop('a'), stop('b')], {
        site: { ...SITE, largestVehicle: 'two_wheeler' },
      }),
    ).toEqual({ ok: false, reasons: ['site_too_small'] });
    expect(shape([stop('a', { leadDays: 0 }), stop('b', { leadDays: 3 })])).toEqual({
      ok: false,
      reasons: ['timing'],
    });
    expect(
      shape([stop('a'), stop('b'), stop('c')], {
        rules: { ...RULES, stopMinutes: 240, endHour: 17 },
      }),
    ).toEqual({ ok: false, reasons: ['windows'] });
  });

  it('lets the site that reaches the vehicle, or has not said, take the trip', () => {
    expect(
      shape([stop('a'), stop('b')], { site: { ...SITE, largestVehicle: 'three_wheeler' } }).ok,
    ).toBe(true);
    expect(shape([stop('a'), stop('b')]).ok).toBe(true);
  });
});

describe('the trip’s freight and its shares (S8, S9)', () => {
  const shaped = (() => {
    const result = shape([
      stop('a', { load: load(200), valuePaise: 1_000_000n, ownFreightPaise: 60_000n }),
      stop('b', {
        pincode: '560068',
        load: load(100, 300),
        valuePaise: 3_000_000n,
        ownFreightPaise: 40_000n,
      }),
    ]);
    if (!result.ok) throw new Error('not shaped');
    return result.shape;
  })();

  it('adds the further stops’ charge and shares it by weight, each with its own GST', () => {
    const result = priceTrip({
      shape: shaped,
      carriagePaise: 60_000n,
      gstRateBps: 1_800,
      rules: { ...RULES, stopChargePaise: 15_000n },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { price } = result;
    expect(price.freightPaise).toBe(75_000n);
    expect(price.ownFreightPaise).toBe(100_000n);
    expect(price.savingPaise).toBe(25_000n);
    // b is collected first (furthest), by weight 100 kg against a's 200 kg.
    expect(price.shares.map((s) => [s.key, s.basis, s.sharePaise])).toEqual([
      ['b', 100_000n, 25_000n],
      ['a', 200_000n, 50_000n],
    ]);
    expect(price.shares.map((s) => s.shareGstPaise)).toEqual([4_500n, 9_000n]);
    expect(price.gstPaise).toBe(13_500n);
  });

  it('shares by volume, value or equally as the rule says', () => {
    const by = (allocation: (typeof sharedTransportRules.ALLOCATION_RULES)[number]) => {
      const result = priceTrip({
        shape: shaped,
        carriagePaise: 60_000n,
        gstRateBps: 1_800,
        rules: { ...RULES, stopChargePaise: 0n, minSavingBps: 0, allocation },
      });
      return result.ok ? result.price.shares.map((s) => s.sharePaise) : result.reasons;
    };
    expect(by('volume')).toEqual([36_000n, 24_000n]);
    // By value b would take 45,000 of 60,000: above its own 40,000.
    expect(by('value')).toEqual(['share_over_own']);
    expect(by('equal')).toEqual([30_000n, 30_000n]);
  });

  it('is not offered without the saving it must bring', () => {
    const result = priceTrip({
      shape: shaped,
      carriagePaise: 90_000n,
      gstRateBps: 1_800,
      rules: { ...RULES, stopChargePaise: 15_000n },
    });
    expect(result).toEqual({ ok: false, reasons: ['no_saving'] });
  });

  it('gives each share its GST half-up', () => {
    expect(shareGst(25_003n, 1_800)).toBe(4_501n);
    expect(shareGst(25_002n, 1_800)).toBe(4_500n);
  });
});

describe('a stop’s and a trip’s status from their orders (§4)', () => {
  const order = (status: string, cancelReason: string | null = null) =>
    ({ status, cancelReason }) as Parameters<typeof stopStatus>[0];

  it('reads each stop from its order and shipment', () => {
    expect(stopStatus(order('paid'), null, '2026-10-21')).toBe('awaiting_acceptance');
    expect(stopStatus(order('confirmed'), '2026-10-21', '2026-10-21')).toBe('booked');
    expect(stopStatus(order('confirmed'), '2026-10-22', '2026-10-21')).toBe('off_trip');
    expect(stopStatus(order('dispatched'), '2026-10-21', '2026-10-21')).toBe('collected');
    expect(stopStatus(order('delivered'), '2026-10-21', '2026-10-21')).toBe('delivered');
    expect(stopStatus(order('returning'), '2026-10-21', '2026-10-21')).toBe('delivered');
    expect(stopStatus(order('refunding', 'not_accepted'), null, '2026-10-21')).toBe('cancelled');
    expect(stopStatus(order('refunded'), '2026-10-21', '2026-10-21')).toBe('delivered');
  });

  it('reads the trip from its stops', () => {
    expect(tripStatus(['awaiting_acceptance', 'booked'])).toBe('planned');
    expect(tripStatus(['collected', 'booked'])).toBe('under_way');
    expect(tripStatus(['delivered', 'cancelled'])).toBe('done');
    expect(tripStatus(['cancelled', 'cancelled'])).toBe('cancelled');
  });
});
