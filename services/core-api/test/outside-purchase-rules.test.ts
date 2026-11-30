// Off-platform purchases' pure rules (docs/design/off-platform-purchases.md; FG-23): a supplier's
// GSTIN, PAN and Udyam; an order's lines, their arithmetic and item keys; a BOQ row as a line;
// the order's states and the placement its approval is asked for; the match's input from the
// order, its receipts and documents; payments' references, the ceiling of what is owed, the TDS
// suggestion across the year's threshold and the cash warning.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { invoiceMatchRules as M, outsidePurchaseRules as R } from '../src/modules/commerce';

const SUPPLIER = {
  name: '  Sri Ganesh   Cement Agencies ',
  gstin: '27aapfu0939f1zv',
  city: 'Pune',
  stateCode: '27',
  pincode: '411001',
};

describe('GSTIN (O-S1)', () => {
  it('accepts a real GSTIN and its check character', () => {
    expect(R.gstinValid('27AAPFU0939F1ZV')).toBe(true);
    expect(R.gstinCheckCharacter('27AAPFU0939F1Z')).toBe('V');
  });

  it('refuses a wrong check character, a state that is none and a bad form', () => {
    expect(R.gstinValid('27AAPFU0939F1ZW')).toBe(false);
    expect(R.gstinValid('99AAPFU0939F1Z' + R.gstinCheckCharacter('99AAPFU0939F1Z'))).toBe(false);
    expect(R.gstinValid('27AAPFU0939F1Y' + R.gstinCheckCharacter('27AAPFU0939F1Y'))).toBe(false);
  });

  it('passes every body with its computed check, and no other check (property)', () => {
    const letter = fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const digit = fc.constantFrom(...'0123456789');
    const body = fc
      .tuple(
        fc.integer({ min: 1, max: 38 }),
        fc.array(letter, { minLength: 5, maxLength: 5 }),
        fc.array(digit, { minLength: 4, maxLength: 4 }),
        letter,
        fc.constantFrom(...'123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),
      )
      .map(
        ([state, a, b, c, entity]) =>
          `${String(state).padStart(2, '0')}${a.join('')}${b.join('')}${c}${entity}Z`,
      );
    fc.assert(
      fc.property(body, fc.constantFrom(...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'), (b, other) => {
        const check = R.gstinCheckCharacter(b);
        expect(R.gstinValid(b + check)).toBe(true);
        if (other !== check) expect(R.gstinValid(b + other)).toBe(false);
      }),
    );
  });
});

describe('a supplier (O-S1)', () => {
  it('keeps words trimmed, codes upper-cased and the PAN from the GSTIN', () => {
    const { fields, problems } = R.supplierOf(SUPPLIER);
    expect(problems).toEqual([]);
    expect(fields).toMatchObject({
      name: 'Sri Ganesh Cement Agencies',
      gstin: '27AAPFU0939F1ZV',
      pan: 'AAPFU0939F',
      udyam: null,
    });
  });

  it('refuses a GSTIN of another state, a PAN not inside it, and a bad Udyam', () => {
    const { problems } = R.supplierOf({
      ...SUPPLIER,
      stateCode: '29',
      pan: 'ABCDE1234F',
      udyam: 'UDYAM-KA-1-123',
    });
    expect(problems).toEqual([
      'the GSTIN’s state is the address’s state',
      'the PAN is the one inside the GSTIN',
      'a Udyam number as UDYAM-XX-00-0000000',
    ]);
  });

  it('takes a supplier without a GSTIN, with a Udyam number', () => {
    const { fields, problems } = R.supplierOf({
      name: 'Local sand supplier',
      city: 'Bengaluru',
      stateCode: '29',
      udyam: 'udyam-ka-03-0012345',
      phone: '+91 98450 12345',
    });
    expect(problems).toEqual([]);
    expect(fields.udyam).toBe('UDYAM-KA-03-0012345');
    expect(fields.gstin).toBeNull();
  });
});

describe('an order’s lines (O-P1)', () => {
  const cement = {
    description: 'OPC 53 cement',
    unit: 'BAG',
    quantity: 200,
    ratePaise: '38000',
    gstRateBps: 1800,
  };

  it('prices each line: taxable is quantity times rate, GST half up', () => {
    const { lines, problems } = R.outsideLinesOf(
      [
        cement,
        { description: 'River sand', unit: 'KGS', quantity: 3, ratePaise: '333', gstRateBps: 500 },
      ],
      100,
    );
    expect(problems).toEqual([]);
    expect(lines[0]).toMatchObject({
      lineNo: 1,
      taxablePaise: '7600000',
      gstPaise: '1368000',
      totalPaise: '8968000',
      variantId: null,
    });
    // 999 × 5% = 49.95 → 50.
    expect(lines[1]).toMatchObject({ taxablePaise: '999', gstPaise: '50', totalPaise: '1049' });
  });

  it('keys a free-text item by its words, case and spacing aside, and a variant by itself', () => {
    expect(R.itemKeyOf(null, 'OPC 53  Cement')).toBe(R.itemKeyOf(null, ' opc 53 cement'));
    expect(R.itemKeyOf(null, 'OPC 53 cement')).toMatch(/^item:[0-9a-f]{24}$/);
    expect(R.itemKeyOf('var_x', 'anything')).toBe('var_x');
  });

  it('refuses a unit not of the price lists, an unknown product and no lines', () => {
    const bad = R.outsideLinesOf(
      [
        { ...cement, unit: 'TONNE' },
        { ...cement, variantId: 'var_gone' },
      ],
      100,
      () => false,
    );
    expect(bad.problems.some((p) => p.startsWith('line 1: a unit'))).toBe(true);
    expect(bad.problems).toContain('line 2: an unknown product');
    expect(R.outsideLinesOf([], 100).problems[0]).toMatch(/1 to 100 lines/);
  });

  it('adds totals up with the freight and its GST (property)', () => {
    const line = fc.record({
      description: fc.constant('item'),
      unit: fc.constant('NOS'),
      quantity: fc.integer({ min: 1, max: 10_000 }),
      ratePaise: fc.integer({ min: 0, max: 10_000_000 }).map(String),
      gstRateBps: fc.constantFrom(0, 500, 1200, 1800, 2800),
    });
    fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: 10 }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.constantFrom(0, 1800),
        (input, freight, rate) => {
          const { lines, problems } = R.outsideLinesOf(input, 100);
          expect(problems).toEqual([]);
          const t = R.outsideTotalsOf(lines, freight, rate);
          const sum = lines.reduce((s, l) => s + BigInt(l.totalPaise), 0n);
          expect(t.totalPaise).toBe(sum + freight + t.freightGstPaise);
          expect(t.taxablePaise + t.gstPaise).toBe(sum);
        },
      ),
    );
  });

  it('asks for a rate on every line before issue', () => {
    const { lines } = R.outsideLinesOf([cement, { ...cement, ratePaise: '0' }], 100);
    expect(R.issueProblem(lines)).toBe('give a rate on line 2');
    expect(R.issueProblem(lines.slice(0, 1))).toBeNull();
  });
});

describe('a BOQ row as a line (O-P2)', () => {
  const row = {
    rowNo: 7,
    item: 'Vitrified tiles',
    size: '600x600',
    quantity: '41.5',
    unit: 'box',
    room: null,
    match: {
      status: 'matched' as const,
      variantId: 'var_tile',
      source: null,
      confirmed: true,
      candidates: [],
      ai: null,
    },
    cartQuantity: null,
    conversion: null,
  };
  it('takes the confirmed variant, its unit and its quantity rounded up', () => {
    expect(R.lineFromBoqRow(row)).toMatchObject({
      variantId: 'var_tile',
      description: 'Vitrified tiles 600x600',
      unit: 'BOX',
      quantity: 42,
      ratePaise: '0',
      boqRowNo: 7,
    });
  });
  it('leaves an unconfirmed match out and a unit it does not know as NOS', () => {
    const line = R.lineFromBoqRow({
      ...row,
      unit: 'sqft run',
      match: { ...row.match, confirmed: false },
      cartQuantity: 12,
    });
    expect(line).toMatchObject({ variantId: null, unit: 'NOS', quantity: 12 });
  });
});

describe('states and the approval placement (O-P3, O-P4)', () => {
  it('moves draft → issued → closed, and cancels a draft or an issued order only', () => {
    expect(R.OUTSIDE_PO.can('draft', 'issued')).toBe(true);
    expect(R.OUTSIDE_PO.can('issued', 'closed')).toBe(true);
    expect(R.OUTSIDE_PO.can('issued', 'cancelled')).toBe(true);
    expect(R.OUTSIDE_PO.can('closed', 'cancelled')).toBe(false);
    expect(R.OUTSIDE_PO.can('draft', 'closed')).toBe(false);
  });
  it('asks approval of each item from the supplier as the seller, at its taxable amount', () => {
    const { lines } = R.outsideLinesOf(
      [{ description: 'Cement', unit: 'BAG', quantity: 10, ratePaise: '40000', gstRateBps: 2800 }],
      100,
    );
    expect(R.outsidePlacementLines('osp_1', lines)).toEqual([
      { variantId: lines[0]!.itemKey, sellerOrgId: 'osp_1', quantity: 10, amountPaise: '400000' },
    ]);
  });
});

describe('the match (O-I2)', () => {
  const { lines } = R.outsideLinesOf(
    [{ description: 'Cement', unit: 'BAG', quantity: 90, ratePaise: '35000', gstRateBps: 2800 }],
    100,
  );
  const tolerances = {
    quantityBps: 0,
    pricePaise: 100n,
    priceBps: 0,
    taxPaise: 100n,
    freightPaise: 100n,
  };
  const invoice = (quantity: number, rate: bigint) => ({
    id: 'sdc_1',
    kind: 'invoice',
    number: 'INV-1',
    lines: [
      {
        lineNo: 1,
        description: 'Cement',
        hsn: null,
        quantity: String(quantity),
        unit: 'BAG',
        unitPricePaise: null,
        taxablePaise: String(rate * BigInt(quantity)),
        gstRateBps: 2800,
        gstPaise: String((rate * BigInt(quantity) * 2800n + 5000n) / 10000n),
      },
    ],
    freightPaise: null,
    freightGstPaise: null,
  });
  const findings = (docs: ReturnType<typeof invoice>[], accepted: number, received: boolean) =>
    M.findingsOf(
      R.outsideMatchInput({
        lines,
        freightPaise: 0n,
        freightGstPaise: 0n,
        received: [{ lineNo: 1, accepted, held: 0 }],
        lastReceivedAt: received ? new Date('2026-11-20T10:00:00Z') : null,
        documents: docs.map(R.matchDocumentOf),
        duplicates: new Map(),
        tolerances,
        now: new Date('2026-11-27T10:00:00Z'),
      }),
    ).map((f) => f.code);

  it('finds 100 billed against 90 ordered and 85 received, and a price above the order', () => {
    expect(findings([invoice(100, 36000n)], 85, true)).toEqual([
      'qty_over_ordered',
      'qty_over_received',
      'price',
    ]);
  });
  it('compares the receipt leg only once anything was received', () => {
    expect(findings([invoice(90, 35000n)], 0, false)).toEqual([]);
    expect(findings([invoice(90, 35000n)], 85, true)).toEqual(['qty_over_received']);
    expect(findings([invoice(85, 35000n)], 85, true)).toEqual([]);
  });
});

describe('payments (O-M1 to O-M3)', () => {
  const base = {
    paidOn: '2026-11-20',
    amountPaise: '500000',
    mode: 'neft' as const,
    reference: 'hdfcn52026112012345',
    tdsSection: 'none' as const,
    tdsPaise: '0',
  };
  it('needs the reference each mode takes', () => {
    expect(R.paymentOf(base, '2026-11-27', '2026-11-01').problems).toEqual([]);
    expect(R.paymentOf(base, '2026-11-27', '2026-11-01').fields.reference).toBe(
      'HDFCN52026112012345',
    );
    expect(R.paymentOf({ ...base, reference: null }, '2026-11-27', '2026-11-01').problems).toEqual([
      'the UTR or reference, letters and digits',
    ]);
    expect(
      R.paymentOf({ ...base, mode: 'cheque', reference: '00123' }, '2026-11-27', '2026-11-01')
        .problems,
    ).toEqual(['the cheque’s six-digit number']);
    expect(
      R.paymentOf({ ...base, mode: 'cash', reference: null }, '2026-11-27', '2026-11-01').problems,
    ).toEqual([]);
  });
  it('refuses a day in the future or before the order, nothing paid, and TDS without a section', () => {
    expect(
      R.paymentOf(
        { ...base, paidOn: '2026-11-28', amountPaise: '0', tdsPaise: '100' },
        '2026-11-27',
        '2026-11-01',
      ).problems,
    ).toEqual([
      'the day it was paid: not in the future, nor before the order',
      'an amount above nothing, in whole paise',
      'a section for the TDS deducted',
    ]);
  });
  it('never settles beyond the larger of invoiced and ordered', () => {
    const owed = { settledPaise: 600n, invoicedPaise: 1_000n, orderedPaise: 800n };
    expect(R.beyondOwed({ ...owed, paymentPaise: 400n })).toBe(false);
    expect(R.beyondOwed({ ...owed, paymentPaise: 401n })).toBe(true);
    // An advance before any invoice: up to the order's total.
    expect(
      R.beyondOwed({ settledPaise: 0n, invoicedPaise: 0n, orderedPaise: 800n, paymentPaise: 800n }),
    ).toBe(false);
  });
  it('owes what the confirmed invoices come to once there is one, else what was ordered', () => {
    expect(R.amountOwed([], 800n)).toBe(800n);
    // A short receipt billed short: the invoice, not the order.
    expect(R.amountOwed([{ kind: 'invoice', totalPaise: 700n }], 800n)).toBe(700n);
    expect(
      R.amountOwed(
        [
          { kind: 'invoice', totalPaise: 700n },
          { kind: 'credit_note', totalPaise: 100n },
        ],
        800n,
      ),
    ).toBe(600n);
    // A credit note alone is no invoice: still what was ordered.
    expect(R.amountOwed([{ kind: 'credit_note', totalPaise: 100n }], 800n)).toBe(800n);
  });
  it('suggests TDS only on what passes the year’s threshold, at the higher rate without a PAN', () => {
    const at = { thresholdPaise: 5_000_000_000n, rateBps: 10, noPanRateBps: 500, hasPan: true };
    expect(
      R.tdsSuggestion({ ...at, yearBeforePaise: 4_900_000_000n, grossPaise: 50_000_000n }),
    ).toBe(0n);
    // ₹1,00,000 past the threshold at 0.1%: ₹100.
    expect(
      R.tdsSuggestion({ ...at, yearBeforePaise: 4_990_000_000n, grossPaise: 20_000_000n }),
    ).toBe(10_000n);
    expect(
      R.tdsSuggestion({
        ...at,
        hasPan: false,
        yearBeforePaise: 5_000_000_000n,
        grossPaise: 1_000_000n,
      }),
    ).toBe(50_000n);
  });
  it('never suggests more on a payment split in two than on one (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000_000n }),
        fc.bigInt({ min: 0n, max: 1_000_000_000n }),
        fc.bigInt({ min: 0n, max: 1_000_000_000n }),
        (before, a, b) => {
          const at = {
            thresholdPaise: 5_000_000_000n,
            rateBps: 10,
            noPanRateBps: 500,
            hasPan: true,
          };
          const whole = R.tdsSuggestion({ ...at, yearBeforePaise: before, grossPaise: a + b });
          const split =
            R.tdsSuggestion({ ...at, yearBeforePaise: before, grossPaise: a }) +
            R.tdsSuggestion({ ...at, yearBeforePaise: before + a, grossPaise: b });
          // Half-up rounding of two parts may differ from the whole by at most a paisa.
          expect(split - whole <= 1n && whole - split <= 1n).toBe(true);
        },
      ),
    );
  });
  it('warns of cash past the day’s limit to one supplier', () => {
    const w = { mode: 'cash' as const, limitPaise: 1_000_000n };
    expect(R.cashOverLimit({ ...w, sameDayCashPaise: 600_000n, amountPaise: 400_000n })).toBe(
      false,
    );
    expect(R.cashOverLimit({ ...w, sameDayCashPaise: 600_000n, amountPaise: 400_001n })).toBe(true);
    expect(
      R.cashOverLimit({ ...w, mode: 'neft', sameDayCashPaise: 0n, amountPaise: 9_000_000n }),
    ).toBe(false);
  });
  it('reads the financial year of a day', () => {
    expect(R.financialYearDays('2027-02-10')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(R.financialYearDays('2026-04-01')).toEqual({ from: '2026-04-01', to: '2027-03-31' });
  });
  it('adds invoices and takes away credit notes', () => {
    expect(
      R.invoicedTotal([
        { kind: 'invoice', totalPaise: 1_000n },
        { kind: 'credit_note', totalPaise: 300n },
      ]),
    ).toBe(700n);
  });
});
