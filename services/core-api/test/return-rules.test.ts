// TD-11's pure rules (docs/design/returns.md R1, R2, R4, R6, R8): what of a line may still come
// back or be credited, a line refunded in parts priced so the parts add up to exactly what was
// paid for it (property tests with tier and seller discounts and {Brand}'s promotion shares),
// refunds of several returns merged per line for the release, an inspection's arithmetic, and
// budgets counting what returns and credits gave back once.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assertInspection,
  assertReturnable,
  budgetUsageOf,
  closedCredited,
  mergeRefundLines,
  ordersKeepingNothing,
  partRefundLines,
  priceOrder,
  refundedBefore,
  refundLines,
  returnableLines,
  returnRefundAfter,
  shortageCredited,
  type BudgetBasis,
  type CommitmentLine,
  type LineInput,
  type LineReceipt,
  type OrderLine,
  receivingRules,
  type ReturnHistory,
} from '../src/modules/commerce';

type LineReceived = receivingRules.LineReceived;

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

const orderOf = (...items: LineInput[]) => {
  const priced = priceOrder(items, false);
  return {
    lines: priced.lines as OrderLine[],
    interstate: false,
    freightPaise: 15_000n,
    freightGstPaise: 2_700n,
  };
};

const totals = (over: Partial<LineReceived> & { lineNo: number }): LineReceived => ({
  variantId: 'var_1',
  unit: 'BOX',
  ordered: 10,
  dispatched: 10,
  notShipped: 0,
  counted: 0,
  accepted: 0,
  damaged: 0,
  rejected: 0,
  held: 0,
  short: 0,
  excess: 0,
  open: 0,
  ...over,
});

const back = (
  kind: string,
  lines: { lineNo: number; quantity: number }[],
  status = 'settled',
  outcome = 'refund',
): ReturnHistory => ({ kind, status, outcome, lines });

describe('what may still come back or be credited (R1, R2)', () => {
  const order = orderOf(input(), input({ quantity: 5, priceItemId: 'cpi_2', variantId: 'var_2' }));

  it('counts everything not closed as at the site when the line was never received', () => {
    const [tiles] = returnableLines(order.lines, undefined, []);
    expect(tiles).toMatchObject({ atSite: 10, missing: 0, returnable: 10, creditable: 0 });
  });

  it('takes what was counted less what is held, and what never arrived, from the receipts', () => {
    const [tiles] = returnableLines(
      order.lines,
      [totals({ lineNo: 1, dispatched: 8, notShipped: 2, counted: 7, short: 1, held: 2 })],
      [],
    );
    // 7 counted, 2 of them still held for inspection: 5 at the site; 2 closed + 1 short missing.
    expect(tiles).toMatchObject({ atSite: 5, missing: 3, returnable: 5, creditable: 3 });
  });

  it('subtracts earlier returns, credits and the claim; a settled replacement gives back nothing', () => {
    const lines = returnableLines(
      order.lines,
      [totals({ lineNo: 1, notShipped: 2, counted: 8, accepted: 8 })],
      [
        back('return', [{ lineNo: 1, quantity: 3 }]),
        back('return', [{ lineNo: 1, quantity: 1 }], 'settled', 'replace'),
        back('return', [{ lineNo: 1, quantity: 4 }], 'withdrawn'),
        back('shortfall', [{ lineNo: 1, quantity: 1 }]),
      ],
      [{ lineNo: 2, quantity: 2 }],
    );
    expect(lines[0]).toMatchObject({
      atSite: 8,
      returned: 3,
      credited: 1,
      refunded: 4,
      returnable: 5,
      creditable: 1,
    });
    expect(lines[1]).toMatchObject({ claimed: 2, refunded: 2, returnable: 3 });
    expect(
      refundedBefore(
        [
          back('return', [{ lineNo: 1, quantity: 3 }]),
          back('shortfall', [{ lineNo: 1, quantity: 1 }], 'refunding'),
        ],
        [{ lineNo: 2, quantity: 2 }],
      ),
    ).toEqual([
      { lineNo: 1, quantity: 4 },
      { lineNo: 2, quantity: 2 },
    ]);
  });

  it('never returns a sample, nor more than is left of the line', () => {
    const sample = { ...order.lines[0]!, sample: true as const };
    expect(returnableLines([sample], undefined, [])[0]).toMatchObject({
      returnable: 0,
      creditable: 0,
    });
    const known = returnableLines(order.lines, undefined, []);
    expect(() => assertReturnable('return', [{ lineNo: 1, quantity: 11 }], known)).toThrow(
      /return 1 to 10/,
    );
    expect(() => assertReturnable('shortfall', [{ lineNo: 1, quantity: 1 }], known)).toThrow(
      /can be credited/,
    );
    expect(() =>
      assertReturnable(
        'return',
        [
          { lineNo: 1, quantity: 1 },
          { lineNo: 1, quantity: 1 },
        ],
        known,
      ),
    ).toThrow();
    expect(() => assertReturnable('return', [{ lineNo: 9, quantity: 1 }], known)).toThrow();
    expect(() => assertReturnable('return', [], known)).toThrow();
    expect(() => assertReturnable('return', [{ lineNo: 2, quantity: 5 }], known)).not.toThrow();
  });

  it('closes the shortage by credits only with nothing damaged, rejected or held (review M2)', () => {
    // Tiles: 2 of 10 came damaged. Adhesive: 2 of 5 short, both credited.
    const received = (damaged: number, held = 0) => [
      totals({ lineNo: 1, counted: 10, accepted: 10 - damaged - held, damaged, held }),
      totals({ lineNo: 2, ordered: 5, dispatched: 5, counted: 3, accepted: 3, short: 2 }),
    ];
    const credit = [back('shortfall', [{ lineNo: 2, quantity: 2 }])];
    const of = (t: LineReceived[], history: ReturnHistory[]) =>
      shortageCredited(returnableLines(order.lines, t, history), t);
    expect(of(received(2), credit)).toBe(false);
    expect(of(received(0, 1), credit)).toBe(false);
    expect(of(received(0), credit)).toBe(true);
    expect(of(received(0), [])).toBe(false);
    expect(
      of([totals({ lineNo: 1, counted: 10, accepted: 9, rejected: 1 }), received(0)[1]!], credit),
    ).toBe(false);
  });

  it('credits the closed rest after units credited for what was short (review L2)', () => {
    // 3 closed unsent and 2 short; the buyer's credit of 2 was of the short ones.
    expect(closedCredited({ notShipped: 3, short: 2, credited: 2, closedRestCredited: 0 })).toBe(0);
    // A buyer's credit beyond what was short took closed units.
    expect(closedCredited({ notShipped: 3, short: 2, credited: 4, closedRestCredited: 0 })).toBe(2);
    // The sweep's closed-rest credit is of closed units; the buyer's 2 beside it of short ones.
    expect(closedCredited({ notShipped: 3, short: 2, credited: 5, closedRestCredited: 3 })).toBe(3);
    // Never more than was closed.
    expect(closedCredited({ notShipped: 1, short: 0, credited: 4, closedRestCredited: 0 })).toBe(1);
  });
});

describe('a line refunded in parts (R4)', () => {
  it('prices the first part as before, and the rest as the line less what was refunded', () => {
    const order = orderOf(input({ unitPricePaise: 33_333n, quantity: 7, tierDiscountBps: 750 }));
    const first = partRefundLines(order.lines, [{ lineNo: 1, quantity: 3 }], false);
    expect(first).toEqual(refundLines(order.lines, [{ lineNo: 1, quantity: 3 }], false));
    const rest = partRefundLines(order.lines, [{ lineNo: 1, quantity: 4 }], false, [
      { lineNo: 1, quantity: 3 },
    ]);
    const line = order.lines[0]!;
    expect(BigInt(first[0]!.totalPaise) + BigInt(rest[0]!.totalPaise)).toBe(
      BigInt(line.totalPaise),
    );
    expect(BigInt(first[0]!.taxablePaise) + BigInt(rest[0]!.taxablePaise)).toBe(
      BigInt(line.taxablePaise),
    );
    expect(() =>
      partRefundLines(order.lines, [{ lineNo: 1, quantity: 5 }], false, [
        { lineNo: 1, quantity: 3 },
      ]),
    ).toThrow(/claim 1 to 4/);
  });

  it('adds up to exactly each line in any parts, never a negative part (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 100, max: 5_000_000 }),
        fc.constantFrom(0, 500, 1200, 2800),
        fc.constantFrom(0, 250, 1000),
        fc.integer({ min: 0, max: 50_000 }),
        fc.integer({ min: 0, max: 30_000 }),
        fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 1, maxLength: 8 }),
        (quantity, unit, gstBps, tierBps, sellerDiscount, brandShare, cuts) => {
          const gross = BigInt(unit) * BigInt(quantity);
          const seller = BigInt(sellerDiscount) < gross / 2n ? BigInt(sellerDiscount) : 0n;
          const [priced] = orderOf(
            input({
              quantity,
              unitPricePaise: BigInt(unit),
              gstRateBps: gstBps,
              tierDiscountBps: tierBps,
              ...(seller > 0n ? { sellerDiscountPaise: seller } : {}),
            }),
          ).lines;
          const share = BigInt(brandShare) < BigInt(priced!.totalPaise) / 2n ? brandShare : 0;
          const line: OrderLine =
            share > 0
              ? {
                  ...priced!,
                  discountPaise: String(share),
                  promotionShares: Object.fromEntries(
                    [
                      ['prm_a', share - Math.floor(share / 3)],
                      ['prm_b', Math.floor(share / 3)],
                    ]
                      .filter(([, v]) => Number(v) > 0)
                      .map(([k, v]) => [k, String(v)]),
                  ),
                }
              : priced!;
          // Cut the line into parts by the drawn sizes, the last part taking the rest.
          const parts: number[] = [];
          let left = quantity;
          for (const cut of cuts) {
            if (left <= 0) break;
            const take = Math.min(cut, left);
            parts.push(take);
            left -= take;
          }
          if (left > 0) parts.push(left);
          const before: { lineNo: number; quantity: number }[] = [];
          const refunded = parts.map((q) => {
            const [part] = partRefundLines([line], [{ lineNo: 1, quantity: q }], false, before);
            before.push({ lineNo: 1, quantity: q });
            return part!;
          });
          for (const p of refunded) {
            expect(BigInt(p.taxablePaise) >= 0n).toBe(true);
            expect(BigInt(p.gstPaise) >= 0n).toBe(true);
            expect(BigInt(p.totalPaise) >= 0n).toBe(true);
            expect(BigInt(p.discountPaise ?? '0') >= 0n).toBe(true);
          }
          const merged = mergeRefundLines([refunded]);
          expect(merged).toHaveLength(1);
          expect(merged[0]).toMatchObject({
            quantity,
            taxablePaise: line.taxablePaise,
            gstPaise: line.gstPaise,
            totalPaise: line.totalPaise,
          });
          expect(merged[0]!.discountPaise ?? '0').toBe(line.discountPaise ?? '0');
          if (line.promotionShares)
            expect(merged[0]!.promotionShares).toEqual(line.promotionShares);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('refunds the freight once, with the part after which nothing is kept', () => {
    const order = orderOf(input({ quantity: 4 }));
    const first = returnRefundAfter(order, [{ lineNo: 1, quantity: 1 }]);
    expect(first).toMatchObject({ freightPaise: 0n, keepsNothing: false });
    const last = returnRefundAfter(
      order,
      [{ lineNo: 1, quantity: 3 }],
      [{ lineNo: 1, quantity: 1 }],
    );
    expect(last).toMatchObject({ freightPaise: 17_700n, keepsNothing: true });
    expect(first.goodsPaise + last.goodsPaise).toBe(BigInt(order.lines[0]!.totalPaise));
    expect(last.refundPaise).toBe(last.goodsPaise + 17_700n);
  });

  it('merges several returns by line for the release', () => {
    const order = orderOf(
      input(),
      input({ quantity: 5, priceItemId: 'cpi_2', variantId: 'var_2' }),
    );
    const a = partRefundLines(order.lines, [{ lineNo: 2, quantity: 2 }], false);
    const b = partRefundLines(
      order.lines,
      [
        { lineNo: 1, quantity: 4 },
        { lineNo: 2, quantity: 3 },
      ],
      false,
      [{ lineNo: 2, quantity: 2 }],
    );
    const merged = mergeRefundLines([a, b]);
    expect(merged.map((l) => [l.lineNo, l.quantity])).toEqual([
      [1, 4],
      [2, 5],
    ]);
    expect(merged[1]!.totalPaise).toBe(order.lines[1]!.totalPaise);
  });
});

describe('an inspection (R6)', () => {
  const lines = [{ lineNo: 1, quantity: 3 }];

  it('names each line once, its resaleable and damaged units adding up to what came back', () => {
    expect(() => assertInspection(lines, [{ lineNo: 1, resaleable: 2, damaged: 1 }])).not.toThrow();
    expect(() => assertInspection(lines, [{ lineNo: 1, resaleable: 3, damaged: 1 }])).toThrow();
    expect(() => assertInspection(lines, [{ lineNo: 2, resaleable: 3, damaged: 0 }])).toThrow();
    expect(() => assertInspection(lines, [])).toThrow();
    expect(() =>
      assertInspection(lines, [
        { lineNo: 1, resaleable: 3, damaged: 0 },
        { lineNo: 1, resaleable: 3, damaged: 0 },
      ]),
    ).toThrow();
    expect(() => assertInspection(lines, [{ lineNo: 1, resaleable: -1, damaged: 4 }])).toThrow();
  });
});

describe('budgets and what came back (R8)', () => {
  const NOW = new Date('2026-11-13T06:00:00.000Z');
  const order: CommitmentLine = {
    source: 'order',
    sourceId: 'mto_1',
    lineNo: 1,
    contextId: 'pcx_1',
    categoryPath: ['cat_tiles'],
    quantity: 100,
    amountPaise: 100_000n,
    // TD-14 settings (purchasing.md §10.8, Q20): the line's GST and its share of the order's
    // charges, read only on the bases that count them.
    taxPaise: 18_000n,
    chargesPaise: 10_000n,
    chargesTaxPaise: 1_800n,
    sourceStatus: 'delivered',
    expiresAt: null,
    createdAt: NOW,
  };
  const usage = (receipt: LineReceipt, basis?: BudgetBasis) =>
    budgetUsageOf([order], NOW, new Map([['mto_1:1', receipt]]), undefined, basis);

  it('takes what a return took back off both committed and received', () => {
    expect(usage({ accepted: 100, notShipped: 0, returned: 20 })).toMatchObject({
      committedPaise: 80_000n,
      receivedPaise: 80_000n,
    });
  });

  it('counts a credit only beyond the units closed unsent, never twice', () => {
    // 40 closed unsent and credited: the closure already left the commitment.
    expect(usage({ accepted: 60, notShipped: 40, credited: 40 })).toMatchObject({
      committedPaise: 60_000n,
      receivedPaise: 60_000n,
    });
    // 40 closed and 5 short credited beyond them.
    expect(usage({ accepted: 55, notShipped: 40, credited: 45 })).toMatchObject({
      committedPaise: 55_000n,
    });
    // Review L2: 5 short credited before the closed rest was: they are no longer committed.
    expect(usage({ accepted: 55, notShipped: 40, short: 5, credited: 5 })).toMatchObject({
      committedPaise: 55_000n,
    });
    // And the sweep's closed-rest credit of the 40 beside them counts nothing again.
    expect(
      usage({ accepted: 55, notShipped: 40, short: 5, credited: 45, closedRestCredited: 40 }),
    ).toMatchObject({ committedPaise: 55_000n });
  });

  it('gives back goods and their GST with their units, charges kept while the order keeps anything (R4)', () => {
    // 20 of 100 returned: a fifth of the goods leaves both figures; the freight was spent and
    // is not refunded (R4), so the line's charges stay counted in full.
    expect(usage({ accepted: 100, notShipped: 0, returned: 20 }, 'goods')).toMatchObject({
      committedPaise: 80_000n,
      receivedPaise: 80_000n,
    });
    expect(usage({ accepted: 100, notShipped: 0, returned: 20 }, 'delivered')).toMatchObject({
      committedPaise: 90_000n,
      receivedPaise: 90_000n,
    });
    // 94,400 of goods with GST, and the whole 11,800 of charges with theirs.
    expect(
      usage({ accepted: 100, notShipped: 0, returned: 20 }, 'delivered_with_gst'),
    ).toMatchObject({ committedPaise: 106_200n, receivedPaise: 106_200n });
    // 10 short and credited: 90,000 of goods and the full 10,000 of freight were spent.
    expect(
      usage({ accepted: 90, notShipped: 0, short: 10, credited: 10 }, 'delivered'),
    ).toMatchObject({ committedPaise: 100_000n, receivedPaise: 100_000n });
    expect(
      usage({ accepted: 90, notShipped: 0, short: 10, credited: 10 }, 'delivered_with_gst'),
    ).toMatchObject({ committedPaise: 118_000n, receivedPaise: 118_000n });
    expect(usage({ accepted: 90, notShipped: 0, short: 10, credited: 10 }, 'goods')).toMatchObject({
      committedPaise: 90_000n,
      receivedPaise: 90_000n,
    });
  });

  it('releases the charges only when the order keeps nothing, as its freight is refunded (R4)', () => {
    // Every unit returned or credited: nothing of the order is kept, its freight refunded.
    for (const basis of ['goods', 'delivered', 'delivered_with_gst'] as const) {
      expect(
        usage({ accepted: 90, notShipped: 0, returned: 90, credited: 10 }, basis),
      ).toMatchObject({ committedPaise: 0n, receivedPaise: 0n });
    }
  });

  it('keeps a wholly returned line its charges while another line of the order is kept', () => {
    const second: CommitmentLine = {
      ...order,
      lineNo: 2,
      quantity: 10,
      amountPaise: 50_000n,
      taxPaise: 9_000n,
      chargesPaise: 5_000n,
      chargesTaxPaise: 900n,
    };
    const allBack: LineReceipt = { accepted: 100, notShipped: 0, returned: 100 };
    const both = (basis: BudgetBasis, two: LineReceipt) =>
      budgetUsageOf(
        [order, second],
        NOW,
        new Map([
          ['mto_1:1', allBack],
          ['mto_1:2', two],
        ]),
        undefined,
        basis,
      );
    // Line 1 all back, line 2 kept: line 1 keeps its 10,000 of charges.
    expect(both('delivered', { accepted: 10, notShipped: 0 })).toMatchObject({
      committedPaise: 65_000n,
      receivedPaise: 65_000n,
    });
    expect(both('delivered_with_gst', { accepted: 10, notShipped: 0 })).toMatchObject({
      committedPaise: 76_700n,
      receivedPaise: 76_700n,
    });
    expect(both('goods', { accepted: 10, notShipped: 0 })).toMatchObject({
      committedPaise: 50_000n,
    });
    // Line 2 back too: the order keeps nothing and every charge leaves.
    expect(both('delivered', { accepted: 10, notShipped: 0, returned: 10 })).toMatchObject({
      committedPaise: 0n,
      receivedPaise: 0n,
    });
    // A budget covering line 1 only is told, from the whole order, that line 2 is still kept.
    const received = new Map([['mto_1:1', allBack]]);
    const kept = ordersKeepingNothing([order, second], received);
    expect(budgetUsageOf([order], NOW, received, undefined, 'delivered', kept)).toMatchObject({
      committedPaise: 10_000n,
    });
  });

  it('leaves a closed rest (TD-10) taking its charges with its units, as before', () => {
    // 40 closed unsent, not credited: 60% of the goods and of the charges, as B4 counts it.
    expect(usage({ accepted: 60, notShipped: 40 }, 'delivered')).toMatchObject({
      committedPaise: 66_000n,
      receivedPaise: 66_000n,
    });
    // The closed rest credited by the sweep: no different.
    expect(
      usage({ accepted: 60, notShipped: 40, credited: 40, closedRestCredited: 40 }, 'delivered'),
    ).toMatchObject({ committedPaise: 66_000n, receivedPaise: 66_000n });
  });

  it('never counts below nothing, however much comes back (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        (accepted, notShipped, returned, credited) => {
          const u = usage({ accepted, notShipped, returned, credited });
          expect(u.committedPaise >= 0n && u.committedPaise <= 100_000n).toBe(true);
          expect(u.receivedPaise >= 0n && u.receivedPaise <= u.committedPaise).toBe(true);
        },
      ),
    );
  });
});
