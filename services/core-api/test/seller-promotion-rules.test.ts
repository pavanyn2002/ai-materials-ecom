// Seller-funded promotions evaluated and priced (docs/design/seller-promotions.md §4, §5): the
// named refusals and limits, and property tests of the money (R3-06 Verify): the seller's invoice
// and share fall by exactly its discount; {Brand}'s contribution is unchanged by it and never
// carries it; the release (commission, TCS, 194-O TDS) follows the reduced value and reconciles
// with the hold; a refund of any quantity keeps the line's numbers whole.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  priceCheckout,
  priceOrderRelease,
  refundLines,
  sellerDiscountOf,
  type CheckoutLineInput,
  type OrderLine,
} from '../src/modules/commerce';
import {
  checkSellerTerms,
  evaluate,
  isSellerCodeSpace,
  sellerCodePrefix,
  evaluateSellers,
  priceGoodsLine,
  sellerSharesOf,
  type PromoLine,
  type PromotionLimits,
  type PromotionTerms,
  type SellerEvaluation,
  type SellerPromoLine,
  type SellerPromotionTerms,
} from '../src/modules/pricing';
import { SHIPPED_TAX } from './settings-fixtures';

const AT = new Date('2026-10-25T10:00:00.000Z');
const START = new Date('2026-10-01T00:00:00.000Z');
const END = new Date('2026-11-01T00:00:00.000Z');
const S1 = 'org_seller_one';
const S2 = 'org_seller_two';

const sellerPromo = (
  over: Partial<SellerPromotionTerms> & Pick<SellerPromotionTerms, 'id'>,
): SellerPromotionTerms => ({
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
  sellerOrgId: S1,
  ...over,
});
const brandPromo = (
  over: Partial<PromotionTerms> & Pick<PromotionTerms, 'id'>,
): PromotionTerms => ({
  kind: 'automatic',
  name: over.id,
  code: null,
  benefit: { kind: 'amount', paise: 5_000n },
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
const customer = (uses = 0) => ({ id: 'usr_buyer', firstOrder: false, usesOf: () => uses });
const sline = (
  key: string,
  sellerOrgId: string,
  valuePaise: bigint,
  over: Partial<SellerPromoLine> = {},
): SellerPromoLine => ({
  key: `${sellerOrgId}|loc|${key}`,
  orderKey: `${sellerOrgId}|loc`,
  sellerOrgId,
  offerId: `cpi_${key}`,
  valuePaise,
  ...over,
});
const sum = (values: Iterable<bigint>) => [...values].reduce((a, b) => a + b, 0n);

const run = (
  lines: readonly SellerPromoLine[],
  promotions: readonly SellerPromotionTerms[],
  coupon: string | null = null,
  limits: (id: string) => PromotionLimits = roomy,
) =>
  evaluateSellers({
    lines,
    promotions,
    limits: new Map(promotions.map((p) => [p.id, limits(p.id)])),
    customer: customer(),
    coupon,
    at: AT,
  });

describe('a seller’s promotions in the cart (S3)', () => {
  it('takes each seller’s best automatic discount off its own lines only', () => {
    const lines = [sline('a', S1, 100_000n), sline('b', S1, 300_000n), sline('c', S2, 50_000n)];
    const result = run(lines, [
      sellerPromo({ id: 'prm_small', benefit: { kind: 'amount', paise: 1_000n } }),
      sellerPromo({ id: 'prm_big' }),
      sellerPromo({ id: 'prm_two', sellerOrgId: S2, benefit: { kind: 'amount', paise: 2_000n } }),
    ]);
    expect(result.applied.map((a) => [a.promotionId, a.amountPaise])).toEqual([
      ['prm_big', 40_000n],
      ['prm_two', 2_000n],
    ]);
    expect(result.lineDiscounts.get(lines[0]!.key)).toBe(10_000n);
    expect(result.lineDiscounts.get(lines[1]!.key)).toBe(30_000n);
    expect(result.lineDiscounts.get(lines[2]!.key)).toBe(2_000n);
    expect(result.couponIsSellers).toBe(false);
  });

  it('covers only the offers it names', () => {
    const lines = [sline('a', S1, 100_000n), sline('b', S1, 300_000n)];
    const result = run(lines, [sellerPromo({ id: 'prm_a', scope: { offers: ['cpi_a'] } })]);
    expect([...result.lineDiscounts]).toEqual([[lines[0]!.key, 10_000n]]);
  });

  it('applies a seller’s coupon on its lines and names why one does not apply', () => {
    const lines = [sline('a', S1, 100_000n)];
    const coupon = sellerPromo({ id: 'prm_c', kind: 'coupon', code: 'KAVERI5' });
    const auto = sellerPromo({ id: 'prm_auto', benefit: { kind: 'amount', paise: 500n } });
    const applied = run(lines, [auto, coupon], 'kaveri5');
    expect(applied.couponIsSellers).toBe(true);
    expect(applied.couponRefusal).toBeNull();
    expect(applied.applied.map((a) => a.promotionId)).toEqual(['prm_auto', 'prm_c']);
    expect(sellerSharesOf(applied, lines[0]!.key)).toEqual({ prm_auto: '500', prm_c: '10000' });

    // Another seller's coupon in a cart without its goods; a coupon not yet running; a minimum.
    const other = sellerPromo({ id: 'prm_o', kind: 'coupon', code: 'OTHER5', sellerOrgId: S2 });
    expect(run(lines, [other], 'OTHER5').couponRefusal).toBe('COUPON_NOT_FOR_THESE');
    expect(run(lines, [{ ...coupon, status: 'paused' }], 'KAVERI5').couponRefusal).toBe(
      'COUPON_ENDED',
    );
    expect(run(lines, [{ ...coupon, minGoodsPaise: 100_001n }], 'KAVERI5').couponRefusal).toBe(
      'COUPON_MINIMUM',
    );
    const used = run(lines, [coupon], 'KAVERI5', () => ({ ...roomy(), budgetPaise: 9_999n }));
    expect(used.couponRefusal).toBe('COUPON_USED');
    expect(used.applied).toEqual([]);
    // A {Brand} code is not a seller's: left for {Brand}'s evaluation.
    expect(run(lines, [coupon], 'TILES10')).toMatchObject({
      couponIsSellers: false,
      couponRefusal: null,
    });
  });

  it('leaves each line a paisa and each seller order the least payment', () => {
    const lines = [sline('a', S1, 150n), sline('b', S1, 40n)];
    const result = run(lines, [
      sellerPromo({ id: 'prm_all', benefit: { kind: 'amount', paise: 10_000n } }),
    ]);
    expect(sum(result.lineDiscounts.values())).toBe(190n - 100n);
    for (const l of lines) expect(result.lineDiscounts.get(l.key) ?? 0n).toBeLessThan(l.valuePaise);
  });

  it('refuses terms a seller may not run', () => {
    const terms = { ...sellerPromo({ id: 'x' }) } as Omit<PromotionTerms, 'id' | 'status'>;
    const check = (t: Omit<PromotionTerms, 'id' | 'status'>) => () => checkSellerTerms(t, S1);
    expect(check({ ...terms, kind: 'first_order' })).toThrow(/coupon or an/);
    expect(check({ ...terms, ownerRef: 'usr_1' })).toThrow(/every customer/);
    expect(check({ ...terms, scope: { categories: ['cat_x'] } })).toThrow(/own offers/);
    expect(check({ ...terms, scope: { offers: ['cpi_a', 'cpi_a'] } })).toThrow(/each once/);
    expect(check(terms)).not.toThrow();
  });

  it('keeps a seller’s codes in its own space (S8)', () => {
    const prefix = sellerCodePrefix(S1);
    // A digit and three letters or digits, stable, and another seller's differs.
    expect(prefix).toMatch(/^[2-9][A-Z0-9]{3}$/);
    expect(sellerCodePrefix(S1)).toBe(prefix);
    expect(sellerCodePrefix(S2)).not.toBe(prefix);
    expect(isSellerCodeSpace(prefix)).toBe(true);
    expect(isSellerCodeSpace('TILES10')).toBe(false);
    const coupon = {
      ...sellerPromo({ id: 'x', kind: 'coupon' }),
      code: `${prefix}TILE`,
    } as Omit<PromotionTerms, 'id' | 'status'>;
    expect(() => checkSellerTerms(coupon, S1)).not.toThrow();
    // {Brand}'s code, another seller's prefix, or the prefix alone: refused.
    for (const code of ['TILES10', `${sellerCodePrefix(S2)}TILE`, prefix]) {
      expect(() => checkSellerTerms({ ...coupon, code }, S1)).toThrow(/start with/);
    }
  });
});

// The property tests: a cart of two sellers, one with a seller-funded discount, and a {Brand}
// amount coupon on top; priced as the checkout prices it, with and without the seller's discount.
const lineInput = (
  sellerOrgId: string,
  i: number,
  r: { unit: bigint; quantity: number; gst: number; tier: number },
): CheckoutLineInput => ({
  sellerOrgId,
  locationId: 'loc',
  listItemId: null,
  priceItemId: `cpi_${sellerOrgId}_${i}`,
  variantId: `var_${String(i).padStart(2, '0')}`,
  sku: `SKU${i}`,
  description: 'Goods',
  categoryId: 'cat_tiles',
  hsn: '69072100',
  unit: 'BOX',
  quantity: r.quantity,
  unitPricePaise: r.unit,
  gstRateBps: r.gst,
  ...(r.tier ? { tierDiscountBps: r.tier } : {}),
});
const cartArb = fc
  .array(
    fc.record({
      seller: fc.constantFrom(S1, S2),
      unit: fc.bigInt({ min: 10_000n, max: 2_000_000n }),
      quantity: fc.integer({ min: 1, max: 40 }),
      gst: fc.constantFrom(0, 500, 1200, 1800, 2800),
      tier: fc.constantFrom(0, 0, 250, 500),
    }),
    { minLength: 1, maxLength: 8 },
  )
  .map((rows) => rows.map((r, i) => lineInput(r.seller, i, r)));
const sellerBenefitArb = fc.oneof(
  fc.record({
    kind: fc.constant('percent' as const),
    bps: fc.integer({ min: 1, max: 5_000 }),
    capPaise: fc.option(fc.bigInt({ min: 1n, max: 500_000n }), { nil: null }),
  }),
  fc.record({ kind: fc.constant('amount' as const), paise: fc.bigInt({ min: 1n, max: 500_000n }) }),
);

/** Each line as a seller promotion sees it, keyed as Commerce keys it. */
const toSellerLines = (lines: readonly CheckoutLineInput[]): SellerPromoLine[] =>
  lines.map((l) => ({
    key: `${l.sellerOrgId}|loc|${l.variantId}`,
    orderKey: `${l.sellerOrgId}|loc`,
    sellerOrgId: l.sellerOrgId,
    offerId: l.priceItemId,
    valuePaise: priceGoodsLine({
      unitPaise: l.unitPricePaise,
      quantity: l.quantity,
      gstRateBps: BigInt(l.gstRateBps),
      tierDiscountBps: BigInt(l.tierDiscountBps ?? 0),
      interstate: false,
    }).taxablePaise,
  }));

const withDiscounts = (lines: readonly CheckoutLineInput[], sellers: SellerEvaluation) =>
  lines.map((l) => {
    const key = `${l.sellerOrgId}|loc|${l.variantId}`;
    const d = sellers.lineDiscounts.get(key) ?? 0n;
    const shares = sellerSharesOf(sellers, key);
    return d > 0n
      ? { ...l, sellerDiscountPaise: d, ...(shares ? { sellerShares: shares } : {}) }
      : l;
  });

const price = (lines: readonly CheckoutLineInput[]) =>
  priceCheckout({
    lines,
    siteStateCode: '29',
    sellerStateCodes: new Map([
      [S1, '29'],
      [S2, '33'],
    ]),
    freight: new Map(),
  });

/** {Brand}'s promotions see the priced lines' totals (with GST), as Commerce's promoLines do. */
const brandLines = (priced: ReturnType<typeof price>): PromoLine[] =>
  priced.orders.flatMap((o) =>
    o.priced.lines.map((l) => ({
      key: `${o.key}|${l.variantId}`,
      orderKey: o.key,
      grossPaise: BigInt(l.totalPaise),
      categoryIds: ['cat_tiles'],
      brand: 'Kajaria',
    })),
  );
const brandEvaluation = (priced: ReturnType<typeof price>, amount: bigint) =>
  evaluate({
    lines: brandLines(priced),
    promotions: [brandPromo({ id: 'prm_brand', benefit: { kind: 'amount', paise: amount } })],
    limits: new Map([['prm_brand', roomy()]]),
    customer: customer(),
    coupon: null,
    at: AT,
  });

const SELLER_FACTS = (orgId: string) => ({
  orgId,
  legalName: orgId,
  gstin: orgId === S1 ? '29AAECK1234M1Z2' : '33AAECK1234M1Z2',
  gstStateCode: orgId === S1 ? '29' : '33',
  registeredAddress: '14 Old Madras Road, Bengaluru, KA 560016',
  individualOrHuf: false,
  hasPan: true,
});

describe('the money (R3-06 Verify)', () => {
  it('the seller’s invoice and share fall by exactly its discount; the other seller’s do not move', () => {
    fc.assert(
      fc.property(cartArb, sellerBenefitArb, fc.boolean(), (lines, benefit, scoped) => {
        const promo = sellerPromo({
          id: 'prm_seller',
          benefit,
          scope: scoped ? { offers: [lines[0]!.priceItemId] } : {},
          sellerOrgId: lines[0]!.sellerOrgId,
        });
        const sellers = run(toSellerLines(lines), [promo]);
        const before = price(lines);
        const after = price(withDiscounts(lines, sellers));
        for (const [i, o] of after.orders.entries()) {
          const b = before.orders[i]!;
          const discount = sum(o.priced.lines.map((l) => BigInt(l.sellerDiscountPaise ?? '0')));
          expect(o.key).toBe(b.key);
          // The invoice: its taxable value falls by exactly the discount; GST follows it.
          expect(b.priced.taxablePaise - o.priced.taxablePaise).toBe(discount);
          for (const [j, l] of o.priced.lines.entries()) {
            const was = b.priced.lines[j]!;
            const d = BigInt(l.sellerDiscountPaise ?? '0');
            expect(BigInt(was.taxablePaise) - BigInt(l.taxablePaise)).toBe(d);
            expect(BigInt(l.taxablePaise)).toBeGreaterThan(0n);
            expect(BigInt(l.gstPaise)).toBe(
              priceGoodsLine({
                unitPaise: BigInt(l.unitPricePaise),
                quantity: l.quantity,
                gstRateBps: BigInt(l.gstRateBps),
                tierDiscountBps: BigInt(l.tierDiscountBps ?? 0),
                sellerDiscountPaise: d,
                interstate: o.interstate,
              }).gstPaise,
            );
          }
          // The share (its hold) falls by exactly what the invoice does: the discount with its GST.
          expect(b.holdPaise - o.holdPaise).toBe(b.priced.amountPaise - o.priced.amountPaise);
          expect(o.holdPaise).toBe(o.priced.amountPaise + o.freightPaise + o.freightGstPaise);
          if (o.sellerOrgId !== promo.sellerOrgId) expect(discount).toBe(0n);
        }
        expect(sum(sellers.lineDiscounts.values())).toBe(
          sum(sellers.applied.map((a) => a.amountPaise)),
        );
      }),
      { numRuns: 300 },
    );
  });

  it('{Brand}’s contribution is unchanged by a seller’s discount and never carries it (P2)', () => {
    fc.assert(
      // A percentage of at most half: every line keeps at least half its value, so no floor of
      // {Brand}'s binds and its amount is the same with or without the seller's discount.
      fc.property(cartArb, fc.integer({ min: 1, max: 5_000 }), (lines, bps) => {
        const benefit = { kind: 'percent' as const, bps, capPaise: null };
        const promo = sellerPromo({ id: 'prm_seller', benefit, sellerOrgId: S1 });
        const sellers = run(toSellerLines(lines), [promo]);
        const before = price(lines);
        const after = price(withDiscounts(lines, sellers));
        const without = brandEvaluation(before, 1_000n);
        const withSeller = brandEvaluation(after, 1_000n);
        expect(sum(withSeller.orderContributions.values())).toBe(
          sum(without.orderContributions.values()),
        );
        expect(withSeller.discountPaise).toBe(1_000n);
        // P2: customer pays + contribution = what the holds hold; the seller's discount is in
        // neither the contribution nor the customer's payment.
        const total = after.totals.totalPaise;
        const pays = total - withSeller.discountPaise;
        expect(pays + sum(withSeller.orderContributions.values())).toBe(total);
        expect(before.totals.totalPaise - total).toBe(
          before.totals.goodsPaise - after.totals.goodsPaise,
        );
      }),
      { numRuns: 300 },
    );
  });

  it('the release follows the reduced value: commission, TCS and 194-O TDS, reconciled to the hold', () => {
    fc.assert(
      fc.property(
        cartArb,
        sellerBenefitArb,
        fc.integer({ min: 0, max: 1_500 }),
        (lines, benefit, bps) => {
          const sellers = run(toSellerLines(lines), [
            sellerPromo({ id: 'prm_seller', benefit, sellerOrgId: S1 }),
          ]);
          const before = price(lines);
          const after = price(withDiscounts(lines, sellers));
          for (const [i, o] of after.orders.entries()) {
            const b = before.orders[i]!;
            const release = (order: typeof o) =>
              priceOrderRelease({
                lines: order.priced.lines,
                refunded: [],
                commissionBps: new Map(order.priced.lines.map((l) => [l.lineNo, BigInt(bps)])),
                seller: SELLER_FACTS(order.sellerOrgId),
                grossThisYearPaise: 10n ** 12n,
                siteStateCode: '29',
                // C6: the release is exactly what the hold holds, or it throws.
                heldPaise: order.holdPaise,
                tax: SHIPPED_TAX,
              });
            const was = release(b);
            const now = release(o);
            const discount = b.priced.taxablePaise - o.priced.taxablePaise;
            // The 194-O gross and the TCS base are the reduced taxable value.
            expect(was.supplyTaxablePaise - now.supplyTaxablePaise).toBe(discount);
            expect(now.supplyPaise).toBe(o.holdPaise);
            expect(now.tdsPaise).toBeLessThanOrEqual(was.tdsPaise);
            expect(now.tcsCgstPaise + now.tcsSgstPaise + now.tcsIgstPaise).toBeLessThanOrEqual(
              was.tcsCgstPaise + was.tcsSgstPaise + was.tcsIgstPaise,
            );
            // Commission at its existing rate on the reduced value.
            expect(now.commissionPaise).toBeLessThanOrEqual(was.commissionPaise);
            if (discount === 0n) expect(now).toEqual(was);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('a refund of any quantity takes its part of the seller’s discount and keeps the line whole', () => {
    fc.assert(
      fc.property(cartArb, sellerBenefitArb, fc.nat(), (lines, benefit, pick) => {
        const sellers = run(toSellerLines(lines), [
          sellerPromo({ id: 'prm_seller', benefit, sellerOrgId: lines[0]!.sellerOrgId }),
        ]);
        const after = price(withDiscounts(lines, sellers));
        for (const o of after.orders) {
          for (const line of o.priced.lines as OrderLine[]) {
            const quantity = 1 + (pick % line.quantity);
            const [refund] = refundLines(
              o.priced.lines,
              [{ lineNo: line.lineNo, quantity }],
              o.interstate,
            );
            const part = sellerDiscountOf(line, quantity);
            expect(part).toBeLessThanOrEqual(BigInt(line.sellerDiscountPaise ?? '0'));
            expect(BigInt(refund!.taxablePaise)).toBeGreaterThan(0n);
            expect(BigInt(refund!.taxablePaise)).toBeLessThanOrEqual(BigInt(line.taxablePaise));
            if (quantity === line.quantity) expect(refund!.totalPaise).toBe(line.totalPaise);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe('refunds of a line in parts (S5)', () => {
  it('take exactly the line’s seller discount in all, so the credit notes never pass the invoice', () => {
    // Three boxes at ₹1,000 with ₹1,000 of the seller's discount, refunded one box at a time:
    // floored per refund (₹333.33 each) they would credit ₹2,000.01, a paisa past the invoice.
    const [order] = price([
      {
        ...lineInput(S1, 0, { unit: 100_000n, quantity: 3, gst: 1800, tier: 0 }),
        sellerDiscountPaise: 100_000n,
      },
    ]).orders;
    const line = order!.priced.lines[0]!;
    expect(line.taxablePaise).toBe('200000');
    const parts: { lineNo: number; quantity: number }[] = [];
    let taxable = 0n;
    let discount = 0n;
    for (let i = 0; i < 3; i += 1) {
      const [refund] = refundLines([line], [{ lineNo: 1, quantity: 1 }], false, parts);
      discount += sellerDiscountOf(line, 1, parts.length);
      taxable += BigInt(refund!.taxablePaise);
      parts.push({ lineNo: 1, quantity: 1 });
    }
    expect(discount).toBe(100_000n);
    expect(taxable).toBe(200_000n);
    // Nothing is left to refund after the three.
    expect(() => refundLines([line], [{ lineNo: 1, quantity: 1 }], false, parts)).toThrow(/has 0/);
  });

  it('two refunds of any split of a line sum to its taxable value', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 40 }),
        fc.bigInt({ min: 10_000n, max: 2_000_000n }),
        fc.nat(),
        fc.nat(),
        (quantity, unit, cut, off) => {
          const value = unit * BigInt(quantity);
          // Up to 90% off, the deepest a percentage goes (MAX_BENEFIT_BPS).
          const d = 1n + (BigInt(off) % ((value * 9n) / 10n));
          const [order] = price([
            { ...lineInput(S1, 0, { unit, quantity, gst: 0, tier: 0 }), sellerDiscountPaise: d },
          ]).orders;
          const line = order!.priced.lines[0]!;
          const first = 1 + (cut % (quantity - 1));
          const [a] = refundLines([line], [{ lineNo: 1, quantity: first }], false);
          const [b] = refundLines([line], [{ lineNo: 1, quantity: quantity - first }], false, [
            { lineNo: 1, quantity: first },
          ]);
          expect(BigInt(a!.taxablePaise) + BigInt(b!.taxablePaise)).toBe(BigInt(line.taxablePaise));
        },
      ),
      { numRuns: 200 },
    );
  });
});
