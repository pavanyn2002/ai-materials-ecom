// A seller's money as files for its accountant: CSV cells defused against formulas, rupees exact,
// IST dates and months, the payouts statement, and each section of the GST month with a credit
// note's amounts negative; the two download routes answer owners only. Session and core-api faked.
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as gstRoute } from '../src/app/(hub)/gst/report.csv/route';
import { GET as statementRoute } from '../src/app/(hub)/payouts/statement.csv/route';
import {
  istDate,
  istDateTime,
  monthOf,
  nextMonth,
  previousMonth,
  rupeesPlain,
  text,
  thisMonth,
  toCsv,
} from '../src/lib/csv';
import {
  GST_SECTIONS,
  gstCsv,
  statementCsv,
  type GstReportView,
  type StatementView,
} from '../src/lib/statement';

const fake = vi.hoisted(() => ({ apiSeller: vi.fn(), get: vi.fn() }));
vi.mock('../src/lib/session', () => ({
  apiSeller: fake.apiSeller,
  coreApi: () => ({ GET: fake.get }),
}));

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const owner = { token: 't', org: { id: ORG, name: 'Kaveri' }, isOwner: true };

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.apiSeller.mockResolvedValue({ seller: owner });
});

const inr = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });
const rows = (csv: string) => csv.trimEnd().split('\r\n');

function statement(): StatementView {
  return {
    month: '2026-10',
    releases: [
      {
        holdId: 'hold-1',
        purpose: 'materials_order',
        purposeRef: 'order-1',
        releasedAt: '2026-10-09T20:00:00.000Z',
        part: null,
        gross: inr('118000'),
        commission: inr('8000'),
        commissionGst: inr('1440'),
        tds: inr('1000'),
        tcs: inr('1000'),
        net: inr('106560'),
        supplyTaxable: inr('100000'),
        tcsCgst: inr('500'),
        tcsSgst: inr('500'),
        tcsIgst: inr('0'),
        tdsExemptReason: null,
        platformFee: inr('5000'),
        platformFeeGst: inr('900'),
        platformFeeDescription: 'Delivery',
      },
    ],
    payouts: [
      {
        id: 'payout-1',
        holdId: 'hold-1',
        amount: inr('106560'),
        status: 'settled',
        transferRef: '=HYPERLINK("x")',
        utr: null,
        createdAt: '2026-10-09T20:00:00.000Z',
        settledAt: '2026-10-10T04:30:00.000Z',
      },
    ],
    totals: {
      gross: inr('118000'),
      commission: inr('8000'),
      commissionGst: inr('1440'),
      tds: inr('1000'),
      tcs: inr('1000'),
      net: inr('106560'),
      platformFee: inr('5000'),
      paidOut: inr('106560'),
      inTransit: inr('0'),
      failed: inr('0'),
      setOff: inr('0'),
    },
    setOffs: [],
  };
}

const line = (taxable: string, cgst: string, total: string) => ({
  lineNo: 1,
  description: 'Cement, 50 kg, "OPC 53"',
  hsnCode: '2523',
  quantity: '10.000',
  unit: 'bag',
  gstRateBps: 2800,
  taxable: inr(taxable),
  cgst: inr(cgst),
  sgst: inr(cgst),
  igst: inr('0'),
  total: inr(total),
});

function report(): GstReportView {
  return {
    month: '2026-10',
    gstins: ['29ABCDE1234F1Z5'],
    documents: [
      {
        id: 'doc-1',
        number: 'SP/29/0001',
        kind: 'supply',
        issuedAt: '2026-10-01T19:00:00.000Z',
        issuerGstin: '29ABCDE1234F1Z5',
        recipientGstin: null,
        placeOfSupply: '29',
        creditsNumber: null,
        taxable: inr('100000'),
        cgst: inr('14000'),
        sgst: inr('14000'),
        igst: inr('0'),
        total: inr('128000'),
        lines: [line('100000', '14000', '128000')],
      },
      {
        id: 'doc-2',
        number: 'CN/29/0001',
        kind: 'credit_note',
        issuedAt: '2026-10-05T06:00:00.000Z',
        issuerGstin: '29ABCDE1234F1Z5',
        recipientGstin: '27PQRSX9876K1Z2',
        placeOfSupply: '27',
        creditsNumber: 'SP/29/0001',
        taxable: inr('10000'),
        cgst: inr('1400'),
        sgst: inr('1400'),
        igst: inr('0'),
        total: inr('12800'),
        lines: [line('10000', '1400', '12800')],
      },
    ],
    hsnSummary: [
      {
        hsnCode: '2523',
        unit: 'bag',
        gstRateBps: 2800,
        quantity: '9.000',
        taxable: inr('90000'),
        cgst: inr('12600'),
        sgst: inr('12600'),
        igst: inr('0'),
      },
    ],
    tcs: [
      {
        holdId: 'hold-1',
        gstin: '29ABCDE1234F1Z5',
        releasedAt: '2026-10-09T20:00:00.000Z',
        taxable: inr('90000'),
        tcsCgst: inr('450'),
        tcsSgst: inr('450'),
        tcsIgst: inr('0'),
      },
    ],
    commissionInvoices: [],
    totals: {
      taxable: inr('90000'),
      tax: inr('25200'),
      tcs: inr('900'),
      commissionGst: inr('1440'),
    },
  };
}

describe('CSV cells', () => {
  it('defuse formulas, quote what needs quoting and leave plain text alone', () => {
    expect(text('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(text('-2+3')).toBe("'-2+3");
    expect(text('@cmd')).toBe("'@cmd");
    expect(text('Cement, 50 kg')).toBe('"Cement, 50 kg"');
    expect(text('say "hi"')).toBe('"say ""hi"""');
    expect(text('=a,b')).toBe(`"'=a,b"`);
    expect(text('Plain')).toBe('Plain');
  });

  it('write paise as signed rupees with two decimals, exactly', () => {
    expect(rupeesPlain('118050')).toBe('1180.50');
    expect(rupeesPlain(-118050n)).toBe('-1180.50');
    expect(rupeesPlain('5')).toBe('0.05');
    expect(rupeesPlain('0')).toBe('0.00');
    expect(rupeesPlain('99999999999999999')).toBe('999999999999999.99');
  });

  it('give instants in IST and join rows with CRLF', () => {
    expect(istDateTime('2026-10-09T20:00:00.000Z')).toBe('2026-10-10 01:30');
    expect(istDate('2026-10-31T19:00:00.000Z')).toBe('2026-11-01');
    expect(toCsv([['a', 'b'], [], ['c']])).toBe('a,b\r\n\r\nc\r\n');
  });

  it('read a month strictly and step across years', () => {
    expect(monthOf('2026-10')).toBe('2026-10');
    expect(monthOf('2026-13')).toBeNull();
    expect(monthOf('2026-1')).toBeNull();
    expect(monthOf(null)).toBeNull();
    expect(previousMonth('2026-01')).toBe('2025-12');
    expect(previousMonth('2026-10')).toBe('2026-09');
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2026-09')).toBe('2026-10');
    expect(thisMonth(new Date('2026-10-31T19:00:00.000Z'))).toBe('2026-11');
  });
});

describe('the payouts statement', () => {
  it('lists each release with its deductions, then the payouts, then the totals', () => {
    const out = rows(statementCsv(statement(), (ref) => `Order ${ref}`));
    expect(out[0]).toContain('Released (IST),Order,Goods with GST,Taxable,Commission');
    expect(out[1]).toBe(
      '2026-10-10 01:30,Order order-1,1180.00,1000.00,80.00,14.40,5.00,5.00,0.00,10.00,1065.60,59.00',
    );
    expect(out[2]).toBe('');
    expect(out[4]).toBe(
      `payout-1,2026-10-10 01:30,1065.60,settled,"'=HYPERLINK(""x"")",,2026-10-10 10:00`,
    );
    expect(out.at(-2)).toBe(
      'Totals,Goods with GST,Commission,GST on commission,TDS,TCS,Net,Paid out,In transit,Set off',
    );
    expect(out.at(-1)).toBe('2026-10,1180.00,80.00,14.40,10.00,10.00,1065.60,1065.60,0.00,0.00');
    // No set-off this month: no section for it.
    expect(out.some((r) => r.startsWith('Set off (IST)'))).toBe(false);
  });

  it('gives each payout’s UTR, and the month’s set-offs with their total (FG-12 M2, M3)', () => {
    const s = statement();
    const view: StatementView = {
      ...s,
      payouts: s.payouts.map((p) => ({ ...p, transferRef: 'pout_1', utr: 'HDFC0000123456' })),
      setOffs: [
        {
          setOffId: 'sof_1',
          holdId: 'hold-0',
          recoveredFromHoldId: 'hold-1',
          reason: 'Return refunded after payout',
          amount: inr('20000'),
          recoveredAt: '2026-10-09T20:00:00.000Z',
        },
        {
          setOffId: 'sof_2',
          holdId: 'hold-9',
          recoveredFromHoldId: 'hold-1',
          reason: '=cmd',
          amount: inr('5050'),
          recoveredAt: '2026-10-10T20:00:00.000Z',
        },
      ],
      totals: { ...s.totals, setOff: inr('25050') },
    };
    const out = rows(statementCsv(view, (ref) => `Order ${ref}`));
    expect(out[3]).toBe('Payout,Created (IST),Amount,Status,Bank reference,UTR,Settled (IST)');
    expect(out[4]).toBe(
      'payout-1,2026-10-10 01:30,1065.60,settled,pout_1,HDFC0000123456,2026-10-10 10:00',
    );
    expect(out[5]).toBe('');
    expect(out[6]).toBe('Set off (IST),Refunded order,Taken from order,Amount,Why');
    expect(out[7]).toBe(
      '2026-10-10 01:30,Order hold-0,Order hold-1,200.00,Return refunded after payout',
    );
    // Text cells are defused against formulas, as everywhere in the file.
    expect(out[8]).toBe(`2026-10-11 01:30,Order hold-9,Order hold-1,50.50,'=cmd`);
    expect(out[9]).toBe('');
    expect(out.at(-1)).toBe('2026-10,1180.00,80.00,14.40,10.00,10.00,1065.60,1065.60,0.00,250.50');
  });
});

describe('the GST month', () => {
  it('has three sections', () => {
    expect(GST_SECTIONS).toEqual(['supplies', 'hsn', 'tcs']);
  });

  it('writes supplies a line per row, B2C or B2B by the buyer, a credit note negative', () => {
    const out = rows(gstCsv(report(), 'supplies'));
    expect(out).toHaveLength(3);
    expect(out[1]).toBe(
      'Tax invoice,SP/29/0001,2026-10-02,,B2C,,29,1,"Cement, 50 kg, ""OPC 53""",2523,10.000,bag,28.00,1000.00,140.00,140.00,0.00,1280.00',
    );
    expect(out[2]).toBe(
      'Credit note,CN/29/0001,2026-10-05,SP/29/0001,B2B,27PQRSX9876K1Z2,27,1,"Cement, 50 kg, ""OPC 53""",2523,10.000,bag,28.00,-100.00,-14.00,-14.00,0.00,-128.00',
    );
  });

  it('writes the HSN summary and the TCS collected', () => {
    expect(rows(gstCsv(report(), 'hsn'))).toEqual([
      'HSN,Unit,GST rate %,Quantity,Taxable,CGST,SGST,IGST',
      '2523,bag,28.00,9.000,900.00,126.00,126.00,0.00',
    ]);
    expect(rows(gstCsv(report(), 'tcs'))).toEqual([
      'Released (IST),Your GSTIN,Taxable,TCS CGST,TCS SGST,TCS IGST',
      '2026-10-10 01:30,29ABCDE1234F1Z5,900.00,4.50,4.50,0.00',
    ]);
  });

  it('writes only the header when the month is empty', () => {
    const empty = { ...report(), documents: [], hsnSummary: [], tcs: [] };
    for (const section of GST_SECTIONS) expect(rows(gstCsv(empty, section))).toHaveLength(1);
  });
});

describe('the download routes', () => {
  const get = (path: string) => new NextRequest(`https://seller.example${path}`);

  it('pass the session check through and refuse a member', async () => {
    fake.apiSeller.mockResolvedValue({
      response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }),
    });
    expect((await statementRoute(get('/payouts/statement.csv?month=2026-10'))).status).toBe(401);
    fake.apiSeller.mockResolvedValue({ seller: { ...owner, isOwner: false } });
    expect((await statementRoute(get('/payouts/statement.csv?month=2026-10'))).status).toBe(403);
    expect((await gstRoute(get('/gst/report.csv?month=2026-10&section=hsn'))).status).toBe(403);
    expect(fake.get).not.toHaveBeenCalled();
  });

  it('refuse a month or section that is not one', async () => {
    expect((await statementRoute(get('/payouts/statement.csv?month=2026-13'))).status).toBe(400);
    expect((await gstRoute(get('/gst/report.csv?month=2026-10&section=gstr3b'))).status).toBe(400);
    expect((await gstRoute(get('/gst/report.csv?section=hsn'))).status).toBe(400);
    expect(fake.get).not.toHaveBeenCalled();
  });

  it("download the owner's month as a CSV attachment, never cached", async () => {
    fake.get.mockResolvedValue({ data: statement() });
    const res = await statementRoute(get('/payouts/statement.csv?month=2026-10'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="payouts-2026-10.csv"',
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain('payout-1,');
    expect(fake.get).toHaveBeenCalledWith('/v1/orgs/{orgId}/network/statement', {
      params: { path: { orgId: ORG }, query: { month: '2026-10' } },
    });

    fake.get.mockResolvedValue({ data: report() });
    const gst = await gstRoute(get('/gst/report.csv?month=2026-10&section=tcs'));
    expect(gst.headers.get('content-disposition')).toBe(
      'attachment; filename="gst-tcs-2026-10.csv"',
    );
    expect(await gst.text()).toContain('29ABCDE1234F1Z5,900.00');
  });

  it('answer 503 when core-api has no answer', async () => {
    fake.get.mockResolvedValue({ error: { error: { code: 'UNAVAILABLE' } } });
    expect((await statementRoute(get('/payouts/statement.csv?month=2026-10'))).status).toBe(503);
    expect((await gstRoute(get('/gst/report.csv?month=2026-10&section=hsn'))).status).toBe(503);
  });
});
