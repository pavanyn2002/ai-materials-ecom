// Goods receiving's rules (docs/design/goods-receiving.md; plan TD-10): parts of an order
// sent and closed, a receipt's lines checked, measurements (weighbridge tickets, no guessed
// conversions), inspection, each order line's totals, and a line against the business's sample
// and specification approvals.
import { describe, expect, it } from 'vitest';
import { receivingRules } from '../src/modules/commerce';

type ReceiptLineInput = receivingRules.ReceiptLineInput;
type ReceiptContext = receivingRules.ReceiptContext;
type SpecApprovalFacts = receivingRules.SpecApprovalFacts;
const {
  allAccountedFor,
  closureLines,
  heldRemaining,
  lineTotals,
  measuredInSellingUnit,
  measurementOf,
  normalisedRef,
  partLinesOf,
  partValuePaise,
  receiptLinesOf,
  remainingToDispatch,
  specAllows,
  specVerdict,
} = receivingRules;

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

// 100 bags of cement and 10 boxes of tiles.
const BAGS = {
  lineNo: 1,
  quantity: 100,
  totalPaise: '4000000',
  unit: 'BAG',
  categoryId: 'cat_c',
  variantId: 'var_cement',
} as const;
const TILES = {
  lineNo: 2,
  quantity: 10,
  totalPaise: '1000000',
  unit: 'BOX',
  categoryId: 'cat_t',
  variantId: 'var_tile',
} as const;
const STEEL = {
  lineNo: 3,
  quantity: 2000,
  totalPaise: '12000000',
  unit: 'KGS',
  categoryId: 'cat_s',
  variantId: 'var_tmt',
} as const;
const LINES = [BAGS, TILES, STEEL];
const NOW = new Date('2026-11-13T10:00:00.000Z');
const LEFT = new Date('2026-11-13T06:00:00.000Z');

describe('dispatch in parts (R1, R2)', () => {
  it('sends 60 then 40 and never more than is left', () => {
    const first = partLinesOf(LINES, [], [{ lineNo: 1, quantity: 60, batch: ' b-12 ' }]);
    expect(first).toEqual([{ lineNo: 1, quantity: 60, batch: 'B-12' }]);
    const parts = [{ kind: 'shipment' as const, lines: first }];
    expect(remainingToDispatch(LINES, parts).get(1)).toBe(40);
    expect(codeOf(() => partLinesOf(LINES, parts, [{ lineNo: 1, quantity: 41 }]))).toBe(
      'PART_INVALID',
    );
    const second = partLinesOf(LINES, parts, [{ lineNo: 1, quantity: 40 }]);
    expect(remainingToDispatch(LINES, [...parts, { kind: 'shipment', lines: second }]).get(1)).toBe(
      0,
    );
  });

  it('refuses an empty part, a line twice, an unknown line and a part quantity', () => {
    expect(codeOf(() => partLinesOf(LINES, [], []))).toBe('PART_INVALID');
    expect(
      codeOf(() =>
        partLinesOf(
          LINES,
          [],
          [
            { lineNo: 1, quantity: 1 },
            { lineNo: 1, quantity: 2 },
          ],
        ),
      ),
    ).toBe('PART_INVALID');
    expect(codeOf(() => partLinesOf(LINES, [], [{ lineNo: 9, quantity: 1 }]))).toBe('PART_INVALID');
    expect(codeOf(() => partLinesOf(LINES, [], [{ lineNo: 1, quantity: 0 }]))).toBe('PART_INVALID');
    expect(codeOf(() => partLinesOf(LINES, [], [{ lineNo: 1, quantity: 1.5 }]))).toBe(
      'PART_INVALID',
    );
  });

  it('closes what was never sent, and then accounts for every unit', () => {
    const parts = [
      {
        kind: 'shipment' as const,
        lines: [
          { lineNo: 1, quantity: 60 },
          { lineNo: 2, quantity: 10 },
          { lineNo: 3, quantity: 2000 },
        ],
      },
    ];
    expect(allAccountedFor(LINES, parts)).toBe(false);
    const closed = closureLines(LINES, parts);
    expect(closed).toEqual([{ lineNo: 1, quantity: 40, batch: null }]);
    expect(allAccountedFor(LINES, [...parts, { kind: 'closure', lines: closed }])).toBe(true);
  });

  it('values a part by each line’s share, for the e-way bill', () => {
    expect(partValuePaise(LINES, [{ lineNo: 1, quantity: 60 }])).toBe(2_400_000n);
    expect(partValuePaise(LINES, [{ lineNo: 2, quantity: 3 }])).toBe(300_000n);
  });
});

describe('measurement (R6)', () => {
  const ticket = {
    method: 'weighbridge' as const,
    unit: 'kg' as const,
    gross: '14250.5',
    tare: '12250',
    net: '2000.5',
    ticketRef: ' wb-0042 ',
    ticketAt: '2026-11-13T08:00:00.000Z',
    source: 'Peenya weighbridge',
  };
  const window = { notBefore: LEFT, notAfter: NOW };

  it('keeps a weighbridge ticket whose net is its gross less its tare', () => {
    expect(measurementOf(ticket, 'weight', window)).toMatchObject({
      ticketRef: 'WB-0042',
      net: '2000.5',
    });
  });

  it('refuses impossible arithmetic, a missing ticket and a ticket weighed out of time', () => {
    expect(codeOf(() => measurementOf({ ...ticket, net: '2001' }, 'weight', window))).toBe(
      'MEASURE_ARITHMETIC',
    );
    expect(
      codeOf(() =>
        measurementOf({ ...ticket, gross: '100', tare: '200', net: '0' }, 'weight', window),
      ),
    ).toBe('MEASURE_ARITHMETIC');
    expect(codeOf(() => measurementOf({ ...ticket, tare: null }, 'weight', window))).toBe(
      'MEASURE_ARITHMETIC',
    );
    expect(codeOf(() => measurementOf({ ...ticket, net: '1.2345' }, 'weight', window))).toBe(
      'MEASURE_ARITHMETIC',
    );
    expect(codeOf(() => measurementOf({ ...ticket, ticketRef: null }, 'weight', window))).toBe(
      'TICKET_REQUIRED',
    );
    expect(
      codeOf(() =>
        measurementOf({ ...ticket, ticketAt: '2026-11-13T05:00:00.000Z' }, 'weight', window),
      ),
    ).toBe('TICKET_INVALID');
    expect(
      codeOf(() =>
        measurementOf({ ...ticket, ticketAt: '2026-11-13T11:00:00.000Z' }, 'weight', window),
      ),
    ).toBe('TICKET_INVALID');
  });

  it('asks a measured category for its measurement, by its own method and unit', () => {
    expect(measurementOf(null, 'count', window)).toBeNull();
    expect(codeOf(() => measurementOf(null, 'weight', window))).toBe('MEASURE_REQUIRED');
    expect(
      codeOf(() => measurementOf({ method: 'tape', unit: 'm', net: '12' }, 'weight', window)),
    ).toBe('MEASURE_METHOD');
    expect(codeOf(() => measurementOf({ ...ticket, unit: 'cft' }, 'weight', window))).toBe(
      'MEASURE_METHOD',
    );
  });

  it('converts only between units of the same quantity, never by a guessed factor', () => {
    const m = measurementOf(ticket, 'weight', window)!;
    expect(measuredInSellingUnit(m, 'KGS')).toBe(2_000_500n);
    expect(measuredInSellingUnit({ ...m, unit: 't', net: '2.5' }, 'KGS')).toBe(2_500_000n);
    // Bags weighed: no weight per bag is assumed.
    expect(measuredInSellingUnit(m, 'BAG')).toBeNull();
    expect(measuredInSellingUnit({ method: 'volume', unit: 'cft', net: '100' }, 'LTR')).toBeNull();
    expect(measuredInSellingUnit({ method: 'volume', unit: 'm3', net: '1.5' }, 'LTR')).toBe(
      1_500_000n,
    );
  });
});

describe('a receipt’s lines (R3 to R5, R9)', () => {
  const ctx = (over: Partial<ReceiptContext> = {}): ReceiptContext => ({
    lines: LINES,
    shipped: new Map([[1, 60]]),
    profileOf: (c) => (c === 'cat_s' ? 'weight' : 'count'),
    toleranceBpsOf: () => 50,
    acceptedElsewhere: () => 0,
    decidedFromHeld: () => 0,
    specMismatch: () => false,
    window: { notBefore: LEFT, notAfter: NOW },
    ...over,
  });
  const bags = (over: Partial<ReceiptLineInput> = {}): ReceiptLineInput => ({
    lineNo: 1,
    counted: 58,
    accepted: 50,
    damaged: 3,
    rejected: 0,
    held: 5,
    ...over,
  });

  it('works out the short of a 60-bag delivery and keeps every figure', () => {
    expect(receiptLinesOf([bags()], ctx())).toEqual([
      expect.objectContaining({
        lineNo: 1,
        shipped: 60,
        counted: 58,
        accepted: 50,
        damaged: 3,
        held: 5,
        short: 2,
        excess: 0,
      }),
    ]);
  });

  it('refuses figures that do not add up, a line twice, a line not sent and a line left out', () => {
    expect(codeOf(() => receiptLinesOf([bags({ accepted: 51 })], ctx()))).toBe('RECEIPT_INVALID');
    expect(codeOf(() => receiptLinesOf([bags(), bags()], ctx()))).toBe('RECEIPT_INVALID');
    expect(
      codeOf(() =>
        receiptLinesOf(
          [bags(), { lineNo: 2, counted: 1, accepted: 1, damaged: 0, rejected: 0, held: 0 }],
          ctx(),
        ),
      ),
    ).toBe('RECEIPT_INVALID');
    expect(codeOf(() => receiptLinesOf([], ctx()))).toBe('RECEIPT_INVALID');
    expect(codeOf(() => receiptLinesOf([bags({ counted: -1 })], ctx()))).toBe('RECEIPT_INVALID');
  });

  it('never accepts more than was ordered across receipts', () => {
    expect(
      codeOf(() =>
        receiptLinesOf(
          [bags({ counted: 60, accepted: 60, damaged: 0, held: 0 })],
          ctx({ acceptedElsewhere: () => 41 }),
        ),
      ),
    ).toBe('OVER_ORDERED');
  });

  it('accepts nothing of goods that differ from the approved specification', () => {
    const differs = ctx({ specMismatch: () => true });
    expect(codeOf(() => receiptLinesOf([bags()], differs))).toBe('SPEC_MISMATCH');
    expect(receiptLinesOf([bags({ accepted: 0, held: 55 })], differs)[0]!.held).toBe(55);
  });

  it('keeps held goods already decided in a correction', () => {
    expect(
      codeOf(() =>
        receiptLinesOf([bags({ held: 2, accepted: 53 })], ctx({ decidedFromHeld: () => 3 })),
      ),
    ).toBe('HELD_DECIDED');
  });

  it('counts a weighed line no higher than its ticket, within the tolerance', () => {
    const steel = (counted: number) => ({
      lineNo: 3,
      counted,
      accepted: counted,
      damaged: 0,
      rejected: 0,
      held: 0,
      measurement: {
        method: 'weighbridge' as const,
        unit: 'kg' as const,
        gross: '13950',
        tare: '12000',
        net: '1950',
        ticketRef: 'WB-9',
        ticketAt: '2026-11-13T09:00:00.000Z',
      },
    });
    const sent = ctx({ shipped: new Map([[3, 2000]]) });
    // 0.5% of 2,000 kg is 10 kg: 1,960 may be counted against 1,950 weighed, 1,961 not.
    expect(receiptLinesOf([steel(1960)], sent)[0]).toMatchObject({ short: 40 });
    expect(codeOf(() => receiptLinesOf([steel(1961)], sent))).toBe('MEASURE_SHORT');
    expect(codeOf(() => receiptLinesOf([{ ...steel(1950), measurement: undefined }], sent))).toBe(
      'MEASURE_REQUIRED',
    );
  });
});

describe('inspection and each order line’s totals (R7, R8)', () => {
  it('adds up two parts, a correction’s current version and decisions, without counting twice', () => {
    const parts = [
      { kind: 'shipment' as const, lines: [{ lineNo: 1, quantity: 60 }] },
      { kind: 'shipment' as const, lines: [{ lineNo: 1, quantity: 30 }] },
      { kind: 'closure' as const, lines: [{ lineNo: 1, quantity: 10 }] },
    ];
    const first = {
      lineNo: 1,
      shipped: 60,
      counted: 58,
      accepted: 50,
      damaged: 3,
      rejected: 0,
      held: 5,
      short: 2,
      excess: 0,
      batch: null,
      shade: null,
      calibre: null,
      certificate: null,
      measurement: null,
    };
    const second = {
      ...first,
      shipped: 30,
      counted: 30,
      accepted: 30,
      damaged: 0,
      held: 0,
      short: 0,
    };
    const decisions = [
      { lineNo: 1, decision: 'accept' as const, quantity: 4 },
      { lineNo: 1, decision: 'reject' as const, quantity: 1 },
    ];
    expect(heldRemaining([first], decisions).get(1)).toBe(0);
    const [cement] = lineTotals([BAGS], parts, false, [
      { lines: [first], inspections: decisions },
      { lines: [second], inspections: [] },
    ]);
    expect(cement).toEqual({
      lineNo: 1,
      variantId: 'var_cement',
      unit: 'BAG',
      ordered: 100,
      dispatched: 90,
      notShipped: 10,
      counted: 88,
      accepted: 84,
      damaged: 3,
      rejected: 1,
      held: 0,
      short: 2,
      excess: 0,
      open: 6,
    });
  });

  it('never marks a 60-bag receipt as all 100 received', () => {
    const only = {
      lineNo: 1,
      shipped: 60,
      counted: 60,
      accepted: 60,
      damaged: 0,
      rejected: 0,
      held: 0,
      short: 0,
      excess: 0,
      batch: null,
      shade: null,
      calibre: null,
      certificate: null,
      measurement: null,
    };
    const [cement] = lineTotals(
      [BAGS],
      [{ kind: 'shipment', lines: [{ lineNo: 1, quantity: 60 }] }],
      false,
      [{ lines: [only], inspections: [] }],
    );
    expect(cement).toMatchObject({ accepted: 60, open: 40, dispatched: 60 });
  });

  it('counts an order sent whole as dispatched', () => {
    expect(lineTotals([TILES], [], true, [])[0]).toMatchObject({ dispatched: 10, open: 10 });
  });
});

describe('sample and specification approval (R9)', () => {
  const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const approval = (over: Partial<SpecApprovalFacts>): SpecApprovalFacts => ({
    id: 'spe_1',
    variantId: 'var_tile',
    procurementContextId: null,
    boqImportId: null,
    boqRowNo: null,
    batch: null,
    status: 'approved',
    requestedAt: at(0),
    ...over,
  });
  const tile = { variantId: 'var_tile', sources: [{ boqId: 'boq_1', rowNo: 4, quantity: 10 }] };

  it('lets a line go with no request, or with its own variant approved', () => {
    expect(specVerdict(tile, [], null, true)).toEqual({ state: 'none' });
    expect(specVerdict(tile, [approval({})], null, true)).toMatchObject({ state: 'approved' });
  });

  it('holds a line whose latest request is not approved, at its own site or every site', () => {
    const later = approval({ id: 'spe_2', status: 'revision_required', requestedAt: at(5) });
    expect(specVerdict(tile, [approval({}), later], 'pcx_1', true)).toMatchObject({
      state: 'waiting',
      status: 'revision_required',
    });
    // Another site's request is not this site's.
    expect(
      specVerdict(
        tile,
        [approval({ status: 'pending', procurementContextId: 'pcx_2' })],
        'pcx_1',
        true,
      ),
    ).toEqual({ state: 'none' });
  });

  it('treats another variant approved for the same BOQ row as a substitution', () => {
    const other = approval({ variantId: 'var_other', boqImportId: 'boq_1', boqRowNo: 4 });
    expect(specVerdict(tile, [other], null, true)).toMatchObject({ state: 'substituted' });
    expect(specVerdict(tile, [other], null, false)).toEqual({ state: 'none' });
  });

  it('matches a named batch without case or spaces', () => {
    const verdict = specVerdict(tile, [approval({ batch: 'SH-21' })], null, true);
    expect(specAllows(verdict, ' sh-21 ')).toBe(true);
    expect(specAllows(verdict, 'SH-22')).toBe(false);
    expect(specAllows(verdict, null)).toBe(false);
    expect(normalisedRef('  ')).toBeNull();
  });
});
