// Offers and the buy box, pure (docs/design/offers.md §1, §3, §4): the plan's verify as a
// property test (the buy box picks in the documented order, ties fall to the offer id, ineligible
// offers never win), the low-stock step, an offer's own checks and the file sync's reader.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  landedPaise,
  lowStockStep,
  mrpLevies,
  mrpPrice,
  offerProblems,
  rankBuyBox,
  ratingTenths,
  readOfferCsv,
  MAX_SYNC_ROWS,
  type BuyBoxCandidate,
  type OfferTerms,
} from '../src/modules/commerce';
import type { LevyCharge } from '../src/modules/pricing';

const offer = (over: Partial<BuyBoxCandidate> = {}): BuyBoxCandidate => ({
  offerId: 'cpi_0001',
  sellerOrgId: 'org_a',
  pricePaise: 100_000n,
  minQuantity: 1,
  maxQuantity: null,
  stockTracked: false,
  available: 0,
  leadDays: 1,
  transitDays: 0,
  offerActive: true,
  locationActive: true,
  sellerEligible: true,
  variantSellable: true,
  rating: { average: null, count: 0 },
  ...over,
});

// The documented order, written out again independently of the code (offers.md §1).
const NEUTRAL = 30;
const ratingKey = (o: BuyBoxCandidate) =>
  o.rating.count >= 3 && o.rating.average !== null ? Math.round(o.rating.average * 10) : NEUTRAL;
const documentedKey = (o: BuyBoxCandidate): (bigint | number | string)[] => [
  o.pricePaise,
  o.leadDays + (o.transitDays ?? 0),
  -ratingKey(o),
  o.stockTracked ? -o.available : Number.NEGATIVE_INFINITY,
  o.offerId,
];
const byDocumentedOrder = (a: BuyBoxCandidate, b: BuyBoxCandidate) => {
  const x = documentedKey(a);
  const y = documentedKey(b);
  for (let i = 0; i < x.length; i += 1) {
    if (x[i]! < y[i]!) return -1;
    if (x[i]! > y[i]!) return 1;
  }
  return 0;
};
const eligible = (o: BuyBoxCandidate, quantity: number) =>
  o.offerActive &&
  o.locationActive &&
  o.sellerEligible &&
  o.variantSellable &&
  o.transitDays !== null &&
  quantity >= o.minQuantity &&
  (o.maxQuantity === null || quantity <= o.maxQuantity) &&
  (!o.stockTracked || o.available >= quantity);

const mostly = (p: number) =>
  fc.oneof(
    { arbitrary: fc.constant(true), weight: p },
    { arbitrary: fc.constant(false), weight: 1 },
  );

/** Offers drawn from few values, so ties on every step happen often. */
const candidates = fc
  .uniqueArray(fc.integer({ min: 0, max: 9999 }), { minLength: 0, maxLength: 12 })
  .chain((ids) =>
    fc.tuple(
      ...ids.map((n) =>
        fc.record({
          offerId: fc.constant(`cpi_${String(n).padStart(4, '0')}`),
          sellerOrgId: fc.constantFrom('org_a', 'org_b', 'org_c'),
          pricePaise: fc.constantFrom(90_000n, 100_000n, 110_000n),
          minQuantity: fc.integer({ min: 1, max: 3 }),
          maxQuantity: fc.option(fc.integer({ min: 2, max: 10 }), { nil: null }),
          stockTracked: fc.boolean(),
          available: fc.integer({ min: 0, max: 8 }),
          leadDays: fc.integer({ min: 0, max: 2 }),
          transitDays: fc.option(fc.integer({ min: 0, max: 1 }), { nil: null, freq: 6 }),
          offerActive: mostly(6),
          locationActive: mostly(8),
          sellerEligible: mostly(6),
          variantSellable: mostly(10),
          rating: fc.record({
            average: fc.option(
              fc.integer({ min: 10, max: 50 }).map((n) => n / 10),
              { nil: null },
            ),
            count: fc.integer({ min: 0, max: 5 }),
          }),
        }),
      ),
    ),
  );

const ranked = (box: ReturnType<typeof rankBuyBox>) =>
  [box.winner, ...box.others].filter((o) => o !== null).map((o) => o.offerId);

describe('the buy box (offers.md §1, the plan’s verify)', () => {
  it('property: the winner and the others follow the documented order; the excluded never win', () => {
    fc.assert(
      fc.property(candidates, fc.integer({ min: 1, max: 6 }), (offers, quantity) => {
        const box = rankBuyBox(offers, quantity);
        const expected = offers
          .filter((o) => eligible(o, quantity))
          .sort(byDocumentedOrder)
          .map((o) => o.offerId);
        expect(ranked(box)).toEqual(expected);
        expect(box.winner?.offerId ?? null).toBe(expected[0] ?? null);
        // Every excluded offer is ineligible, with at least one reason, and appears nowhere else.
        const excluded = box.excluded.map((e) => e.offer.offerId);
        expect(new Set([...excluded, ...expected]).size).toBe(offers.length);
        for (const { offer: o, reasons } of box.excluded) {
          expect(eligible(o, quantity)).toBe(false);
          expect(reasons.length).toBeGreaterThan(0);
        }
        // The winner beats every other eligible offer.
        for (const other of box.others) expect(byDocumentedOrder(box.winner!, other)).toBe(-1);
      }),
      { numRuns: 500 },
    );
  });

  it('property: the input’s order never changes the result', () => {
    fc.assert(
      fc.property(
        candidates.chain((offers) =>
          fc.tuple(
            fc.constant(offers),
            fc.shuffledSubarray(offers, { minLength: offers.length, maxLength: offers.length }),
          ),
        ),
        fc.integer({ min: 1, max: 6 }),
        ([offers, shuffled], quantity) => {
          const a = rankBuyBox(offers, quantity);
          const b = rankBuyBox(shuffled, quantity);
          expect(ranked(b)).toEqual(ranked(a));
          expect(b.excluded.map((e) => e.offer.offerId).sort()).toEqual(
            a.excluded.map((e) => e.offer.offerId).sort(),
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it('property: offers equal on every step fall to the lower offer id', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 9999 }), { minLength: 2, maxLength: 8 }),
        (ids) => {
          const offers = ids.map((n) => offer({ offerId: `cpi_${String(n).padStart(4, '0')}` }));
          const lowest = [...offers.map((o) => o.offerId)].sort()[0];
          expect(rankBuyBox(offers, 1).winner?.offerId).toBe(lowest);
        },
      ),
    );
  });

  it('decides each step only when the earlier ones tie', () => {
    const cheap = offer({ offerId: 'cpi_9', pricePaise: 99_000n, leadDays: 9 });
    const fast = offer({ offerId: 'cpi_8', leadDays: 0 });
    const rated = offer({ offerId: 'cpi_7', rating: { average: 4.6, count: 3 } });
    const deep = offer({ offerId: 'cpi_6', stockTracked: true, available: 50 });
    const shallow = offer({ offerId: 'cpi_5', stockTracked: true, available: 5 });
    const untracked = offer({ offerId: 'cpi_4' });
    expect(rankBuyBox([fast, cheap], 1).winner?.offerId).toBe('cpi_9');
    expect(rankBuyBox([rated, fast], 1).winner?.offerId).toBe('cpi_8');
    expect(rankBuyBox([deep, rated], 1).winner?.offerId).toBe('cpi_7');
    expect(rankBuyBox([shallow, deep], 1).winner?.offerId).toBe('cpi_6');
    // Untracked says it is always available: deeper than any count.
    expect(rankBuyBox([deep, untracked], 1).winner?.offerId).toBe('cpi_4');
    expect(rankBuyBox([deep, shallow], 1).others.map((o) => o.offerId)).toEqual(['cpi_5']);
    // Transit (Logistics) adds to the lead days.
    const near = offer({ offerId: 'cpi_3', leadDays: 2, transitDays: 0 });
    const far = offer({ offerId: 'cpi_2', leadDays: 1, transitDays: 2 });
    expect(rankBuyBox([far, near], 1).winner).toMatchObject({ offerId: 'cpi_3', deliveryDays: 2 });
  });

  it('names every reason an offer cannot win', () => {
    const box = rankBuyBox(
      [
        offer({
          offerId: 'cpi_1',
          offerActive: false,
          locationActive: false,
          sellerEligible: false,
          variantSellable: false,
          transitDays: null,
        }),
        offer({ offerId: 'cpi_2', minQuantity: 5 }),
        offer({ offerId: 'cpi_3', maxQuantity: 2 }),
        offer({ offerId: 'cpi_4', stockTracked: true, available: 2 }),
        offer({ offerId: 'cpi_5', stockTracked: true, available: 3 }),
      ],
      3,
    );
    expect(box.excluded.map((e) => [e.offer.offerId, e.reasons])).toEqual([
      [
        'cpi_1',
        [
          'offer_withdrawn',
          'location_closed',
          'seller_ineligible',
          'variant_unavailable',
          'not_serviceable',
        ],
      ],
      ['cpi_2', ['below_minimum']],
      ['cpi_3', ['above_maximum']],
      ['cpi_4', ['out_of_stock']],
    ]);
    expect(box.winner?.offerId).toBe('cpi_5');
    expect(rankBuyBox([], 1)).toEqual({ winner: null, others: [], excluded: [] });
  });

  it('rates a seller from 3 published reviews; fewer is neutral at 3.0', () => {
    expect(ratingTenths({ average: 4.4, count: 3 })).toBe(44);
    expect(ratingTenths({ average: 4.9, count: 2 })).toBe(30);
    expect(ratingTenths({ average: null, count: 0 })).toBe(30);
    expect(ratingTenths({ average: 2.5, count: 10 })).toBe(25);
  });
});

describe('the landed price with a PIN code (storefront-gaps.md G4)', () => {
  it('ranks by price plus freight per unit, and by price alone where no freight is known', () => {
    const cheapFar = offer({ offerId: 'cpi_a', pricePaise: 100_000n, freightPaise: 60_000n });
    const dearNear = offer({ offerId: 'cpi_b', pricePaise: 102_000n, freightPaise: 0n });
    // 10 boxes: ₹1,000 + ₹600/10 = ₹1,060 against ₹1,020 delivered by the seller.
    const box = rankBuyBox([cheapFar, dearNear], 10);
    expect(box.winner?.offerId).toBe('cpi_b');
    expect([box.winner?.landedPaise, box.others[0]?.landedPaise]).toEqual([102_000n, 106_000n]);
    // Without quotes the order is the price's (O5).
    const plain = rankBuyBox(
      [offer({ offerId: 'cpi_a' }), offer({ offerId: 'cpi_b', pricePaise: 102_000n })],
      10,
    );
    expect(plain.winner?.offerId).toBe('cpi_a');
    // An unquoted offer competes on its price; rounding goes up to the paisa.
    expect(landedPaise({ pricePaise: 100n, freightPaise: 10n }, 3)).toBe(104n);
    expect(landedPaise({ pricePaise: 100n, freightPaise: null }, 3)).toBe(100n);
  });

  it('never lets an unquoted offer win on its bare price while others carry freight', () => {
    // Quoted at ₹1,000 + ₹200/unit; an unquoted ₹1,050 ranks with the highest freight seen.
    const quoted = offer({ offerId: 'cpi_a', pricePaise: 100_000n, freightPaise: 200_000n });
    const unquoted = offer({
      offerId: 'cpi_b',
      pricePaise: 105_000n,
      estimatedFreightPaise: 200_000n,
    });
    const box = rankBuyBox([quoted, unquoted], 10);
    expect(box.winner?.offerId).toBe('cpi_a');
    expect(box.others[0]?.landedPaise).toBe(125_000n);
  });
});

describe('low-stock alerts (O7)', () => {
  const state = (onHand: number, alerted: boolean, threshold: number | null = 10) => ({
    stockTracked: true,
    stockOnHand: onHand,
    lowStockThreshold: threshold,
    lowStockAlertedAt: alerted ? new Date() : null,
  });
  it('alerts once at or below the threshold and re-arms only above it', () => {
    expect(lowStockStep(state(11, false))).toBeNull();
    expect(lowStockStep(state(10, false))).toBe('alert');
    expect(lowStockStep(state(3, true))).toBeNull();
    expect(lowStockStep(state(10, true))).toBeNull();
    expect(lowStockStep(state(11, true))).toBe('reset');
    // No threshold, or untracked stock: nothing to alert, and a stale alert is cleared.
    expect(lowStockStep(state(0, false, null))).toBeNull();
    expect(lowStockStep(state(0, true, null))).toBe('reset');
    expect(lowStockStep({ ...state(0, false), stockTracked: false })).toBeNull();
  });

  it('property: along any run of stock levels, alerts and crossings below match one to one', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.array(fc.integer({ min: 0, max: 30 }), { maxLength: 40 }),
        (threshold, levels) => {
          let alertedAt: Date | null = null;
          let alerts = 0;
          let crossings = 0;
          let wasLow = false;
          for (const onHand of levels) {
            const step = lowStockStep({
              stockTracked: true,
              stockOnHand: onHand,
              lowStockThreshold: threshold,
              lowStockAlertedAt: alertedAt,
            });
            if (step === 'alert') {
              alerts += 1;
              alertedAt = new Date();
            } else if (step === 'reset') alertedAt = null;
            const low = onHand <= threshold;
            if (low && !wasLow) crossings += 1;
            wasLow = low;
          }
          expect(alerts).toBe(crossings);
        },
      ),
    );
  });
});

describe('an offer’s own checks (O2, O10)', () => {
  const terms = (over: Partial<OfferTerms> = {}): OfferTerms => ({
    pricePaise: 100_000n,
    mrpPaise: null,
    unit: 'BOX',
    leadDays: 1,
    minQuantity: 1,
    maxQuantity: null,
    stock: null,
    lowStockThreshold: null,
    status: 'active',
    ...over,
  });
  const codes = (
    t: OfferTerms,
    ctx: { gstRateBps: number | undefined; reserved: number } = { gstRateBps: 1800, reserved: 0 },
  ) => offerProblems(t, ctx).map((p) => p.code);

  it('accepts a sound offer', () => {
    expect(codes(terms())).toEqual([]);
    expect(
      codes(terms({ stock: 5, lowStockThreshold: 2, maxQuantity: 5, mrpPaise: 118_000n })),
    ).toEqual([]);
  });

  it('keeps the price with GST at or under the MRP', () => {
    // ₹1,000 + 18% = ₹1,180.
    expect(codes(terms({ mrpPaise: 117_999n }))).toEqual(['above_mrp']);
    expect(codes(terms({ mrpPaise: 118_000n }))).toEqual([]);
    // Without a GST rate the price alone is held to it.
    expect(codes(terms({ mrpPaise: 99_999n }), { gstRateBps: undefined, reserved: 0 })).toEqual([
      'above_mrp',
    ]);
    expect(codes(terms({ mrpPaise: 0n }))).toEqual(['mrp_invalid']);
  });

  /** 1% of the value plus ₹5 a box (R3-16). */
  const CESS: LevyCharge = {
    code: 'CESS',
    computation: 'ad_valorem_plus_specific',
    base: 'taxable_value',
    rateBps: 100n,
    specificPaise: 500n,
    uqc: 'BOX',
    rateId: 'tlr_01M4T0000000000000000000AA',
    settingRowId: 'cfv_01M4T0000000000000000000AA',
  };

  it('keeps the price with GST and the levies in force at or under the MRP (R3-16)', () => {
    const withCess = (t: OfferTerms, levies: readonly LevyCharge[] | null | undefined) =>
      offerProblems(t, { gstRateBps: 1800, levies, reserved: 0 });
    // ₹1,000 + 18% GST + 1% cess + ₹5 a box = ₹1,195: the MRP includes every tax.
    expect(mrpPrice(100_000n, 1800, [CESS], 'BOX')).toEqual({
      totalPaise: 119_500n,
      levied: true,
    });
    const above = withCess(terms({ mrpPaise: 118_000n }), [CESS]);
    expect(above.map((p) => p.code)).toEqual(['above_mrp']);
    expect(above[0]?.message).toContain('GST and levies (119500 paise)');
    expect(withCess(terms({ mrpPaise: 119_499n }), [CESS]).map((p) => p.code)).toEqual([
      'above_mrp',
    ]);
    expect(withCess(terms({ mrpPaise: 119_500n }), [CESS])).toEqual([]);
    // Without a GST rate the price and the levies alone are held to it.
    expect(
      offerProblems(terms({ mrpPaise: 101_499n }), {
        gstRateBps: undefined,
        levies: [CESS],
        reserved: 0,
      }).map((p) => p.code),
    ).toEqual(['above_mrp']);
    // Unchanged: no levy, or none in force, is the GST check it was.
    for (const levies of [undefined, []]) {
      expect(withCess(terms({ mrpPaise: 118_000n }), levies)).toEqual([]);
      expect(mrpPrice(100_000n, 1800, levies, 'BOX')).toEqual({
        totalPaise: 118_000n,
        levied: false,
      });
    }
    // A levy that cannot be priced in the unit adds nothing: the offer is not sold until it can.
    expect(withCess(terms({ mrpPaise: 118_000n }), null)).toEqual([]);
  });

  it('asks Pricing for the levies once per HSN and unit (no query per row)', async () => {
    const asked: string[] = [];
    const port = async (hsn: string, unit: string) => {
      asked.push(`${hsn}|${unit}`);
      if (unit === 'NOS') return undefined;
      return unit === 'BOX' ? [CESS] : [];
    };
    const at = new Date('2026-10-14T06:00:00.000Z');
    const levies = mrpLevies(port, at);
    const found = await Promise.all([
      levies('69072100', 'BOX'),
      levies('69072100', 'BOX'),
      levies('69072100', 'BAG'),
      levies('69072100', 'NOS'),
      levies('69072100', 'BOX'),
      levies('3214', 'BAG'),
    ]);
    expect(found).toEqual([[CESS], [CESS], [], null, [CESS], []]);
    expect(asked).toEqual(['69072100|BOX', '69072100|BAG', '69072100|NOS', '3214|BAG']);
    // Without Pricing's port there are none.
    expect(await mrpLevies(undefined, at)('69072100', 'BOX')).toEqual([]);
  });

  it('names each problem with quantities, lead days and stock', () => {
    const problems = offerProblems(
      terms({
        pricePaise: 0n,
        leadDays: 61,
        minQuantity: 0,
        maxQuantity: 0,
        stock: -1,
        lowStockThreshold: -1,
      }),
      { gstRateBps: 1800, reserved: 0 },
    );
    expect(problems.map((p) => [p.field, p.code])).toEqual([
      ['price', 'price_invalid'],
      ['lead_days', 'lead_days_invalid'],
      ['min_quantity', 'min_quantity_invalid'],
      ['max_quantity', 'max_quantity_invalid'],
      ['stock', 'stock_invalid'],
      ['low_stock_at', 'low_stock_at_invalid'],
    ]);
    expect(problems.every((p) => p.message.length > 10)).toBe(true);
    expect(codes(terms({ minQuantity: 5, maxQuantity: 4 }))).toEqual(['max_below_min']);
    expect(codes(terms({ lowStockThreshold: 3 }))).toEqual(['low_stock_untracked']);
    // Held units must finish before stock goes below them, or tracking stops.
    expect(codes(terms({ stock: 4 }), { gstRateBps: 1800, reserved: 5 })).toEqual([
      'stock_below_reserved',
    ]);
    expect(codes(terms({ stock: null }), { gstRateBps: 1800, reserved: 5 })).toEqual([
      'stock_below_reserved',
    ]);
  });
});

describe('the file sync’s reader (offers.md §4)', () => {
  const HEADER = 'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity';

  it('reads a header in any order and a row’s whole state, blanks as defaults', () => {
    const { rows, problems } = readOfferCsv(
      [
        ' Location Code , SKU ,Price,Stock,Unit,Low_Stock_At',
        'blr-1,tile-600-gry,"1,000.50",40,box,5',
        'BLR-1,ADH-20,400,,,',
        '',
      ].join('\n'),
    );
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      {
        line: 2,
        sku: 'TILE-600-GRY',
        locationCode: 'BLR-1',
        problems: [],
        terms: {
          pricePaise: 100_050n,
          mrpPaise: null,
          unit: 'BOX',
          leadDays: 1,
          minQuantity: 1,
          maxQuantity: null,
          stock: 40,
          lowStockThreshold: 5,
          status: 'active',
        },
      },
      {
        line: 3,
        sku: 'ADH-20',
        locationCode: 'BLR-1',
        problems: [],
        terms: {
          pricePaise: 40_000n,
          mrpPaise: null,
          unit: null,
          leadDays: 1,
          minQuantity: 1,
          maxQuantity: null,
          stock: null,
          lowStockThreshold: null,
          status: 'active',
        },
      },
    ]);
  });

  it('reports every problem of each row, and a pair once per file', () => {
    const { rows } = readOfferCsv(
      [
        `${HEADER},status`,
        'TILE-600-BLK,BLR-1,abc,12.345,-3,soon,one,x,maybe',
        'TILE-600-GRY,BLR-1,10,,,,,,',
        'TILE-600-GRY,BLR-1,10,,,,,,',
        '?,bad code!,10,,,,,,,extra',
      ].join('\n'),
    );
    expect(rows.map((r) => [r.line, r.problems.map((p) => p.field)])).toEqual([
      [2, ['price', 'mrp', 'stock', 'lead_days', 'min_quantity', 'max_quantity', 'status']],
      [3, []],
      [4, ['sku']],
      [5, ['row', 'sku', 'location_code']],
    ]);
    expect(rows[2]!.problems[0]!.message).toContain('line 3');
    expect(rows[0]!.terms).toBeNull();
  });

  it('refuses a file it cannot read as a whole', () => {
    const fields = (text: string) => readOfferCsv(text).problems.map((p) => p.code);
    expect(fields('')).toEqual(['empty']);
    expect(fields('sku,price\nA-1,10')).toEqual(['missing_column']);
    expect(fields('sku,location_code,price,colour\nTILE-1,B,10,red')).toEqual(['unknown_column']);
    expect(fields('sku,location_code,price,price\nTILE-1,B,10,10')).toEqual(['duplicate_column']);
    expect(fields('sku,location_code,price')).toEqual(['no_rows']);
    const many = [HEADER, ...Array.from({ length: MAX_SYNC_ROWS + 1 }, () => 'A-1,B,1')];
    expect(fields(many.join('\n'))).toEqual(['too_many_rows']);
    // Tab-separated, as pasted from a spreadsheet.
    expect(readOfferCsv('sku\tlocation_code\tprice\nTILE-1\tB\t10').rows[0]?.problems).toEqual([]);
  });
});
