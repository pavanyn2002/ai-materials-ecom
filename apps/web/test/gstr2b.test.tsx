// A business's GSTR-2B reconciliation on the web (docs/design/gstr2b-reconciliation.md §6, §8;
// FG-29): the links that carry the business, period and filters, who may read and act, the filters
// read from the address, the follow-up form, which file was chosen, a workbook's GSTR-2B sheets as
// CSV, a refusal's code, and the words for every outcome, difference, status, warning, source and
// refusal in each language.
import { describe, expect, it } from 'vitest';
import { tradeGstr2b } from '../src/i18n/messages/trade-gstr2b';
import {
  BOOK_SOURCES,
  DIFFERENCES,
  DOC_TYPES,
  fileKindOf,
  filtersOf,
  FOLLOW_UP_FILTERS,
  FOLLOW_UP_STATUSES,
  gstr2bExportHref,
  gstr2bHref,
  gstr2bPeriodHref,
  gstr2bUploadHref,
  mayManage,
  mayRead,
  OUTCOME_TONE,
  OUTCOMES,
  parseFollowUp,
  refusalOf,
  REFUSALS,
  sheetToCsv,
  WARNING_CODES,
  workbookFiles,
} from '../src/lib/account/gstr2b';

const ORG = 'org_01M4T00000000000000000TRAD';
const LANGUAGES = ['en', 'hi', 'kn'] as const;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

describe('links and roles', () => {
  it('carries the business, the period and the filters', () => {
    expect(gstr2bHref(ORG)).toBe(`/account/purchases/gstr2b?for=${ORG}`);
    expect(gstr2bPeriodHref(ORG, '2026-10')).toBe(`/account/purchases/gstr2b/2026-10?for=${ORG}`);
    expect(gstr2bPeriodHref(ORG, '2026-10', { outcome: 'mismatch', followUp: undefined })).toBe(
      `/account/purchases/gstr2b/2026-10?for=${ORG}&outcome=mismatch`,
    );
    expect(gstr2bExportHref(ORG, '2026-10')).toBe(
      `/account/purchases/gstr2b/2026-10/export?for=${ORG}`,
    );
    expect(gstr2bUploadHref(ORG)).toBe(`/api/uploads/gstr2b?for=${ORG}`);
  });

  it('lets owners and accountants read, owners act', () => {
    expect([mayRead('owner'), mayRead('accountant'), mayRead('purchaser')]).toEqual([
      true,
      true,
      false,
    ]);
    expect([mayManage('owner'), mayManage('accountant')]).toEqual([true, false]);
  });

  it('reads the filters from the address, dropping what is not one', () => {
    expect(
      filtersOf({ outcome: 'in_books_only', supplier: '29AAACZ1111A1ZZ', followUp: 'open' }),
    ).toEqual({
      outcome: 'in_books_only',
      supplierGstin: '29AAACZ1111A1ZZ',
      followUp: 'open',
    });
    expect(filtersOf({ outcome: 'all', supplier: '<script>', followUp: 'x' })).toEqual({
      outcome: undefined,
      supplierGstin: undefined,
      followUp: undefined,
    });
  });
});

describe('the forms and files', () => {
  it('reads a follow-up, refusing an unknown status and a long note', () => {
    expect(
      parseFollowUp(form({ itemKey: 'books:outside:sdc_1', status: 'accepted', note: ' Asked ' })),
    ).toEqual({
      ok: true,
      value: { itemKey: 'books:outside:sdc_1', status: 'accepted', note: 'Asked' },
    });
    expect(parseFollowUp(form({ itemKey: 'k', status: 'followed_up', note: '' }))).toMatchObject({
      value: { note: null },
    });
    expect(parseFollowUp(form({ itemKey: 'k', status: 'done' }))).toEqual({
      ok: false,
      error: 'FOLLOW_UP_INVALID',
    });
    expect(parseFollowUp(form({ itemKey: '', status: 'accepted' }))).toMatchObject({ ok: false });
    expect(
      parseFollowUp(form({ itemKey: 'k', status: 'accepted', note: 'x'.repeat(501) })),
    ).toEqual({
      ok: false,
      error: 'NOTE_TOO_LONG',
    });
  });

  it('knows the file chosen by its name', () => {
    expect(fileKindOf('returns_102026_R2B_29AAFCN.json')).toBe('json');
    expect(fileKindOf('B2B.CSV')).toBe('csv');
    expect(fileKindOf('GSTR2B.xlsx')).toBe('xlsx');
    expect(fileKindOf('gstr2b.pdf')).toBeNull();
  });

  it('turns the workbook’s GSTR-2B sheets into CSV, dates as the portal writes them', () => {
    const csv = sheetToCsv([
      ['GSTIN of supplier', 'Trade/Legal name', 'Invoice Date', 'Taxable Value (₹)'],
      ['29AAACZ1111A1ZZ', 'Zeal, "Steel"', new Date(Date.UTC(2026, 9, 5)), 2000],
      [null, true, null, null],
    ]);
    expect(csv).toBe(
      'GSTIN of supplier,Trade/Legal name,Invoice Date,Taxable Value (₹)\n29AAACZ1111A1ZZ,"Zeal, ""Steel""",05-10-2026,2000\n,true,,',
    );
    const files = workbookFiles([
      { sheet: 'Read me', data: [['x']] },
      { sheet: 'b2b', data: [['a']] },
      { sheet: 'B2B-CDNR', data: [['b']] },
      { sheet: 'ISD', data: [['c']] },
    ]);
    expect(files).toEqual([
      { name: 'B2B', format: 'csv', content: 'a' },
      { name: 'B2B-CDNR', format: 'csv', content: 'b' },
    ]);
  });

  it('names a refusal by its reason', () => {
    expect(
      refusalOf({ error: { code: 'GSTR2B_INVALID', details: { reason: 'GSTIN_MISMATCH' } } }),
    ).toBe('GSTIN_MISMATCH');
    expect(refusalOf({ error: { code: 'GSTIN_UNKNOWN' } })).toBe('GSTIN_UNKNOWN');
    expect(refusalOf(null)).toBe('GENERIC');
  });
});

describe('the words', () => {
  it('says every outcome, difference, status, warning, source and refusal in each language', () => {
    const keys = [
      ...OUTCOMES.map((o) => `outcome.${o}`),
      ...DIFFERENCES.map((d) => `difference.${d}`),
      ...DOC_TYPES.map((d) => `docType.${d}`),
      ...BOOK_SOURCES.map((s) => `source.${s}`),
      ...FOLLOW_UP_STATUSES.map((s) => `followUpStatus.${s}`),
      ...FOLLOW_UP_FILTERS.map((f) => `followUpFilter.${f}`),
      ...WARNING_CODES.map((w) => `warning.${w}`),
      ...REFUSALS.map((r) => `refusal.${r}`),
      'refusal.GENERIC',
    ];
    for (const language of LANGUAGES) {
      const messages = tradeGstr2b[language] as Record<string, string>;
      for (const key of keys) expect(messages[key], `${language} ${key}`).toBeTruthy();
    }
    for (const o of OUTCOMES) expect(OUTCOME_TONE[o]).toBeTruthy();
    // Never the platform's own name in this feature's copy.
    expect(JSON.stringify(tradeGstr2b)).not.toMatch(/acme build/i);
  });
});
