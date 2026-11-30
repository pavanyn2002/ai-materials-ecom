// Checkout rules (docs/design/marketplace-orders.md §1–§3, M1, M7–M9): a cart grouped into seller
// orders, each priced by Pricing's goods-line formula with its freight; returns' refunds and the
// freight rule; the windows and the refund timeline; the e-way bill invoice of a consignment.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  acceptDeadline,
  CHECKOUT,
  consignmentKey,
  ewayInvoice,
  keepsNothing,
  priceCheckout,
  priceOrder,
  refundExpectedBy,
  RETURN,
  returnDeadline,
  returnRefund,
  type CheckoutLineInput,
} from '../src/modules/commerce';
import { priceGoodsLine } from '../src/modules/pricing';

const line = (over: Partial<CheckoutLineInput> = {}): CheckoutLineInput => ({
  sellerOrgId: 'org_a',
  locationId: 'slo_a',
  listItemId: null,
  priceItemId: 'cpi_1',
  variantId: 'var_1',
  sku: 'TILE-1',
  description: 'Tile',
  categoryId: 'cat_tiles',
  hsn: '69072100',
  unit: 'BOX',
  quantity: 10,
  unitPricePaise: 100_000n,
  gstRateBps: 1800,
  ...over,
});

const STATES = new Map([
  ['org_a', '29'],
  ['org_b', '27'],
  ['org_c', '29'],
]);
const FREIGHT = { freightPaise: 28_400n, gstRateBps: 1800, gstPaise: 5_112n };

describe('the state machines (§3)', () => {
  it('pays or lapses a checkout once', () => {
    expect(CHECKOUT.can('pending_payment', 'paid')).toBe(true);
    expect(CHECKOUT.can('pending_payment', 'lapsed')).toBe(true);
    expect(CHECKOUT.can('paid', 'lapsed')).toBe(false);
    expect(CHECKOUT.can('lapsed', 'paid')).toBe(false);
  });

  it('refunds or replaces a return only once the goods are back', () => {
    expect(RETURN.can('requested', 'refunding')).toBe(false);
    expect(RETURN.can('requested', 'received')).toBe(true);
    // A warranty return ends after pickup when its claim is closed (warranties.md Q4).
    expect(RETURN.can('picked_up', 'withdrawn')).toBe(true);
    expect(RETURN.can('received', 'refunding')).toBe(true);
    expect(RETURN.can('received', 'replacing')).toBe(true);
    expect(RETURN.can('refunding', 'settled')).toBe(false);
    expect(RETURN.can('replaced', 'settled')).toBe(true);
    expect(() => RETURN.assert('settled', 'refunding')).toThrow();
  });
});

describe('pricing a checkout (M1)', () => {
  it('splits by seller and origin, with each order’s freight in its hold', () => {
    const priced = priceCheckout({
      siteStateCode: '29',
      sellerStateCodes: STATES,
      lines: [
        line(),
        line({ variantId: 'var_2', priceItemId: 'cpi_2', unitPricePaise: 40_000n, quantity: 5 }),
        line({ sellerOrgId: 'org_b', locationId: 'slo_b', priceItemId: 'cpi_3' }),
        // A city-wide offer: delivered by the seller, no freight (Q12).
        line({ sellerOrgId: 'org_c', locationId: null, priceItemId: 'cpi_4' }),
      ],
      freight: new Map([
        [consignmentKey('org_a', 'slo_a'), FREIGHT],
        [consignmentKey('org_b', 'slo_b'), FREIGHT],
      ]),
    });
    expect(
      priced.orders.map((o) => [
        o.sellerOrgId,
        o.deliveryMode,
        o.interstate,
        o.priced.lines.map((l) => [l.lineNo, l.variantId, l.totalPaise]),
        o.priced.amountPaise,
        o.freightPaise + o.freightGstPaise,
        o.holdPaise,
      ]),
    ).toEqual([
      [
        'org_a',
        'platform',
        false,
        [
          [1, 'var_1', '1180000'],
          [2, 'var_2', '236000'],
        ],
        1_416_000n,
        33_512n,
        1_449_512n,
      ],
      ['org_b', 'platform', true, [[1, 'var_1', '1180000']], 1_180_000n, 33_512n, 1_213_512n],
      ['org_c', 'seller', false, [[1, 'var_1', '1180000']], 1_180_000n, 0n, 1_180_000n],
    ]);
    expect(priced.totals).toEqual({
      taxablePaise: 3_200_000n,
      gstPaise: 576_000n,
      goodsPaise: 3_776_000n,
      freightPaise: 56_800n,
      freightGstPaise: 10_224n,
      totalPaise: 3_843_024n,
    });
  });

  it('refuses an empty cart, too many lines or sellers, and a seller without a state', () => {
    const price = (lines: CheckoutLineInput[]) =>
      priceCheckout({ siteStateCode: '29', sellerStateCodes: STATES, lines, freight: new Map() });
    expect(() => price([])).toThrow(expect.objectContaining({ code: 'CART_EMPTY' }));
    const many = Array.from({ length: 51 }, (_, i) => line({ variantId: `var_${i}` }));
    expect(() => price(many)).toThrow(expect.objectContaining({ code: 'CART_INVALID' }));
    const sellers = Array.from({ length: 11 }, (_, i) =>
      line({ sellerOrgId: 'org_a', locationId: `slo_${i}` }),
    );
    expect(() => price(sellers)).toThrow(expect.objectContaining({ code: 'CART_INVALID' }));
    expect(() => price([line({ sellerOrgId: 'org_x' })])).toThrow(
      expect.objectContaining({ code: 'SELLER_INELIGIBLE' }),
    );
  });

  it('property: totals are the sums of the orders, and every line is Pricing’s formula', () => {
    const arbitraryLine = fc.record({
      seller: fc.constantFrom('org_a', 'org_b', 'org_c'),
      location: fc.constantFrom('slo_1', 'slo_2', null),
      variant: fc.integer({ min: 1, max: 40 }),
      unit: fc.bigInt({ min: 1n, max: 5_000_000n }),
      quantity: fc.integer({ min: 1, max: 500 }),
      rate: fc.constantFrom(0, 500, 1200, 1800, 2800),
      tier: fc.constantFrom(0, 0, 250, 1000),
    });
    const arbitraryFreight = fc.record({
      freightPaise: fc.bigInt({ min: 0n, max: 500_000n }),
      gstPaise: fc.bigInt({ min: 0n, max: 90_000n }),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(arbitraryLine, {
          minLength: 1,
          maxLength: 30,
          selector: (l) => `${l.seller}|${l.location}|${l.variant}`,
        }),
        fc.array(arbitraryFreight, { minLength: 9, maxLength: 9 }),
        fc.boolean(),
        (cart, freights, reversed) => {
          const lines = cart.map((l) =>
            line({
              sellerOrgId: l.seller,
              locationId: l.location,
              variantId: `var_${String(l.variant).padStart(2, '0')}`,
              priceItemId: `cpi_${l.seller}_${l.location}_${l.variant}`,
              unitPricePaise: l.unit,
              quantity: l.quantity,
              gstRateBps: l.rate,
              tierDiscountBps: l.tier,
            }),
          );
          const freight = new Map(
            ['org_a', 'org_b', 'org_c'].flatMap((s, i) =>
              ['slo_1', 'slo_2'].map((loc, j) => [
                consignmentKey(s, loc),
                { ...freights[i * 3 + j]!, gstRateBps: 1800 },
              ]),
            ),
          );
          const input = { siteStateCode: '29', sellerStateCodes: STATES, freight };
          const priced = priceCheckout({ ...input, lines });
          // The cart's order never matters (M1).
          const again = priceCheckout({ ...input, lines: reversed ? [...lines].reverse() : lines });
          expect(again).toEqual(priced);

          const sum = (pick: (o: (typeof priced.orders)[number]) => bigint) =>
            priced.orders.reduce((acc, o) => acc + pick(o), 0n);
          expect(priced.totals.taxablePaise).toBe(sum((o) => o.priced.taxablePaise));
          expect(priced.totals.gstPaise).toBe(sum((o) => o.priced.gstPaise));
          expect(priced.totals.goodsPaise).toBe(sum((o) => o.priced.amountPaise));
          expect(priced.totals.freightPaise + priced.totals.freightGstPaise).toBe(
            sum((o) => o.freightPaise + o.freightGstPaise),
          );
          expect(priced.totals.totalPaise).toBe(sum((o) => o.holdPaise));
          expect(priced.orders.reduce((n, o) => n + o.priced.lines.length, 0)).toBe(lines.length);

          for (const order of priced.orders) {
            // One order per seller and origin, its lines numbered from 1.
            expect(new Set(order.priced.lines.map((l) => l.lineNo)).size).toBe(
              order.priced.lines.length,
            );
            expect(order.holdPaise).toBe(
              order.priced.amountPaise + order.freightPaise + order.freightGstPaise,
            );
            expect(order.deliveryMode).toBe(order.locationId ? 'platform' : 'seller');
            if (order.deliveryMode === 'seller') expect(order.freightPaise).toBe(0n);
            // Each order is R1-11's own pricing of its lines, so claims and refunds agree with it.
            expect(order.priced).toEqual(
              priceOrder(
                lines
                  .filter((l) => consignmentKey(l.sellerOrgId, l.locationId) === order.key)
                  .sort((a, b) => a.variantId.localeCompare(b.variantId)),
                order.interstate,
              ),
            );
            for (const priced of order.priced.lines) {
              const source = lines.find(
                (l) =>
                  consignmentKey(l.sellerOrgId, l.locationId) === order.key &&
                  l.variantId === priced.variantId,
              )!;
              const formula = priceGoodsLine({
                unitPaise: source.unitPricePaise,
                quantity: source.quantity,
                gstRateBps: BigInt(source.gstRateBps),
                tierDiscountBps: BigInt(source.tierDiscountBps ?? 0),
                interstate: order.interstate,
              });
              expect([priced.taxablePaise, priced.gstPaise, priced.totalPaise]).toEqual([
                String(formula.taxablePaise),
                String(formula.gstPaise),
                String(formula.totalPaise),
              ]);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('returns (M8)', () => {
  const order = () => {
    const priced = priceOrder(
      [line(), line({ variantId: 'var_2', unitPricePaise: 40_000n, quantity: 5 })],
      false,
    );
    return {
      lines: priced.lines,
      interstate: false,
      freightPaise: 28_400n,
      freightGstPaise: 5_112n,
    };
  };

  it('refunds the returned lines as priced, and the freight only when nothing is kept', () => {
    const part = returnRefund(order(), [{ lineNo: 1, quantity: 4 }]);
    expect(part).toMatchObject({ goodsPaise: 472_000n, freightPaise: 0n, refundPaise: 472_000n });
    expect(part.lines).toEqual([
      { lineNo: 1, quantity: 4, taxablePaise: '400000', gstPaise: '72000', totalPaise: '472000' },
    ]);
    const all = returnRefund(order(), [
      { lineNo: 1, quantity: 10 },
      { lineNo: 2, quantity: 5 },
    ]);
    expect(all).toMatchObject({
      goodsPaise: 1_416_000n,
      freightPaise: 33_512n,
      keepsNothing: true,
    });
    expect(all.refundPaise).toBe(1_449_512n);
    expect(keepsNothing(order().lines, [{ lineNo: 1, quantity: 10 }])).toBe(false);
    expect(() => returnRefund(order(), [{ lineNo: 3, quantity: 1 }])).toThrow(
      expect.objectContaining({ code: 'CLAIM_LINES_INVALID' }),
    );
  });

  it('closes the return window at the release (D14), and opens none before delivery', () => {
    const deliveredAt = new Date('2026-10-16T08:30:00.000Z');
    expect(returnDeadline({ deliveredAt: null, releaseAt: null })).toBeNull();
    expect(returnDeadline({ deliveredAt, releaseAt: null })?.toISOString()).toBe(
      '2026-10-23T08:30:00.000Z',
    );
    const later = new Date('2026-10-25T08:30:00.000Z');
    expect(returnDeadline({ deliveredAt, releaseAt: later })).toEqual(later);
  });
});

describe('windows and timelines (M4, M9)', () => {
  it('gives the seller 24 hours to accept', () => {
    expect(acceptDeadline(new Date('2026-10-13T06:00:00.000Z')).toISOString()).toBe(
      '2026-10-14T06:00:00.000Z',
    );
  });

  it('expects a refund within 7 working days, Monday to Friday, by the IST date', () => {
    // Tuesday 13 October, 11:30 IST: seven working days later is Thursday 22 October.
    expect(refundExpectedBy(new Date('2026-10-13T06:00:00.000Z'))).toBe('2026-10-22');
    // Friday 16 October, 23:00 IST is still Friday in India.
    expect(refundExpectedBy(new Date('2026-10-16T17:30:00.000Z'))).toBe('2026-10-27');
    // Saturday counts from the Monday after.
    expect(refundExpectedBy(new Date('2026-10-17T06:00:00.000Z'))).toBe('2026-10-27');
  });
});

describe('the e-way bill invoice of a consignment (M5)', () => {
  it('carries the lines and the GST split so its value is the declared value', () => {
    const priced = priceOrder([line({ quantity: 60 })], false);
    const invoice = ewayInvoice({
      number: 'SP/2627/000001',
      date: '2026-10-13',
      supplierGstin: '29AAECK1234M1Z2',
      interstate: false,
      lines: priced.lines,
    });
    expect(invoice).toEqual({
      number: 'SP/2627/000001',
      date: '2026-10-13',
      supplierGstin: '29AAECK1234M1Z2',
      recipientGstin: null,
      lines: [
        {
          hsn: '69072100',
          description: 'Tile',
          quantity: 60,
          unit: 'BOX',
          taxablePaise: 6_000_000n,
          gstRateBps: 1800,
        },
      ],
      cgstPaise: 540_000n,
      sgstPaise: 540_000n,
      igstPaise: 0n,
    });
    const across = ewayInvoice({
      number: 'SP/2627/000002',
      date: '2026-10-13',
      supplierGstin: '27AABCS1234Q1Z5',
      interstate: true,
      lines: priced.lines,
    });
    expect([across.cgstPaise, across.igstPaise]).toEqual([0n, 1_080_000n]);
  });
});
