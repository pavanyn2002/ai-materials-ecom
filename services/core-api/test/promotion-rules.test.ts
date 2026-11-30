// Promotions evaluated (docs/design/promotions.md §4): property tests for P1, P2 and P6, and the
// coupon's named refusals.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  benefitOf,
  checkTerms,
  evaluate,
  spread,
  MIN_PAY_PAISE,
  type PromoLine,
  type PromotionLimits,
  type PromotionTerms,
} from '../src/modules/pricing';

const AT = new Date('2026-10-18T10:00:00.000Z');
const START = new Date('2026-10-01T00:00:00.000Z');
const END = new Date('2026-11-01T00:00:00.000Z');

const promo = (over: Partial<PromotionTerms> & Pick<PromotionTerms, 'id'>): PromotionTerms => ({
  kind: 'automatic',
  name: over.id,
  code: null,
  benefit: { kind: 'percent', bps: 1000, capPaise: null },
  minGoodsPaise: 0n,
  scope: {},
  startsAt: START,
  endsAt: END,
  status: 'active',
  ownerRef: null,
  ...over,
});
const roomy = (): PromotionLimits => ({
  perCustomer: 1,
  totalUses: null,
  usesSoFar: 0,
  budgetPaise: 10n ** 12n,
  committedPaise: 0n,
});
const customer = (over: Partial<{ firstOrder: boolean; uses: number }> = {}) => ({
  id: 'usr_buyer',
  firstOrder: over.firstOrder ?? false,
  usesOf: () => over.uses ?? 0,
});
const line = (
  key: string,
  orderKey: string,
  grossPaise: bigint,
  over: Partial<PromoLine> = {},
) => ({
  key,
  orderKey,
  grossPaise,
  categoryIds: ['cat_tiles'],
  brand: 'Kajaria',
  ...over,
});
const sum = (m: Map<string, bigint>) => [...m.values()].reduce((a, b) => a + b, 0n);

const lines = fc
  .array(
    fc.record({
      orderKey: fc.constantFrom('A', 'B', 'C'),
      grossPaise: fc.bigInt({ min: 100n, max: 5_000_000n }),
      tiles: fc.boolean(),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .map((rows) =>
    rows.map((r, i) =>
      line(`var_${String(i).padStart(2, '0')}`, r.orderKey, r.grossPaise, {
        categoryIds: r.tiles ? ['cat_tiles'] : ['cat_paint'],
      }),
    ),
  );
const benefit = fc.oneof(
  fc.record({
    kind: fc.constant('percent' as const),
    bps: fc.integer({ min: 1, max: 9000 }),
    capPaise: fc.option(fc.bigInt({ min: 1n, max: 3_000_000n }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant('amount' as const),
    paise: fc.bigInt({ min: 1n, max: 9_000_000n }),
  }),
);

describe('evaluate (properties)', () => {
  it('P1, P2: line shares add up to each promotion and each order, and the discount to both', () => {
    fc.assert(
      fc.property(lines, benefit, benefit, fc.boolean(), (cart, auto, coupon, scoped) => {
        const result = evaluate({
          lines: cart,
          promotions: [
            promo({
              id: 'prm_auto',
              benefit: auto,
              scope: scoped ? { categories: ['cat_tiles'] } : {},
            }),
            promo({ id: 'prm_coupon', kind: 'coupon', code: 'SAVE10', benefit: coupon }),
          ],
          limits: new Map([
            ['prm_auto', roomy()],
            ['prm_coupon', roomy()],
          ]),
          customer: customer(),
          coupon: 'save10',
          at: AT,
        });
        for (const applied of result.applied) {
          expect(sum(applied.lines)).toBe(applied.amountPaise);
          for (const share of applied.lines.values()) expect(share >= 0n).toBe(true);
        }
        expect(sum(result.lineDiscounts)).toBe(result.discountPaise);
        expect(sum(result.orderContributions)).toBe(result.discountPaise);
        // No line is discounted beyond its gross.
        for (const l of cart) {
          expect((result.lineDiscounts.get(l.key) ?? 0n) < l.grossPaise).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('P6: the customer pays at least ₹1 for every seller order', () => {
    fc.assert(
      fc.property(lines, benefit, benefit, (cart, auto, coupon) => {
        const result = evaluate({
          lines: cart,
          promotions: [
            promo({ id: 'prm_auto', benefit: auto }),
            promo({ id: 'prm_coupon', kind: 'coupon', code: 'SAVE10', benefit: coupon }),
          ],
          limits: new Map([
            ['prm_auto', roomy()],
            ['prm_coupon', roomy()],
          ]),
          customer: customer(),
          coupon: 'SAVE10',
          at: AT,
        });
        const gross = new Map<string, bigint>();
        for (const l of cart) gross.set(l.orderKey, (gross.get(l.orderKey) ?? 0n) + l.grossPaise);
        for (const [order, total] of gross) {
          const off = result.orderContributions.get(order) ?? 0n;
          expect(total - off >= (total < MIN_PAY_PAISE ? total : MIN_PAY_PAISE)).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('spread gives every paisa to the lines in proportion, largest remainders first', () => {
    fc.assert(
      fc.property(lines, fc.bigInt({ min: 0n, max: 10_000_000n }), (cart, amount) => {
        const shares = spread(amount, cart);
        expect(sum(shares)).toBe(amount === 0n ? 0n : amount);
        const total = cart.reduce((a, l) => a + l.grossPaise, 0n);
        for (const l of cart) {
          const exact = (amount * l.grossPaise) / total;
          const share = shares.get(l.key) ?? 0n;
          expect(share - exact >= 0n && share - exact <= 1n).toBe(true);
        }
      }),
    );
  });
});

describe('evaluate (cases)', () => {
  const cart = [
    line('var_a', 'A', 1_000_000n),
    line('var_b', 'B', 500_000n, { brand: 'Asian Paints', categoryIds: ['cat_paint'] }),
  ];
  const limits = (ids: string[], over: Partial<PromotionLimits> = {}) =>
    new Map(ids.map((id) => [id, { ...roomy(), ...over }]));

  it('takes the best automatic promotion only, ties to the earlier one', () => {
    const result = evaluate({
      lines: cart,
      promotions: [
        promo({ id: 'prm_small', benefit: { kind: 'amount', paise: 10_000n } }),
        promo({ id: 'prm_big', benefit: { kind: 'amount', paise: 50_000n } }),
        promo({
          id: 'prm_tie',
          benefit: { kind: 'amount', paise: 50_000n },
          startsAt: new Date('2026-10-05T00:00:00Z'),
        }),
      ],
      limits: limits(['prm_small', 'prm_big', 'prm_tie']),
      customer: customer(),
      coupon: null,
      at: AT,
    });
    expect(result.applied.map((a) => a.promotionId)).toEqual(['prm_big']);
    expect(result.discountPaise).toBe(50_000n);
  });

  it('gives the first-order offer only to a first order, and an owned coupon only to its owner', () => {
    const first = promo({
      id: 'prm_first',
      kind: 'first_order',
      benefit: { kind: 'amount', paise: 20_000n },
    });
    const owned = promo({
      id: 'prm_owned',
      kind: 'coupon',
      code: 'THANKYOU',
      ownerRef: 'usr_other',
    });
    const run = (firstOrder: boolean, coupon: string | null) =>
      evaluate({
        lines: cart,
        promotions: [first, owned],
        limits: limits(['prm_first', 'prm_owned']),
        customer: customer({ firstOrder }),
        coupon,
        at: AT,
      });
    expect(run(true, null).discountPaise).toBe(20_000n);
    expect(run(false, null).discountPaise).toBe(0n);
    expect(run(false, 'THANKYOU').couponRefusal).toBe('COUPON_NOT_YOURS');
  });

  it('scopes by category or brand, and names why a coupon does not apply', () => {
    const paint = promo({
      id: 'prm_paint',
      kind: 'coupon',
      code: 'PAINT20',
      scope: { brands: ['asian paints'] },
      benefit: { kind: 'percent', bps: 2000, capPaise: 50_000n },
    });
    const run = (code: string, over: Partial<PromotionLimits> = {}, extra: PromotionTerms[] = []) =>
      evaluate({
        lines: cart,
        promotions: [paint, ...extra],
        limits: limits(['prm_paint', ...extra.map((e) => e.id)], over),
        customer: customer(),
        coupon: code,
        at: AT,
      });
    const ok = run('paint20');
    expect(ok.couponRefusal).toBeNull();
    // 20% of ₹5,000 is ₹1,000, capped at ₹500, all on the paint line (order B).
    expect([
      ok.discountPaise,
      ok.orderContributions.get('B'),
      ok.orderContributions.get('A'),
    ]).toEqual([50_000n, 50_000n, undefined]);
    expect(run('NOPE').couponRefusal).toBe('COUPON_UNKNOWN');
    expect(run('PAINT20', { committedPaise: 10n ** 12n }).couponRefusal).toBe('COUPON_USED');
    const ended = promo({
      ...paint,
      id: 'prm_old',
      code: 'OLD10',
      endsAt: new Date('2026-10-10T00:00:00Z'),
    });
    expect(run('OLD10', {}, [ended]).couponRefusal).toBe('COUPON_ENDED');
    // R2-70 (SHOP-2): a coupon not yet out answers as unknown, so codes cannot be found early.
    const draft = promo({ ...paint, id: 'prm_new', code: 'SOON10', status: 'draft' });
    expect(run('SOON10', {}, [draft]).couponRefusal).toBe('COUPON_UNKNOWN');
    const later = promo({
      ...paint,
      id: 'prm_later',
      code: 'LATER10',
      startsAt: new Date('2027-01-01T00:00:00Z'),
      endsAt: new Date('2027-02-01T00:00:00Z'),
    });
    expect(run('LATER10', {}, [later]).couponRefusal).toBe('COUPON_UNKNOWN');
    const big = promo({ ...paint, id: 'prm_min', code: 'BIG500', minGoodsPaise: 10_000_000n });
    expect(run('BIG500', {}, [big]).couponRefusal).toBe('COUPON_MINIMUM');
    const ply = promo({
      ...paint,
      id: 'prm_ply',
      code: 'PLY10',
      scope: { categories: ['cat_ply'] },
    });
    expect(run('PLY10', {}, [ply]).couponRefusal).toBe('COUPON_NOT_FOR_THESE');
  });

  it('respects budgets, total uses and per-customer uses', () => {
    const p = promo({ id: 'prm_x', benefit: { kind: 'amount', paise: 30_000n } });
    const run = (over: Partial<PromotionLimits>, uses = 0) =>
      evaluate({
        lines: cart,
        promotions: [p],
        limits: limits(['prm_x'], over),
        customer: customer({ uses }),
        coupon: null,
        at: AT,
      }).discountPaise;
    expect(run({ budgetPaise: 29_999n })).toBe(0n);
    expect(run({ budgetPaise: 30_000n })).toBe(30_000n);
    expect(run({ totalUses: 3, usesSoFar: 3 })).toBe(0n);
    expect(run({}, 1)).toBe(0n);
    expect(run({ perCustomer: 2 }, 1)).toBe(30_000n);
  });

  it('caps a fixed amount at the eligible goods and a percentage at its cap', () => {
    expect(benefitOf(promo({ id: 'a', benefit: { kind: 'amount', paise: 5n } }), 3n)).toBe(3n);
    expect(
      benefitOf(
        promo({ id: 'b', benefit: { kind: 'percent', bps: 5000, capPaise: 100n } }),
        1_000n,
      ),
    ).toBe(100n);
  });
});

describe('checkTerms', () => {
  const base = {
    kind: 'coupon' as const,
    name: 'Diwali',
    code: 'DIWALI10',
    benefit: { kind: 'percent' as const, bps: 1000, capPaise: 100_000n },
    minGoodsPaise: 0n,
    scope: {},
    startsAt: START,
    endsAt: END,
    ownerRef: null,
  };
  it('accepts sound terms and refuses the rest', () => {
    expect(() => checkTerms(base)).not.toThrow();
    expect(() => checkTerms({ ...base, code: 'bad code' })).toThrow(/coupon has a code/);
    expect(() => checkTerms({ ...base, kind: 'automatic' })).toThrow(/Only a coupon/);
    expect(() =>
      checkTerms({ ...base, benefit: { kind: 'percent', bps: 9_500, capPaise: null } }),
    ).toThrow(/at most 90%/);
    expect(() => checkTerms({ ...base, benefit: { kind: 'amount', paise: 0n } })).toThrow(
      /above zero/,
    );
    expect(() => checkTerms({ ...base, endsAt: START })).toThrow(/ends after/);
  });

  it('takes the deepest percentage in force (a setting) under the hard 90%', () => {
    const half = { ...base, benefit: { kind: 'percent' as const, bps: 6_000, capPaise: null } };
    expect(() => checkTerms(half)).not.toThrow();
    expect(() => checkTerms(half, 5_000)).toThrow(/at most 50%/);
  });
});

describe('the least an order pays (P6, a setting)', () => {
  it('keeps the amount in force for each seller order', () => {
    const result = evaluate({
      lines: [line('var_a', 'A', 100_000n)],
      promotions: [promo({ id: 'prm_all', benefit: { kind: 'amount', paise: 100_000n } })],
      limits: new Map([['prm_all', roomy()]]),
      customer: customer(),
      coupon: null,
      at: AT,
      minPayPaise: 5_000n,
    });
    expect(result.discountPaise).toBe(95_000n);
  });
});
