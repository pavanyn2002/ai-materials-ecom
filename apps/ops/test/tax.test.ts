// The tax return inputs as CSV: plain rupee amounts, totals, and spreadsheet formulas defused; and
// the TDS section, return and certificate named from the register's values for the quarter (TC-02).
import { describe, expect, it } from 'vitest';
import { quarterStart } from '../src/lib/finance';
import {
  decimalRupees,
  GSTR1_TABLES,
  gstr1Csv,
  gstr1FileName,
  gstr8Csv,
  gstr8FileName,
  gstr8Totals,
  isGstin,
  isGstr1Table,
  isStateCode,
  ratePercent,
  sumPaise,
  tdsCsv,
  tdsDescription,
  tdsFileName,
  tdsLabelsOf,
  tdsTitle,
  tdsTotals,
  type Gstr1,
  type Gstr8,
  type Tds194o,
} from '../src/lib/tax';

const inr = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });

const gstr8: Gstr8 = {
  month: '2026-09',
  stateCode: null,
  states: [
    {
      stateCode: '29',
      platformGstin: '29AAAAA0000A1Z5',
      suppliers: 2,
      taxable: inr('10000005'),
      reportedTcs: inr('50100'),
      postedTcs: inr('50100'),
      reconciled: true,
    },
  ],
  suppliers: [
    {
      gstin: '29ABCDE1234F1Z5',
      stateCode: '29',
      partyRef: 'org_A',
      taxable: inr('10000000'),
      tcsCgst: inr('25000'),
      tcsSgst: inr('25000'),
      tcsIgst: inr('0'),
    },
    {
      gstin: '=HYPERLINK("http://x")',
      stateCode: '29',
      partyRef: '+org_B',
      taxable: inr('5'),
      tcsCgst: inr('0'),
      tcsSgst: inr('0'),
      tcsIgst: inr('100'),
    },
  ],
  reportedTcs: inr('50100'),
  postedTcs: inr('50100'),
  reconciled: true,
};

const tds: Tds194o = {
  financialYear: '2026-27',
  quarter: 2,
  payees: [
    {
      partyRef: 'org_A',
      pan: 'ABCDE1234F',
      gross: inr('10000000'),
      tds: inr('10000'),
      exemptReleases: 0,
    },
    { partyRef: '@org_C', pan: 'BCDPS4321K', gross: inr('99'), tds: inr('0'), exemptReleases: 2 },
  ],
  reportedTds: inr('10000'),
  postedTds: inr('10000'),
  reconciled: false,
};

describe('decimalRupees', () => {
  it('writes paise as rupees with two decimals and no grouping', () => {
    expect(decimalRupees('15000050')).toBe('150000.50');
    expect(decimalRupees('5')).toBe('0.05');
    expect(decimalRupees('0')).toBe('0.00');
    expect(decimalRupees('-150005')).toBe('-1500.05');
  });
});

describe('totals', () => {
  it('adds paise exactly', () => {
    expect(sumPaise(['9007199254740993', '1'])).toBe('9007199254740994');
    expect(sumPaise([])).toBe('0');
  });

  it('totals GSTR-8 and TDS by column', () => {
    expect(gstr8Totals(gstr8)).toEqual({
      taxable: '10000005',
      cgst: '25000',
      sgst: '25000',
      igst: '100',
    });
    expect(tdsTotals(tds)).toEqual({ gross: '10000099', tds: '10000' });
  });
});

describe('gstr8Csv', () => {
  it('has one row per supplier GSTIN, amounts in rupees', () => {
    const lines = gstr8Csv(gstr8).split('\r\n');
    expect(lines[0]).toBe(
      'Supplier GSTIN,State,Party,Net taxable value (INR),TCS CGST (INR),TCS SGST (INR),TCS IGST (INR)',
    );
    expect(lines[1]).toBe('29ABCDE1234F1Z5,29,org_A,100000.00,250.00,250.00,0.00');
    expect(lines).toHaveLength(4); // header, two rows, and the final CRLF
  });

  it('defuses cells a spreadsheet would run as formulas', () => {
    const row = gstr8Csv(gstr8).split('\r\n')[2];
    expect(row).toBe(`"'=HYPERLINK(""http://x"")",29,'+org_B,0.05,0.00,0.00,1.00`);
  });

  it('writes a negative amount as a number, not defused text (R1-52)', () => {
    const credit: Gstr8 = {
      ...gstr8,
      suppliers: [{ ...gstr8.suppliers[0]!, taxable: inr('-150005'), tcsCgst: inr('-375') }],
    };
    expect(gstr8Csv(credit).split('\r\n')[1]).toBe(
      '29ABCDE1234F1Z5,29,org_A,-1500.05,-3.75,250.00,0.00',
    );
  });
});

describe('tdsCsv', () => {
  it('has one row per payee, with PAN when known', () => {
    const lines = tdsCsv(tds).split('\r\n');
    expect(lines[0]).toBe(
      'Party,PAN,Gross (INR),TDS deducted (INR),Releases under the yearly exemption',
    );
    expect(lines[1]).toBe('org_A,ABCDE1234F,100000.00,100.00,0');
    expect(lines[2]).toBe("'@org_C,BCDPS4321K,0.99,0.00,2");
  });

  it('defuses a leading tab or carriage return too', () => {
    const tricky: Tds194o = {
      ...tds,
      payees: [{ ...tds.payees[0]!, partyRef: '\tx', pan: '-1' }],
    };
    expect(tdsCsv(tricky).split('\r\n')[1]).toBe("'\tx,'-1,100000.00,100.00,0");
    const cr: Tds194o = { ...tds, payees: [{ ...tds.payees[0]!, partyRef: '\rx' }] };
    expect(tdsCsv(cr).split('\r\n')[1]).toBe(`"'\rx",ABCDE1234F,100000.00,100.00,0`);
  });

  it('writes a negative amount as a number (R1-52)', () => {
    const reversed: Tds194o = {
      ...tds,
      payees: [{ ...tds.payees[0]!, gross: inr('-10000000'), tds: inr('-10000') }],
    };
    expect(tdsCsv(reversed).split('\r\n')[1]).toBe('org_A,ABCDE1234F,-100000.00,-100.00,0');
  });
});

describe('file names', () => {
  it('names the period', () => {
    expect(gstr8FileName('2026-09')).toBe('gstr8-2026-09.csv');
    expect(gstr8FileName('2026-09', '36')).toBe('gstr8-2026-09-state-36.csv');
    expect(isStateCode('36')).toBe(true);
    expect(isStateCode('3')).toBe(false);
    expect(isStateCode(null)).toBe(false);
    expect(tdsFileName('2026-27', 2)).toBe('tds-ecommerce-2026-27-q2.csv');
  });
});

describe('the TDS names come from the register (TC-02)', () => {
  const values = (section: unknown, returnForm: unknown, certificateForm: unknown) => ({
    'tax.tds.ecommerce.section_label': section,
    'tax.tds.ecommerce.return_form_label': returnForm,
    'tax.tds.ecommerce.certificate_form_label': certificateForm,
  });

  it('prints the 2025 Act’s section and forms, or the 1961 Act’s, as the values say', () => {
    const now = tdsLabelsOf(values('s.393(1) Table Sl. 8(v) (ex 194-O)', 'Form 140', 'Form 131'));
    expect(tdsTitle(now)).toBe('TDS s.393(1) Table Sl. 8(v) (ex 194-O)');
    expect(tdsDescription(now)).toBe(
      'TDS withheld from payees, for a quarter: the inputs to Form 140. Each payee’s TDS certificate is Form 131.',
    );
    const before = tdsLabelsOf(values('194-O', 'Form 26Q', 'Form 16A'));
    expect(tdsTitle(before)).toBe('TDS 194-O');
    expect(tdsDescription(before)).toBe(
      'TDS withheld from payees, for a quarter: the inputs to Form 26Q. Each payee’s TDS certificate is Form 16A.',
    );
  });

  it('leaves a name out when the register cannot answer, never a copy kept here', () => {
    const none = tdsLabelsOf({});
    expect(none).toEqual({ section: null, returnForm: null, certificateForm: null });
    expect(tdsTitle(none)).toBe('TDS');
    expect(tdsDescription(none)).toBe('TDS withheld from payees, for a quarter.');
    expect(tdsLabelsOf(values(' ', 7, null))).toEqual(none);
  });

  it('reads each quarter’s names at its first moment in India', () => {
    expect(quarterStart('2026-27', 1).toISOString()).toBe('2026-03-31T18:30:00.000Z');
    expect(quarterStart('2026-27', 3).toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(quarterStart('2025-26', 4).toISOString()).toBe('2025-12-31T18:30:00.000Z');
  });
});

// FG-05 (gst-documents.md §5): the platform's GSTR-1 input, one CSV per table.
describe('the GSTR-1 tables as CSV', () => {
  const amounts = (taxable: string, igst = '0', cgst = '0', sgst = '0') => ({
    taxable: inr(taxable),
    igst: inr(igst),
    cgst: inr(cgst),
    sgst: inr(sgst),
    cess: inr('0'),
    value: inr(String(BigInt(taxable) + BigInt(igst) + BigInt(cgst) + BigInt(sgst))),
  });
  const gstr1: Gstr1 = {
    month: '2026-10',
    gstin: null,
    b2clThreshold: inr('10000000'),
    awaitingIrn: 0,
    registrations: [
      {
        gstin: '29AAAAA0000A1Z5',
        stateCode: '29',
        b2b: [
          {
            recipientGstin: '29ABCDE1234F1Z5',
            number: 'CM/2627/000001',
            issuedOn: '2026-10-13',
            placeOfSupply: '29',
            reverseCharge: 'N',
            rateBps: 1800,
            kind: 'commission',
            ...amounts('1000000', '0', '90000', '90000'),
          },
        ],
        b2cl: [],
        b2cs: [
          {
            supplyType: 'intra',
            placeOfSupply: '29',
            rateBps: 25,
            ...amounts('-500', '0', '-1', '0'),
          },
        ],
        cdnr: [
          {
            recipientGstin: '=cmd',
            noteType: 'D',
            number: 'DN/2627/000001',
            issuedOn: '2026-10-14',
            originalNumber: 'CM/2627/000001',
            originalIssuedOn: '2026-10-13',
            placeOfSupply: '29',
            reverseCharge: 'N',
            rateBps: 1800,
            ...amounts('10000', '1800'),
          },
        ],
        cdnur: [],
        hsn: [],
        docs: [
          {
            nature: 'invoices',
            series: 'CM/2627',
            from: 'CM/2627/000001',
            to: 'CM/2627/000003',
            total: 3,
            cancelled: 1,
            net: 2,
          },
        ],
        totals: { documents: 1, ...amounts('1000000') },
      },
    ],
    table14: [
      { supplierGstin: '29AAECK1234M1Z2', stateCode: '29', documents: 2, ...amounts('800000') },
    ],
    table15: [
      {
        section: 'b2c',
        supplierGstin: null,
        recipientGstin: null,
        number: null,
        issuedOn: null,
        placeOfSupply: '29',
        rateBps: 1800,
        ...amounts('1000000', '0', '90000', '90000'),
      },
    ],
  };

  it('writes each table with the registration first, rates as percent and rupee amounts', () => {
    const [head, row] = gstr1Csv(gstr1, 'b2b').trim().split('\r\n');
    expect(head).toBe(
      'Platform GSTIN,Recipient GSTIN,Invoice number,Invoice date,Place of supply,Reverse charge,Rate (%),Kind,Taxable value (INR),IGST (INR),CGST (INR),SGST (INR),Cess (INR),Value (INR)',
    );
    expect(row).toBe(
      '29AAAAA0000A1Z5,29ABCDE1234F1Z5,CM/2627/000001,2026-10-13,29,N,18,commission,10000.00,0.00,900.00,900.00,0.00,11800.00',
    );
    // A net negative B2CS line stays a number; a 0.25% rate prints as the return writes it.
    expect(gstr1Csv(gstr1, 'b2cs').trim().split('\r\n')[1]).toBe(
      '29AAAAA0000A1Z5,Intra-state,29,0.25,-5.00,0.00,-0.01,0.00,0.00,-5.01',
    );
    expect(gstr1Csv(gstr1, 'docs')).toContain('CM/2627,CM/2627/000001,CM/2627/000003,3,1,2');
    expect(gstr1Csv(gstr1, 'table14')).toContain('29AAECK1234M1Z2,29,2,8000.00');
    expect(gstr1Csv(gstr1, 'table15')).toContain('B2C,Unregistered,,,,29,18,10000.00');
  });

  it('defuses a formula in a text cell and names each file by month, registration and table', () => {
    expect(gstr1Csv(gstr1, 'cdnr').split('\r\n')[1]).toMatch(/^29AAAAA0000A1Z5,'=cmd,D,DN/);
    expect(gstr1Csv(gstr1, 'cdnur').trim().split('\r\n')).toHaveLength(1);
    expect(gstr1FileName('2026-10', 'b2b')).toBe('gstr1-2026-10-b2b.csv');
    expect(gstr1FileName('2026-10', 'hsn', '29AAAAA0000A1Z5')).toBe(
      'gstr1-2026-10-29AAAAA0000A1Z5-hsn.csv',
    );
    expect(GSTR1_TABLES.every((t) => isGstr1Table(t))).toBe(true);
    expect([isGstr1Table('b2x'), isGstr1Table(null), isGstin('29AAAAA0000A1Z5')]).toEqual([
      false,
      false,
      true,
    ]);
    expect([isGstin('29AAAAA0000A1Z'), ratePercent(4000), ratePercent(0)]).toEqual([
      false,
      '40',
      '0',
    ]);
  });
});
