// A business's purchases from outside suppliers on the web (docs/design/off-platform-purchases.md
// §6; FG-23): the links, what each role is offered, the forms read into core-api's bodies (rupees
// to paise, percent to basis points, a receipt's counts adding up, a payment's reference), the
// words for every state, mode, section, finding and refusal in each language, and the order's line
// fields as a draft shows them.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OutsideLineFields } from '../src/components/account/outside-line-fields';
import { tradeOutsidePurchases } from '../src/i18n/messages/trade-outside-purchases';
import {
  mayOf,
  outsideHref,
  outsideOrderHref,
  parseBoqRows,
  parseDraftTerms,
  parseLines,
  parsePayment,
  parseReason,
  parseReceiptLines,
  parseSupplier,
  PAYMENT_MODES,
  PO_STATUSES,
  PO_TONE,
  TDS_SECTIONS,
} from '../src/lib/account/outside-purchases';

const ORG = 'org_01M4T00000000000000000TRAD';
const PO = 'opo_01M4T00000000000000000PO01';
const SUPPLIER = 'osp_01M4T00000000000000000SP01';
const SITE = 'pcx_01M4T0000000000000000S1TE1';
const BOQ = 'boq_01M4T00000000000000000BQ01';
const LANGUAGES = ['en', 'hi', 'kn'] as const;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

describe('links and roles', () => {
  it('carries the business in each link', () => {
    expect(outsideHref(ORG)).toBe(`/account/purchases/outside?for=${ORG}`);
    expect(outsideOrderHref(ORG, PO)).toBe(`/account/purchases/outside/${PO}?for=${ORG}`);
  });
  it('offers each role only what core-api lets it do', () => {
    expect(mayOf('owner')).toEqual({ prepare: true, place: true, receive: true, approve: true });
    expect(mayOf('purchaser')).toMatchObject({ prepare: true, place: false, receive: false });
    expect(mayOf('receiver')).toMatchObject({ prepare: false, receive: true });
    expect(mayOf('member')).toEqual({
      prepare: false,
      place: false,
      receive: false,
      approve: false,
    });
  });
});

describe('the forms', () => {
  it('reads a supplier, its codes upper-cased and its blanks left out', () => {
    const parsed = parseSupplier(
      form({
        name: 'Sri Ganesh Agencies',
        gstin: '29aapfu0939f1zr',
        city: 'Bengaluru',
        stateCode: '29',
        phone: '',
      }),
    );
    expect(parsed).toEqual({
      ok: true,
      value: expect.objectContaining({ gstin: '29AAPFU0939F1ZR', phone: null, stateCode: '29' }),
    });
    expect(parseSupplier(form({ name: '', city: 'x', stateCode: '29' }))).toEqual({
      ok: false,
      error: 'SUPPLIER_INVALID',
    });
  });

  it('reads lines in rupees and percent, leaving empty rows out', () => {
    const parsed = parseLines(
      form({
        'line.0.description': 'OPC 53 cement',
        'line.0.unit': 'bag',
        'line.0.quantity': '200',
        'line.0.rate': '380.50',
        'line.0.gst': '28',
        'line.1.description': '',
        'line.2.description': 'River sand',
        'line.2.unit': 'KGS',
        'line.2.quantity': '3000',
        'line.2.rate': '1.2',
        'line.2.gst': '5',
        'line.2.boqRowNo': '4',
      }),
      3,
    );
    expect(parsed).toEqual({
      ok: true,
      value: [
        {
          description: 'OPC 53 cement',
          unit: 'BAG',
          quantity: 200,
          ratePaise: '38050',
          gstRateBps: 2800,
        },
        {
          description: 'River sand',
          unit: 'KGS',
          quantity: 3000,
          ratePaise: '120',
          gstRateBps: 500,
          boqRowNo: 4,
        },
      ],
    });
    expect(
      parseLines(
        form({ 'line.0.description': 'x', 'line.0.unit': 'TONNE', 'line.0.quantity': '1' }),
        1,
      ),
    ).toEqual({
      ok: false,
      error: 'OUTSIDE_PO_INVALID',
    });
    expect(parseLines(form({}), 3).ok).toBe(false);
  });

  it('reads a draft’s terms and a BOQ’s rows', () => {
    expect(
      parseDraftTerms(
        form({ supplierId: SUPPLIER, contextId: SITE, freight: '1,500', freightGst: '18' }),
      ),
    ).toEqual({
      ok: true,
      value: {
        supplierId: SUPPLIER,
        contextId: SITE,
        freightPaise: '150000',
        freightGstRateBps: 1800,
        wantedBy: null,
        termsNote: null,
      },
    });
    expect(parseBoqRows(form({ boqId: BOQ, rows: '1, 3, 5-7' }))).toEqual({
      ok: true,
      value: { boqId: BOQ, rowNos: [1, 3, 5, 6, 7] },
    });
    expect(parseBoqRows(form({ boqId: BOQ, rows: '7-5' })).ok).toBe(false);
  });

  it('reads a receipt: accepted is what was counted less damaged and rejected', () => {
    const parsed = parseReceiptLines(
      form({
        'r.1.counted': '60',
        'r.1.damaged': '3',
        'r.1.delivered': '60',
        'r.1.batch': 'B-11',
        'r.2.counted': '',
      }),
      [1, 2],
    );
    expect(parsed).toEqual({
      ok: true,
      value: [
        {
          lineNo: 1,
          counted: 60,
          accepted: 57,
          damaged: 3,
          rejected: 0,
          delivered: 60,
          batch: 'B-11',
        },
      ],
    });
    expect(parseReceiptLines(form({ 'r.1.counted': '5', 'r.1.damaged': '6' }), [1])).toEqual({
      ok: false,
      error: 'RECEIPT_INVALID',
    });
  });

  it('reads a payment: no reference for cash, nothing paid refused', () => {
    expect(
      parsePayment(
        form({
          paidOn: '2026-11-20',
          amount: '49,920',
          mode: 'neft',
          reference: 'utr123456',
          tdsSection: '194Q',
          tds: '100',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        paidOn: '2026-11-20',
        amountPaise: '4992000',
        mode: 'neft',
        reference: 'UTR123456',
        tdsSection: '194Q',
        tdsPaise: '10000',
        note: null,
      },
    });
    const cash = parsePayment(
      form({ paidOn: '2026-11-20', amount: '100', mode: 'cash', reference: 'x' }),
    );
    expect(cash.ok && cash.value.reference).toBeNull();
    expect(parsePayment(form({ paidOn: '2026-11-20', amount: '0', mode: 'upi' })).ok).toBe(false);
    expect(parseReason(form({ reason: 'ok' }))).toBeNull();
    expect(parseReason(form({ reason: 'Wrong order.' }))).toBe('Wrong order.');
  });
});

describe('the forms refuse what core-api would', () => {
  const terms = (over: Record<string, string>) =>
    parseDraftTerms(form({ supplierId: SUPPLIER, contextId: SITE, ...over })).ok;

  it('a draft’s terms: ids, a wanted-by day and the note’s length', () => {
    expect(terms({ wantedBy: '2026-12-01', termsNote: 'Deliver to the gate.' })).toBe(true);
    expect(terms({ supplierId: 'osp_x' })).toBe(false);
    expect(terms({ contextId: 'pcx_x' })).toBe(false);
    expect(terms({ freight: 'lots' })).toBe(false);
    expect(terms({ freightGst: 'x' })).toBe(false);
    expect(terms({ wantedBy: '1 Dec' })).toBe(false);
    expect(terms({ termsNote: 'x'.repeat(1001) })).toBe(false);
  });

  it('a BOQ’s rows: its id, a list, no row 0 and no range past a hundred', () => {
    const rows = (boqId: string, list: string) => parseBoqRows(form({ boqId, rows: list })).ok;
    expect(rows('boq_x', '1')).toBe(false);
    expect(rows(BOQ, '')).toBe(false);
    expect(rows(BOQ, '1, a')).toBe(false);
    expect(rows(BOQ, '0')).toBe(false);
    expect(rows(BOQ, '1-102')).toBe(false);
    expect(parseBoqRows(form({ boqId: BOQ, rows: '2 2 1' }))).toEqual({
      ok: true,
      value: { boqId: BOQ, rowNos: [1, 2] },
    });
  });

  it('a receipt: counts that are not whole numbers, and nothing counted at all', () => {
    const refused = { ok: false, error: 'RECEIPT_INVALID' };
    expect(parseReceiptLines(form({ 'r.1.counted': 'five' }), [1])).toEqual(refused);
    expect(parseReceiptLines(form({ 'r.1.counted': '5', 'r.1.delivered': 'x' }), [1])).toEqual(
      refused,
    );
    expect(parseReceiptLines(form({ 'r.1.counted': '0' }), [1])).toEqual(refused);
    expect(parseReceiptLines(form({ 'r.1.counted': '4', 'r.1.rejected': '1' }), [1])).toEqual({
      ok: true,
      value: [{ lineNo: 1, counted: 4, accepted: 3, damaged: 0, rejected: 1 }],
    });
  });

  it('a payment: its day, mode, TDS section and amount', () => {
    const paid = (over: Record<string, string>) =>
      parsePayment(form({ paidOn: '2026-11-20', amount: '100', mode: 'upi', ...over })).ok;
    expect(paid({})).toBe(true);
    expect(paid({ paidOn: '20/11/2026' })).toBe(false);
    expect(paid({ mode: 'barter' })).toBe(false);
    expect(paid({ tdsSection: '194Z' })).toBe(false);
    expect(paid({ tds: 'some' })).toBe(false);
    expect(paid({ amount: '' })).toBe(false);
  });

  it('offers a role it does not know nothing', () => {
    expect(mayOf('estimator')).toEqual({
      prepare: false,
      place: false,
      receive: false,
      approve: false,
    });
  });
});

describe('the words', () => {
  it('names every state, mode, section, finding and refusal in each language', () => {
    const keys = [
      ...PO_STATUSES.map((s) => `status.${s}`),
      ...PAYMENT_MODES.map((m) => `mode.${m}`),
      ...TDS_SECTIONS.map((s) => `tds.${s}`),
      ...[
        'qty_over_ordered',
        'qty_over_received',
        'price',
        'tax',
        'freight',
        'duplicate_invoice',
        'issued_conflict',
        'receipt_missing',
      ].map((c) => `finding.${c}`),
      'error.PAYMENT_BEYOND_OWED',
      'error.MATCH_FINDINGS_OPEN',
      'error.OPENING_EXISTS',
      'cashWarning',
    ];
    const en = Object.keys(tradeOutsidePurchases.en).sort();
    for (const language of LANGUAGES) {
      const messages = tradeOutsidePurchases[language] as Record<string, string>;
      for (const key of keys) expect(messages[key], `${language} ${key}`).toBeTruthy();
      expect(Object.keys(messages).sort()).toEqual(en);
    }
    for (const status of PO_STATUSES) expect(PO_TONE[status]).toBeTruthy();
  });
});

describe('a draft’s line fields', () => {
  it('shows a line as the draft has it, rupees and percent, its variant kept', () => {
    const html = renderToStaticMarkup(
      <OutsideLineFields
        n={0}
        line={{
          variantId: 'var_01M4T00000000000000000VAR1',
          description: 'Vitrified tiles 600x600',
          hsn: '6907',
          unit: 'BOX',
          quantity: 42,
          ratePaise: '95050',
          gstRateBps: 1800,
          boqRowNo: 7,
        }}
      />,
    );
    expect(html).toContain('name="line.0.variantId" value="var_01M4T00000000000000000VAR1"');
    expect(html).toContain('value="950.5"');
    expect(html).toContain('value="18"');
    expect(html).toContain('name="line.0.boqRowNo" value="7"');
  });
});
