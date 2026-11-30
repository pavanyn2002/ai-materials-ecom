// GSTR-2B files read (docs/design/gstr2b-reconciliation.md G-I4, G-I5, G-P4, §8; FG-29): the
// synthetic JSON fixture's sections, an amendment, items summed, an unknown version and skipped
// sections warned, a bad GSTIN skipped with its place; the Excel sheets saved as CSV with a two-row
// header, Indian grouping, the section from the sheet's name or its columns; and the import put
// together: entries numbered, values and the summary checked, repeats warned, totals per section.
// Every GSTIN in the fixtures is made up with a valid check character.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gstr2bParse } from '../src/modules/commerce';

const {
  assembleImport,
  csvRows,
  Gstr2bFileError,
  parseGstr2bCsv,
  parseGstr2bJson,
  sectionOfSheet,
} = gstr2bParse;

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/gstr2b/${name}`, import.meta.url), 'utf8');
const JSON_FILE = fixture('gstr2b-2026-10.json');

describe('the portal’s JSON (gstr2b-json/1)', () => {
  it('reads its GSTIN, period, sections and documents', () => {
    const parsed = parseGstr2bJson(JSON_FILE, 'gstr2b.json');
    expect(parsed).toMatchObject({
      parser: 'gstr2b-json/1',
      gstin: '29AAFCN1234D1Z5',
      period: '2026-10',
      generatedOn: '2026-11-14',
      summaryB2bTaxPaise: 1_244_000n,
    });
    expect(parsed.entries.map((e) => [e.section, e.docType, e.number, e.numberKey])).toEqual([
      ['b2b', 'invoice', 'zct/0042', 'ZCT-42'],
      ['b2b', 'invoice', 'ZCT/0051', 'ZCT-51'],
      ['b2b', 'invoice', 'ZS-777', 'ZS-777'],
      ['b2ba', 'invoice', 'ZT/9A', 'ZT-9-A'],
      ['cdnr', 'credit_note', 'ZCN/3', 'ZCN-3'],
    ]);
    const [first, items, steel, amended] = parsed.entries;
    expect(first).toMatchObject({
      supplierGstin: '29AAACZ1111A1ZZ',
      supplierName: 'Zenith Cement Traders',
      docDate: '2026-10-12',
      taxablePaise: 3_800_000n,
      cgstPaise: 532_000n,
      valuePaise: 4_864_000n,
      itcAvailability: 'Y',
      reverseCharge: false,
      supplierPeriod: '2026-10',
      supplierFiledOn: '2026-11-11',
    });
    // A document stating no top-level figures is the sum of its items.
    expect(items).toMatchObject({
      taxablePaise: 1_000_000n,
      cgstPaise: 90_000n,
      valuePaise: 1_180_000n,
    });
    expect(steel).toMatchObject({ itcAvailability: 'N', itcReason: 'P' });
    expect(amended).toMatchObject({
      originalNumber: 'ZT/9',
      originalDate: '2026-09-28',
      igstPaise: 900_000n,
    });
    expect(parsed.warnings.map((w) => [w.code, w.section, w.row])).toEqual([
      ['SECTION_SKIPPED', 'impg', null],
      ['ENTRY_GSTIN_INVALID', 'b2b', '3.1'],
    ]);
  });

  it('warns of a version it does not know and refuses what is not a GSTR-2B', () => {
    const changed = JSON.parse(JSON_FILE) as { data: { version: string } };
    changed.data.version = '9.9';
    expect(parseGstr2bJson(JSON.stringify(changed)).warnings[0]).toMatchObject({
      code: 'UNKNOWN_VERSION',
      detail: '9.9',
    });
    // The sections at the root (an older layout) read the same.
    const root = JSON.parse(JSON_FILE) as { data: { docdata: unknown } };
    expect(parseGstr2bJson(JSON.stringify(root.data.docdata)).entries).toHaveLength(5);
    for (const [text, reason] of [
      ['not json', 'NOT_JSON'],
      ['[1, 2]', 'NOT_JSON'],
      ['{"data": {"gstin": "x"}}', 'NO_SECTIONS'],
    ] as const) {
      expect(() => parseGstr2bJson(text, 'f.json')).toThrow(Gstr2bFileError);
      try {
        parseGstr2bJson(text);
      } catch (error) {
        expect((error as InstanceType<typeof Gstr2bFileError>).reason).toBe(reason);
      }
    }
  });

  it('skips an entry it cannot read, saying why', () => {
    const doc = (fields: Record<string, unknown>) =>
      JSON.stringify({
        data: {
          docdata: {
            b2b: [
              {
                ctin: '29AAACZ1111A1ZZ',
                inv: [
                  {
                    inum: 'A1',
                    dt: '01-10-2026',
                    val: 118,
                    txval: 100,
                    cgst: 9,
                    sgst: 9,
                    ...fields,
                  },
                ],
              },
            ],
            cdnr: [
              {
                ctin: '29AAACZ1111A1ZZ',
                nt: [{ ntnum: 'N1', typ: 'X', dt: '01-10-2026', txval: 1 }],
              },
            ],
          },
        },
      });
    const codes = (fields: Record<string, unknown>) =>
      parseGstr2bJson(doc(fields)).warnings.map((w) => w.code);
    expect(codes({})).toEqual(['ENTRY_AMOUNT_INVALID']); // the note's type X
    expect(codes({ inum: '' })).toContain('ENTRY_NUMBER_MISSING');
    expect(codes({ dt: '31-02-2026' })).toContain('ENTRY_DATE_INVALID');
    expect(codes({ txval: 'lots' })).toContain('ENTRY_AMOUNT_INVALID');
    expect(codes({ cgst: -9 })).toContain('ENTRY_AMOUNT_INVALID');
    expect(codes({ val: 'n/a' })).toContain('ENTRY_AMOUNT_INVALID');
  });
});

describe('the Excel sheets as CSV (gstr2b-csv/1)', () => {
  it('reads RFC 4180 rows', () => {
    expect(csvRows('\uFEFFa,"b,c","d ""e"""\r\nf\n')).toEqual([['a', 'b,c', 'd "e"'], ['f']]);
  });

  it('reads the B2B sheet with its two-row header, grouping and totals row', () => {
    const parsed = parseGstr2bCsv(fixture('b2b-2026-10.csv'), 'B2B');
    expect(parsed.parser).toBe('gstr2b-csv/1');
    expect(parsed.warnings).toEqual([]);
    expect(
      parsed.entries.map((e) => [
        e.section,
        e.number,
        e.docDate,
        e.taxablePaise,
        e.itcAvailability,
      ]),
    ).toEqual([
      ['b2b', 'ZCT-42', '2026-10-12', 3_800_000n, 'Y'],
      ['b2b', 'ZCT/0051', '2026-10-20', 1_000_000n, 'Y'],
      ['b2b', 'ZS-777', '2026-10-05', 200_000n, 'N'],
    ]);
    expect(parsed.entries[2]).toMatchObject({
      supplierName: 'Zeal Steel, Stockists',
      valuePaise: 236_000n,
      itcReason: 'P',
      supplierFiledOn: '2026-11-10',
    });
  });

  it('takes a notes sheet’s section from its columns when its name says none', () => {
    const parsed = parseGstr2bCsv(fixture('b2b-cdnr-2026-10.csv'), 'notes.csv');
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({
      section: 'cdnr',
      docType: 'credit_note',
      number: 'ZCN/3',
      supplierPeriod: '2026-10',
    });
    expect(parsed.warnings.map((w) => w.code)).toEqual(['SHEET_UNKNOWN']);
    expect(() => parseGstr2bCsv('a,b\n1,2', 'x.csv')).toThrow(Gstr2bFileError);
  });

  it('reads an amendment sheet’s original and revised numbers', () => {
    const csv = [
      'Original Details,,GSTIN of supplier,Trade/Legal name,Revised Details,,,,Taxable Value (₹),Integrated Tax(₹),Central Tax(₹),State/UT Tax(₹),Cess(₹)',
      'Invoice number,Invoice Date,,,Invoice number,Invoice type,Invoice Date,Invoice Value(₹),,,,,',
      'ZT/9,28-09-2026,27AAACZ2222B1ZV,Zircon Tiles LLP,ZT/9A,Regular,28-09-2026,"59,000",50000,9000,0,0,0',
    ].join('\n');
    const [e] = parseGstr2bCsv(csv, 'B2BA').entries;
    expect(e).toMatchObject({
      section: 'b2ba',
      number: 'ZT/9A',
      originalNumber: 'ZT/9',
      igstPaise: 900_000n,
    });
  });

  it('names the section by the portal’s sheet names', () => {
    expect(sectionOfSheet('B2B')).toBe('b2b');
    expect(sectionOfSheet('B2BA')).toBe('b2ba');
    expect(sectionOfSheet('B2B-CDNR')).toBe('cdnr');
    expect(sectionOfSheet('B2B-CDNRA.csv')).toBe('cdnra');
    expect(sectionOfSheet('ISD')).toBeNull();
  });
});

describe('an import put together (G-I4)', () => {
  it('numbers entries, checks values and the summary, warns of repeats and totals sections', () => {
    const json = parseGstr2bJson(JSON_FILE);
    const assembled = assembleImport([json], 100n);
    expect(assembled.entries.map((e) => e.entryNo)).toEqual([1, 2, 3, 4, 5]);
    expect(assembled.entries.every((e) => !e.valueMismatch)).toBe(true);
    expect(assembled.totals.b2b).toEqual({
      count: 3,
      taxablePaise: 5_000_000n,
      igstPaise: 0n,
      cgstPaise: 640_000n,
      sgstPaise: 640_000n,
      cessPaise: 0n,
      valuePaise: 6_280_000n,
    });
    expect(assembled.totals.cdnr?.count).toBe(1);

    const changed = JSON.parse(JSON_FILE) as {
      data: {
        itcsumm: { itcavl: { nonrevsup: { b2b: { cgst: number } } } };
        docdata: { b2b: { inv: { val: number }[] }[] };
      };
    };
    changed.data.itcsumm.itcavl.nonrevsup.b2b.cgst = 6000;
    changed.data.docdata.b2b[0]!.inv[0]!.val = 48700;
    const csv = parseGstr2bCsv(fixture('b2b-2026-10.csv'), 'B2B');
    const both = assembleImport([parseGstr2bJson(JSON.stringify(changed)), csv], 100n);
    expect(both.entries[0]!.valueMismatch).toBe(true);
    expect(both.warnings.map((w) => w.code)).toEqual([
      'SECTION_SKIPPED',
      'ENTRY_GSTIN_INVALID',
      'VALUE_MISMATCH',
      'DUPLICATE_ENTRY',
      'DUPLICATE_ENTRY',
      'DUPLICATE_ENTRY',
      'SUMMARY_MISMATCH',
    ]);
  });
});
