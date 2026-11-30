// Restock suggestions, pure (docs/design/restock-suggestions.md; plan TD-22): the formula on
// the design's worked example; returns netted; holds and units coming; too little history, no
// sales and sparse sales; a one-off day left out and named; history shorter than the window; a
// draft's states, its input checks and what an edit may change.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { restockRules } from '../src/modules/commerce';

const { RESTOCK_DRAFT, byUrgency, draftProblem, editedLines, isRefusal, stillComing, suggest } =
  restockRules;

const terms = (over: Partial<restockRules.RestockTerms> = {}): restockRules.RestockTerms => ({
  windowDays: 30,
  leadTimeDays: 7,
  safetyDays: 7,
  coverDays: 14,
  minHistoryDays: 14,
  minSaleDays: 3,
  oneOffSharePct: 50,
  ...over,
});
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;
/** `count` days selling `each` a day, from the 1st. */
const steady = (count: number, each: number): restockRules.DaySales[] =>
  Array.from({ length: count }, (_, i) => ({ day: day(i + 1), sold: each, returned: 0 }));
const facts = (over: Partial<restockRules.RestockFacts> = {}): restockRules.RestockFacts => ({
  onHand: 20,
  held: 4,
  inTransit: 0,
  placed: 0,
  historyDays: 90,
  // 62 sold over 30 days, 2 came back: 2 a day.
  days: [...steady(29, 2), { day: day(30), sold: 4, returned: 2 }],
  previousNetSold: 48,
  ...over,
});

describe('the formula (R3)', () => {
  it('orders up to lead, cover and safety once the position is at the reorder point', () => {
    const s = suggest(facts(), terms());
    expect(s.verdict).toBe('order');
    expect(s.suggested).toBe(40);
    expect(s.basis).toEqual({
      windowDays: 30,
      leadTimeDays: 7,
      safetyDays: 7,
      coverDays: 14,
      historyDays: 90,
      daysCounted: 30,
      sold: 62,
      returned: 2,
      netSold: 60,
      saleDays: 30,
      oneOff: null,
      previousNetSold: 48,
      onHand: 20,
      held: 4,
      available: 16,
      inTransit: 0,
      placed: 0,
      position: 16,
      safetyStock: 14,
      reorderPoint: 28,
      orderUpTo: 56,
      daysOfStock: 8,
    });
  });

  it('suggests nothing while the position is above the reorder point', () => {
    const s = suggest(facts({ onHand: 33, held: 4 }), terms());
    expect([s.verdict, s.suggested, s.basis.position]).toEqual(['enough', 0, 29]);
    expect(suggest(facts({ onHand: 32, held: 4 }), terms()).suggested).toBe(28);
  });

  it('counts units on the way and on placed drafts as coming (R4)', () => {
    const s = suggest(facts({ inTransit: 6, placed: 10 }), terms());
    expect([s.basis.position, s.suggested]).toEqual([32, 0]);
    expect(suggest(facts({ inTransit: 6, placed: 4 }), terms()).suggested).toBe(30);
  });

  it('never counts returns below nothing sold, and rounds up', () => {
    const back = suggest(
      facts({ days: [...steady(3, 1), { day: day(9), sold: 0, returned: 9 }] }),
      terms(),
    );
    expect([back.verdict, back.basis.netSold, back.suggested]).toEqual(['no_sales', 0, 0]);
    // 7 sold in 30 days: lead ⌈49/30⌉ = 2, safety ⌈49/30⌉ = 2, up to ⌈147/30⌉ + 2 = 7.
    const slow = suggest(facts({ onHand: 1, held: 0, days: steady(7, 1) }), terms());
    expect([slow.basis.reorderPoint, slow.basis.orderUpTo, slow.suggested]).toEqual([4, 7, 6]);
  });

  it('takes lead and safety of 0, and the history when shorter than the window', () => {
    const lean = suggest(facts({ onHand: 4, held: 4 }), terms({ leadTimeDays: 0, safetyDays: 0 }));
    expect([lean.basis.reorderPoint, lean.basis.orderUpTo, lean.suggested]).toEqual([0, 28, 28]);
    // 20 days of history: 40 sold in 20 days is 2 a day, not 40 over 30.
    const young = suggest(facts({ historyDays: 20, days: steady(20, 2) }), terms());
    expect([young.basis.daysCounted, young.basis.netSold, young.suggested]).toEqual([20, 40, 40]);
  });

  it('gives 0 or exactly the order-up-to level, and never more for more stock', () => {
    fc.assert(
      fc.property(
        fc.record({
          onHand: fc.integer({ min: 0, max: 5_000 }),
          held: fc.integer({ min: 0, max: 5_000 }),
          inTransit: fc.integer({ min: 0, max: 500 }),
          placed: fc.integer({ min: 0, max: 500 }),
          each: fc.integer({ min: 0, max: 40 }),
          selling: fc.integer({ min: 0, max: 30 }),
          lead: fc.integer({ min: 0, max: 60 }),
          safety: fc.integer({ min: 0, max: 30 }),
          cover: fc.integer({ min: 1, max: 60 }),
        }),
        (g) => {
          const t = terms({ leadTimeDays: g.lead, safetyDays: g.safety, coverDays: g.cover });
          const f = facts({
            onHand: g.onHand,
            held: Math.min(g.held, g.onHand),
            inTransit: g.inTransit,
            placed: g.placed,
            days: steady(g.selling, g.each),
          });
          const s = suggest(f, t);
          expect(s.suggested).toBeGreaterThanOrEqual(0);
          expect(s.suggested > 0).toBe(s.verdict === 'order');
          if (s.suggested > 0) expect(s.basis.position + s.suggested).toBe(s.basis.orderUpTo);
          const more = suggest({ ...f, onHand: f.onHand + 1 }, t);
          expect(more.suggested).toBeLessThanOrEqual(s.suggested);
          // RS1: the same figures give the same answer.
          expect(suggest(f, t)).toEqual(s);
        },
      ),
    );
  });
});

describe('too little to go on (R6)', () => {
  it('suggests nothing without the least history, sales, or days with a sale', () => {
    expect(suggest(facts({ historyDays: 13 }), terms()).verdict).toBe('no_history');
    expect(suggest(facts({ historyDays: null }), terms()).verdict).toBe('no_history');
    expect(suggest(facts({ historyDays: 14, days: steady(14, 2) }), terms()).verdict).toBe('order');
    expect(suggest(facts({ days: [] }), terms()).verdict).toBe('no_sales');
    const sparse = suggest(facts({ onHand: 0, held: 0, days: steady(2, 30) }), terms());
    expect([sparse.verdict, sparse.suggested, sparse.basis.saleDays]).toEqual(['sparse', 0, 2]);
    expect(suggest(facts({ days: steady(2, 30) }), terms({ minSaleDays: 2 })).verdict).toBe(
      'order',
    );
    expect(suggest(facts({ historyDays: 0 }), terms({ minHistoryDays: 0 })).basis.daysCounted).toBe(
      1,
    );
  });
});

describe('a one-off day (R5)', () => {
  const project = [...steady(10, 2), { day: day(20), sold: 200, returned: 10 }];

  it('leaves out the day that alone is more than the share, and names it', () => {
    const s = suggest(facts({ days: project }), terms());
    expect(s.basis.oneOff).toEqual({ day: day(20), units: 200 });
    // 20 sold over the other 29 days; what came back is set against the project's units first.
    expect([s.basis.sold, s.basis.netSold, s.basis.daysCounted]).toEqual([220, 20, 29]);
    expect(s.basis.orderUpTo).toBe(Math.ceil((20 * 21) / 29) + Math.ceil((20 * 7) / 29));
  });

  it('sets a later return of the one-off order against it, not against everyday sales', () => {
    // 1 a day for 20 days, a 100-unit order on the 25th, cancelled on the 27th.
    const cancelled = [
      ...steady(20, 1),
      { day: day(25), sold: 100, returned: 0 },
      { day: day(27), sold: 0, returned: 100 },
    ];
    const s = suggest(facts({ onHand: 4, held: 4, days: cancelled }), terms());
    expect([s.verdict, s.basis.netSold, s.basis.returned]).toEqual(['order', 20, 100]);
    // More came back than the one-off sold: the rest comes off everyday sales.
    const more = [...cancelled, { day: day(28), sold: 0, returned: 5 }];
    expect(suggest(facts({ days: more }), terms()).basis.netSold).toBe(15);
  });

  it('keeps every day at 100, and a day at or under the share', () => {
    const all = suggest(facts({ days: project }), terms({ oneOffSharePct: 100 }));
    expect([all.basis.oneOff, all.basis.netSold, all.basis.daysCounted]).toEqual([null, 210, 30]);
    const even = [
      { day: day(1), sold: 10, returned: 0 },
      { day: day(2), sold: 5, returned: 0 },
      { day: day(3), sold: 5, returned: 0 },
    ];
    expect(suggest(facts({ days: even }), terms()).basis.oneOff).toBeNull();
  });

  it('does not depend on the order the days were read in', () => {
    const tied = [
      { day: day(5), sold: 60, returned: 0 },
      { day: day(2), sold: 60, returned: 0 },
      { day: day(9), sold: 1, returned: 0 },
    ];
    const t = terms({ oneOffSharePct: 40 });
    expect(suggest(facts({ days: tied }), t).basis.oneOff?.day).toBe(day(2));
    expect(suggest(facts({ days: [...tied].reverse() }), t)).toEqual(
      suggest(facts({ days: tied }), t),
    );
  });
});

describe('to order first', () => {
  it('puts the fewest days of stock first, then what is not suggested', () => {
    const row = (id: string, f: Partial<restockRules.RestockFacts>) => ({
      id,
      ...suggest(facts(f), terms()),
    });
    const rows = [row('enough', { onHand: 500 }), row('eight', {}), row('none', { onHand: 4 })];
    expect(byUrgency(rows).map((r) => r.id)).toEqual(['none', 'eight', 'enough']);
  });
});

describe('a draft (R8, R9)', () => {
  it('is placed then closed, or discarded before it is closed', () => {
    expect(RESTOCK_DRAFT.can('draft', 'placed')).toBe(true);
    expect(RESTOCK_DRAFT.can('placed', 'closed')).toBe(true);
    expect(RESTOCK_DRAFT.can('draft', 'discarded')).toBe(true);
    expect(RESTOCK_DRAFT.can('placed', 'discarded')).toBe(true);
    expect(RESTOCK_DRAFT.can('draft', 'closed')).toBe(false);
    expect(RESTOCK_DRAFT.can('closed', 'discarded')).toBe(false);
    expect(RESTOCK_DRAFT.can('discarded', 'placed')).toBe(false);
    expect(RESTOCK_DRAFT.can('placed', 'draft')).toBe(false);
  });

  it('takes 1 to 200 products once each, whole units and short words', () => {
    const line = (offerId: string, quantity = 5) => ({ offerId, quantity });
    expect(draftProblem({ lines: [line('a'), line('b')] })).toBeUndefined();
    expect(
      draftProblem({ lines: [line('a')], supplierName: '  ', reference: 'PO-9', note: null }),
    ).toBeUndefined();
    const code = (input: restockRules.DraftInput) => draftProblem(input)?.code;
    expect(code({ lines: [] })).toBe('RESTOCK_DRAFT_INVALID');
    expect(code({ lines: Array.from({ length: 201 }, (_, i) => line(`o${i}`)) })).toBe(
      'RESTOCK_DRAFT_INVALID',
    );
    expect(code({ lines: [line('a'), line('a')] })).toBe('RESTOCK_DRAFT_INVALID');
    for (const quantity of [0, -1, 1.5, 10_000_001]) {
      expect(code({ lines: [line('a', quantity)] })).toBe('RESTOCK_DRAFT_INVALID');
    }
    expect(code({ lines: [line('a')], supplierName: 'x'.repeat(121) })).toBe(
      'RESTOCK_DRAFT_INVALID',
    );
    expect(code({ lines: [line('a')], reference: 'x'.repeat(61) })).toBe('RESTOCK_DRAFT_INVALID');
    expect(code({ lines: [line('a')], note: 'x'.repeat(501) })).toBe('RESTOCK_DRAFT_INVALID');
    // Characters as the database counts them: 120 two-unit characters fit.
    expect(
      draftProblem({ lines: [line('a')], supplierName: '\u{1F600}'.repeat(120) }),
    ).toBeUndefined();
  });

  it('lets an edit change units and drop lines, never add a product, keeping the figures', () => {
    const s = suggest(facts(), terms());
    const kept = ['a', 'b'].map((offerId) => ({
      offerId,
      variantId: `var_${offerId}`,
      title: 'Grey floor tile',
      sku: 'TILE-1',
      locationCode: 'BLR-2',
      quantity: s.suggested,
      ...s,
    }));
    const edited = editedLines(kept, [{ offerId: 'b', quantity: 12 }]);
    expect(edited).toEqual([{ ...kept[1], quantity: 12 }]);
    const added = editedLines(kept, [{ offerId: 'c', quantity: 1 }]);
    expect(isRefusal(added) && added.code).toBe('RESTOCK_DRAFT_INVALID');
  });

  it('counts a placed draft as coming for its days', () => {
    const placed = new Date('2026-11-01T06:00:00.000Z');
    expect(stillComing(placed, 30, new Date('2026-12-01T06:00:00.000Z'))).toBe(true);
    expect(stillComing(placed, 30, new Date('2026-12-01T06:00:01.000Z'))).toBe(false);
  });
});
