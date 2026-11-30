// The POS's pure rules (docs/design/seller-pos.md §8): the seller's numbers and financial years
// (P1, P2), bill GST by Pricing's formula at the shop (P6, a property test), tenders (P7),
// customers, returns that never credit more than was sold (P8), and the day-end and GST rows.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  billNumber,
  checkCustomer,
  checkTenders,
  creditNoteNumber,
  dayEnd,
  financialYear,
  gstReport,
  istDay,
  istMonth,
  istStart,
  missingNumbers,
  parseBillNumber,
  priceBill,
  priceLine,
  priceReturn,
  returnStatusAfter,
  sameTotals,
  totalsOf,
  unitWithGst,
  voidedFrom,
  type PosBill,
  type PosBlock,
  type PosReturn,
} from '../src/modules/pos';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
};

describe('numbers and financial years (P1, P2)', () => {
  it('formats and parses the seller’s numbers within 16 characters', () => {
    expect(billNumber('POS', '2026-27', 1)).toBe('POS/2627/000001');
    expect(creditNoteNumber('KB', '2026-27', 42)).toBe('KBR/2627/000042');
    expect(creditNoteNumber('ABC', '2099-00', 999_999).length).toBe(16);
    expect(parseBillNumber('POS/2627/000017')).toEqual({
      prefix: 'POS',
      financialYear: '2026-27',
      seq: 17,
    });
    expect(parseBillNumber('A/9900/000001')).toEqual({
      prefix: 'A',
      financialYear: '2099-00',
      seq: 1,
    });
    for (const bad of [
      'POS/2628/000001',
      'POS/2627/000000',
      'pos/2627/000001',
      'POSX/2627/000001',
      'POS/2627/1',
    ]) {
      expect(parseBillNumber(bad)).toBeNull();
    }
  });

  it('reads the financial year and day in IST', () => {
    // 31 March 23:59 IST is still 2025-26; 1 April 00:00 IST starts 2026-27.
    expect(financialYear(new Date('2026-03-31T18:29:59Z'))).toBe('2025-26');
    expect(financialYear(new Date('2026-03-31T18:30:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2027-01-10T00:00:00Z'))).toBe('2026-27');
    expect(istDay(new Date('2026-10-13T20:00:00Z'))).toBe('2026-10-14');
    expect(istMonth(new Date('2026-10-31T19:00:00Z'))).toBe('2026-11');
    expect(istStart('2026-10-14').toISOString()).toBe('2026-10-13T18:30:00.000Z');
  });

  it('voids only what a closed block never used', () => {
    const block = { firstNumber: 11, lastNumber: 20 };
    expect(voidedFrom(block, null)).toBe(11);
    expect(voidedFrom(block, 14)).toBe(15);
    expect(voidedFrom(block, 20)).toBeNull();
    expect(missingNumbers({ ...block, voidedFrom: null }, [11, 13, 14])).toEqual([12]);
    expect(missingNumbers({ ...block, voidedFrom: null }, [])).toEqual([]);
  });
});

describe('bill GST at the shop (P6)', () => {
  it('splits a line’s GST into halves with the odd paisa to CGST', () => {
    // ₹10.20 at 5%: 51 paise of GST, CGST 26 and SGST 25; ₹10.01 at 5% is 50.05, half-up 50.
    expect(priceLine({ quantity: 1, unitPricePaise: 1020n, gstRateBps: 500 })).toMatchObject({
      taxablePaise: 1020n,
      cgstPaise: 26n,
      sgstPaise: 25n,
      totalPaise: 1071n,
    });
    expect(priceLine({ quantity: 1, unitPricePaise: 1001n, gstRateBps: 500 }).totalPaise).toBe(
      1051n,
    );
    expect(unitWithGst(100_000n, 1800)).toBe(118_000n);
  });

  it('refuses lines it cannot price and a price above the MRP', () => {
    expect(code(() => priceBill([]))).toBe('BILL_LINES_INVALID');
    const line = { offerId: 'cpi_1', quantity: 1, unitPricePaise: 100_000n, gstRateBps: 1800 };
    expect(code(() => priceBill([{ ...line, quantity: 0, mrpPaise: null }]))).toBe(
      'BILL_LINES_INVALID',
    );
    expect(code(() => priceBill([{ ...line, gstRateBps: 4100, mrpPaise: null }]))).toBe(
      'BILL_LINES_INVALID',
    );
    expect(code(() => priceBill([{ ...line, unitPricePaise: 0n, mrpPaise: null }]))).toBe(
      'BILL_LINES_INVALID',
    );
    expect(code(() => priceBill([{ ...line, mrpPaise: 117_999n }]))).toBe('PRICE_ABOVE_MRP');
    expect(priceBill([{ ...line, mrpPaise: 118_000n }]).totals.totalPaise).toBe(118_000n);
  });

  it('always adds lines up to the totals, and CGST and SGST to the GST', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            quantity: fc.integer({ min: 1, max: 500 }),
            unitPricePaise: fc.bigInt({ min: 1n, max: 10_000_000n }),
            gstRateBps: fc.constantFrom(0, 25, 300, 500, 1200, 1800, 2800, 4000),
          }),
          { minLength: 1, maxLength: 20 },
        ),
        (lines) => {
          const { lines: priced, totals } = priceBill(
            lines.map((l) => ({ ...l, offerId: 'cpi_x', mrpPaise: null })),
          );
          expect(sameTotals(totals, totalsOf(priced))).toBe(true);
          for (const [i, p] of priced.entries()) {
            const gst = p.cgstPaise + p.sgstPaise;
            const exact = (p.taxablePaise * BigInt(lines[i]!.gstRateBps)) / 10_000n;
            expect(gst - exact).toBeGreaterThanOrEqual(0n);
            expect(gst - exact).toBeLessThanOrEqual(1n);
            expect(p.cgstPaise - p.sgstPaise).toBeGreaterThanOrEqual(0n);
            expect(p.cgstPaise - p.sgstPaise).toBeLessThanOrEqual(1n);
            expect(p.totalPaise).toBe(p.taxablePaise + gst);
          }
        },
      ),
    );
  });

  it('compares totals field by field', () => {
    const t = { taxablePaise: 1n, cgstPaise: 2n, sgstPaise: 3n, totalPaise: 6n };
    expect(sameTotals(t, { ...t })).toBe(true);
    expect(sameTotals(t, { ...t, sgstPaise: 4n })).toBe(false);
  });
});

describe('tenders and customers (P7)', () => {
  const total = 118_000n;
  it('add up to the total, one per method', () => {
    expect(
      checkTenders([{ method: 'cash', amountPaise: total, receivedPaise: 120_000n }], total, {}),
    ).toBe(0n);
    expect(
      checkTenders(
        [
          { method: 'upi', amountPaise: 18_000n },
          { method: 'credit', amountPaise: 100_000n },
        ],
        total,
        { name: 'Ravi', phone: '9876543210' },
      ),
    ).toBe(100_000n);
    expect(code(() => checkTenders([], total, {}))).toBe('TENDERS_INVALID');
    expect(
      code(() =>
        checkTenders(
          [
            { method: 'cash', amountPaise: 1n },
            { method: 'cash', amountPaise: total - 1n },
          ],
          total,
          {},
        ),
      ),
    ).toBe('TENDERS_INVALID');
    expect(code(() => checkTenders([{ method: 'card', amountPaise: total - 1n }], total, {}))).toBe(
      'TENDERS_INVALID',
    );
    expect(code(() => checkTenders([{ method: 'card', amountPaise: 0n }], 0n, {}))).toBe(
      'TENDERS_INVALID',
    );
    expect(
      code(() =>
        checkTenders([{ method: 'cash', amountPaise: total, receivedPaise: 1n }], total, {}),
      ),
    ).toBe('TENDERS_INVALID');
    expect(
      code(() =>
        checkTenders([{ method: 'card', amountPaise: total, receivedPaise: total }], total, {}),
      ),
    ).toBe('TENDERS_INVALID');
    expect(
      code(() => checkTenders([{ method: 'credit', amountPaise: total }], total, { name: 'Ravi' })),
    ).toBe('CUSTOMER_INVALID');
  });

  it('name a business by its GSTIN and legal name', () => {
    expect(() => checkCustomer({})).not.toThrow();
    expect(() =>
      checkCustomer({ gstin: '29AAECK1234M1Z2', legalName: 'Kaveri Builders' }),
    ).not.toThrow();
    expect(code(() => checkCustomer({ gstin: '29AAECK1234M1Z2' }))).toBe('CUSTOMER_INVALID');
    expect(code(() => checkCustomer({ gstin: '29AAECK', legalName: 'X' }))).toBe(
      'CUSTOMER_INVALID',
    );
    expect(code(() => checkCustomer({ legalName: 'X' }))).toBe('CUSTOMER_INVALID');
    expect(code(() => checkCustomer({ phone: '12345' }))).toBe('CUSTOMER_INVALID');
  });
});

describe('returns (P8)', () => {
  const sold = [
    { lineNo: 1, ...priceLine({ quantity: 3, unitPricePaise: 1020n, gstRateBps: 500 }) },
    { lineNo: 2, ...priceLine({ quantity: 1, unitPricePaise: 40_000n, gstRateBps: 1800 }) },
  ];

  it('credit part at the formula and the rest exactly, never beyond what was sold', () => {
    const first = priceReturn(sold, [], [{ lineNo: 1, quantity: 1 }]);
    expect(first[0]).toMatchObject({
      quantity: 1,
      taxablePaise: 1020n,
      cgstPaise: 26n,
      sgstPaise: 25n,
    });
    const rest = priceReturn(sold, first, [{ lineNo: 1, quantity: 2 }]);
    const sum = (key: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'totalPaise') =>
      first[0]![key] + rest[0]![key];
    for (const key of ['taxablePaise', 'cgstPaise', 'sgstPaise', 'totalPaise'] as const) {
      expect(sum(key)).toBe(sold[0]![key]);
    }
    expect(code(() => priceReturn(sold, [...first, ...rest], [{ lineNo: 1, quantity: 1 }]))).toBe(
      'RETURN_INVALID',
    );
    expect(code(() => priceReturn(sold, [], [{ lineNo: 3, quantity: 1 }]))).toBe('RETURN_INVALID');
    expect(code(() => priceReturn(sold, [], []))).toBe('RETURN_INVALID');
    expect(
      code(() =>
        priceReturn(
          sold,
          [],
          [
            { lineNo: 2, quantity: 1 },
            { lineNo: 2, quantity: 1 },
          ],
        ),
      ),
    ).toBe('RETURN_INVALID');
  });

  it('never credits more tax than the line was charged, one unit at a time', () => {
    // 5 at 10 paise and 5%: 3 paise of tax, while a unit alone rounds to a paisa or more.
    const tiny = [
      { lineNo: 1, ...priceLine({ quantity: 5, unitPricePaise: 10n, gstRateBps: 500 }) },
    ];
    const done: ReturnType<typeof priceReturn> = [];
    for (let i = 0; i < 5; i += 1) {
      const [one] = priceReturn(tiny, done, [{ lineNo: 1, quantity: 1 }]);
      expect(one!.cgstPaise >= 0n && one!.sgstPaise >= 0n).toBe(true);
      done.push(one!);
      const tax = done.reduce((acc, r) => acc + r.cgstPaise + r.sgstPaise, 0n);
      expect(tax <= tiny[0]!.cgstPaise + tiny[0]!.sgstPaise).toBe(true);
    }
    for (const key of ['taxablePaise', 'cgstPaise', 'sgstPaise', 'totalPaise'] as const) {
      expect(done.reduce((acc, r) => acc + r[key], 0n)).toBe(tiny[0]![key]);
    }
  });

  it('marks a bill returned in part, then in full', () => {
    expect(returnStatusAfter(sold, [])).toBe('none');
    expect(returnStatusAfter(sold, [{ lineNo: 1, quantity: 1 }])).toBe('part');
    expect(
      returnStatusAfter(sold, [
        { lineNo: 1, quantity: 3 },
        { lineNo: 2, quantity: 1 },
      ]),
    ).toBe('full');
  });
});

const at = new Date('2026-10-13T06:00:00Z');

function bill(over: Partial<PosBill> & { seq: number }): PosBill {
  const line = priceLine({ quantity: 2, unitPricePaise: 100_000n, gstRateBps: 1800 });
  return {
    id: `pbl_${over.seq}`,
    sellerOrgId: 'org_s',
    locationId: 'slo_1',
    deviceId: 'pdv_1',
    blockId: 'pnb_1',
    number: billNumber('POS', '2026-27', over.seq),
    financialYear: '2026-27',
    clientId: `c${over.seq}`,
    billedAt: at,
    billedBy: 'usr_1',
    customerName: null,
    customerPhone: null,
    customerGstin: null,
    customerLegalName: null,
    placeOfSupply: '29',
    lines: [
      {
        lineNo: 1,
        offerId: 'cpi_1',
        variantId: 'var_1',
        sku: 'TILE',
        description: 'Tile',
        hsn: '69072100',
        unit: 'BOX',
        quantity: 2,
        unitPricePaise: '100000',
        mrpPaise: null,
        gstRateBps: 1800,
        taxablePaise: String(line.taxablePaise),
        cgstPaise: String(line.cgstPaise),
        sgstPaise: String(line.sgstPaise),
        totalPaise: String(line.totalPaise),
        short: 0,
        rateDiffers: false,
      },
    ],
    taxablePaise: line.taxablePaise,
    cgstPaise: line.cgstPaise,
    sgstPaise: line.sgstPaise,
    totalPaise: line.totalPaise,
    tenders: [
      {
        method: 'cash',
        amountPaise: String(line.totalPaise),
        receivedPaise: null,
        reference: null,
      },
    ],
    creditPaise: 0n,
    creditOutstandingPaise: 0n,
    creditStatus: 'none',
    creditSettledAt: null,
    creditSettledBy: null,
    creditSettledMethod: null,
    creditSettledReference: null,
    creditSettledPaise: null,
    returnStatus: 'none',
    flags: [],
    syncedBy: 'usr_1',
    syncedAt: at,
    updatedAt: at,
    ...over,
  };
}

const block = (over: Partial<PosBlock> = {}): PosBlock => ({
  id: 'pnb_1',
  sellerOrgId: 'org_s',
  deviceId: 'pdv_1',
  financialYear: '2026-27',
  prefix: 'POS',
  firstNumber: 1,
  lastNumber: 10,
  status: 'open',
  voidedFrom: null,
  closedReason: null,
  createdBy: 'usr_1',
  createdAt: at,
  closedAt: null,
  ...over,
});

const ret = (b: PosBill, over: Partial<PosReturn> = {}): PosReturn => {
  const part = priceLine({ quantity: 1, unitPricePaise: 100_000n, gstRateBps: 1800 });
  return {
    id: 'pbr_1',
    sellerOrgId: 'org_s',
    billId: b.id,
    number: creditNoteNumber('POS', '2026-27', 1),
    financialYear: '2026-27',
    prefix: 'POS',
    seq: 1,
    clientId: 'r1',
    lines: [
      {
        lineNo: 1,
        quantity: 1,
        taxablePaise: String(part.taxablePaise),
        cgstPaise: String(part.cgstPaise),
        sgstPaise: String(part.sgstPaise),
        totalPaise: String(part.totalPaise),
        restock: true,
      },
    ],
    taxablePaise: part.taxablePaise,
    cgstPaise: part.cgstPaise,
    sgstPaise: part.sgstPaise,
    totalPaise: part.totalPaise,
    refundMethod: 'cash',
    reason: 'Wrong shade',
    createdBy: 'usr_1',
    createdAt: at,
    ...over,
  };
};

describe('day-end (§4.2)', () => {
  it('sums the day’s bills, tenders, returns and credit, and names what is unsynced', () => {
    const one = bill({ seq: 1 });
    const two = bill({
      seq: 3,
      tenders: [
        { method: 'upi', amountPaise: '36000', receivedPaise: null, reference: null },
        { method: 'credit', amountPaise: '200000', receivedPaise: null, reference: null },
      ],
      creditPaise: 200_000n,
      creditOutstandingPaise: 200_000n,
      creditStatus: 'open',
      customerName: 'Ravi',
      customerPhone: '9876543210',
      flags: ['stock_short'],
    });
    const settled = bill({
      seq: 9,
      creditPaise: 50_000n,
      creditStatus: 'settled',
      creditSettledMethod: 'cash',
      creditSettledPaise: 50_000n,
    });
    const d = dayEnd({
      date: '2026-10-13',
      bills: [two, one],
      returns: [{ ret: ret(one), bill: one }],
      settled: [settled],
      blocks: [{ block: block(), seqs: [1, 3] }],
    });
    expect(d.bills).toEqual({ count: 2, first: 'POS/2627/000001', last: 'POS/2627/000003' });
    expect(d.totalPaise).toBe(472_000n);
    expect(d.tenders).toEqual([
      { method: 'cash', amountPaise: 236_000n },
      { method: 'upi', amountPaise: 36_000n },
      { method: 'card', amountPaise: 0n },
      { method: 'credit', amountPaise: 200_000n },
    ]);
    expect(d.returns).toMatchObject({ count: 1, totalPaise: 118_000n });
    expect(d.creditGivenPaise).toBe(200_000n);
    expect(d.cashInDrawerPaise).toBe(236_000n - 118_000n + 50_000n);
    expect(d.items).toEqual([
      { sku: 'TILE', description: 'Tile', unit: 'BOX', quantity: 4, totalPaise: 472_000n },
    ]);
    expect(d.flagged).toEqual([{ billId: two.id, number: two.number, flags: ['stock_short'] }]);
    expect(d.unsynced).toEqual([{ deviceId: 'pdv_1', numbers: ['POS/2627/000002'] }]);
  });

  it('is empty on a day without bills', () => {
    const d = dayEnd({ date: '2026-10-13', bills: [], returns: [], settled: [], blocks: [] });
    expect(d.bills).toEqual({ count: 0, first: null, last: null });
    expect(d.cashInDrawerPaise).toBe(0n);
  });
});

describe('GST rows (§4.3)', () => {
  it('splits B2B from B2CS, nets credit notes, and reports documents with voided numbers', () => {
    const b2c = bill({ seq: 1 });
    const b2b = bill({
      seq: 2,
      customerGstin: '29AAECK1234M1Z2',
      customerLegalName: 'Kaveri Builders',
    });
    const later = bill({ seq: 4 });
    const g = gstReport({
      month: '2026-10',
      bills: [b2c, b2b, later],
      returns: [
        { ret: ret(b2c), bill: b2c },
        {
          ret: ret(b2b, { id: 'pbr_2', seq: 2, number: creditNoteNumber('POS', '2026-27', 2) }),
          bill: b2b,
        },
      ],
      blocks: [
        {
          block: block({
            status: 'closed',
            closedReason: 'closed',
            voidedFrom: 5,
            closedAt: new Date('2026-10-20T06:00:00Z'),
          }),
          monthSeqs: [1, 2, 4],
          allSeqs: [1, 2, 4],
        },
      ],
    });
    expect(g.b2b).toEqual([
      expect.objectContaining({
        gstin: '29AAECK1234M1Z2',
        number: 'POS/2627/000002',
        date: '2026-10-13',
        valuePaise: 236_000n,
        placeOfSupply: '29',
        rateBps: 1800,
        taxablePaise: 200_000n,
        cgstPaise: 18_000n,
        sgstPaise: 18_000n,
      }),
    ]);
    // Two B2C bills of ₹2,000 taxable less one credit note of ₹1,000.
    expect(g.b2cs).toEqual([
      {
        placeOfSupply: '29',
        rateBps: 1800,
        taxablePaise: 300_000n,
        cgstPaise: 27_000n,
        sgstPaise: 27_000n,
      },
    ]);
    expect(g.creditNotes).toEqual([
      expect.objectContaining({
        number: 'POSR/2627/000002',
        billNumber: 'POS/2627/000002',
        taxablePaise: 100_000n,
      }),
    ]);
    expect(g.hsn).toEqual([
      {
        hsn: '69072100',
        unit: 'BOX',
        rateBps: 1800,
        quantity: 4,
        taxablePaise: 400_000n,
        cgstPaise: 36_000n,
        sgstPaise: 36_000n,
        totalPaise: 472_000n,
      },
    ]);
    expect(g.taxablePaise).toBe(400_000n);
    expect(g.documents).toEqual([
      {
        kind: 'bill',
        from: 'POS/2627/000001',
        to: 'POS/2627/000004',
        total: 4,
        cancelled: 0,
        missing: 1,
      },
      {
        kind: 'bill',
        from: 'POS/2627/000005',
        to: 'POS/2627/000010',
        total: 6,
        cancelled: 6,
        missing: 0,
      },
      {
        kind: 'credit_note',
        from: 'POSR/2627/000001',
        to: 'POSR/2627/000002',
        total: 2,
        cancelled: 0,
        missing: 0,
      },
    ]);
  });

  it('has no rows for a month without counter sales', () => {
    const g = gstReport({ month: '2026-11', bills: [], returns: [], blocks: [] });
    expect([g.b2b, g.b2cs, g.creditNotes, g.hsn, g.documents]).toEqual([[], [], [], [], []]);
  });
});
