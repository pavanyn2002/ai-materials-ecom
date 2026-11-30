// Invoice matching's rules (docs/design/invoice-matching.md M2 to M12; plan TD-15), pure: the
// roadmap's invoice 100 / purchase order 90 / accepted 85; several receipts, invoices and credit
// notes never counted twice; held goods not yet a difference; the receipt leg only once delivered
// and received; price, tax and freight each apart at and past their tolerances; duplicates within
// a financial year; a copy of the issued invoice reconciled, another number a conflict; what
// blocks and the remedy before and after release; overrides by their figures; the grace from first
// sight; a document's totals; printed values read without guessing; the prompt's mock.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  invoiceMatchRules as R,
  SUPPLIER_DOCUMENT_EXTRACT_PROMPT as PROMPT,
  supplierDocumentRules as D,
} from '../src/modules/commerce';

type Input = Parameters<typeof R.findingsOf>[0];
type Doc = Input['issued'][number];

const NOW = new Date('2026-11-17T06:00:00.000Z');
const DELIVERED = new Date('2026-11-10T06:00:00.000Z');

/** 90 bags at ₹350 (taxable ₹31,500, 18% GST), freight ₹500 with ₹90 GST. */
const ORDERED = [
  { lineNo: 1, quantity: 90, taxablePaise: 3_150_000n, gstRateBps: 1800, gstPaise: 567_000n },
];

const tolerances = {
  quantityBps: 0,
  pricePaise: 100n,
  priceBps: 0,
  taxPaise: 100n,
  freightPaise: 100n,
};

const input = (over: Partial<Input> = {}): Input => ({
  ordered: ORDERED,
  freight: { paise: 50_000n, gstPaise: 9_000n },
  received: [{ lineNo: 1, accepted: 85, held: 0, returned: 0 }],
  deliveredAt: DELIVERED,
  receiptRecorded: true,
  issued: [],
  supplier: [],
  issuedNumber: null,
  duplicates: new Map(),
  receiptWaitDays: 3,
  tolerances,
  now: NOW,
  ...over,
});

/** A document of `quantity` bags billed at the order's rate (or `rate` paise a bag). */
const doc = (
  id: string,
  set: 'issued' | 'supplier',
  quantity: number,
  over: Partial<Doc> & { rate?: bigint } = {},
): Doc => {
  const rate = over.rate ?? 35_000n;
  const taxable = rate * BigInt(quantity);
  return {
    id,
    set,
    kind: 'invoice',
    number: id.toUpperCase(),
    lines: [
      {
        lineNo: 1,
        quantity,
        taxablePaise: taxable,
        gstRateBps: 1800,
        gstPaise: (taxable * 18n) / 100n,
      },
    ],
    freightPaise: null,
    freightGstPaise: null,
    ...over,
  };
};
const credit = (id: string, set: 'issued' | 'supplier', quantity: number): Doc => ({
  ...doc(id, set, quantity),
  kind: 'credit_note',
});
const codes = (i: Input) => R.findingsOf(i).map((f) => `${f.code}:${f.set ?? '-'}`);

describe('the roadmap’s example (M3): invoice 100, purchase order 90, accepted 85', () => {
  it('finds each quantity difference apart, on each set', () => {
    const found = R.findingsOf(
      input({ issued: [doc('inv_1', 'issued', 90)], supplier: [doc('sdc_1', 'supplier', 100)] }),
    );
    expect(found.map((f) => [f.code, f.set, f.expected, f.actual])).toEqual([
      ['qty_over_received', 'issued', '85', '90'],
      ['qty_over_ordered', 'supplier', '90', '100'],
      ['qty_over_received', 'supplier', '85', '100'],
    ]);
    // Price, tax and freight are not quantity findings: each is checked apart and agrees here.
    expect(found.some((f) => ['price', 'tax', 'freight'].includes(f.code))).toBe(false);
  });

  it('settles on the issued set once a shortfall credit’s note brings it to what was accepted', () => {
    const i = input({ issued: [doc('inv_1', 'issued', 90), credit('cn_1', 'issued', 5)] });
    expect(codes(i)).toEqual([]);
  });
});

describe('several receipts, invoices and credit notes (M2, I2)', () => {
  it('adds invoices and subtracts credit notes within a set, never across sets', () => {
    const net = R.netByLine([
      doc('a', 'supplier', 50),
      doc('b', 'supplier', 40),
      credit('c', 'supplier', 5),
    ]);
    expect(net.get(1)).toBe(85);
    const i = input({
      issued: [doc('inv_1', 'issued', 90), credit('cn_1', 'issued', 5)],
      supplier: [doc('a', 'supplier', 50), doc('b', 'supplier', 40), credit('c', 'supplier', 5)],
    });
    expect(codes(i)).toEqual([]);
  });

  it('counts a return once: received less what came back, billed less its credit note', () => {
    const i = input({
      received: [{ lineNo: 1, accepted: 90, held: 0, returned: 10 }],
      issued: [doc('inv_1', 'issued', 90), credit('cn_r', 'issued', 10)],
    });
    expect(codes(i)).toEqual([]);
    // Without its credit note the return shows as billed beyond what was kept.
    expect(codes({ ...i, issued: [doc('inv_1', 'issued', 90)] })).toEqual([
      'qty_over_received:issued',
    ]);
  });

  it('never counts held goods as a difference, nor what was received below nothing', () => {
    const held = input({
      received: [{ lineNo: 1, accepted: 80, held: 10, returned: 0 }],
      issued: [doc('inv_1', 'issued', 90)],
    });
    expect(codes(held)).toEqual([]);
    expect(R.receivedByLine([{ lineNo: 1, accepted: 2, held: 0, returned: 5 }]).get(1)).toBe(0);
  });
});

describe('when the receipt leg is compared (M5)', () => {
  it('waits for every part to be delivered and for a receipt', () => {
    const issued = [doc('inv_1', 'issued', 90)];
    expect(codes(input({ issued, deliveredAt: null }))).toEqual([]);
    expect(codes(input({ issued, receiptRecorded: false, received: [] }))).toEqual([
      'receipt_missing:-',
    ]);
    // Not yet the days it may wait: nothing.
    expect(
      codes(
        input({
          issued,
          receiptRecorded: false,
          received: [],
          deliveredAt: new Date(NOW.getTime() - 86_400_000),
        }),
      ),
    ).toEqual([]);
  });

  it('allows a share of the quantity, rounded down to whole units', () => {
    expect(R.quantityTolerance(85, 500)).toBe(4);
    const i = input({
      issued: [doc('inv_1', 'issued', 90)],
      tolerances: { ...tolerances, quantityBps: 500 },
    });
    expect(codes(i)).toEqual(['qty_over_received:issued']);
    expect(codes({ ...i, tolerances: { ...tolerances, quantityBps: 600 } })).toEqual([]);
  });
});

describe('price, tax and freight, each apart (M3, M4)', () => {
  it('finds a rate past the tolerance, pro rata to the paisa', () => {
    const at = (rate: bigint) =>
      R.findingsOf(input({ supplier: [doc('s', 'supplier', 85, { rate })] })).filter(
        (f) => f.code === 'price',
      );
    expect(at(35_000n)).toEqual([]);
    // ₹1 a line is the floor: 85 bags a paisa dearer is 85 paise over: within it.
    expect(at(35_001n)).toEqual([]);
    const dearer = at(35_002n);
    expect(dearer).toHaveLength(1);
    expect(dearer[0]).toMatchObject({
      expected: '2975000',
      actual: '2975170',
      difference: '170',
      tolerance: '100',
    });
    // A share above the floor widens it.
    expect(R.priceTolerance(2_975_000n, { pricePaise: 100n, priceBps: 100 })).toBe(29_750n);
  });

  it('finds another GST rate, and GST off its own value, apart from the price', () => {
    const rate = doc('s', 'supplier', 85);
    rate.lines = [{ ...rate.lines[0]!, gstRateBps: 1200, gstPaise: 357_000n }];
    expect(R.findingsOf(input({ supplier: [rate] })).map((f) => [f.code, f.unit])).toEqual([
      ['tax', 'bps'],
    ]);
    const off = doc('s', 'supplier', 85);
    off.lines = [{ ...off.lines[0]!, gstPaise: off.lines[0]!.gstPaise + 500n }];
    expect(R.findingsOf(input({ supplier: [off] })).map((f) => [f.code, f.difference])).toEqual([
      ['tax', '500'],
    ]);
  });

  it('compares the supplier’s freight only when its documents state one', () => {
    expect(codes(input({ supplier: [doc('s', 'supplier', 85)] }))).toEqual([]);
    const stated = (paise: bigint, gst: bigint) =>
      codes(
        input({
          supplier: [doc('s', 'supplier', 85, { freightPaise: paise, freightGstPaise: gst })],
        }),
      );
    expect(stated(50_000n, 9_000n)).toEqual([]);
    expect(stated(60_000n, 10_800n)).toEqual(['freight:supplier']);
  });

  it('checks no price on a credit note (priced in parts by TD-11)', () => {
    const odd = { ...credit('c', 'supplier', 5) };
    odd.lines = [{ ...odd.lines[0]!, taxablePaise: 1n }];
    expect(codes(input({ supplier: [doc('s', 'supplier', 85), odd] }))).toEqual([]);
  });
});

describe('duplicates and the issued invoice (M7, M8)', () => {
  it('reconciles a copy of the issued invoice and finds another number a conflict', () => {
    const issued = [doc('inv_1', 'issued', 85)];
    const copy = doc('s', 'supplier', 85, { number: 'SP/2627/000001' });
    expect(R.reconciledWith(copy, 'SP-2627-000001')).toBe('reconciled');
    expect(codes(input({ issued, supplier: [copy], issuedNumber: 'SP/2627/000001' }))).toEqual([]);
    const own = doc('s', 'supplier', 85, { number: 'TALLY/42' });
    expect(codes(input({ issued, supplier: [own], issuedNumber: 'SP/2627/000001' }))).toEqual([
      'issued_conflict:supplier',
    ]);
    // An order the platform did not invoice has nothing to reconcile with.
    expect(R.reconciledWith(own, null)).toBeNull();
    // Only an invoice is the issued one or a second one: a credit note and a quotation neither.
    const issuedNumber = 'SP/2627/000001';
    expect(R.reconciledWith({ kind: 'credit_note', number: 'TALLY/42' }, issuedNumber)).toBeNull();
    expect(R.reconciledWith({ kind: 'quotation', number: issuedNumber }, issuedNumber)).toBeNull();
  });

  it('finds a number the supplier used on another order', () => {
    const s = doc('sdc_a', 'supplier', 85);
    const found = R.findingsOf(
      input({ supplier: [s], duplicates: new Map([['sdc_a', ['mto_b']]]) }),
    );
    expect(found.map((f) => [f.code, f.otherOrderIds])).toEqual([['duplicate_invoice', ['mto_b']]]);
  });

  it('keys numbers without case or punctuation, and dates by financial year', () => {
    expect(R.numberKeyOf(' inv/26-27/0042 ')).toBe('INV26270042');
    expect(R.financialYearOf('2026-03-31')).toBe('2526');
    expect(R.financialYearOf('2026-04-01')).toBe('2627');
  });
});

describe('what blocks, the remedy, overrides and the grace (M10 to M12)', () => {
  const found = R.findingsOf(input({ supplier: [doc('s', 'supplier', 100)] }));
  const earlier = new Date(NOW.getTime() - 60 * 60_000);

  it('keeps first sight while the finding stands, whatever its figures (I6)', () => {
    const first = R.carryForward([], found, earlier, R.DEFAULT_BLOCKING, []);
    const again = R.carryForward(first, found, NOW, R.DEFAULT_BLOCKING, []);
    expect(again.map((f) => f.firstSeen)).toEqual(first.map(() => earlier.toISOString()));
    // A credit note for one bag changes the figures, not the trouble: it stood all along, so the
    // grace does not start again and a payout it holds stays held.
    const changed = R.findingsOf(input({ supplier: [doc('s', 'supplier', 99)] }));
    const moved = R.carryForward(first, changed, NOW, R.DEFAULT_BLOCKING, []);
    expect(moved.map((f) => f.key)).toEqual(first.map((f) => f.key));
    expect(moved.every((f) => f.firstSeen === earlier.toISOString())).toBe(true);
    expect(moved[0]!.fingerprint).not.toBe(first[0]!.fingerprint);
    expect(
      R.outcomeOf({
        findings: moved,
        now: NOW,
        graceMinutes: 30,
        documents: 1,
        receiptDue: true,
        released: false,
        holdsPayout: true,
      }),
    ).toMatchObject({ holdsPayout: true, remedy: 'hold_payout', exception: true });
    // A finding that went and came back is seen anew.
    const gone = R.carryForward(first, [], NOW, R.DEFAULT_BLOCKING, []);
    const back = R.carryForward(gone, found, NOW, R.DEFAULT_BLOCKING, []);
    expect(back.every((f) => f.firstSeen === NOW.toISOString())).toBe(true);
  });

  it('gives new figures of an overridden finding the grace again, once', () => {
    const first = R.carryForward([], found, earlier, R.DEFAULT_BLOCKING, []);
    const decided = first.map((f) => ({
      findingKey: f.key,
      fingerprint: f.fingerprint,
      side: 'ops' as const,
      decidedBy: 'stf_1',
      decidedAt: earlier,
    }));
    const overridden = R.carryForward(first, found, earlier, R.DEFAULT_BLOCKING, decided);
    // The decision stood for the old figures: the new ones were not there before, and count from
    // now (a return's credit note may be on its way, M12).
    const changed = R.findingsOf(input({ supplier: [doc('s', 'supplier', 101)] }));
    const moved = R.carryForward(overridden, changed, NOW, R.DEFAULT_BLOCKING, decided);
    expect(moved.every((f) => f.overridden === null && f.firstSeen === NOW.toISOString())).toBe(
      true,
    );
    // Changed again while they stand undecided: no second grace.
    const later = new Date(NOW.getTime() + 20 * 60_000);
    const again = R.findingsOf(input({ supplier: [doc('s', 'supplier', 102)] }));
    const still = R.carryForward(moved, again, later, R.DEFAULT_BLOCKING, decided);
    expect(still.every((f) => f.firstSeen === NOW.toISOString())).toBe(true);
  });

  it('holds the payout while the money is held, investigates a refund once released', () => {
    const findings = R.carryForward([], found, earlier, R.DEFAULT_BLOCKING, []);
    const base = {
      findings,
      now: NOW,
      graceMinutes: 30,
      documents: 1,
      receiptDue: true,
      released: false,
      holdsPayout: true,
    };
    expect(R.outcomeOf(base)).toEqual({
      status: 'exceptions',
      holdsPayout: true,
      remedy: 'hold_payout',
      exception: true,
    });
    expect(R.outcomeOf({ ...base, released: true })).toMatchObject({
      holdsPayout: false,
      remedy: 'refund_investigation',
    });
    expect(R.outcomeOf({ ...base, holdsPayout: false })).toMatchObject({
      remedy: 'none',
      exception: true,
    });
    // Within the grace nothing counts: no hold, no exception yet.
    expect(R.outcomeOf({ ...base, graceMinutes: 120 })).toMatchObject({
      status: 'exceptions',
      holdsPayout: false,
      exception: false,
    });
  });

  it('blocks only the codes the business names', () => {
    const findings = R.carryForward([], found, earlier, ['qty_over_received'], []);
    expect(findings.map((f) => [f.code, f.blocks])).toEqual([
      ['qty_over_ordered', false],
      ['qty_over_received', true],
    ]);
    const missing = R.carryForward(
      [],
      R.findingsOf(input({ receiptRecorded: false, received: [] })),
      earlier,
      R.DEFAULT_BLOCKING,
      [],
    );
    expect(missing.map((f) => [f.code, f.blocks])).toEqual([['receipt_missing', false]]);
  });

  it('applies an override only to the figures it was decided on', () => {
    const findings = R.carryForward([], found, earlier, R.DEFAULT_BLOCKING, []);
    const decided = findings.map((f) => ({
      findingKey: f.key,
      fingerprint: f.fingerprint,
      side: 'ops' as const,
      decidedBy: 'stf_1',
      decidedAt: NOW,
    }));
    const overridden = R.carryForward(findings, found, NOW, R.DEFAULT_BLOCKING, decided);
    expect(overridden.every((f) => f.overridden?.side === 'ops')).toBe(true);
    expect(
      R.outcomeOf({
        findings: overridden,
        now: NOW,
        graceMinutes: 0,
        documents: 1,
        receiptDue: true,
        released: false,
        holdsPayout: true,
      }),
    ).toEqual({ status: 'matched', holdsPayout: false, remedy: 'none', exception: false });
    const changed = R.findingsOf(input({ supplier: [doc('s', 'supplier', 101)] }));
    expect(
      R.carryForward(findings, changed, NOW, R.DEFAULT_BLOCKING, decided).every(
        (f) => f.overridden === null,
      ),
    ).toBe(true);
  });

  it('says awaiting documents or receipt when nothing differs yet', () => {
    const quiet = { findings: [], now: NOW, graceMinutes: 30, released: false, holdsPayout: true };
    expect(R.outcomeOf({ ...quiet, documents: 0, receiptDue: false }).status).toBe(
      'awaiting_documents',
    );
    expect(R.outcomeOf({ ...quiet, documents: 1, receiptDue: false }).status).toBe(
      'awaiting_receipt',
    );
    expect(R.outcomeOf({ ...quiet, documents: 1, receiptDue: true }).status).toBe('matched');
  });

  it('names codes, never figures, in the exception’s note; a digest names a duplicate', () => {
    const findings = R.carryForward([], found, earlier, R.DEFAULT_BLOCKING, []);
    expect(R.findingsNote(findings)).toBe('Invoice matching: qty_over_ordered, qty_over_received.');
    // The exception's trouble began with the newest finding that counts: one that came after Ops
    // closed the exception by hand opens it again (F7's `recurs`).
    const newer = { ...findings[0]!, key: 'price:s:1', firstSeen: NOW.toISOString() };
    expect(R.latestSeenOf(findings, NOW).toISOString()).toBe(earlier.toISOString());
    expect(R.latestSeenOf([...findings, newer], NOW).toISOString()).toBe(NOW.toISOString());
    expect(R.latestSeenOf([], NOW).toISOString()).toBe(NOW.toISOString());
    const dup = R.findingsOf(
      input({ supplier: [doc('s', 'supplier', 85)], duplicates: new Map([['s', ['mto_secret']]]) }),
    );
    expect(R.fingerprintOf(dup[0]!)).not.toContain('mto_secret');
  });
});

describe('sweeps that raise one order’s failure after their rest (M12)', () => {
  it('runs every sweep, adds what they did, and raises the failures after all', async () => {
    const ran: string[] = [];
    const sweep = (name: string, done: number) => async () => {
      ran.push(name);
      return done;
    };
    const failing = (name: string) => async (): Promise<number> => {
      ran.push(name);
      throw new Error(`${name} failed`);
    };
    expect(await R.eachThenRaise([sweep('a', 2), sweep('b', 3)])).toBe(5);
    ran.length = 0;
    // One order's payment check failing never keeps the invoice matches from being swept.
    await expect(R.eachThenRaise([failing('money'), sweep('matching', 1)])).rejects.toThrow(
      'money failed',
    );
    expect(ran).toEqual(['money', 'matching']);
    await expect(R.eachThenRaise([failing('money'), failing('matching')])).rejects.toThrow(
      'money failed; matching failed',
    );
  });
});

describe('a document as recorded (M6)', () => {
  const lines = new Set([1, 2]);
  const base = {
    kind: 'invoice' as const,
    number: 'INV/26-27/0042',
    issuedOn: '2026-10-15',
    lines: [
      {
        lineNo: 1,
        description: 'OPC 53 cement',
        quantity: '10',
        taxablePaise: '350000',
        gstRateBps: 2800,
        gstPaise: '98000',
      },
    ],
    freightPaise: '50000',
    freightGstPaise: '9000',
    roundOffPaise: '-40',
    totalPaise: '506960',
  };

  it('keeps one that adds up, and refuses one that does not', () => {
    const kept = D.checkDocument(base, lines, '2026-11-17');
    expect(kept).toMatchObject({
      numberKey: 'INV26270042',
      totalPaise: 506_960n,
      roundOffPaise: -40n,
    });
    expect(() => D.checkDocument({ ...base, totalPaise: '507000' }, lines, '2026-11-17')).toThrow(
      /add up to 506960 paise/,
    );
  });

  it('refuses another order’s line, a line twice, a fraction, a future date and a quotation’s fields', () => {
    const bad = (over: Record<string, unknown>) => () =>
      D.checkDocument({ ...base, ...over } as never, lines, '2026-11-17');
    const line = base.lines[0]!;
    expect(bad({ lines: [{ ...line, lineNo: 3 }] })).toThrow(/purchase order/);
    expect(bad({ lines: [line, line] })).toThrow(/twice/);
    expect(bad({ lines: [{ ...line, quantity: '1.5' }] })).toThrow(/whole/);
    expect(bad({ issuedOn: '2026-11-18' })).toThrow(/future/);
    expect(bad({ validUntil: '2026-12-01' })).toThrow(/quotation/);
    expect(bad({ roundOffPaise: '-101', totalPaise: '506899' })).toThrow(/rupee/);
  });

  it('keeps a quotation’s own lines, with decimals, and no order', () => {
    const quote = D.checkDocument(
      {
        ...base,
        kind: 'quotation',
        validUntil: '2026-11-30',
        lines: [{ ...base.lines[0]!, lineNo: null, quantity: '12.5' }],
      },
      null,
      '2026-11-17',
    );
    expect(quote.lines[0]).toMatchObject({ lineNo: null, quantity: '12.5' });
    expect(() => D.checkDocument({ ...base, kind: 'quotation' }, lines, '2026-11-17')).toThrow();
  });

  it('never credits more of a line than its invoice billed', () => {
    expect(
      D.creditBeyondInvoice([{ lineNo: 1, quantity: '4' }], [{ lineNo: 1, quantity: '5' }]),
    ).toBeNull();
    expect(
      D.creditBeyondInvoice([{ lineNo: 1, quantity: '6' }], [{ lineNo: 1, quantity: '5' }]),
    ).toBe(1);
  });

  it('counts the invoice’s other credit notes: together never more than it billed', () => {
    const invoice = [
      { lineNo: 1, quantity: '5' },
      { lineNo: 2, quantity: '3' },
    ];
    const earlier = [{ lineNo: 1, quantity: '3' }];
    expect(D.creditBeyondInvoice([{ lineNo: 1, quantity: '2' }], invoice, earlier)).toBeNull();
    expect(D.creditBeyondInvoice([{ lineNo: 1, quantity: '3' }], invoice, earlier)).toBe(1);
    expect(D.creditBeyondInvoice([{ lineNo: 2, quantity: '3' }], invoice, earlier)).toBeNull();
  });
});

describe('values printed on a document (M9)', () => {
  it('reads amounts in Indian or Western grouping, and refuses what reads two ways', () => {
    expect(D.paiseOfPrinted('₹1,23,456.50')).toEqual({ value: 12_345_650n });
    expect(D.paiseOfPrinted('Rs. 123,456.5')).toEqual({ value: 12_345_650n });
    expect(D.paiseOfPrinted('(40.00)')).toEqual({ value: -4_000n });
    expect(D.paiseOfPrinted('1.200')).toEqual({ problem: 'ambiguous' });
    expect(D.paiseOfPrinted('12,34')).toEqual({ problem: 'unreadable' });
    expect(D.paiseOfPrinted(null)).toEqual({ problem: 'missing' });
    expect(D.sumOfPrinted('450.00 + 450.00')).toEqual({ value: 90_000n });
  });

  it('reads back every amount it prints (property)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -10_000_000_000n, max: 10_000_000_000n }), (paise) => {
        expect(D.paiseOfPrinted(D.printedOfPaise(paise))).toEqual({ value: paise });
      }),
    );
  });

  it('reads day-first dates, rates and whole quantities, never guessing', () => {
    expect(D.dayOfPrinted('15/10/2026')).toEqual({ value: '2026-10-15' });
    expect(D.dayOfPrinted('15-Oct-26')).toEqual({ value: '2026-10-15' });
    expect(D.dayOfPrinted('2026-10-15')).toEqual({ value: '2026-10-15' });
    expect(D.dayOfPrinted('31/02/2026')).toEqual({ problem: 'unreadable' });
    expect(D.rateOfPrinted('9% + 9%')).toEqual({ value: 1800 });
    expect(D.rateOfPrinted('18.00 %')).toEqual({ value: 1800 });
    expect(D.quantityOfPrinted('1,200 Nos')).toEqual({ value: 1200 });
    expect(D.quantityOfPrinted('12.5')).toEqual({ problem: 'not_whole' });
    expect(D.gstinOfPrinted('29 ABCDE1234F1Z5')).toEqual({ value: '29ABCDE1234F1Z5' });
  });

  it('drafts the mock’s answer with its evidence, and says which fields a person kept', () => {
    const answer = PROMPT.mock(PROMPT.sample);
    expect(PROMPT.output.safeParse(answer).success).toBe(true);
    const draft = D.draftOfPrinted(answer, [3]);
    expect(draft.number).toMatchObject({ value: 'INV/26-27/0042', page: 1, problem: null });
    expect(draft.number.source).toContain('Invoice No');
    expect(draft.issuedOn.value).toBe('2026-10-15');
    expect(draft.totalPaise.value).toBe('1180000');
    expect(draft.lines[0]).toMatchObject({ lineNo: 3, confidence: 72 });
    expect(draft.lines[0]!.quantity.value).toBe('10');
    expect(draft.lines[0]!.gstRateBps.value).toBe('1800');
    expect(draft.freightPaise).toMatchObject({ value: null, problem: null });
    const recorded = D.checkDocument(
      {
        kind: 'invoice',
        number: 'INV/26-27/0042',
        issuedOn: '2026-10-15',
        supplierGstin: '29ABCDE1234F1Z5',
        lines: [
          {
            lineNo: 3,
            description: 'Vitrified floor tile 600x600',
            quantity: '9',
            unitPricePaise: '100000',
            taxablePaise: '900000',
            gstRateBps: 1800,
            gstPaise: '162000',
          },
        ],
        totalPaise: '1062000',
      },
      new Set([3]),
      '2026-11-17',
    );
    const kept = D.keptAsDrafted(recorded, draft);
    expect(kept).toEqual(
      expect.arrayContaining(['number', 'issuedOn', 'supplierGstin', 'lines.0.unitPricePaise']),
    );
    expect(kept).not.toContain('lines.0.quantity');
    expect(kept).not.toContain('totalPaise');
  });

  it('sends a PDF as a document and a photo as an image', () => {
    expect(PROMPT.render(PROMPT.sample).map((p) => p.kind)).toEqual(['text', 'document']);
    const photo = {
      kind: 'invoice' as const,
      file: { mediaType: 'image/png' as const, base64: 'AA==' },
    };
    expect(PROMPT.render(photo).map((p) => p.kind)).toEqual(['text', 'image']);
  });
});
