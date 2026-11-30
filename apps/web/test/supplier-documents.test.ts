// A supplier's invoice, credit note or quotation a business records (invoice-matching.md M6, M9;
// procurement-screens.md, FS-02): the capture form read into core-api's body for an order and for a
// quotation (rupees to paise, per cent to basis points, rows skipped or refused), where a drafted
// value was read, the refusals and notices the page has words for, and the file's upload.
import { describe, expect, it, vi } from 'vitest';
import { accountSupplierDocuments } from '../src/i18n/messages/account-supplier-documents';
import {
  DOCUMENT_ERRORS,
  documentError,
  documentNotice,
  evidenceOf,
  fileProblem,
  NO_DRAFT_KEYS,
  percentOf,
  quotationsHref,
  readDocumentForm,
  rupeesOf,
  uploadDocumentFile,
  type DraftValue,
} from '../src/lib/account/supplier-documents';

const ULID = '01M4T000000000000000000001';
const MED = `med_${ULID}`;
const SDC = `sdc_${ULID}`;
const DEX = `dex_${ULID}`;
const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};
const ORDER = {
  kind: 'order' as const,
  lines: [
    { lineNo: 1, description: 'Vitrified tile 600x600' },
    { lineNo: 2, description: 'Tile adhesive' },
  ],
};
const INVOICE = {
  number: 'INV/26/0042',
  issuedOn: '2026-11-20',
  fileId: MED,
  supplierGstin: '29abcde1234f1z5',
  'quantity-1': '40',
  'taxable-1': '40,000',
  'rate-1': '18',
  'gst-1': '7200',
  'quantity-2': '',
  freight: '500',
  freightGst: '90',
  roundOff: '-0.40',
  total: '47789.60',
};

describe('an order’s invoice from the form', () => {
  it('bills the lines given a quantity, in paise and basis points', () => {
    const read = readDocumentForm(form(INVOICE), ORDER);
    expect(read).toEqual({
      ok: true,
      body: {
        kind: 'invoice',
        number: 'INV/26/0042',
        issuedOn: '2026-11-20',
        validUntil: null,
        supplierGstin: '29ABCDE1234F1Z5',
        supplierName: null,
        againstId: null,
        lines: [
          {
            lineNo: 1,
            description: 'Vitrified tile 600x600',
            quantity: '40',
            unit: null,
            taxablePaise: '4000000',
            gstRateBps: 1800,
            gstPaise: '720000',
          },
        ],
        freightPaise: '50000',
        freightGstPaise: '9000',
        roundOffPaise: '-40',
        totalPaise: '4778960',
        fileId: MED,
        extractionId: null,
      },
    });
  });

  it('keeps the AI reading it was drafted from, and names a credit note’s invoice', () => {
    const read = readDocumentForm(
      form({ ...INVOICE, kind: 'credit_note', againstId: SDC, extractionId: DEX }),
      ORDER,
    );
    expect(read.ok && read.body).toMatchObject({
      kind: 'credit_note',
      againstId: SDC,
      extractionId: DEX,
    });
    expect(readDocumentForm(form({ ...INVOICE, kind: 'credit_note' }), ORDER)).toEqual({
      ok: false,
      problem: 'againstId',
    });
  });

  it('refuses what core-api would not take, naming the field', () => {
    const cases: [Record<string, string>, string][] = [
      [{ number: '' }, 'number'],
      [{ issuedOn: '20/11/2026' }, 'issuedOn'],
      [{ fileId: 'nope' }, 'file'],
      [{ 'quantity-1': '2.5' }, 'lines'],
      [{ 'taxable-1': 'forty' }, 'lines'],
      [{ 'rate-1': '180' }, 'lines'],
      [{ 'quantity-1': '' }, 'lines'],
      [{ freight: '5,00.5.0' }, 'charges'],
      [{ roundOff: '-x' }, 'charges'],
      [{ total: '' }, 'total'],
    ];
    for (const [change, problem] of cases) {
      expect(readDocumentForm(form({ ...INVOICE, ...change }), ORDER), problem).toEqual({
        ok: false,
        problem,
      });
    }
  });
});

describe('a quotation from the form', () => {
  const QUOTE = {
    number: 'Q-118',
    issuedOn: '2026-11-18',
    validUntil: '2026-12-18',
    supplierName: 'Sri Ganesh Tiles',
    fileId: MED,
    'description-1': 'Vitrified tile 600x600',
    'quantity-1': '120.5',
    'unit-1': 'sq m',
    'taxable-1': '60250',
    'rate-1': '18',
    'gst-1': '10845',
    total: '71095',
  };

  it('reads its free rows, skipping empty ones, with its validity', () => {
    const read = readDocumentForm(form(QUOTE), { kind: 'quotation' });
    expect(read.ok && read.body).toMatchObject({
      kind: 'quotation',
      validUntil: '2026-12-18',
      supplierName: 'Sri Ganesh Tiles',
      lines: [
        {
          lineNo: null,
          description: 'Vitrified tile 600x600',
          quantity: '120.5',
          unit: 'sq m',
          taxablePaise: '6025000',
          gstRateBps: 1800,
          gstPaise: '1084500',
        },
      ],
      totalPaise: '7109500',
    });
  });

  it('refuses a row described with no quantity, and a validity before its date', () => {
    expect(
      readDocumentForm(form({ ...QUOTE, 'description-2': 'Adhesive' }), { kind: 'quotation' }),
    ).toEqual({ ok: false, problem: 'lines' });
    expect(
      readDocumentForm(form({ ...QUOTE, validUntil: '2026-11-01' }), { kind: 'quotation' }),
    ).toEqual({ ok: false, problem: 'validUntil' });
  });

  it('links to the business’s quotations page', () => {
    expect(quotationsHref(`org_${ULID}`)).toBe(`/account/purchases/quotations?for=org_${ULID}`);
  });
});

describe('the AI reading as the form shows it', () => {
  const value = (v: Partial<DraftValue>): DraftValue => ({
    value: '4000000',
    printed: '40,000.00',
    page: 1,
    source: 'Taxable value 40,000.00',
    confidence: 95,
    problem: null,
    ...v,
  });

  it('says where a value was read, and asks to check an unsure one', () => {
    expect(evidenceOf(value({}))).toEqual({
      key: 'evidenceRead',
      values: { page: '1', words: 'Taxable value 40,000.00', confidence: '95' },
    });
    expect(evidenceOf(value({ confidence: 60 }))?.key).toBe('evidenceUnsure');
    expect(evidenceOf(value({ value: null, problem: 'unreadable' }))).toEqual({
      key: 'evidenceUnread',
      values: { printed: '40,000.00' },
    });
    expect(evidenceOf(value({ value: null, problem: 'missing' }))).toBeNull();
    expect(evidenceOf(null)).toBeNull();
  });

  it('shows paise in rupees and basis points in per cent again', () => {
    expect(rupeesOf('4778960')).toBe('47789.60');
    expect(rupeesOf('-40')).toBe('-0.40');
    expect(rupeesOf(null)).toBe('');
    expect(percentOf('1800')).toBe('18');
    expect(percentOf('250')).toBe('2.5');
    expect(percentOf(undefined)).toBe('');
  });
});

describe('the page’s words', () => {
  it('has words in every language for each reason, refusal and notice', () => {
    const keys = [
      ...Object.values(NO_DRAFT_KEYS),
      ...DOCUMENT_ERRORS.map((c) => `error.${c}`),
      'notice.recorded',
      'notice.confirmed',
      'notice.withdrawn',
    ];
    for (const language of ['en', 'hi', 'kn'] as const) {
      for (const key of keys) {
        expect(
          (accountSupplierDocuments[language] as Record<string, string>)[key],
          `${language} ${key}`,
        ).toBeTruthy();
      }
    }
  });

  it('reads only the codes it wrote from the address', () => {
    expect(documentError('DOCUMENT_TOTAL')).toBe('DOCUMENT_TOTAL');
    expect(documentError('<script>')).toBeNull();
    expect(documentNotice('confirmed')).toBe('confirmed');
    expect(documentNotice('paid')).toBeNull();
  });
});

describe('the file’s upload', () => {
  const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' });

  it('posts the file for the business and answers its media id', async () => {
    const send = vi.fn(async () => Response.json({ id: MED }, { status: 201 }));
    expect(await uploadDocumentFile(pdf, `org_${ULID}`, send as unknown as typeof fetch)).toBe(MED);
    expect(send).toHaveBeenCalledWith(
      `/api/uploads/supplier-document?for=org_${ULID}`,
      expect.objectContaining({ method: 'POST', headers: { 'content-type': 'application/pdf' } }),
    );
  });

  it('refuses a file Media would not take before sending it, and passes a refusal on', async () => {
    expect(fileProblem({ type: 'text/plain', size: 10 })).toBe('document_file');
    expect(fileProblem({ type: 'image/png', size: 11 * 1024 * 1024 })).toBe('document_file');
    const send = vi.fn(async () => Response.json({ error: 'FORBIDDEN' }, { status: 403 }));
    await expect(
      uploadDocumentFile(pdf, `org_${ULID}`, send as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      uploadDocumentFile(new Blob(['x'], { type: 'text/plain' }), `org_${ULID}`, send as never),
    ).rejects.toMatchObject({ code: 'document_file' });
  });
});
