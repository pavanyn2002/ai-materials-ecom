// Vehicle suitability's rules (docs/design/handover.md V1–V8; plan TD-19), pure: a load from
// its parcels, the smallest vehicle by weight, volume and the longest piece (not weight alone),
// the capacities read from the register, the check against the site and the vehicle named, and
// what each policy makes of it.
import { describe, expect, it } from 'vitest';
import { vehicleRules } from '../src/modules/commerce';
import {
  capacitiesOf,
  capacitiesProblems,
  DEFAULT_VEHICLE_CAPACITIES,
  largerVehicle,
  largestAvailable,
  limitsExceeded,
  loadOf,
  vehicleFor,
  type Load,
} from '../src/modules/logistics';

const { checkVehicle, vehicleVerdict, vehicleClassOf } = vehicleRules;
const CAPS = DEFAULT_VEHICLE_CAPACITIES;
const LIMITS = { handPieceKg: 50, stairsLengthMm: 3_000 };

/** A 20 kg sack, 40 × 30 × 15 cm (18 litres). */
const sack = { weightGrams: 20_000, lengthMm: 400, widthMm: 300, heightMm: 150 };
/** A 6 m PVC pipe, 110 mm across, 9 kg. */
const pipe = { weightGrams: 9_000, lengthMm: 6_000, widthMm: 110, heightMm: 110 };
/** A box of 60 × 60 tiles, 25 kg. */
const tiles = { weightGrams: 25_000, lengthMm: 620, widthMm: 620, heightMm: 80 };

const load = (over: Partial<Load> = {}): Load => ({
  weightGrams: 100_000,
  volumeLitres: 100,
  longestMm: 600,
  heaviestPieceGrams: 20_000,
  ...over,
});
const site = (largestVehicle: string, floor = 0, lift = 'goods') =>
  ({ largestVehicle, floor, lift }) as Parameters<typeof checkVehicle>[0]['site'];

describe('a load from its parcels (V3)', () => {
  it('adds weight and volume, and keeps the longest and heaviest piece', () => {
    expect(loadOf([{ ...sack, count: 10 }])).toEqual({
      weightGrams: 200_000,
      volumeLitres: 180,
      longestMm: 400,
      heaviestPieceGrams: 20_000,
    });
    expect(
      loadOf([
        { ...sack, count: 2 },
        { ...pipe, count: 4 },
      ]),
    ).toMatchObject({ weightGrams: 76_000, longestMm: 6_000, heaviestPieceGrams: 20_000 });
    // A piece standing on end is as long as its longest side; volume rounds up to a litre.
    expect(
      loadOf([{ weightGrams: 1, lengthMm: 10, widthMm: 900, heightMm: 10, count: 1 }]),
    ).toMatchObject({ longestMm: 900, volumeLitres: 1 });
    expect(loadOf([])).toBeNull();
  });
});

describe('the smallest vehicle that carries it (V4)', () => {
  it('goes by weight, volume and length, not weight alone', () => {
    expect(vehicleFor(load({ weightGrams: 15_000, volumeLitres: 20, longestMm: 500 }), CAPS)).toBe(
      'two_wheeler',
    );
    // Light, but 6 m long: only the truck takes it.
    expect(vehicleFor(loadOf([{ ...pipe, count: 2 }])!, CAPS)).toBe('truck');
    // 40 boxes of tiles are a tonne, a mini truck's load; one more box takes a pickup truck,
    // though each box is short.
    expect(vehicleFor(loadOf([{ ...tiles, count: 40 }])!, CAPS)).toBe('mini_truck');
    expect(vehicleFor(loadOf([{ ...tiles, count: 41 }])!, CAPS)).toBe('pickup_truck');
    // Bulky and light: volume picks the vehicle.
    expect(vehicleFor(load({ weightGrams: 50_000, volumeLitres: 2_000 }), CAPS)).toBe('mini_truck');
    expect(vehicleFor(load({ longestMm: 12_000 }), CAPS)).toBeNull();
    expect(limitsExceeded(load({ longestMm: 2_000 }), CAPS[1]!)).toEqual(['length']);
  });

  it('only by the limits asked for, and never a vehicle that is not available', () => {
    const long = loadOf([{ ...pipe, count: 1 }])!;
    expect(vehicleFor(long, CAPS, ['weight'])).toBe('two_wheeler');
    const noTruck = CAPS.map((c) => (c.vehicle === 'truck' ? { ...c, available: false } : c));
    expect(vehicleFor(long, noTruck)).toBeNull();
    expect(largestAvailable(noTruck)).toBe('pickup_truck');
    expect(largestAvailable([])).toBeNull();
    expect(largerVehicle('mini_truck', 'three_wheeler')).toBe('mini_truck');
  });
});

describe('capacities on the register (V2)', () => {
  it('reads the records, leaving out what does not hold (fail closed)', () => {
    const read = capacitiesOf([
      { vehicle: 'two_wheeler', maxKg: 20, maxLitres: 80, maxLengthMm: 900, available: true },
      { vehicle: 'rocket', maxKg: 1, maxLitres: 1, maxLengthMm: 1, available: true },
      { vehicle: 'truck', maxKg: 0, maxLitres: 1, maxLengthMm: 1, available: true },
    ]);
    expect(read.map((c) => c.vehicle)).toEqual(['two_wheeler']);
  });

  it('refuses a larger vehicle that carries less than a smaller one', () => {
    expect(capacitiesProblems(CAPS)).toEqual([]);
    const odd = CAPS.map((c) => (c.vehicle === 'truck' ? { ...c, maxKg: 10 } : c));
    expect(capacitiesProblems(odd)).toEqual(['a truck carries no less than a pickup_truck']);
  });
});

describe('the check (V6)', () => {
  const check = (over: Partial<Parameters<typeof checkVehicle>[0]>) =>
    checkVehicle({
      load: load(),
      capacities: CAPS,
      site: site('mini_truck'),
      vehicle: null,
      collected: false,
      limits: LIMITS,
      ...over,
    });

  it('fits when every fact is known and holds', () => {
    expect(check({})).toEqual({
      status: 'fits',
      needed: 'three_wheeler',
      vehicle: null,
      siteLargest: 'mini_truck',
      load: load(),
      reasons: [],
    });
  });

  it('asks for a review when facts are missing, never taking them as a fit', () => {
    expect(check({ load: null })).toMatchObject({
      status: 'review',
      needed: null,
      reasons: ['load_unknown'],
    });
    expect(check({ site: null })).toMatchObject({
      status: 'review',
      reasons: ['site_not_stated'],
    });
    // Collected at the counter: the site plays no part.
    expect(check({ site: null, collected: true })).toMatchObject({
      status: 'fits',
      siteLargest: null,
    });
  });

  it('asks for a review of a heavy piece, and of a long one going up stairs', () => {
    expect(check({ load: load({ heaviestPieceGrams: 51_000 }) }).reasons).toEqual(['heavy_piece']);
    const long = load({ longestMm: 3_200, weightGrams: 50_000 });
    expect(check({ load: long, site: site('truck', 4, 'none') }).reasons).toEqual([
      'long_piece_stairs',
    ]);
    // A goods lift, or the ground floor, carries it.
    expect(check({ load: long, site: site('truck', 4, 'goods') }).reasons).toEqual([]);
    expect(check({ load: long, site: site('truck', 0, 'none') }).reasons).toEqual([]);
  });

  it('is unsuitable when the site, the vehicle or every vehicle is too small', () => {
    const pipes = loadOf([{ ...pipe, count: 3 }])!;
    expect(check({ load: pipes, site: site('mini_truck') })).toMatchObject({
      status: 'unsuitable',
      needed: 'truck',
      reasons: ['site_too_small'],
    });
    expect(check({ vehicle: 'two_wheeler' })).toMatchObject({
      status: 'unsuitable',
      reasons: ['vehicle_too_small'],
    });
    expect(check({ vehicle: 'truck' })).toMatchObject({
      status: 'unsuitable',
      reasons: ['vehicle_too_large_for_site'],
    });
    expect(check({ load: load({ longestMm: 12_000 }) })).toMatchObject({
      status: 'unsuitable',
      needed: null,
      reasons: ['no_vehicle_carries'],
    });
    // A misfit outranks a review; every reason is listed, in one order.
    expect(check({ load: load({ longestMm: 12_000 }), site: null }).reasons).toEqual([
      'site_not_stated',
      'no_vehicle_carries',
    ]);
  });
});

describe('what a policy makes of it (V7, V8)', () => {
  it('stops only under refuse: a misfit refused, a review confirmed', () => {
    for (const status of ['fits', 'review', 'unsuitable'] as const) {
      expect(vehicleVerdict({ status }, 'off')).toBe('pass');
      expect(vehicleVerdict({ status }, 'warn')).toBe('pass');
    }
    expect(vehicleVerdict({ status: 'fits' }, 'refuse')).toBe('pass');
    expect(vehicleVerdict({ status: 'review' }, 'refuse')).toBe('confirm');
    expect(vehicleVerdict({ status: 'unsuitable' }, 'refuse')).toBe('refuse');
  });

  it('reads a vehicle class from a request, nothing else', () => {
    expect(vehicleClassOf('truck')).toBe('truck');
    expect(vehicleClassOf('bus')).toBeNull();
    expect(vehicleClassOf(undefined)).toBeNull();
  });
});
