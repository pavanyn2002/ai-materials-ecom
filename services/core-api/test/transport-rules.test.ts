// Buyer-chosen transport's rules (docs/design/buyer-transport.md T2–T11, T14; TD-30), pure: the
// PIN code zones a rate card prices by, a card's checks, the courier's parcel test, every option a
// card offers with its price, slot, check and why it is not on offer, the default way (a property:
// never dearer or later than another way delivered), a checkout's choice matched to what was shown,
// and when a placed order's way may be changed.
import { AppError } from '@platform/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { transportRules } from '../src/modules/commerce';
import { DEFAULT_VEHICLE_CAPACITIES, type Load } from '../src/modules/logistics';

const {
  assertChangeAllowed,
  assertChoice,
  bandOf,
  cardProblems,
  defaultOption,
  parcelReason,
  pickOption,
  transportOptions,
  TRUCK_CLASSES,
} = transportRules;
type Card = Parameters<typeof cardProblems>[0];
type Option = ReturnType<typeof transportOptions>[number];
type Inputs = Parameters<typeof transportOptions>[0];

const rates = (city: bigint | null, region: bigint | null = null, local = city) => ({
  local,
  city,
  region,
  outstation: null,
});
const CARD: Card = {
  active: true,
  courier: true,
  pickup: true,
  ownRates: rates(30_000n, 80_000n),
  trucks: [
    { vehicleClass: 'mini_truck', rates: rates(120_000n, 250_000n) },
    { vehicleClass: 'truck', rates: rates(400_000n, 700_000n) },
  ],
  prepDays: 1,
  windowFrom: 9,
  windowTo: 18,
};
const PARCEL = { maxPieceKg: 30, maxTotalKg: 100, maxLengthMm: 1_200 };
const load = (kg: number, longestMm = 600, pieceKg = 20, litres = kg): Load => ({
  weightGrams: kg * 1_000,
  volumeLitres: litres,
  longestMm,
  heaviestPieceGrams: pieceKg * 1_000,
});
const SITE = {
  unloadingBy: 'supplier' as const,
  floor: 0,
  lift: 'none' as const,
  largestVehicle: 'truck' as const,
  hoursFrom: null,
  hoursTo: null,
  instructions: null,
};
const inputs = (over: Partial<Inputs> = {}): Inputs => ({
  card: CARD,
  located: true,
  band: 'city',
  load: load(40),
  parcel: PARCEL,
  courier: {
    serviceable: true,
    freightPaise: 25_000n,
    gstPaise: 4_500n,
    promisedDate: '2026-12-03',
  },
  gstRateBps: 1_800,
  readyDate: '2026-11-30',
  sellerDate: '2026-12-01',
  counter: { opensHour: 9, closesHour: 19 },
  site: SITE,
  capacities: DEFAULT_VEHICLE_CAPACITIES,
  limits: { handPieceKg: 50, stairsLengthMm: 3_000 },
  ...over,
});
const find = (options: Option[], mode: string, vehicleClass: string | null = null) =>
  options.find((o) => o.mode === mode && o.vehicleClass === vehicleClass)!;
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? `${error.status} ${error.code}` : 'other';
  }
  return 'none';
};

describe('bands are PIN code zones (T6)', () => {
  it('reads the same code, the sorting district, the region and beyond', () => {
    expect(bandOf('560058', '560058')).toBe('local');
    expect(bandOf('560058', '560001')).toBe('city');
    expect(bandOf('560058', '562123')).toBe('region');
    expect(bandOf('560058', '400001')).toBe('outstation');
  });
  it('takes a city-wide offer as within its own city', () => {
    expect(bandOf(null, '560001')).toBe('city');
  });
});

describe('a card (T2)', () => {
  it('passes a card that offers something within bounds', () => {
    expect(cardProblems(CARD)).toEqual([]);
    expect(
      cardProblems({
        ...CARD,
        active: false,
        courier: false,
        pickup: false,
        ownRates: null,
        trucks: [],
      }),
    ).toEqual([]);
  });
  it('refuses a card in force that offers nothing', () => {
    expect(
      cardProblems({ ...CARD, courier: false, pickup: false, ownRates: null, trucks: [] }),
    ).toContain('a card in force offers at least one way');
  });
  it('refuses a window that does not open before it closes, and too many days', () => {
    expect(cardProblems({ ...CARD, windowFrom: 18, windowTo: 9 }).length).toBeGreaterThan(0);
    expect(cardProblems({ ...CARD, windowFrom: 9, windowTo: 25 }).length).toBeGreaterThan(0);
    expect(cardProblems({ ...CARD, prepDays: 8 }).length).toBeGreaterThan(0);
  });
  it('refuses a rate out of bounds, a class twice and rates with no band priced', () => {
    expect(cardProblems({ ...CARD, ownRates: rates(-1n) }).length).toBeGreaterThan(0);
    expect(cardProblems({ ...CARD, ownRates: rates(100_000_001n) }).length).toBeGreaterThan(0);
    expect(
      cardProblems({
        ...CARD,
        trucks: [
          { vehicleClass: 'truck', rates: rates(1n) },
          { vehicleClass: 'truck', rates: rates(2n) },
        ],
      }).length,
    ).toBeGreaterThan(0);
    expect(cardProblems({ ...CARD, ownRates: rates(null, null, null) }).length).toBeGreaterThan(0);
    expect(
      cardProblems({
        ...CARD,
        trucks: [{ vehicleClass: 'two_wheeler' as never, rates: rates(1n) }],
      }).length,
    ).toBeGreaterThan(0);
  });
});

describe('a courier carries parcels (T5)', () => {
  it('needs a known load within every limit', () => {
    expect(parcelReason(null, PARCEL)).toBe('load_unknown');
    expect(parcelReason(load(40), PARCEL)).toBeNull();
    expect(parcelReason(load(40, 600, 31), PARCEL)).toBe('not_parcel');
    expect(parcelReason(load(40, 1_201), PARCEL)).toBe('not_parcel');
    expect(parcelReason(load(101), PARCEL)).toBe('not_parcel');
    expect(parcelReason(load(100, 1_200, 30), PARCEL)).toBeNull();
  });
});

describe('the options a card offers (T3–T9)', () => {
  it('lists the courier, the seller, each truck and the pickup, in that order', () => {
    const options = transportOptions(inputs());
    expect(options.map((o) => `${o.mode}:${o.vehicleClass ?? ''}`)).toEqual([
      'courier:',
      'seller:',
      'truck:mini_truck',
      'truck:truck',
      'pickup:',
    ]);
  });

  it('prices the courier as Logistics quoted it, on its promise', () => {
    const courier = find(transportOptions(inputs()), 'courier');
    expect(courier).toMatchObject({
      available: true,
      reasons: [],
      freightPaise: 25_000n,
      gstPaise: 4_500n,
      totalPaise: 29_500n,
      earliestDate: '2026-12-03',
      windowFrom: null,
    });
  });

  it('prices the seller’s ways by the band, GST half-up, in the card’s window after its days', () => {
    const options = transportOptions(inputs({ gstRateBps: 1_250 }));
    // 300.00 × 12.5% = 37.50; 1,200.00 × 12.5% = 150.00
    expect(find(options, 'seller')).toMatchObject({
      available: true,
      freightPaise: 30_000n,
      gstPaise: 3_750n,
      totalPaise: 33_750n,
      earliestDate: '2026-12-01',
      windowFrom: '09:00',
      windowTo: '18:00',
    });
    expect(find(options, 'truck', 'mini_truck').totalPaise).toBe(135_000n);
    // Half-up: 333 × 18% = 59.94 → 60.
    const odd = transportOptions(inputs({ card: { ...CARD, ownRates: rates(333n) } }));
    expect(find(odd, 'seller').gstPaise).toBe(60n);
  });

  it('offers a pickup free, on the ready day, in the counter’s hours', () => {
    expect(find(transportOptions(inputs()), 'pickup')).toMatchObject({
      available: true,
      totalPaise: 0n,
      earliestDate: '2026-11-30',
      windowFrom: '09:00',
      windowTo: '19:00',
    });
  });

  it('has no courier or pickup for a city-wide offer', () => {
    const options = transportOptions(inputs({ located: false }));
    expect(find(options, 'courier')).toMatchObject({ available: false, reasons: ['no_origin'] });
    expect(find(options, 'pickup')).toMatchObject({ available: false, reasons: ['no_origin'] });
    expect(find(options, 'seller').available).toBe(true);
  });

  it('says why the courier does not take it', () => {
    expect(find(transportOptions(inputs({ load: load(500) })), 'courier').reasons).toEqual([
      'not_parcel',
    ]);
    expect(find(transportOptions(inputs({ load: null })), 'courier').reasons).toEqual([
      'load_unknown',
    ]);
    expect(find(transportOptions(inputs({ courier: null })), 'courier').reasons).toEqual([
      'not_serviceable',
    ]);
    expect(
      find(
        transportOptions(
          inputs({
            courier: { serviceable: false, freightPaise: 0n, gstPaise: 0n, promisedDate: null },
          }),
        ),
        'courier',
      ).reasons,
    ).toEqual(['not_serviceable']);
  });

  it('leaves a band the card does not price out of range', () => {
    const options = transportOptions(inputs({ band: 'outstation' }));
    expect(find(options, 'seller')).toMatchObject({ available: false, reasons: ['out_of_range'] });
    expect(find(options, 'truck', 'truck').reasons).toEqual(['out_of_range']);
    expect(find(options, 'seller').totalPaise).toBeNull();
  });

  it('checks each truck against the load and the site (T7)', () => {
    // Six-metre pipes: only the truck carries them.
    const pipes = transportOptions(inputs({ load: load(400, 6_000, 40) }));
    expect(find(pipes, 'truck', 'mini_truck')).toMatchObject({
      available: false,
      check: 'unsuitable',
    });
    expect(find(pipes, 'truck', 'mini_truck').reasons).toContain('vehicle_too_small');
    expect(find(pipes, 'truck', 'truck')).toMatchObject({ available: true, check: 'fits' });
    // A lane only a mini truck enters.
    const lane = transportOptions(inputs({ site: { ...SITE, largestVehicle: 'mini_truck' } }));
    expect(find(lane, 'truck', 'truck').reasons).toContain('vehicle_too_large_for_site');
    expect(find(lane, 'truck', 'mini_truck').available).toBe(true);
    // A site that has not said: chosen with a look.
    const unknown = find(transportOptions(inputs({ site: null })), 'truck', 'mini_truck');
    expect(unknown).toMatchObject({
      available: true,
      check: 'review',
      reasons: ['site_not_stated'],
    });
  });

  it('lists only the ways the card offers', () => {
    const options = transportOptions(
      inputs({ card: { ...CARD, courier: false, pickup: false, ownRates: null } }),
    );
    expect(options.map((o) => o.mode)).toEqual(['truck', 'truck']);
  });
});

describe('the default way (T10)', () => {
  it('takes the cheapest delivered, then the earliest, then courier, seller, trucks', () => {
    expect(defaultOption(transportOptions(inputs()))?.mode).toBe('courier');
    const heavy = transportOptions(inputs({ load: load(500) }));
    expect(defaultOption(heavy)).toMatchObject({ mode: 'seller' });
    const tie = transportOptions(
      inputs({
        card: { ...CARD, ownRates: rates(25_000n) },
        gstRateBps: 1_800,
        courier: {
          serviceable: true,
          freightPaise: 25_000n,
          gstPaise: 4_500n,
          promisedDate: '2026-12-01',
        },
      }),
    );
    expect(defaultOption(tie)?.mode).toBe('courier');
  });

  it('never picks a pickup, and none when nothing delivers', () => {
    const none = transportOptions(
      inputs({ band: 'outstation', courier: null, card: { ...CARD, trucks: [] } }),
    );
    expect(defaultOption(none)).toBeNull();
  });

  const optionArb = fc.record({
    mode: fc.constantFrom('courier', 'seller', 'truck', 'pickup'),
    vehicleClass: fc.constantFrom(...TRUCK_CLASSES),
    available: fc.boolean(),
    total: fc.bigInt({ min: 0n, max: 1_000_000n }),
    day: fc.integer({ min: 1, max: 28 }),
  });
  it('is never dearer, nor later at the same price, than another way delivered (property)', () => {
    fc.assert(
      fc.property(fc.array(optionArb, { maxLength: 8 }), (raw) => {
        const options: Option[] = raw.map((r) => ({
          mode: r.mode as Option['mode'],
          vehicleClass: r.mode === 'truck' ? r.vehicleClass : null,
          available: r.available,
          reasons: [],
          freightPaise: r.total,
          gstPaise: 0n,
          totalPaise: r.total,
          earliestDate: `2026-12-${String(r.day).padStart(2, '0')}`,
          windowFrom: null,
          windowTo: null,
          check: null,
        }));
        const chosen = defaultOption(options);
        const delivered = options.filter((o) => o.available && o.mode !== 'pickup');
        if (delivered.length === 0) return chosen === null;
        if (!chosen || !chosen.available || chosen.mode === 'pickup') return false;
        return delivered.every(
          (o) =>
            o.totalPaise! > chosen.totalPaise! ||
            (o.totalPaise === chosen.totalPaise && o.earliestDate! >= chosen.earliestDate!),
        );
      }),
    );
  });
});

describe('a choice (T10, T11)', () => {
  const options = transportOptions(inputs({ load: load(400, 6_000, 40) }));
  it('takes the way asked when on offer, else the default and says so', () => {
    expect(pickOption(options, { mode: 'truck', vehicleClass: 'truck' })).toMatchObject({
      chosen: { mode: 'truck', vehicleClass: 'truck' },
      asked: null,
    });
    const fallback = pickOption(options, { mode: 'truck', vehicleClass: 'mini_truck' });
    expect(fallback.chosen?.mode).toBe('seller');
    expect(fallback.asked).toEqual({ mode: 'truck', vehicleClass: 'mini_truck' });
    expect(pickOption(options, undefined).chosen?.mode).toBe('seller');
  });

  it('refuses at checkout a way not on offer, or at another total', () => {
    expect(
      codeOf(() =>
        assertChoice(options, { mode: 'truck', vehicleClass: 'mini_truck', totalPaise: 1n }),
      ),
    ).toBe('409 TRANSPORT_UNAVAILABLE');
    expect(
      codeOf(() => assertChoice(options, { mode: 'courier', vehicleClass: null, totalPaise: 1n })),
    ).toBe('409 TRANSPORT_UNAVAILABLE');
    expect(
      codeOf(() => assertChoice(options, { mode: 'truck', vehicleClass: 'truck', totalPaise: 1n })),
    ).toBe('409 TRANSPORT_CHANGED');
    const truck = find(options, 'truck', 'truck');
    expect(
      assertChoice(options, {
        mode: 'truck',
        vehicleClass: 'truck',
        totalPaise: truck.totalPaise!,
      }),
    ).toBe(truck);
  });
});

describe('a change after placement (T14)', () => {
  const frozen = transportOptions(inputs({ load: load(40) }));
  const base = {
    current: { mode: 'seller' as const, vehicleClass: null },
    target: { mode: 'truck' as const, vehicleClass: 'mini_truck' as const },
    options: frozen,
    status: 'confirmed' as const,
    dispatchedParts: 0,
    sharedTrip: false,
    asks: 0,
    maxAsks: 3,
    open: false,
  };
  const ask = (over: Partial<typeof base> | Record<string, unknown>) =>
    codeOf(() => assertChangeAllowed({ ...base, ...over } as typeof base));

  it('lets the buyer ask between the seller’s ways before anything leaves', () => {
    expect(ask({})).toBe('none');
    expect(ask({ status: 'paid' })).toBe('none');
    expect(
      ask({
        current: { mode: 'truck', vehicleClass: 'mini_truck' },
        target: { mode: 'seller', vehicleClass: null },
      }),
    ).toBe('none');
  });

  it('refuses a courier, a pickup or a shared trip, either way', () => {
    expect(ask({ current: { mode: 'courier', vehicleClass: null } })).toBe(
      '409 TRANSPORT_CHANGE_NOT_ALLOWED',
    );
    expect(ask({ target: { mode: 'courier', vehicleClass: null } })).toBe(
      '409 TRANSPORT_CHANGE_NOT_ALLOWED',
    );
    expect(ask({ target: { mode: 'pickup', vehicleClass: null } })).toBe(
      '409 TRANSPORT_CHANGE_NOT_ALLOWED',
    );
    expect(ask({ sharedTrip: true })).toBe('409 TRANSPORT_CHANGE_NOT_ALLOWED');
  });

  it('refuses the same way, or one not shown at placement', () => {
    expect(ask({ target: { mode: 'seller', vehicleClass: null } })).toBe('422 TRANSPORT_INVALID');
    expect(ask({ target: { mode: 'truck', vehicleClass: 'pickup_truck' } })).toBe(
      '422 TRANSPORT_INVALID',
    );
    const outOfRange = transportOptions(inputs({ band: 'outstation' }));
    expect(ask({ options: outOfRange })).toBe('422 TRANSPORT_INVALID');
  });

  it('refuses once goods left, while one is open, and past the limit', () => {
    expect(ask({ status: 'dispatched' })).toBe('409 ORDER_INVALID_STATE');
    expect(ask({ dispatchedParts: 1 })).toBe('409 ORDER_INVALID_STATE');
    expect(ask({ open: true })).toBe('409 TRANSPORT_CHANGE_OPEN');
    expect(ask({ asks: 3 })).toBe('409 TRANSPORT_CHANGE_LIMIT');
  });
});
