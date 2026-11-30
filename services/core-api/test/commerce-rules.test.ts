// Materials order rules (docs/design/materials-orders.md §3, §4): the state machine, pricing from
// a seller's price list (C2), the e-way bill threshold (C4), claims' refunds and the release
// breakdown (C6), with property tests for the money.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  claimDeadline,
  commissionOf,
  commissionScopes,
  ewayBillRequired,
  needsEwayBill,
  netLines,
  ORDER,
  priceOrder,
  priceOrderRelease,
  refundLines,
  type LineInput,
} from '../src/modules/commerce';
import { EWAY_THRESHOLD } from '../src/modules/pricing';
import { SHIPPED_TAX, shippedSettings } from './settings-fixtures';

const line = (over: Partial<LineInput> = {}): LineInput => ({
  listItemId: 'mli_1',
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

const SELLER = {
  orgId: 'org_seller',
  legalName: 'Kaveri',
  gstin: '29AAECK1234M1Z2',
  gstStateCode: '29',
  registeredAddress: '14 Old Madras Road, Bengaluru, KA 560016',
  individualOrHuf: false,
  hasPan: true,
};

describe('the state machine (§3)', () => {
  it('reaches the money only through payment, confirmation, dispatch and delivery', () => {
    expect(ORDER.can('pending_payment', 'confirmed')).toBe(false);
    expect(ORDER.can('paid', 'dispatched')).toBe(false);
    expect(ORDER.can('confirmed', 'delivered')).toBe(false);
    expect(ORDER.can('dispatched', 'released')).toBe(false);
    expect(ORDER.can('delivered', 'released')).toBe(true);
    expect(ORDER.can('claimed', 'released')).toBe(false);
    expect(ORDER.can('delivered', 'refunding')).toBe(false);
    expect(() => ORDER.assert('released', 'refunding')).toThrow();
  });
});

describe('pricing an order (C2)', () => {
  it('prices each line by Pricing’s goods formula, intra- or inter-state', () => {
    const order = priceOrder([line(), line({ unitPricePaise: 40_000n, quantity: 5 })], false);
    expect(order.lines.map((l) => [l.lineNo, l.taxablePaise, l.gstPaise, l.totalPaise])).toEqual([
      [1, '1000000', '180000', '1180000'],
      [2, '200000', '36000', '236000'],
    ]);
    expect([order.taxablePaise, order.gstPaise, order.amountPaise]).toEqual([
      1_200_000n,
      216_000n,
      1_416_000n,
    ]);
    expect(() => priceOrder([], false)).toThrow('An order has');
  });

  it('property: lines sum to the totals and every amount is taxable plus GST', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            unit: fc.bigInt({ min: 1n, max: 10_000_000n }),
            qty: fc.integer({ min: 1, max: 1_000 }),
            rate: fc.constantFrom(0, 500, 1200, 1800, 2800),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        fc.boolean(),
        (items, interstate) => {
          const order = priceOrder(
            items.map((i) => line({ unitPricePaise: i.unit, quantity: i.qty, gstRateBps: i.rate })),
            interstate,
          );
          const sum = (f: 'taxablePaise' | 'gstPaise' | 'totalPaise') =>
            order.lines.reduce((acc, l) => acc + BigInt(l[f]), 0n);
          expect(sum('taxablePaise')).toBe(order.taxablePaise);
          expect(sum('gstPaise')).toBe(order.gstPaise);
          expect(order.amountPaise).toBe(order.taxablePaise + order.gstPaise);
          for (const l of order.lines) {
            expect(BigInt(l.totalPaise)).toBe(BigInt(l.taxablePaise) + BigInt(l.gstPaise));
          }
        },
      ),
    );
  });
});

describe('the e-way bill threshold (C4, Q5)', () => {
  it('is above the threshold of consignment value, not at it', () => {
    expect(ewayBillRequired(5_000_000n, 5_000_000n)).toBe(false);
    expect(ewayBillRequired(5_000_001n, 5_000_000n)).toBe(true);
  });

  it('ships at ₹50,000; a state’s own threshold covers only goods staying in it (configuration.md §5)', () => {
    expect(EWAY_THRESHOLD.default).toBe(5_000_000);
    const at = new Date('2026-10-13T06:00:00Z');
    expect(needsEwayBill(shippedSettings, 5_000_001n, at, 'KA', 'KA')).toBe(true);
    const scopes: string[] = [];
    const karnataka = {
      ...shippedSettings,
      at: ((d: { default: unknown }, _at?: Date, scope?: string) => {
        // The threshold's reads only: the state list is a setting too (R3-01).
        if (d === EWAY_THRESHOLD) scopes.push(scope ?? 'default');
        return scope === 'state:29' ? 10_000_000 : d.default;
      }) as typeof shippedSettings.at,
    };
    // Within Karnataka its own ₹1 lakh; from Karnataka to Maharashtra, or back, the default.
    expect(needsEwayBill(karnataka, 5_000_001n, at, 'KA', '29')).toBe(false);
    expect(needsEwayBill(karnataka, 5_000_001n, at, 'KA', 'MH')).toBe(true);
    expect(needsEwayBill(karnataka, 5_000_001n, at, '27', 'KA')).toBe(true);
    expect(needsEwayBill(karnataka, 5_000_001n, at, 'KA', null)).toBe(true);
    expect(scopes).toEqual(['state:29', 'default', 'default', 'default']);
  });
});

describe('the claim window (Q6, R1-52 SVC-5)', () => {
  const HOUR = 3_600_000;
  const deliveredAt = new Date('2026-10-13T06:00:00.000Z');
  const releaseAt = new Date(deliveredAt.getTime() + 7 * 24 * HOUR);
  const at = (hours: number) => new Date(deliveredAt.getTime() + hours * HOUR);

  it('is not started by the seller’s delivery: it stays open until the release', () => {
    expect(claimDeadline({ deliveredAt, releaseAt, acknowledgedAt: null })).toEqual(releaseAt);
    expect(claimDeadline({ deliveredAt: null, releaseAt: null, acknowledgedAt: null })).toBeNull();
  });

  it('runs 48 hours from the customer’s own acknowledgement, never past the release', () => {
    expect(claimDeadline({ deliveredAt, releaseAt, acknowledgedAt: at(30) })).toEqual(at(78));
    expect(claimDeadline({ deliveredAt, releaseAt, acknowledgedAt: at(150) })).toEqual(releaseAt);
  });
});

describe('claims and the release (C6)', () => {
  const order = priceOrder(
    [
      line(),
      line({ categoryId: 'cat_adhesive', unitPricePaise: 40_001n, quantity: 5, hsn: '3214' }),
    ],
    false,
  );

  it('refunds accepted quantities at the order’s prices, a whole line exactly', () => {
    const refund = refundLines(
      order.lines,
      [
        { lineNo: 1, quantity: 2 },
        { lineNo: 2, quantity: 5 },
      ],
      false,
    );
    expect(refund).toEqual([
      { lineNo: 1, quantity: 2, taxablePaise: '200000', gstPaise: '36000', totalPaise: '236000' },
      {
        lineNo: 2,
        quantity: 5,
        taxablePaise: order.lines[1]!.taxablePaise,
        gstPaise: order.lines[1]!.gstPaise,
        totalPaise: order.lines[1]!.totalPaise,
      },
    ]);
    expect(() => refundLines(order.lines, [{ lineNo: 1, quantity: 11 }], false)).toThrow();
    expect(() => refundLines(order.lines, [{ lineNo: 3, quantity: 1 }], false)).toThrow();
    expect(() =>
      refundLines(
        order.lines,
        [
          { lineNo: 1, quantity: 1 },
          { lineNo: 1, quantity: 1 },
        ],
        false,
      ),
    ).toThrow();
  });

  it('sums the commission per line at each line’s rate (Q9)', () => {
    expect(
      commissionOf([
        { taxablePaise: 1_000_000n, bps: 500n },
        { taxablePaise: 200_005n, bps: 300n },
      ]),
    ).toBe(50_000n + 6_000n);
    expect(commissionScopes('org_s', ['cat_leaf', 'cat_root'])).toEqual([
      'party:org_s',
      'category:cat_leaf',
      'category:cat_root',
      'default',
    ]);
  });

  it('releases the net supply with TCS and TDS on the net taxable value', () => {
    const refunded = refundLines(order.lines, [{ lineNo: 1, quantity: 2 }], false);
    const held = order.amountPaise - 236_000n;
    const b = priceOrderRelease({
      lines: order.lines,
      refunded,
      commissionBps: new Map([
        [1, 500n],
        [2, 300n],
      ]),
      seller: SELLER,
      grossThisYearPaise: 0n,
      siteStateCode: '29',
      heldPaise: held,
      tax: SHIPPED_TAX,
    });
    const netTaxable = order.taxablePaise - 200_000n;
    expect(b).toMatchObject({
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: held,
      supplyTaxablePaise: netTaxable,
      tdsPaise: netTaxable / 1000n,
      tcsCgstPaise: (netTaxable * 25n) / 10_000n,
      tcsSgstPaise: (netTaxable * 25n) / 10_000n,
      tcsIgstPaise: 0n,
      commissionPaise: 40_000n + 6_000n,
      payeeStateCode: '29',
    });
    expect(() =>
      priceOrderRelease({
        lines: order.lines,
        refunded: [],
        commissionBps: new Map(),
        seller: SELLER,
        grossThisYearPaise: 0n,
        siteStateCode: '33',
        heldPaise: held,
        tax: SHIPPED_TAX,
      }),
    ).toThrow('does not match the hold');
  });

  it('names the site’s state as the place of supply: a second city’s order is invoiced there (cities.md C5)', () => {
    const b = priceOrderRelease({
      lines: order.lines,
      refunded: [],
      commissionBps: new Map(),
      seller: SELLER,
      grossThisYearPaise: 0n,
      siteStateCode: '36',
      heldPaise: order.amountPaise,
      tax: SHIPPED_TAX,
    });
    // Payments picks the platform's Telangana registration from customerStateCode; the seller in
    // Karnataka supplies across states, so its TCS is IGST.
    expect(b).toMatchObject({
      customerStateCode: '36',
      payeeStateCode: '29',
      tcsCgstPaise: 0n,
      tcsSgstPaise: 0n,
    });
    expect(b.tcsIgstPaise).toBeGreaterThan(0n);
  });

  it('property: any claim leaves a breakdown that releases exactly what the hold still holds', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            unit: fc.bigInt({ min: 100n, max: 5_000_000n }),
            qty: fc.integer({ min: 1, max: 200 }),
            rate: fc.constantFrom(0, 500, 1200, 1800, 2800),
            claimed: fc.integer({ min: 0, max: 200 }),
            bps: fc.bigInt({ min: 0n, max: 1500n }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        fc.boolean(),
        fc.bigInt({ min: 0n, max: 100_000_000n }),
        (items, interstate, gross) => {
          const priced = priceOrder(
            items.map((i) => line({ unitPricePaise: i.unit, quantity: i.qty, gstRateBps: i.rate })),
            interstate,
          );
          const accepted = items
            .map((i, n) => ({ lineNo: n + 1, quantity: Math.min(i.claimed, i.qty) }))
            .filter((c) => c.quantity > 0);
          const refund = refundLines(priced.lines, accepted, interstate);
          const refundTotal = refund.reduce((acc, r) => acc + BigInt(r.totalPaise), 0n);
          const net = netLines(priced.lines, refund);
          if (net.every((l) => l.taxablePaise === 0n)) return; // refunded in full: no release
          const held = priced.amountPaise - refundTotal;
          const b = priceOrderRelease({
            lines: priced.lines,
            refunded: refund,
            commissionBps: new Map(items.map((i, n) => [n + 1, i.bps])),
            seller: { ...SELLER, gstStateCode: interstate ? '27' : '29' },
            grossThisYearPaise: gross,
            siteStateCode: '29',
            heldPaise: held,
            tax: SHIPPED_TAX,
          });
          expect(b.supplyPaise).toBe(held);
          expect(b.supplyTaxablePaise).toBe(net.reduce((acc, l) => acc + l.taxablePaise, 0n));
          const tcs = b.tcsCgstPaise + b.tcsSgstPaise + b.tcsIgstPaise;
          expect(
            b.supplyPaise - b.tdsPaise - tcs - b.commissionPaise - b.commissionGstPaise,
          ).toBeGreaterThanOrEqual(0n);
          expect(interstate ? b.tcsCgstPaise : b.tcsIgstPaise).toBe(0n);
        },
      ),
    );
  });
});
