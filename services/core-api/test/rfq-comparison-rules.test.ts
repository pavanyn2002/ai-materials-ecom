// TD-03's pure rules (docs/design/rfqs.md §10): a BOQ's rows as RFQ lines (rows of one product on
// one line, each kept; the rest with a reason), the largest-remainder shares of freight and of a
// line's landed cost (whole paise, adding up), and a bid line's stock as counted.
import { describe, expect, it } from 'vitest';
import {
  allocatePaise,
  availabilityOf,
  landedLines,
  planRfqFromBoq,
  rowSkip,
  samePlan,
  type BoqRow,
  type RowProgress,
} from '../src/modules/commerce';

const BOQ = 'boq_01M4T000000000000000000X01';

function row(
  rowNo: number,
  variantId: string | null,
  cartQuantity: number | null,
  extra: Partial<BoqRow> = {},
): BoqRow {
  return {
    rowNo,
    item: `Item ${rowNo}`,
    size: null,
    quantity: cartQuantity === null ? null : String(cartQuantity),
    unit: 'boxes',
    room: null,
    match: {
      status: variantId ? 'matched' : 'unmatched',
      variantId,
      source: variantId ? 'sku' : null,
      confirmed: variantId !== null,
      candidates: [],
      ai: null,
    },
    cartQuantity,
    conversion: variantId ? 'as_given' : null,
    ...extra,
  };
}

const LIMITS = { maxLines: 50, maxQuantity: 100_000 };

describe('planRfqFromBoq (§10.1)', () => {
  it('puts rows of one product on one line, keeping each row, in the BOQ’s order', () => {
    const plan = planRfqFromBoq(
      BOQ,
      [row(1, 'var_tile', 12), row(2, 'var_glue', 10), row(3, 'var_tile', 8), row(4, null, null)],
      new Map(),
      LIMITS,
    );
    expect(plan.lines).toEqual([
      {
        variantId: 'var_tile',
        quantity: 20,
        sources: [
          { boqId: BOQ, rowNo: 1, quantity: 12 },
          { boqId: BOQ, rowNo: 3, quantity: 8 },
        ],
      },
      { variantId: 'var_glue', quantity: 10, sources: [{ boqId: BOQ, rowNo: 2, quantity: 10 }] },
    ]);
    expect(plan.skipped).toEqual([{ rowNo: 4, code: 'unmatched' }]);
    expect(plan.remaining).toEqual([]);
  });

  it('says why every other row is not asked for', () => {
    const unconfirmed = row(2, 'var_b', 5, {
      match: {
        status: 'matched',
        variantId: 'var_b',
        source: 'ai',
        confirmed: false,
        candidates: [],
        ai: null,
      },
    });
    const leftOut = row(3, 'var_c', 5, {
      match: {
        status: 'left_out',
        variantId: 'var_c',
        source: 'sku',
        confirmed: true,
        candidates: [],
        ai: null,
      },
    });
    const unclear = row(4, 'var_d', 5, { conversion: 'unit_unclear' });
    const draft = row(5, 'var_e', 5, { review: ['pdf_draft'] });
    const progress = new Map<number, RowProgress>([
      [6, 'in_cart'],
      [7, 'in_rfq'],
      [8, 'ordered'],
    ]);
    const plan = planRfqFromBoq(
      BOQ,
      [
        row(1, 'var_a', 5),
        unconfirmed,
        leftOut,
        unclear,
        draft,
        row(6, 'var_f', 5),
        row(7, 'var_g', 5),
        row(8, 'var_h', 5),
      ],
      progress,
      LIMITS,
    );
    expect(plan.lines.map((l) => l.variantId)).toEqual(['var_a']);
    expect(plan.skipped).toEqual([
      { rowNo: 2, code: 'unconfirmed' },
      { rowNo: 3, code: 'left_out' },
      { rowNo: 4, code: 'unit_unclear' },
      { rowNo: 5, code: 'unreviewed_draft' },
      { rowNo: 6, code: 'in_cart' },
      { rowNo: 7, code: 'in_rfq' },
      { rowNo: 8, code: 'ordered' },
    ]);
  });

  it('asks again for an ordered row only when named, never for one in a cart or another RFQ', () => {
    expect(rowSkip(row(1, 'v', 5), 'ordered', true)).toBeNull();
    expect(rowSkip(row(1, 'v', 5), 'ordered', false)).toBe('ordered');
    expect(rowSkip(row(1, 'v', 5), 'in_cart', true)).toBe('in_cart');
    expect(rowSkip(row(1, 'v', 5), 'in_rfq', true)).toBe('in_rfq');
    const plan = planRfqFromBoq(
      BOQ,
      [row(1, 'v', 5), row(2, 'w', 5)],
      new Map<number, RowProgress>([[1, 'ordered']]),
      {
        ...LIMITS,
        rowNos: new Set([1]),
      },
    );
    expect(plan.lines.map((l) => l.sources.map((s) => s.rowNo))).toEqual([[1]]);
  });

  it('leaves products past the line limit for a later RFQ, and refuses a line past the quantity limit', () => {
    const plan = planRfqFromBoq(
      BOQ,
      [
        row(1, 'a', 5),
        row(2, 'b', 5),
        row(3, 'c', 5),
        row(4, 'b', 1),
        row(5, 'd', 60_000),
        row(6, 'd', 60_000),
      ],
      new Map(),
      { maxLines: 2, maxQuantity: 100_000 },
    );
    expect(plan.lines.map((l) => [l.variantId, l.quantity])).toEqual([
      ['a', 5],
      ['b', 6],
    ]);
    expect(plan.remaining).toEqual([3]);
    expect(plan.skipped).toEqual([
      { rowNo: 5, code: 'above_maximum' },
      { rowNo: 6, code: 'above_maximum' },
    ]);
  });

  it('tells a changed BOQ from an unchanged one', () => {
    const a = planRfqFromBoq(BOQ, [row(1, 'a', 5)], new Map(), LIMITS);
    expect(samePlan(a, planRfqFromBoq(BOQ, [row(1, 'a', 5)], new Map(), LIMITS))).toBe(true);
    expect(samePlan(a, planRfqFromBoq(BOQ, [row(1, 'a', 6)], new Map(), LIMITS))).toBe(false);
    expect(
      samePlan(
        a,
        planRfqFromBoq(
          BOQ,
          [row(1, 'a', 5)],
          new Map<number, RowProgress>([[1, 'in_cart']]),
          LIMITS,
        ),
      ),
    ).toBe(false);
  });
});

describe('allocatePaise', () => {
  it('shares in whole paise that add up, the remainder by the largest fractions', () => {
    expect(allocatePaise(100n, [1n, 1n, 1n])).toEqual([34n, 33n, 33n]);
    expect(allocatePaise(10n, [3n, 7n])).toEqual([3n, 7n]);
    expect(allocatePaise(5n, [1n, 2n])).toEqual([2n, 3n]);
    expect(allocatePaise(0n, [5n, 9n])).toEqual([0n, 0n]);
    expect(allocatePaise(7n, [0n, 0n])).toEqual([4n, 3n]);
    expect(allocatePaise(9n, [])).toEqual([]);
    for (const total of [1n, 99n, 12_345n, 100_000_001n]) {
      const shares = allocatePaise(total, [3n, 5n, 11n, 0n, 2n]);
      expect(shares.reduce((a, s) => a + s, 0n)).toBe(total);
      expect(shares[3]).toBe(0n);
    }
  });

  it('refuses a negative weight', () => {
    expect(() => allocatePaise(10n, [1n, -1n])).toThrow(RangeError);
  });
});

describe('landedLines (§10.3)', () => {
  it('shares each consignment’s freight by value, then a line’s landed cost by its rows’ units', () => {
    const landed = landedLines(
      [
        {
          lineNo: 1,
          consignmentKey: 'org_a|loc_1',
          quantity: 20,
          taxablePaise: 1_800_000n,
          goodsPaise: 2_016_000n,
          sources: [
            { boqId: BOQ, rowNo: 1, quantity: 12 },
            { boqId: BOQ, rowNo: 3, quantity: 8 },
          ],
        },
        {
          lineNo: 2,
          consignmentKey: 'org_a|loc_1',
          quantity: 10,
          taxablePaise: 600_000n,
          goodsPaise: 708_000n,
          sources: [],
        },
        {
          lineNo: 3,
          consignmentKey: 'org_b|loc_2',
          quantity: 3,
          taxablePaise: 100n,
          goodsPaise: 118n,
          sources: [],
        },
      ],
      [
        { key: 'org_a|loc_1', freightPaise: 10_001n, freightGstPaise: 1_801n },
        { key: 'org_b|loc_2', freightPaise: 500n, freightGstPaise: 90n },
      ],
    );
    expect(landed.map((l) => [l.lineNo, l.freightPaise, l.freightGstPaise])).toEqual([
      [1, 7501n, 1351n],
      [2, 2500n, 450n],
      [3, 500n, 90n],
    ]);
    const total = 2_016_000n + 708_000n + 118n + 10_001n + 1_801n + 500n + 90n;
    expect(landed.reduce((a, l) => a + l.landedPaise, 0n)).toBe(total);
    const first = landed[0]!;
    expect(first.landedPaise).toBe(2_016_000n + 7501n + 1351n);
    expect(first.rows.reduce((a, r) => a + r.landedPaise, 0n)).toBe(first.landedPaise);
    expect(first.rows.map((r) => r.rowNo)).toEqual([1, 3]);
    // ₹20,248.52 for 20 boxes: ₹1,012.43 a box, rounded half up.
    expect(first.unitLandedPaise).toBe(101_243n);
    expect(landed[1]!.rows).toEqual([]);
  });

  it('gives a line of a consignment without freight none', () => {
    const [line] = landedLines(
      [
        {
          lineNo: 1,
          consignmentKey: 'k',
          quantity: 1,
          taxablePaise: 100n,
          goodsPaise: 118n,
          sources: [],
        },
      ],
      [],
    );
    expect(line).toMatchObject({ freightPaise: 0n, freightGstPaise: 0n, landedPaise: 118n });
  });
});

describe('availabilityOf', () => {
  it('reads the count against the quantity, and never claims stock not tracked', () => {
    const offer = { stockTracked: true, stockOnHand: 60, stockReserved: 45 };
    expect(availabilityOf(offer, 15)).toBe('in_stock');
    expect(availabilityOf(offer, 16)).toBe('short');
    expect(availabilityOf({ ...offer, stockTracked: false }, 1_000)).toBe('untracked');
    expect(availabilityOf(undefined, 1)).toBe('untracked');
  });
});
