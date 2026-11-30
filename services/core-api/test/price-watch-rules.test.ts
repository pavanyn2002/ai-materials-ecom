// Price watch and the price-variation term (docs/design/price-watch.md §3; TP-07), pure: the
// index's weekly points from paid orders, withheld below the sample floors (W1); when a watch
// alerts (W3); a line's variation beyond its band, both ways, never larger than the whole move
// (V2); a proposed term's problems.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { priceTermRules, priceWatchRules } from '../src/modules/commerce';

const { indexPoints, isoWeekIst, median, unitPricePaise, watchMove, changeBps } = priceWatchRules;
const { variationOf, termProblems } = priceTermRules;

const FLOORS = { minOrders: 3, minBuyers: 2, minSellers: 2 };
const obs = (week: string, unit: bigint, buyer: string, seller: string) => ({
  week,
  unitPaise: unit,
  buyerKey: buyer,
  sellerOrgId: seller,
});

describe('the index (W1)', () => {
  it('reads the ISO week in IST', () => {
    // Sunday 23:00 UTC is Monday 04:30 IST: the next week.
    expect(isoWeekIst(new Date('2026-11-22T23:00:00Z'))).toBe('2026-W48');
    expect(isoWeekIst(new Date('2026-11-22T10:00:00Z'))).toBe('2026-W47');
    expect(isoWeekIst(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
  });

  it('prices a unit before GST, half-up', () => {
    expect(unitPricePaise({ taxablePaise: 100_001n, quantity: 2 })).toBe(50_001n);
    expect(median([300n, 100n, 200n])).toBe(200n);
    expect(median([100n, 201n])).toBe(151n);
  });

  it('shows a week with enough orders, buyers and sellers, and withholds one without', () => {
    const points = indexPoints(
      [
        obs('2026-W47', 46_000n, 'a', 's1'),
        obs('2026-W47', 47_000n, 'b', 's2'),
        obs('2026-W47', 48_000n, 'a', 's1'),
        obs('2026-W48', 50_000n, 'a', 's1'),
        obs('2026-W48', 51_000n, 'a', 's1'),
        obs('2026-W48', 52_000n, 'a', 's2'),
      ],
      FLOORS,
    );
    expect(points).toEqual([
      { week: '2026-W47', shown: true, medianPaise: 47_000n, orders: 3 },
      { week: '2026-W48', shown: false, orders: 3 },
    ]);
  });

  it('property: a shown median lies between the week’s lowest and highest price', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            unit: fc.bigInt({ min: 1n, max: 10_000_000n }),
            buyer: fc.constantFrom('a', 'b', 'c'),
            seller: fc.constantFrom('s1', 's2', 's3'),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        (rows) => {
          const [point] = indexPoints(
            rows.map((r) => obs('2026-W01', r.unit, r.buyer, r.seller)),
            FLOORS,
          );
          if (!point || !point.shown) return;
          const prices = rows.map((r) => r.unit);
          const min = prices.reduce((a, b) => (a < b ? a : b));
          const max = prices.reduce((a, b) => (a > b ? a : b));
          expect(point.medianPaise >= min && point.medianPaise <= max).toBe(true);
        },
      ),
    );
  });
});

describe('a watch’s alert (W3)', () => {
  const base = { paise: 50_000n, week: '2026-W40' };
  it('alerts on a move of the threshold or more, either way, in a later week only', () => {
    expect(watchMove(base, { paise: 52_500n, week: '2026-W41' }, 500)).toEqual({
      alert: true,
      changeBps: 500,
    });
    expect(watchMove(base, { paise: 46_000n, week: '2026-W41' }, 500)).toEqual({
      alert: true,
      changeBps: -800,
    });
    expect(watchMove(base, { paise: 52_000n, week: '2026-W41' }, 500)).toEqual({ alert: false });
    expect(watchMove(base, { paise: 60_000n, week: '2026-W40' }, 500)).toEqual({ alert: false });
    expect(watchMove(null, { paise: 60_000n, week: '2026-W41' }, 500)).toEqual({ alert: false });
    expect(changeBps(0n, 10n)).toBe(0);
  });
});

describe('a line’s variation (V2)', () => {
  const line = { quantity: 10, basePaise: 5_700_000n };
  it('is nothing inside the band and the excess beyond its edge outside', () => {
    expect(variationOf(line, 5_900_000n, 500).totalPaise).toBe(0n);
    // ±5% of ₹57,000 is ₹2,850: the upper edge ₹59,850; at ₹61,000 the excess is ₹1,150 a unit.
    expect(variationOf(line, 6_100_000n, 500)).toEqual({
      perUnitPaise: 115_000n,
      totalPaise: 1_150_000n,
      edgePaise: 5_985_000n,
    });
    // At ₹46,000 (the 2025 fall) the customer is owed below the lower edge of ₹54,150.
    expect(variationOf(line, 4_600_000n, 500).totalPaise).toBe(-8_150_000n);
  });

  const arbitrary = fc.record({
    base: fc.bigInt({ min: 1n, max: 100_000_000n }),
    index: fc.bigInt({ min: 1n, max: 200_000_000n }),
    quantity: fc.integer({ min: 1, max: 10_000 }),
    band: fc.integer({ min: 0, max: 2000 }),
  });

  it('property: zero inside the band, the sign of the move outside, never more than the move', () => {
    fc.assert(
      fc.property(arbitrary, ({ base, index, quantity, band }) => {
        const v = variationOf({ quantity, basePaise: base }, index, band);
        const move = (index - base) * BigInt(quantity);
        const abs = (x: bigint) => (x < 0n ? -x : x);
        expect(abs(v.totalPaise) <= abs(move)).toBe(true);
        if (v.totalPaise !== 0n) expect(v.totalPaise > 0n).toBe(move > 0n);
        if (band === 0) expect(v.totalPaise).toBe(move);
      }),
    );
  });
});

describe('a proposed term', () => {
  const line = {
    label: 'TMT bars 12 mm',
    variantId: 'var_1',
    quantity: 40,
    unit: 'NOS',
    basePaise: 70_000n,
  };
  it('names each problem', () => {
    expect(termProblems([line], 500)).toEqual([]);
    expect(termProblems([], 2500)).toEqual([
      { line: null, problem: 'lines' },
      { line: null, problem: 'band' },
    ]);
    expect(termProblems([line, { ...line, label: 'x', quantity: 0, basePaise: 0n }], 500)).toEqual([
      { line: 2, problem: 'label' },
      { line: 2, problem: 'quantity' },
      { line: 2, problem: 'base' },
      { line: 2, problem: 'repeated' },
    ]);
  });
});
