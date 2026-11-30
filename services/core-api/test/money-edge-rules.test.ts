// FG-12's pure rules in Commerce (docs/design/money-edges.md M1, M4): a debit note's increase shared
// by units so a line's parts carry it exactly; what of an order's accepted goods is released in a
// part; a part priced for release, and the rest after it adding up to the order.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  moneyEdgeRules,
  partRefundLines,
  priceOrder,
  priceOrderRelease,
  returnRefundAfter,
  type ClaimLine,
  type LineInput,
  type OrderLine,
} from '../src/modules/commerce';
import { SHIPPED_TAX } from './settings-fixtures';

const { pricePartRelease, releasableUnits, shareUpTo, withDebitShares } = moneyEdgeRules;

const input = (over: Partial<LineInput> = {}): LineInput => ({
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
const priced = priceOrder(
  [input(), input({ listItemId: 'mli_2', sku: 'GLUE', quantity: 5, unitPricePaise: 40_000n })],
  false,
);
const lines = priced.lines as OrderLine[];
const BPS = new Map([
  [1, 500n],
  [2, 300n],
]);

describe('a debit note’s share (M4)', () => {
  it('splits an increase so a line’s parts, in any order of sizes, carry exactly all of it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.array(fc.integer({ min: 1, max: 20 }), { maxLength: 10 }),
        (quantity, added, sizes) => {
          let taken = 0;
          let shared = 0n;
          for (const size of sizes) {
            const n = Math.min(size, quantity - taken);
            if (n <= 0) break;
            const part = shareUpTo(added, taken + n, quantity) - shareUpTo(added, taken, quantity);
            expect(part).toBeGreaterThanOrEqual(0n);
            shared += part;
            taken += n;
          }
          // Never more than added; all of it once every unit is taken.
          expect(shared).toBeLessThanOrEqual(added);
          if (taken === quantity) expect(shared).toBe(added);
        },
      ),
    );
  });

  it('prices a return after an increase at the price paid: the order’s plus its share', () => {
    const debited = [{ lineNo: 1, taxablePaise: 50_000n, gstPaise: 9_000n }];
    const order = { lines, interstate: false, freightPaise: 0n, freightGstPaise: 0n };
    const plain = returnRefundAfter(order, [{ lineNo: 1, quantity: 2 }]);
    const raised = returnRefundAfter(order, [{ lineNo: 1, quantity: 2 }], [], debited);
    // Two of ten boxes: a fifth of the ₹500 increase and its GST.
    expect(BigInt(raised.lines[0]!.taxablePaise) - BigInt(plain.lines[0]!.taxablePaise)).toBe(
      10_000n,
    );
    expect(BigInt(raised.lines[0]!.gstPaise) - BigInt(plain.lines[0]!.gstPaise)).toBe(1_800n);
    expect(raised.refundPaise - plain.refundPaise).toBe(11_800n);
    // The rest of the line afterwards carries the rest of the increase.
    const rest = returnRefundAfter(
      order,
      [{ lineNo: 1, quantity: 8 }],
      [{ lineNo: 1, quantity: 2 }],
      debited,
    );
    expect(raised.refundPaise + rest.refundPaise).toBe(BigInt(lines[0]!.totalPaise) + 59_000n);
    // A line without a note is untouched.
    expect(withDebitShares(plain.lines, lines, [], [])).toEqual(plain.lines);
  });
});

describe('what a part release takes (M1)', () => {
  it('releases accepted units not yet released nor returned, never negative', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 20 }),
        (accepted, returned, released) => {
          const units = releasableUnits(
            [{ lineNo: 1, quantity: accepted }],
            [{ lineNo: 1, quantity: returned }],
            [{ lineNo: 1, quantity: released }],
          );
          const left = accepted - returned - released;
          expect(units).toEqual(left > 0 ? [{ lineNo: 1, quantity: left }] : []);
        },
      ),
    );
  });

  it('prices a part, carries the freight on the first, and the rest adds up to the order', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 0, max: 4 }),
        fc.boolean(),
        (tiles, glue, withNote) => {
          const debited = withNote ? [{ lineNo: 1, taxablePaise: 50_001n, gstPaise: 9_000n }] : [];
          const asked: ClaimLine[] = [
            { lineNo: 1, quantity: tiles },
            ...(glue > 0 ? [{ lineNo: 2, quantity: glue }] : []),
          ];
          const fee = {
            feePaise: 15_000n,
            feeGstPaise: 2_700n,
            sacCode: '996812',
            description: 'Freight',
          };
          const part = pricePartRelease({
            lines,
            asked,
            before: [],
            interstate: false,
            debited,
            commissionBps: BPS,
            seller: SELLER,
            grossThisYearPaise: 0n,
            siteStateCode: '29',
            fee,
            tax: SHIPPED_TAX,
          });
          const goods = part.lines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
          expect(part.releasedPaise).toBe(goods + 17_700n);
          expect(part.breakdown.supplyPaise).toBe(goods);
          expect(part.breakdown.platformFeePaise).toBe(15_000n);
          // The rest: the order with its increase, less the part, priced as the release of what
          // the hold still holds; exactly the order's money in all.
          const added = debited.reduce((acc, d) => acc + d.taxablePaise + d.gstPaise, 0n);
          const held = priced.amountPaise + added + 17_700n - part.releasedPaise;
          const rest = priceOrderRelease({
            lines,
            refunded: part.lines,
            debited,
            commissionBps: BPS,
            seller: SELLER,
            grossThisYearPaise: part.breakdown.supplyPaise,
            siteStateCode: '29',
            heldPaise: held,
            tax: SHIPPED_TAX,
          });
          expect(rest.supplyPaise + part.breakdown.supplyPaise).toBe(priced.amountPaise + added);
          expect(rest.supplyTaxablePaise + part.breakdown.supplyTaxablePaise).toBe(
            priced.taxablePaise + (debited[0]?.taxablePaise ?? 0n),
          );
        },
      ),
    );
  });

  it('is priced after what was taken before, as a return of the same units', () => {
    const part = pricePartRelease({
      lines,
      asked: [{ lineNo: 1, quantity: 3 }],
      before: [{ lineNo: 1, quantity: 2 }],
      interstate: false,
      debited: [],
      commissionBps: BPS,
      seller: SELLER,
      grossThisYearPaise: 0n,
      siteStateCode: '29',
      tax: SHIPPED_TAX,
    });
    expect(part.lines).toEqual(
      partRefundLines(lines, [{ lineNo: 1, quantity: 3 }], false, [{ lineNo: 1, quantity: 2 }]),
    );
    expect(() =>
      pricePartRelease({
        lines,
        asked: [],
        before: [],
        interstate: false,
        debited: [],
        commissionBps: BPS,
        seller: SELLER,
        grossThisYearPaise: 0n,
        siteStateCode: '29',
        tax: SHIPPED_TAX,
      }),
    ).toThrow(/No accepted goods/);
  });
});
