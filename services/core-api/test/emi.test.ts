// EMI arithmetic and no-cost EMI (docs/design/financing.md §4, F1, F2): property tests for the
// subvention and the instalment, a worked example, and Pricing's evaluation of a no-cost EMI
// promotion (after the other promotions, within its limits, for its plan lengths only).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  checkTerms,
  emiEstimate,
  evaluate,
  instalmentPaise,
  subventionPaise,
  type PromotionLimits,
  type PromotionTerms,
} from '../src/modules/pricing';

const plan = (tenureMonths: number, annualRateBps: number) => ({ tenureMonths, annualRateBps });

describe('the subvention (F1, F2)', () => {
  it('lets the customer repay the goods in n instalments, at most n paise of rounding over', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 300_000n, max: 10_000_000_000n }),
        fc.constantFrom(3, 6, 9, 12, 18, 24),
        fc.integer({ min: 1, max: 3_600 }),
        (goods, n, bps) => {
          const s = subventionPaise(goods, plan(n, bps));
          expect(s).toBeGreaterThan(0n);
          expect(s).toBeLessThan(goods);
          const repaid = instalmentPaise(goods - s, plan(n, bps)) * BigInt(n);
          // The bank's instalment on what it lends repays the goods' price, rounded up a paisa
          // an instalment at most; never less than the price.
          expect(repaid).toBeGreaterThanOrEqual(goods - BigInt(n));
          expect(repaid).toBeLessThanOrEqual(goods + BigInt(n));
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is zero at 0%, and grows with the rate and the length', () => {
    expect(subventionPaise(10_000_000n, plan(6, 0))).toBe(0n);
    expect(subventionPaise(0n, plan(6, 1500))).toBe(0n);
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1_000_000n, max: 1_000_000_000n }),
        fc.integer({ min: 100, max: 3_000 }),
        (goods, bps) => {
          expect(subventionPaise(goods, plan(6, bps + 100))).toBeGreaterThanOrEqual(
            subventionPaise(goods, plan(6, bps)),
          );
          expect(subventionPaise(goods, plan(12, bps))).toBeGreaterThan(
            subventionPaise(goods, plan(6, bps)),
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it('matches the worked example: ₹1,00,000 over 6 months at 15%', () => {
    // The bank lends ₹95,766.83 at 1.25% a month; six instalments of ₹16,666.67 repay ₹1,00,000.
    expect(subventionPaise(10_000_000n, plan(6, 1500))).toBe(423_317n);
    expect(instalmentPaise(10_000_000n - 423_317n, plan(6, 1500))).toBe(1_666_667n);
    expect(emiEstimate(10_000_000n, plan(6, 1500))).toEqual({
      tenureMonths: 6,
      annualRateBps: 1500,
      monthlyPaise: 1_740_339n,
      totalPaise: 10_442_034n,
      interestPaise: 442_034n,
    });
    // At 0% the instalment is the price split, rounded up.
    expect(instalmentPaise(1_000n, plan(3, 0))).toBe(334n);
  });

  it('refuses a plan outside 1–120 months or 0–100%', () => {
    expect(() => subventionPaise(1_000n, plan(0, 1500))).toThrow(RangeError);
    expect(() => instalmentPaise(1_000n, plan(6, 10_001))).toThrow(RangeError);
  });
});

const AT = new Date('2026-10-18T10:00:00.000Z');
const START = new Date('2026-10-01T00:00:00.000Z');
const END = new Date('2026-11-01T00:00:00.000Z');
const noCost = (over: Partial<PromotionTerms> = {}): PromotionTerms => ({
  id: 'prm_nocost',
  kind: 'no_cost_emi',
  name: 'No-cost EMI on tiles',
  code: null,
  benefit: { kind: 'subvention', tenures: [3, 6] },
  minGoodsPaise: 0n,
  scope: {},
  startsAt: START,
  endsAt: END,
  status: 'active',
  ownerRef: null,
  ...over,
});
const tenPercent: PromotionTerms = {
  ...noCost(),
  id: 'prm_auto',
  kind: 'automatic',
  name: 'Ten percent off',
  benefit: { kind: 'percent', bps: 1000, capPaise: null },
};
const roomy = (budgetPaise = 10n ** 12n): PromotionLimits => ({
  perCustomer: 1,
  totalUses: null,
  usesSoFar: 0,
  budgetPaise,
  committedPaise: 0n,
});
const buyer = { id: 'usr_buyer', firstOrder: false, usesOf: () => 0 };
const lines = [
  { key: 'A|v1', orderKey: 'A', grossPaise: 6_000_000n, categoryIds: ['cat_tiles'], brand: 'K' },
  { key: 'B|v2', orderKey: 'B', grossPaise: 4_000_000n, categoryIds: ['cat_paint'], brand: 'A' },
];
const run = (
  promotions: PromotionTerms[],
  emi?: { tenureMonths: number; annualRateBps: number },
  limits = new Map(promotions.map((p) => [p.id, roomy()])),
) =>
  evaluate({
    lines,
    promotions,
    limits,
    customer: buyer,
    coupon: null,
    at: AT,
    ...(emi ? { emi } : {}),
  });

describe('a no-cost EMI promotion in the evaluation (financing.md §4)', () => {
  it('pays the plan’s interest on the eligible goods: contribution = subvention (F1)', () => {
    const result = run([noCost()], plan(6, 1500));
    const applied = result.applied.find((a) => a.kind === 'no_cost_emi')!;
    expect(applied.amountPaise).toBe(subventionPaise(10_000_000n, plan(6, 1500)));
    // Spread over the orders, which {Brand} pays into as its contribution (promotions.md §5).
    const orders = [...result.orderContributions.values()].reduce((a, b) => a + b, 0n);
    expect(orders).toBe(applied.amountPaise);
    expect(result.discountPaise).toBe(applied.amountPaise);
  });

  it('applies only with a plan of a length it covers, and never at 0%', () => {
    expect(run([noCost()]).applied).toEqual([]);
    expect(run([noCost()], plan(12, 1500)).applied).toEqual([]);
    expect(run([noCost()], plan(6, 0)).applied).toEqual([]);
    expect(run([noCost({ status: 'paused' })], plan(6, 1500)).applied).toEqual([]);
  });

  it('comes after the other promotions, on what the lines still cost', () => {
    const result = run([tenPercent, noCost()], plan(3, 1500));
    expect(result.applied.map((a) => a.kind)).toEqual(['automatic', 'no_cost_emi']);
    expect(result.applied[1]!.amountPaise).toBe(subventionPaise(9_000_000n, plan(3, 1500)));
  });

  it('covers only its scope, and stays within its budget', () => {
    const tiles = noCost({ scope: { categories: ['cat_tiles'] } });
    const scoped = run([tiles], plan(6, 1500));
    expect(scoped.applied[0]!.amountPaise).toBe(subventionPaise(6_000_000n, plan(6, 1500)));
    expect(scoped.orderContributions.get('B')).toBeUndefined();
    const poor = run([noCost()], plan(6, 1500), new Map([['prm_nocost', roomy(1_000n)]]));
    expect(poor.applied).toEqual([]);
  });

  it('is written only with plan lengths from the list, each once', () => {
    const terms = {
      kind: 'no_cost_emi' as const,
      name: 'No-cost EMI',
      code: null,
      minGoodsPaise: 0n,
      scope: {},
      startsAt: START,
      endsAt: END,
      ownerRef: null,
    };
    expect(() =>
      checkTerms({ ...terms, benefit: { kind: 'subvention', tenures: [3, 6] } }),
    ).not.toThrow();
    for (const tenures of [[], [5], [3, 3]]) {
      expect(() => checkTerms({ ...terms, benefit: { kind: 'subvention', tenures } })).toThrow(
        'plan lengths',
      );
    }
    // At most `pricing.promotions.max_emi_tenures` plan lengths (adaptability.md §7).
    const three = { ...terms, benefit: { kind: 'subvention' as const, tenures: [3, 6, 9] } };
    expect(() => checkTerms(three)).not.toThrow();
    expect(() => checkTerms(three, 9_000, 2)).toThrow('at most 2 plan lengths');
    expect(() => checkTerms({ ...terms, benefit: { kind: 'amount', paise: 100n } })).toThrow(
      'No-cost EMI',
    );
    expect(() =>
      checkTerms({ ...terms, kind: 'automatic', benefit: { kind: 'subvention', tenures: [3] } }),
    ).toThrow('No-cost EMI');
  });
});
