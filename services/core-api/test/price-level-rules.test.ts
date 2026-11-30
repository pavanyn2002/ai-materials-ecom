// Supplier price levels' rules (docs/design/price-levels.md L1–L4, L7; TD-28), pure: a
// ladder's slabs checked; the slab that applies to a quantity and a spend (the largest discount
// among those met); a product's ladder before its brand's; one price per line (the larger of the
// level and the trade price, never both); and the next level by quantity with what it saves.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { priceLevelRules } from '../src/modules/commerce';
import { priceGoodsLine } from '../src/modules/pricing';

const { brandKey, choosePrice, ladderFor, levelOf, nextLevel, slabProblems } = priceLevelRules;

const slab = (name: string, minQuantity: number, discountBps: number, minSpendPaise = 0n) => ({
  name,
  minQuantity,
  minSpendPaise,
  discountBps,
});
const LIMITS = { maxSlabs: 10, maxDiscountBps: 5000 };

describe('slabProblems (L1)', () => {
  it('accepts a ladder of quantity and spend slabs', () => {
    expect(
      slabProblems([slab('Bulk 100+', 100, 500), slab('Loyal', 1, 300, 20_000_000n)], LIMITS),
    ).toEqual([]);
  });

  it('names each slab that is wrong, and why', () => {
    expect(
      slabProblems(
        [
          slab('', 10, 100),
          slab('Zero', 0, 100),
          slab('Spend', 1, 100, -1n),
          slab('Too much', 5, 5001),
          slab('Nothing', 5, 0),
        ],
        LIMITS,
      ),
    ).toEqual([
      { slab: 1, problem: 'name' },
      { slab: 2, problem: 'min_quantity' },
      { slab: 3, problem: 'min_spend' },
      { slab: 4, problem: 'discount' },
      { slab: 5, problem: 'discount' },
    ]);
  });

  it('refuses two slabs at the same thresholds, none, or more than allowed', () => {
    expect(slabProblems([slab('A', 10, 100), slab('B', 10, 200)], LIMITS)).toEqual([
      { slab: 2, problem: 'repeated' },
    ]);
    expect(slabProblems([], LIMITS)).toEqual([{ slab: null, problem: 'count' }]);
    const many = Array.from({ length: 11 }, (_, i) => slab(`S${i}`, i + 1, 100));
    expect(slabProblems(many, LIMITS)).toEqual([{ slab: null, problem: 'count' }]);
  });

  it('refuses a quantity or a spend past the ceiling, and a name past 40 characters', () => {
    expect(slabProblems([slab('x'.repeat(41), 1, 100)], LIMITS)).toEqual([
      { slab: 1, problem: 'name' },
    ]);
    expect(slabProblems([slab('Q', 1_000_001, 100)], LIMITS)).toEqual([
      { slab: 1, problem: 'min_quantity' },
    ]);
    expect(slabProblems([slab('S', 1, 100, 10_000_000_000_001n)], LIMITS)).toEqual([
      { slab: 1, problem: 'min_spend' },
    ]);
  });
});

describe('brandKey (Q11)', () => {
  it('ignores case and spaces', () => {
    expect(brandKey('  Asian   Paints ')).toBe('asian paints');
    expect(brandKey('KAJARIA')).toBe(brandKey('kajaria'));
  });
});

describe('levelOf (L2)', () => {
  const ladder = [
    slab('Bulk 50+', 50, 300),
    slab('Bulk 100+', 100, 500),
    slab('Loyal', 1, 400, 10_000_000n),
  ];

  it('takes the largest discount among the slabs met', () => {
    expect(levelOf(ladder, 10, 0n)).toBeNull();
    expect(levelOf(ladder, 50, 0n)?.name).toBe('Bulk 50+');
    expect(levelOf(ladder, 120, 0n)?.name).toBe('Bulk 100+');
    expect(levelOf(ladder, 10, 10_000_000n)?.name).toBe('Loyal');
    expect(levelOf(ladder, 60, 10_000_000n)?.name).toBe('Loyal');
    expect(levelOf(ladder, 100, 10_000_000n)?.name).toBe('Bulk 100+');
  });

  it('needs both thresholds of one slab', () => {
    const both = [slab('Loyal bulk', 100, 800, 5_000_000n)];
    expect(levelOf(both, 100, 4_999_999n)).toBeNull();
    expect(levelOf(both, 99, 5_000_000n)).toBeNull();
    expect(levelOf(both, 100, 5_000_000n)?.name).toBe('Loyal bulk');
  });

  it('breaks a tie by the lower quantity, then the lower spend, then the name', () => {
    expect(levelOf([slab('B', 20, 300), slab('A', 10, 300)], 30, 0n)?.name).toBe('A');
    expect(levelOf([slab('B', 10, 300, 5n), slab('A', 10, 300, 9n)], 30, 10n)?.name).toBe('B');
  });

  it('chooses a slab that applies, and none that applies gives more (property)', () => {
    const slabs = fc.array(
      fc.record({
        name: fc.string({ minLength: 1, maxLength: 5 }),
        minQuantity: fc.integer({ min: 1, max: 500 }),
        minSpendPaise: fc.bigInt({ min: 0n, max: 1_000_000n }),
        discountBps: fc.integer({ min: 1, max: 5000 }),
      }),
      { minLength: 1, maxLength: 10 },
    );
    fc.assert(
      fc.property(
        slabs,
        fc.integer({ min: 1, max: 600 }),
        fc.bigInt({ min: 0n, max: 2_000_000n }),
        (s, quantity, spend) => {
          const met = s.filter((x) => quantity >= x.minQuantity && spend >= x.minSpendPaise);
          const chosen = levelOf(s, quantity, spend);
          if (met.length === 0) return chosen === null;
          return (
            chosen !== null &&
            met.includes(chosen) &&
            met.every((x) => x.discountBps <= chosen.discountBps)
          );
        },
      ),
    );
  });
});

describe('ladderFor (L3)', () => {
  const product: priceLevelRules.LadderLike = {
    id: 'plv_p',
    scope: 'product',
    slabs: [slab('P', 1, 100)],
  };
  const brand: priceLevelRules.LadderLike = {
    id: 'plv_b',
    scope: 'brand',
    slabs: [slab('B', 1, 900)],
  };

  it("takes the product's ladder before the brand's, even where the brand's gives more", () => {
    expect(ladderFor(product, brand)).toBe(product);
    expect(ladderFor(undefined, brand)).toBe(brand);
    expect(ladderFor(undefined, undefined)).toBeUndefined();
  });
});

describe('choosePrice (L4)', () => {
  const level = { ladderId: 'plv_1', slab: slab('Bulk 100+', 100, 500) };

  it('is the list price with neither', () => {
    expect(choosePrice(null, null)).toEqual({ kind: 'list', name: null, discountBps: 0 });
  });

  it('takes the level when it gives more than the trade price', () => {
    expect(choosePrice(level, { kind: 'trade_tier', name: 'silver', discountBps: 300 })).toEqual({
      kind: 'price_level',
      name: 'Bulk 100+',
      discountBps: 500,
      ladderId: 'plv_1',
    });
  });

  it('keeps the trade price when it gives more, or as much', () => {
    expect(choosePrice(level, { kind: 'b2b_list', name: 'gold', discountBps: 700 })).toEqual({
      kind: 'b2b_list',
      name: 'gold',
      discountBps: 700,
    });
    expect(choosePrice(level, { kind: 'trade_tier', name: 'gold', discountBps: 500 }).kind).toBe(
      'trade_tier',
    );
  });

  it('a trade price of nothing is the list price', () => {
    expect(choosePrice(null, { kind: 'trade_tier', name: 'gold', discountBps: 0 })).toEqual({
      kind: 'list',
      name: null,
      discountBps: 0,
    });
  });

  it('is the larger of the two, never their sum (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9000 }),
        fc.integer({ min: 0, max: 9000 }),
        (levelBps, tradeBps) => {
          const chosen = choosePrice(
            levelBps > 0 ? { ladderId: 'plv_1', slab: slab('L', 1, levelBps) } : null,
            { kind: 'trade_tier', name: 't', discountBps: tradeBps },
          );
          return chosen.discountBps === Math.max(levelBps, tradeBps);
        },
      ),
    );
  });
});

describe('nextLevel (L7)', () => {
  const ladder = [slab('Bulk 50+', 50, 300), slab('Bulk 100+', 100, 500)];
  const base = {
    slabs: ladder,
    spendPaise: 0n,
    currentBps: 0,
    maxQuantity: 1000,
    unitPaise: 40_000n,
    gstRateBps: 1800,
  };
  const total = (unitPaise: bigint, quantity: number, bps: number) =>
    priceGoodsLine({
      unitPaise,
      quantity,
      gstRateBps: 1800n,
      tierDiscountBps: BigInt(bps),
      interstate: false,
    }).totalPaise;

  it('is the nearest slab above the quantity that gives more, and what it saves with GST', () => {
    const next = nextLevel({ ...base, quantity: 30 });
    expect(next).toEqual({
      quantity: 50,
      moreQuantity: 20,
      name: 'Bulk 50+',
      discountBps: 300,
      savingPaise: total(40_000n, 50, 0) - total(40_000n, 50, 300),
    });
    // 50 bags at ₹400 with 18% GST, 3% off: ₹708 saved.
    expect(next!.savingPaise).toBe(70_800n);
  });

  it('skips slabs that give no more than the discount now', () => {
    expect(nextLevel({ ...base, quantity: 60, currentBps: 300 })?.name).toBe('Bulk 100+');
    expect(nextLevel({ ...base, quantity: 30, currentBps: 400 })?.name).toBe('Bulk 100+');
    expect(nextLevel({ ...base, quantity: 30, currentBps: 500 })).toBeNull();
  });

  it('is none past the most a line may buy, or for a slab whose spend is not met', () => {
    expect(nextLevel({ ...base, quantity: 30, maxQuantity: 49 })).toBeNull();
    expect(
      nextLevel({ ...base, slabs: [slab('Loyal 10+', 10, 900, 1_000n)], quantity: 5 }),
    ).toBeNull();
    expect(
      nextLevel({
        ...base,
        slabs: [slab('Loyal 10+', 10, 900, 1_000n)],
        quantity: 5,
        spendPaise: 1_000n,
      })?.name,
    ).toBe('Loyal 10+');
  });

  it('always lies above the quantity, within the maximum, and saves money (property)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            name: fc.constantFrom('A', 'B', 'C'),
            minQuantity: fc.integer({ min: 1, max: 300 }),
            minSpendPaise: fc.constantFrom(0n, 500n),
            discountBps: fc.integer({ min: 1, max: 5000 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.integer({ min: 1, max: 300 }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 1, max: 400 }),
        fc.bigInt({ min: 1n, max: 500_000n }),
        (slabs, quantity, currentBps, maxQuantity, unitPaise) => {
          const next = nextLevel({
            slabs,
            quantity,
            spendPaise: 0n,
            currentBps,
            maxQuantity,
            unitPaise,
            gstRateBps: 1800,
          });
          if (!next) return true;
          return (
            next.quantity > quantity &&
            next.quantity <= maxQuantity &&
            next.moreQuantity === next.quantity - quantity &&
            next.discountBps > currentBps &&
            next.savingPaise >= 0n &&
            next.savingPaise ===
              total(unitPaise, next.quantity, currentBps) -
                total(unitPaise, next.quantity, next.discountBps)
          );
        },
      ),
    );
  });
});
