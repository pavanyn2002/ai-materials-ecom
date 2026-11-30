// Supplier fulfilment's rules (docs/design/supplier-fulfilment.md; plan TD-09): a site's
// facts as they may be kept, the unloading a consignment's freight includes and how the freight
// is explained, the supplier's steps on an order, and an exception's deadlines and escalation.
import { describe, expect, it } from 'vitest';
import { fulfilmentRules } from '../src/modules/commerce';

type QueueFacts = fulfilmentRules.QueueFacts;
type SiteFacts = fulfilmentRules.SiteFacts;
type UnloadingRates = fulfilmentRules.UnloadingRates;
const {
  assertClosure,
  assertExtra,
  carrierNote,
  deadlinesFrom,
  escalationDue,
  explainFreight,
  FIRST_STEP,
  freezeFreight,
  ORDER_EXCEPTION_KINDS,
  queueWork,
  recurs,
  reviewSuggested,
  siteFactsOf,
  tellsBuyer,
  unloadingCharge,
  unloadingWithGst,
  vehicleFits,
} = fulfilmentRules;

const RATES: UnloadingRates = {
  enabled: true,
  basePaise: 15_000n,
  per100KgPaise: 4_000n,
  floorBps: 2_500n,
};
const SITE: SiteFacts = {
  unloadingBy: 'supplier',
  floor: 2,
  lift: 'none',
  largestVehicle: 'three_wheeler',
  hoursFrom: '09:00',
  hoursTo: '18:00',
  instructions: 'Gate 2, behind the school.',
};
const FREIGHT = { freightPaise: 50_000n, gstRateBps: 1800, gstPaise: 9_000n };
const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('a site’s facts (F1)', () => {
  it('keeps what the site says, trimmed', () => {
    expect(
      siteFactsOf({ ...SITE, hoursFrom: ' 09:00 ', instructions: '  Gate 2, behind the school. ' }),
    ).toEqual(SITE);
    expect(
      siteFactsOf({ unloadingBy: 'buyer', floor: 0, lift: 'goods', largestVehicle: 'mini_truck' }),
    ).toEqual({
      unloadingBy: 'buyer',
      floor: 0,
      lift: 'goods',
      largestVehicle: 'mini_truck',
      hoursFrom: null,
      hoursTo: null,
      instructions: null,
    });
  });

  it('refuses what a site cannot say', () => {
    const bad = (change: Record<string, unknown>) =>
      codeOf(() => siteFactsOf({ ...SITE, ...change } as never));
    expect(bad({ unloadingBy: 'nobody' })).toBe('SITE_FACTS_INVALID');
    expect(bad({ lift: 'crane' })).toBe('SITE_FACTS_INVALID');
    expect(bad({ largestVehicle: 'ship' })).toBe('SITE_FACTS_INVALID');
    expect(bad({ floor: 1.5 })).toBe('SITE_FACTS_INVALID');
    expect(bad({ floor: 61 })).toBe('SITE_FACTS_INVALID');
    expect(bad({ floor: -6 })).toBe('SITE_FACTS_INVALID');
    expect(bad({ hoursTo: null })).toBe('SITE_FACTS_INVALID');
    expect(bad({ hoursFrom: '9am' })).toBe('SITE_FACTS_INVALID');
    expect(bad({ hoursFrom: '18:00', hoursTo: '09:00' })).toBe('SITE_FACTS_INVALID');
    expect(bad({ instructions: 'x'.repeat(501) })).toBe('SITE_FACTS_INVALID');
  });

  it('holds the floor and the instructions to the limits in force', () => {
    const limits = { maxFloor: 10, maxInstructions: 20 };
    expect(codeOf(() => siteFactsOf({ ...SITE, floor: 11 }, limits))).toBe('SITE_FACTS_INVALID');
    expect(codeOf(() => siteFactsOf(SITE, limits))).toBe('SITE_FACTS_INVALID');
    expect(siteFactsOf({ ...SITE, instructions: 'Gate 2.' }, limits).floor).toBe(2);
  });

  it('says whether the vehicle sent reaches the site', () => {
    expect(vehicleFits('two_wheeler', 'three_wheeler')).toBe(true);
    expect(vehicleFits('three_wheeler', 'three_wheeler')).toBe(true);
    expect(vehicleFits('mini_truck', 'three_wheeler')).toBe(false);
    expect(vehicleFits(null, 'three_wheeler')).toBeNull();
    expect(vehicleFits('mini_truck', undefined)).toBeNull();
  });

  it('writes the facts for the carrier’s driver, within the note’s length', () => {
    expect(carrierNote('Ring the bell.', null)).toBe('Ring the bell.');
    expect(carrierNote(null, SITE)).toBe(
      'Unloading: by the delivery crew. Floor 2, no lift. Largest vehicle: three wheeler. Deliver 09:00-18:00. Gate 2, behind the school.',
    );
    expect(carrierNote('x'.repeat(480), SITE)!.length).toBe(500);
  });
});

describe('unloading and the freight explained (F2)', () => {
  it('charges a base, each started 100 kg, and a share more per storey carried by hand', () => {
    // 200 kg at ground level: 150 + 2 × 40.
    expect(unloadingCharge(RATES, 200_000, { floor: 0, lift: 'none' })).toBe(23_000n);
    // 201 kg starts a third 100 kg.
    expect(unloadingCharge(RATES, 200_001, { floor: 0, lift: 'none' })).toBe(27_000n);
    // Two storeys by hand: half as much again.
    expect(unloadingCharge(RATES, 200_000, { floor: 2, lift: 'none' })).toBe(34_500n);
    // A passenger lift takes no materials; a goods lift does; a basement is carried too.
    expect(unloadingCharge(RATES, 200_000, { floor: 2, lift: 'passenger' })).toBe(34_500n);
    expect(unloadingCharge(RATES, 200_000, { floor: 2, lift: 'goods' })).toBe(23_000n);
    expect(unloadingCharge(RATES, 200_000, { floor: -1, lift: 'none' })).toBe(28_750n);
    // Nothing weighed is still one unit.
    expect(unloadingCharge(RATES, 0, { floor: 0, lift: 'none' })).toBe(19_000n);
    expect(codeOf(() => unloadingCharge(RATES, -1, { floor: 0, lift: 'none' }))).toBe(
      'UNLOADING_INPUT_INVALID',
    );
  });

  it('includes unloading in a platform consignment when the site’s supplier unloads', () => {
    const explained = explainFreight({
      deliveryMode: 'platform',
      freight: FREIGHT,
      weightGrams: 200_000,
      vehicleClass: 'three_wheeler',
      site: SITE,
      rates: RATES,
    });
    expect(explained).toMatchObject({
      unloading: 'included',
      carriagePaise: 50_000n,
      unloadingPaise: 34_500n,
      // 18% of 845.00.
      gstPaise: 15_210n,
      totalPaise: 99_710n,
      floorsCarried: 2,
      vehicleFits: true,
    });
    // What the carrier's own rate never has: the unloading and its GST.
    expect(unloadingWithGst(freezeFreight(explained))).toBe(34_500n + 6_210n);
  });

  it('leaves the carrier’s freight as quoted when nothing is added, and says why', () => {
    const plain = (site: SiteFacts | null, rates = RATES) =>
      explainFreight({
        deliveryMode: 'platform',
        freight: FREIGHT,
        weightGrams: 200_000,
        vehicleClass: 'mini_truck',
        site,
        rates,
      });
    for (const [explained, state] of [
      [plain(null), 'not_stated'],
      [plain({ ...SITE, unloadingBy: 'buyer' }), 'buyer'],
      [plain(SITE, { ...RATES, enabled: false }), 'not_offered'],
    ] as const) {
      expect(explained).toMatchObject({
        unloading: state,
        unloadingPaise: 0n,
        gstPaise: 9_000n,
        totalPaise: 59_000n,
      });
      expect(unloadingWithGst(freezeFreight(explained))).toBe(0n);
    }
    expect(plain(null).vehicleFits).toBeNull();
    expect(plain(SITE, { ...RATES, enabled: false }).vehicleFits).toBe(false);
  });

  it('charges nothing here for a seller’s own delivery or a pickup', () => {
    const own = explainFreight({
      deliveryMode: 'seller',
      freight: null,
      weightGrams: null,
      vehicleClass: null,
      site: SITE,
      rates: RATES,
    });
    expect(own).toMatchObject({ unloading: 'with_seller', totalPaise: 0n, unloadingPaise: 0n });
    expect(
      explainFreight({
        deliveryMode: 'pickup',
        freight: null,
        weightGrams: null,
        vehicleClass: null,
        site: SITE,
        rates: RATES,
      }).unloading,
    ).toBe('collected');
  });
});

describe('the supplier’s work on an order (F4)', () => {
  const NOW = new Date('2026-11-12T06:00:00.000Z');
  const TODAY = '2026-11-12';
  const WARN = 4 * 3_600_000;
  const order = (change: Partial<QueueFacts>): QueueFacts => ({
    status: 'confirmed',
    deliveryMode: 'platform',
    acceptBy: null,
    promisedDate: '2026-11-14',
    expectedDate: null,
    packedAt: null,
    pickedUpAt: null,
    awaitsAcknowledgment: false,
    ...change,
  });
  const work = (change: Partial<QueueFacts>) => queueWork(order(change), NOW, TODAY, WARN);

  it('asks for acceptance by its deadline, late once the warning starts', () => {
    const due = new Date('2026-11-12T12:00:00.000Z');
    expect(work({ status: 'paid', acceptBy: due })).toEqual({
      steps: ['accept'],
      dueAt: due,
      late: false,
      delayed: false,
    });
    expect(work({ status: 'paid', acceptBy: new Date('2026-11-12T09:00:00.000Z') })!.late).toBe(
      true,
    );
  });

  it('packs, then hands over, dispatches or readies by who carries it', () => {
    expect(work({})!.steps).toEqual(['pack', 'hand_over']);
    expect(work({ packedAt: NOW })!.steps).toEqual(['hand_over']);
    expect(work({ deliveryMode: 'seller' })!.steps).toEqual(['pack', 'dispatch']);
    expect(work({ deliveryMode: 'pickup', packedAt: NOW })!.steps).toEqual(['ready_for_pickup']);
    expect(work({ awaitsAcknowledgment: true })!.steps).toEqual([
      'acknowledge',
      'pack',
      'hand_over',
    ]);
  });

  it('follows a dispatched order to its delivery', () => {
    expect(work({ status: 'dispatched' })!.steps).toEqual(['in_transit']);
    expect(work({ status: 'dispatched', deliveryMode: 'seller' })!.steps).toEqual(['deliver']);
    expect(work({ status: 'dispatched', deliveryMode: 'pickup' })!.steps).toEqual([
      'await_collection',
    ]);
  });

  it('is late past the promised day, whatever date the supplier now expects', () => {
    expect(work({ promisedDate: '2026-11-12' })!.late).toBe(false);
    const late = work({ promisedDate: '2026-11-11', expectedDate: '2026-11-15' })!;
    expect(late).toMatchObject({ late: true, delayed: true });
    expect(late.dueAt).toEqual(new Date('2026-11-11T18:30:00.000Z'));
  });

  it('has nothing for an order that is over or not yet paid', () => {
    for (const status of ['pending_payment', 'delivered', 'released', 'refunded'] as const) {
      expect(work({ status })).toBeNull();
    }
  });
});

describe('an extra charge (F6)', () => {
  it('is more than nothing and within the limit', () => {
    expect(() => assertExtra({ amountPaise: 1n, maxPaise: 100n })).not.toThrow();
    expect(codeOf(() => assertExtra({ amountPaise: 0n, maxPaise: 100n }))).toBe('EXTRA_INVALID');
    expect(codeOf(() => assertExtra({ amountPaise: 101n, maxPaise: 100n }))).toBe('EXTRA_INVALID');
  });
});

describe('an order exception (F7 to F10)', () => {
  const OPENED = new Date('2026-11-12T06:00:00.000Z');
  const at = (hours: number) => new Date(OPENED.getTime() + hours * 3_600_000);

  it('has a first step for every kind, and tells the buyer of some', () => {
    for (const kind of ORDER_EXCEPTION_KINDS) expect(FIRST_STEP[kind]).toBeTruthy();
    expect(ORDER_EXCEPTION_KINDS.filter(tellsBuyer)).toEqual([
      'delivery_failed',
      'supplier_delay',
      'recipient_unavailable',
    ]);
  });

  it('sets the response and resolve deadlines from its opening', () => {
    expect(deadlinesFrom(OPENED, 4, 48)).toEqual({ respondBy: at(4), resolveBy: at(48) });
    // A resolve deadline is never before the response's.
    expect(deadlinesFrom(OPENED, 6, 2).resolveBy).toEqual(at(6));
  });

  it('escalates a missed response once, naming an absent owner', () => {
    const open = {
      ownerId: null,
      respondedAt: null,
      ...deadlinesFrom(OPENED, 4, 48),
      escalationLevel: 0,
    };
    expect(escalationDue(open, at(4))).toBeNull();
    expect(escalationDue(open, at(4.1))).toEqual({ level: 1, reason: 'unassigned' });
    expect(escalationDue({ ...open, ownerId: 'usr_1' }, at(5))).toEqual({
      level: 1,
      reason: 'no_response',
    });
    // Answered in time, or already escalated: nothing more until the resolve deadline.
    expect(escalationDue({ ...open, respondedAt: at(1) }, at(5))).toBeNull();
    expect(escalationDue({ ...open, escalationLevel: 1 }, at(5))).toBeNull();
  });

  it('escalates again when it is still open past its resolve deadline', () => {
    const open = {
      ownerId: 'usr_1',
      respondedAt: at(1),
      ...deadlinesFrom(OPENED, 4, 48),
      escalationLevel: 0,
    };
    expect(escalationDue(open, at(49))).toEqual({ level: 2, reason: 'unresolved' });
    expect(escalationDue({ ...open, escalationLevel: 2 }, at(49))).toBeNull();
    // Never answered and long past both: one level at a time, the response first.
    expect(escalationDue({ ...open, respondedAt: null }, at(49))).toEqual({
      level: 1,
      reason: 'no_response',
    });
  });

  it('opens a kind again only when it began after the last one closed', () => {
    expect(recurs(at(1), null)).toBe(true);
    expect(recurs(at(1), at(2))).toBe(false);
    expect(recurs(at(3), at(2))).toBe(true);
  });

  it('closes with a person’s resolution and evidence in words', () => {
    expect(assertClosure('date_agreed', '  Buyer agreed to the 15th by phone. ')).toBe(
      'Buyer agreed to the 15th by phone.',
    );
    expect(codeOf(() => assertClosure('cleared', 'Buyer agreed to the 15th.'))).toBe(
      'RESOLUTION_INVALID',
    );
    expect(codeOf(() => assertClosure('date_agreed', 'ok'))).toBe('EVIDENCE_REQUIRED');
  });

  it('puts a supplier to review at the threshold, never before', () => {
    expect(reviewSuggested(2, 3)).toBe(false);
    expect(reviewSuggested(3, 3)).toBe(true);
  });
});
