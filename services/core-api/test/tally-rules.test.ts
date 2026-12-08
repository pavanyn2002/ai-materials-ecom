// The Tally bridge's pure rules (docs/design/seller-api.md §6, §8): the export of every voucher
// kind against the committed fixture of what Tally's import accepts, escaping of hostile names
// (T2), the XML reader refusing DTDs and entities (XXE), and the stock summary read from Tally's
// XML and CSV exports.
import { describe, expect, it } from 'vitest';
import {
  counterBillVoucher,
  csvRows,
  DEFAULT_LEDGERS,
  escapeXml,
  ledgersOf,
  mergeStatements,
  monthsBetween,
  parseXml,
  previewRows,
  quantityOf,
  ratePaiseOf,
  readStockSummaryCsv,
  readStockSummaryXml,
  rupees,
  splitGst,
  statementMonths,
  tallyDate,
  tallyEnvelope,
  textOf,
  vouchersOf,
  XmlRefused,
  type ExportDocuments,
  type TallyBill,
} from '../src/modules/sellerapi';
import { checkTallyImport, fixtureText, tallyFormat } from './tally-fixture';

const L = ledgersOf(null);
const at = (iso: string) => new Date(iso);

/** A period's documents of every kind: an intra- and an interstate invoice, bills, a return. */
const DOCS: ExportDocuments = {
  from: at('2026-09-30T18:30:00.000Z'),
  to: at('2026-10-31T18:30:00.000Z'),
  invoices: [
    {
      id: 'mto_01M4T000000000000000000001',
      checkoutId: 'chk_01M4T000000000000000000001',
      invoiceNumber: 'KT/2627/000001',
      dispatchedAt: at('2026-10-15T06:30:00.000Z'),
      interstate: false,
      taxablePaise: 1_000_001n,
      amountPaise: 1_180_001n,
      // Two lines' GST: an odd paisa on each goes to CGST.
      lineGstPaise: [90_001n, 89_999n],
    },
    {
      id: 'mto_01M4T000000000000000000002',
      checkoutId: null,
      invoiceNumber: 'KT/2627/000002',
      dispatchedAt: at('2026-10-20T06:30:00.000Z'),
      interstate: true,
      taxablePaise: 40_000n,
      amountPaise: 47_200n,
      lineGstPaise: [7_200n],
    },
  ],
  bills: [
    {
      id: 'pbl_01M4T000000000000000000001',
      number: 'POS/2627/000001',
      billedAt: at('2026-10-16T04:00:00.000Z'),
      taxablePaise: 100_000n,
      cgstPaise: 9_000n,
      sgstPaise: 9_000n,
      totalPaise: 118_000n,
      tenders: [
        { method: 'cash', amountPaise: 18_000n },
        { method: 'upi', amountPaise: 50_000n },
        { method: 'cash', amountPaise: 20_000n },
        { method: 'credit', amountPaise: 30_000n },
      ],
    },
  ],
  creditNotes: [
    {
      id: 'pbr_01M4T000000000000000000001',
      number: 'POSR/2627/000001',
      billNumber: 'POS/2627/000001',
      createdAt: at('2026-10-17T04:00:00.000Z'),
      taxablePaise: 10_000n,
      cgstPaise: 900n,
      sgstPaise: 900n,
      totalPaise: 11_800n,
      refundMethod: 'cash',
    },
  ],
  statement: {
    releases: [
      {
        holdId: 'hold_01M4T00000000000000000001',
        purpose: 'order',
        purposeRef: 'mto_01M4T000000000000000000001',
        part: null,
        releasedAt: at('2026-10-23T06:30:00.000Z'),
        commissionPaise: 50_000n,
        commissionGstPaise: 9_000n,
        tdsPaise: 10_000n,
        tcsPaise: 5_000n,
      },
      {
        // Released before the period: not this export's.
        holdId: 'hold_01M4T00000000000000000002',
        purpose: 'order',
        purposeRef: 'mto_01M4T000000000000000000009',
        part: null,
        releasedAt: at('2026-09-20T06:30:00.000Z'),
        commissionPaise: 1n,
        commissionGstPaise: 0n,
        tdsPaise: 0n,
        tcsPaise: 0n,
      },
    ],
    payouts: [
      {
        id: 'pay_01M4T000000000000000000001',
        amountPaise: 1_106_001n,
        status: 'settled',
        settledAt: at('2026-10-24T06:30:00.000Z'),
      },
      {
        id: 'pay_01M4T000000000000000000002',
        amountPaise: 5_000n,
        status: 'instructed',
        settledAt: null,
      },
    ],
  },
};

describe('the Tally export against the fixture of what Tally accepts (T1)', () => {
  const format = tallyFormat();

  it('the fixture’s own sample passes its check, so the check is the format', () => {
    expect(checkTallyImport(fixtureText('tally-accepted-sample.xml'), format).problems).toEqual([]);
  });

  it('the default ledgers are the fixture’s, GST ledgers among them', () => {
    expect(Object.values(DEFAULT_LEDGERS).sort()).toEqual([...format.ledgers].sort());
    for (const name of format.gstLedgers) expect(format.ledgers).toContain(name);
  });

  it('exports every voucher kind, balanced, dated YYYYMMDD in IST, on Tally’s ledgers', () => {
    const built = vouchersOf(DOCS, L);
    expect(built.counts).toEqual({
      sales: 2,
      counter: 1,
      creditNotes: 1,
      deductions: 1,
      payouts: 1,
    });
    expect(built.warnings).toEqual([]);
    const xml = tallyEnvelope(built.vouchers, 'Kaveri Tiles Test Company');
    const read = checkTallyImport(xml, format);
    expect(read.problems).toEqual([]);
    expect(read.company).toBe('Kaveri Tiles Test Company');
    const byNumber = new Map(read.vouchers.map((v) => [v.number, v]));

    // The intra-state invoice: CGST and SGST per line, the odd paisa to CGST.
    expect(byNumber.get('KT/2627/000001')).toMatchObject({
      type: 'Sales',
      date: '20261015',
      entries: [
        { ledger: 'Marketplace Settlement', paise: 1_180_001n },
        { ledger: 'Sales - Marketplace', paise: -1_000_001n },
        { ledger: 'Output CGST', paise: -90_001n },
        { ledger: 'Output SGST', paise: -89_999n },
      ],
    });
    expect(byNumber.get('KT/2627/000002')!.entries).toContainEqual({
      ledger: 'Output IGST',
      paise: -7_200n,
    });
    // The counter bill: its tenders by ledger.
    expect(byNumber.get('POS/2627/000001')).toMatchObject({
      type: 'Sales',
      date: '20261016',
      entries: [
        { ledger: 'Cash', paise: 38_000n },
        { ledger: 'UPI Collections', paise: 50_000n },
        { ledger: 'Counter Credit Customers', paise: 30_000n },
        { ledger: 'Sales - Counter', paise: -100_000n },
        { ledger: 'Output CGST', paise: -9_000n },
        { ledger: 'Output SGST', paise: -9_000n },
      ],
    });
    expect(byNumber.get('POSR/2627/000001')).toMatchObject({
      type: 'Credit Note',
      entries: expect.arrayContaining([{ ledger: 'Cash', paise: -11_800n }]),
    });
    // Deductions and the settled payout; the earlier release and the payout in transit are left out.
    expect(byNumber.get('mto_01M4T000000000000000000001')).toMatchObject({
      type: 'Journal',
      date: '20261023',
      entries: [
        { ledger: 'Marketplace Commission', paise: 50_000n },
        { ledger: 'Input GST on Marketplace Fees', paise: 9_000n },
        { ledger: 'TDS Receivable (e-commerce)', paise: 10_000n },
        { ledger: 'TCS Receivable (GST)', paise: 5_000n },
        { ledger: 'Marketplace Settlement', paise: -74_000n },
      ],
    });
    expect(byNumber.get('pay_01M4T000000000000000000001')).toMatchObject({ type: 'Receipt' });
    expect(read.vouchers).toHaveLength(6);
    // In date order.
    expect(read.vouchers.map((v) => v.date)).toEqual([...read.vouchers.map((v) => v.date)].sort());
  });

  it('the fixture’s check catches an unbalanced voucher, a bad date and an unknown ledger', () => {
    const xml = tallyEnvelope(vouchersOf(DOCS, L).vouchers, null);
    const broken = xml
      .replace('<AMOUNT>10000.01</AMOUNT>', '<AMOUNT>10000.02</AMOUNT>')
      .replace('<DATE>20261015</DATE>', '<DATE>2026-10-15</DATE>')
      .replace('<LEDGERNAME>Bank</LEDGERNAME>', '<LEDGERNAME>Bank of Nowhere</LEDGERNAME>');
    const problems = checkTallyImport(broken, tallyFormat()).problems;
    expect(problems.some((p) => p.includes('does not balance'))).toBe(true);
    expect(problems.some((p) => p.includes('date 2026-10-15'))).toBe(true);
    expect(problems.some((p) => p.includes('unknown ledger Bank of Nowhere'))).toBe(true);
  });

  it('uses the seller’s own ledger names and refuses to build an unbalanced file', () => {
    const named = ledgersOf({ ...DEFAULT_LEDGERS, cash: 'Cash in Hand', bank: '', extra: 'x' });
    expect(named.cash).toBe('Cash in Hand');
    expect(named.bank).toBe('Bank');
    const voucher = counterBillVoucher(DOCS.bills[0]!, named)!;
    expect(voucher.entries[0]).toEqual({ ledger: 'Cash in Hand', amountPaise: 38_000n });
    expect(() =>
      tallyEnvelope(
        [{ ...voucher, entries: [...voucher.entries, { ledger: 'Cash', amountPaise: 1n }] }],
        null,
      ),
    ).toThrow(/does not balance/);
  });

  it('leaves out a counter bill whose payments do not add up, with a warning', () => {
    const bill: TallyBill = { ...DOCS.bills[0]!, tenders: [{ method: 'cash', amountPaise: 1n }] };
    const built = vouchersOf({ ...DOCS, bills: [bill] }, L);
    expect(built.counts.counter).toBe(0);
    expect(built.warnings).toEqual([
      'Counter bill POS/2627/000001 was left out: its payments do not add up.',
    ]);
  });

  it('escapes hostile text, so data never becomes markup (T2)', () => {
    const hostile = ledgersOf({
      ...DEFAULT_LEDGERS,
      marketplace: 'M&S </LEDGERNAME><LEDGERNAME>Evil',
    });
    const xml = tallyEnvelope(
      vouchersOf({ ...DOCS, bills: [], creditNotes: [], statement: null }, hostile).vouchers,
      'A "quoted" <company>',
    );
    expect(xml).toContain('M&amp;S &lt;/LEDGERNAME&gt;&lt;LEDGERNAME&gt;Evil');
    expect(xml).toContain('A &quot;quoted&quot; &lt;company&gt;');
    const read = checkTallyImport(xml, tallyFormat(), [
      ...tallyFormat().ledgers,
      'M&S </LEDGERNAME><LEDGERNAME>Evil',
    ]);
    expect(read.problems).toEqual([]);
    expect(read.vouchers[0]!.entries[0]!.ledger).toBe('M&S </LEDGERNAME><LEDGERNAME>Evil');
    expect(escapeXml('a\u0000b\u0007c\td')).toBe('abc\td');
  });

  it('formats amounts and dates as Tally reads them', () => {
    expect(rupees(0n)).toBe('0.00');
    expect(rupees(5n)).toBe('0.05');
    expect(rupees(-1_180_001n)).toBe('-11800.01');
    // 23:59 IST on 31 March is still 31 March.
    expect(tallyDate(at('2027-03-31T18:29:00.000Z'))).toBe('20270331');
    expect(tallyDate(at('2027-03-31T18:30:00.000Z'))).toBe('20270401');
    expect(splitGst([3n, 5n], 8n)).toEqual({ cgst: 5n, sgst: 3n });
    expect(monthsBetween('2026-11-20', '2027-01-05')).toEqual(['2026-11', '2026-12', '2027-01']);
  });

  it('exports a hold’s part release and the release of its rest, from two months, each once', () => {
    const rest = DOCS.statement!.releases[0]!;
    const part = { ...rest, part: 1, releasedAt: at('2026-10-05T06:30:00.000Z'), tdsPaise: 1n };
    const merged = mergeStatements([
      { releases: [part], payouts: [] },
      { releases: [rest, part], payouts: [] },
    ]);
    expect(merged.releases).toHaveLength(2);
    const built = vouchersOf({ ...DOCS, statement: merged }, L);
    expect(built.counts.deductions).toBe(2);
    const read = checkTallyImport(tallyEnvelope(built.vouchers, null), tallyFormat());
    expect(read.problems).toEqual([]);
    const journals = read.vouchers.filter((v) => v.type === 'Journal').map((v) => v.remoteId);
    expect(journals).toEqual([`${rest.holdId}:part-1`, rest.holdId]);
  });

  it('reads the month before the period for a payout made then and settled in it', () => {
    expect(statementMonths('2026-10-01', '2026-10-31', false)).toEqual(['2026-10']);
    expect(statementMonths('2026-10-01', '2026-10-31', true)).toEqual(['2026-09', '2026-10']);
    expect(statementMonths('2027-01-01', '2027-02-10', true)).toEqual([
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    // Made on 30 September, settled on 1 October: October's Receipt.
    const madeBefore = {
      id: 'pay_01M4T000000000000000000003',
      amountPaise: 700n,
      status: 'settled',
      settledAt: at('2026-10-01T04:00:00.000Z'),
    };
    const statement = mergeStatements([
      { releases: [], payouts: [madeBefore] },
      { releases: [], payouts: [] },
    ]);
    expect(vouchersOf({ ...DOCS, statement }, L).counts.payouts).toBe(1);
  });
});

describe('the XML reader (T2)', () => {
  it('reads elements, attributes, entities, CDATA and comments', () => {
    const root = parseXml(
      '﻿<?xml version="1.0"?><!-- c --><A x="1 &amp; 2"><B>a &lt; b &#65;&#x42;</B><C><![CDATA[<raw>]]></C><D/></A>',
    );
    expect(root.name).toBe('A');
    expect(root.attributes).toEqual({ x: '1 & 2' });
    expect(textOf(root.children[0] as never)).toBe('a < b AB');
    expect(textOf(root.children[1] as never)).toBe('<raw>');
  });

  it('refuses DTDs and entity declarations (XXE), unknown entities and broken files', () => {
    const cases: [string, XmlRefused['reason']][] = [
      ['<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>', 'dtd'],
      ['<x><!ENTITY e "boom"></x>', 'dtd'],
      ['<x>&e;</x>', 'entity'],
      ['<x>&constructor;</x>', 'entity'],
      ['<x><y></x>', 'malformed'],
      ['<x></x><y></y>', 'malformed'],
      ['<x a=1></x>', 'malformed'],
      ['', 'malformed'],
    ];
    for (const [text, reason] of cases) {
      expect(() => parseXml(text), text).toThrow(XmlRefused);
      try {
        parseXml(text);
      } catch (error) {
        expect((error as XmlRefused).reason, text).toBe(reason);
      }
    }
  });

  it('stops at its size, depth and element limits', () => {
    const refusal = (read: () => unknown) => {
      try {
        read();
      } catch (error) {
        return (error as XmlRefused).reason;
      }
      return null;
    };
    const deep = `${'<a>'.repeat(40)}${'</a>'.repeat(40)}`;
    expect(refusal(() => parseXml(deep))).toBe('too_deep');
    const wide = `<r>${'<i/>'.repeat(50)}</r>`;
    expect(refusal(() => parseXml(wide, { maxChars: 10_000, maxDepth: 32, maxElements: 10 }))).toBe(
      'too_many',
    );
    expect(refusal(() => parseXml('<r/>', { maxChars: 3, maxDepth: 32, maxElements: 10 }))).toBe(
      'too_large',
    );
  });
});

describe('Tally’s stock summary (§6.4)', () => {
  const offers = [
    {
      id: 'cpi_01M4T000000000000000000001',
      sku: 'TILE-600-GRY',
      stockTracked: true,
      onHand: 50,
      pricePaise: 100_000n,
    },
    {
      id: 'cpi_01M4T000000000000000000002',
      sku: 'ADH-20',
      stockTracked: false,
      onHand: 0,
      pricePaise: 40_000n,
    },
  ];

  it('reads the committed XML export', () => {
    const rows = readStockSummaryXml(fixtureText('stock-summary.xml'));
    expect(rows).toEqual([
      { line: 1, name: 'TILE-600-GRY', quantity: '42 Box', rate: '1,050.00/Box' },
      { line: 2, name: 'Adh-20', quantity: '1,200.000 Bag', rate: '400.00/Bag' },
      { line: 3, name: 'Grout & Spacers (loose)', quantity: '2.5 Kg', rate: '90.00/Kg' },
    ]);
  });

  it('reads the committed CSV export, header under Closing Balance, until Grand Total', () => {
    const rows = readStockSummaryCsv(fixtureText('stock-summary.csv'));
    expect(rows.map((r) => [r.name, r.quantity, r.rate])).toEqual([
      ['TILE-600-GRY', '42 Box', '1,050.00/Box'],
      ['ADH-20', '1,200 Bag', '400.00/Bag'],
      ['Grout, Spacers', '-5 Kg', '90.00/Kg'],
    ]);
    expect(csvRows('a,"b ""c""",d\r\ne,"f\ng",h')).toEqual([
      ['a', 'b "c"', 'd'],
      ['e', 'f\ng', 'h'],
    ]);
  });

  it('refuses files with no stock items', () => {
    expect(() => readStockSummaryXml('<ENVELOPE/>')).toThrow(/No stock items/);
    expect(() => readStockSummaryXml('<!DOCTYPE x><x/>')).toThrow(/refused \(dtd\)/);
    expect(() => readStockSummaryCsv('Name,Qty\nx,1')).toThrow(/Particulars/);
  });

  it('reads quantities and rates as Tally writes them', () => {
    expect(quantityOf('42 Box')).toBe(42);
    expect(quantityOf('1,200.000 Bag')).toBe(1200);
    expect(quantityOf('')).toBe(0);
    expect(quantityOf('10 Nos = 2 Box')).toBe(10);
    for (const bad of ['-5 Kg', '2.5 Kg', 'many', '1,000,001 Nos'])
      expect(quantityOf(bad), bad).toBeNull();
    expect(ratePaiseOf('1,050.00/Box')).toBe(105_000n);
    expect(ratePaiseOf('450.125')).toBe(45_013n);
    expect(ratePaiseOf('')).toBeNull();
    expect(ratePaiseOf('0.00/Nos')).toBeNull();
    expect(ratePaiseOf('abc')).toBe('invalid');
  });

  it('previews each row against the location’s offers by SKU', () => {
    const rows = readStockSummaryXml(fixtureText('stock-summary.xml'));
    const preview = previewRows(rows, offers, true);
    expect(preview.map((r) => [r.outcome, r.offerId, r.newOnHand, r.newPricePaise])).toEqual([
      ['update', 'cpi_01M4T000000000000000000001', 42, '105000'],
      // Untracked until now: tracking it with the file's count is a change; its price is the same.
      ['update', 'cpi_01M4T000000000000000000002', 1200, null],
      ['unmatched', null, null, null],
    ]);
    const stockOnly = previewRows(rows, offers, false);
    expect(stockOnly[0]).toMatchObject({ outcome: 'update', newPricePaise: null });
    const same = previewRows(
      [{ line: 1, name: 'TILE-600-GRY', quantity: '50 Box', rate: '' }],
      offers,
      true,
    );
    expect(same[0]!.outcome).toBe('unchanged');
    const twice = previewRows(
      [
        { line: 1, name: 'ADH-20', quantity: '1', rate: '' },
        { line: 2, name: 'adh-20', quantity: '2', rate: '' },
        { line: 3, name: 'TILE-600-GRY', quantity: '2.5', rate: '' },
        { line: 4, name: ' tile-600-gry ', quantity: '1', rate: 'x' },
      ],
      offers,
      true,
    );
    expect(twice.map((r) => r.outcome)).toEqual(['update', 'duplicate', 'invalid', 'duplicate']);
  });
});
