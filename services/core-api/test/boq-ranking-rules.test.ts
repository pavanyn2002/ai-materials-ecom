// Whole-BOQ supplier ranking's rules (docs/design/boq-ranking.md R4, R6, R7; TD-29),
// pure: a line's candidates scored on cost, delivery against need-by, rating and stock under the
// weights and put in order; freight shared by value adding up exactly; each seller's reach.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boqRankingRules } from '../src/modules/commerce';

const { scoreLine, sellerReach, shareByValue, stockPart, FULL } = boqRankingRules;
const WEIGHTS = { costBps: 6000, deliveryBps: 2000, ratingBps: 1000, stockBps: 1000 };

const candidate = (
  offerId: string,
  landedPaise: bigint,
  over: Partial<Parameters<typeof scoreLine>[0][number]> = {},
) => ({
  offerId,
  landedPaise,
  deliveryDays: 3,
  onTime: null as boolean | null,
  ratingTenths: 40,
  stockFreshness: 'confirmed' as const,
  ...over,
});

describe('scoreLine (R6)', () => {
  it('scores each part out of 10,000 and weighs them as stated', () => {
    const [cheap, dear] = scoreLine(
      [candidate('o2', 120_000n), candidate('o1', 100_000n)],
      WEIGHTS,
    );
    expect(cheap).toMatchObject({
      offerId: 'o1',
      parts: { cost: FULL, delivery: FULL, rating: 8000, stock: FULL },
      // (10,000 × 6,000 + 10,000 × 2,000 + 8,000 × 1,000 + 10,000 × 1,000) ÷ 10,000
      score: 9800,
    });
    // 1,00,000 ÷ 1,20,000 of the cost part.
    expect(dear).toMatchObject({ offerId: 'o2', parts: { cost: 8333 }, score: 8799 });
  });

  it('weighs delivery against need-by: late scores nothing for it', () => {
    const [onTime, late] = scoreLine(
      [
        candidate('late', 95_000n, { onTime: false, deliveryDays: 9 }),
        candidate('ontime', 100_000n, { onTime: true, deliveryDays: 4 }),
      ],
      WEIGHTS,
    );
    expect(onTime!.offerId).toBe('ontime');
    expect(late!.parts.delivery).toBe(0);
    expect(onTime!.parts.delivery).toBe(FULL);
  });

  it('without need-by, the fastest promise scores in full and slower ones less', () => {
    const ranked = scoreLine(
      [
        candidate('slow', 100_000n, { deliveryDays: 7 }),
        candidate('fast', 100_000n, { deliveryDays: 1 }),
      ],
      { costBps: 0, deliveryBps: 1, ratingBps: 0, stockBps: 0 },
    );
    expect(ranked.map((r) => [r.offerId, r.parts.delivery])).toEqual([
      ['fast', FULL],
      ['slow', 2500],
    ]);
  });

  it('halves the stock part for an untracked or stale count', () => {
    expect(stockPart('confirmed')).toBe(FULL);
    expect(stockPart('untracked')).toBe(5000);
    expect(stockPart('stale')).toBe(5000);
  });

  it('with weights of nothing, orders by landed cost, then promise, then id', () => {
    const ranked = scoreLine(
      [
        candidate('b', 100_000n, { deliveryDays: 2 }),
        candidate('a', 100_000n, { deliveryDays: 2 }),
        candidate('c', 90_000n),
      ],
      { costBps: 0, deliveryBps: 0, ratingBps: 0, stockBps: 0 },
    );
    expect(ranked.map((r) => [r.offerId, r.score])).toEqual([
      ['c', 0],
      ['a', 0],
      ['b', 0],
    ]);
  });

  it('keeps every score within 0–10,000 and the best first (property)', () => {
    const arb = fc.array(
      fc.record({
        offerId: fc.string({ minLength: 1, maxLength: 4 }),
        landedPaise: fc.bigInt({ min: 1n, max: 10_000_000n }),
        deliveryDays: fc.integer({ min: 0, max: 30 }),
        onTime: fc.constantFrom(null, true, false),
        ratingTenths: fc.integer({ min: 0, max: 50 }),
        stockFreshness: fc.constantFrom('untracked', 'unconfirmed', 'confirmed', 'stale' as const),
      }),
      { minLength: 1, maxLength: 12 },
    );
    const weights = fc.record({
      costBps: fc.integer({ min: 0, max: 10_000 }),
      deliveryBps: fc.integer({ min: 0, max: 10_000 }),
      ratingBps: fc.integer({ min: 0, max: 10_000 }),
      stockBps: fc.integer({ min: 0, max: 10_000 }),
    });
    fc.assert(
      fc.property(arb, weights, (cs, w) => {
        const ranked = scoreLine(cs, w);
        return (
          ranked.length === cs.length &&
          ranked.every((r) => r.score >= 0 && r.score <= FULL) &&
          ranked.every((r, i) => i === 0 || ranked[i - 1]!.score >= r.score)
        );
      }),
    );
  });
});

describe('shareByValue (R4)', () => {
  it('shares by value and adds up exactly', () => {
    expect(shareByValue(1000n, [1n, 1n, 1n])).toEqual([334n, 333n, 333n]);
    expect(shareByValue(11_800n, [300_000n, 100_000n])).toEqual([8850n, 2950n]);
    expect(shareByValue(0n, [5n, 5n])).toEqual([0n, 0n]);
    expect(shareByValue(7n, [0n, 0n])).toEqual([4n, 3n]);
    expect(shareByValue(5n, [])).toEqual([]);
  });

  it('always adds up to the amount, none negative (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.array(fc.bigInt({ min: 0n, max: 5_000_000n }), { minLength: 1, maxLength: 30 }),
        (amount, values) => {
          const shares = shareByValue(amount, values);
          return shares.reduce((a, b) => a + b, 0n) === amount && shares.every((s) => s >= 0n);
        },
      ),
    );
  });
});

describe('sellerReach (R7)', () => {
  it("names each seller's best offer per line it can supply, most lines first", () => {
    const reach = sellerReach([
      {
        variantId: 'v1',
        ranked: [
          { offerId: 'a1', sellerOrgId: 'A', landedPaise: 100n },
          { offerId: 'b1', sellerOrgId: 'B', landedPaise: 110n },
          { offerId: 'a1x', sellerOrgId: 'A', landedPaise: 120n },
        ],
      },
      { variantId: 'v2', ranked: [{ offerId: 'a2', sellerOrgId: 'A', landedPaise: 50n }] },
      { variantId: 'v3', ranked: [] },
    ]);
    expect(reach).toEqual([
      {
        sellerOrgId: 'A',
        lines: [
          { variantId: 'v1', offerId: 'a1', landedPaise: 100n },
          { variantId: 'v2', offerId: 'a2', landedPaise: 50n },
        ],
        landedPaise: 150n,
        coversAll: true,
      },
      {
        sellerOrgId: 'B',
        lines: [{ variantId: 'v1', offerId: 'b1', landedPaise: 110n }],
        landedPaise: 110n,
        coversAll: false,
      },
    ]);
  });
});
