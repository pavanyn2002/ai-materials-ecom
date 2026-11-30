// A BOQ read from a PDF by the AI (docs/design/boq.md B9; TD-02 item 5): which chosen file is a PDF
// and how large it may be, the uploader's request checked again, the AI's no-draft answers in words
// with the way to type the rows instead, which drafts may be accepted as read, a draft saved
// unchanged in words, the assist leaving drafts alone, and the pieces as they render: the
// uploader's plain explanation that the rows are drafts, and a draft row's page, confidence and accept form.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BoqRowView, BoqView } from '../src/lib/account/types';

vi.mock('../src/app/account/(signed-in)/boqs/actions', () => {
  const action = async () => undefined;
  return {
    postBoq: action,
    startBoq: action,
    addBoqBatch: action,
    fixBoqRow: action,
    correctBoqRow: action,
    assistBoq: action,
    cartBoq: action,
    discardBoq: action,
    readBoqPdf: action,
  };
});

const pdf = await import('../src/lib/account/boq-pdf');
const file = await import('../src/lib/account/boq-file');
const boqs = await import('../src/lib/account/boqs');
const { BoqReview } = await import('../src/components/account/boq-view');
const { BoqPdfReader } = await import('../src/components/account/boq-pdf-reader');

const MEDIA = `med_${'M'.repeat(26)}`;

const draft = (rowNo: number, over: Partial<BoqRowView> = {}): BoqRowView => ({
  rowNo,
  item: 'Wall putty',
  size: '20 kg',
  quantity: '4',
  unit: 'bags',
  room: 'Living room',
  match: { status: 'unmatched', variantId: null, source: null, confirmed: false, ai: null },
  variant: null,
  candidates: [],
  cartQuantity: null,
  conversion: null,
  source: {
    sheet: null,
    line: null,
    page: 2,
    cells: { item: 'Wall putty', size: '20 kg', quantity: '4', unit: 'bags', room: 'Living room' },
    confidenceBps: 8800,
  },
  review: ['pdf_draft'],
  corrections: [],
  progress: null,
  order: null,
  conversionDetail: null,
  ...over,
});

const ambiguous = draft(1, {
  item: 'Vitrified floor tile',
  quantity: null,
  review: ['ambiguous_decimal', 'pdf_draft'],
});

const boq = (rows: BoqRowView[]): BoqView => ({
  id: `boq_${'B'.repeat(26)}`,
  name: 'Flat 402 from the PDF',
  source: 'upload',
  sourceRef: null,
  status: 'review',
  cartedAt: null,
  createdAt: '2026-11-07T05:00:00.000Z',
  updatedAt: '2026-11-07T05:00:00.000Z',
  expectedRows: null,
  buyerOrgId: null,
  procurementContextId: null,
  sourceMediaId: MEDIA,
  rows,
});

describe('a PDF chosen to upload (B9)', () => {
  it('is told apart from a workbook, kept as a PDF, up to Media’s 10 MB', () => {
    expect(pdf.isBoqPdf({ name: 'BOQ.PDF' })).toBe(true);
    expect(pdf.isBoqPdf({ name: 'boq', type: 'application/pdf' })).toBe(true);
    expect(pdf.isBoqPdf({ name: 'boq.xlsx', type: 'application/octet-stream' })).toBe(false);
    expect(file.sourceTypeOf('site.pdf')).toBe('application/pdf');
    expect(file.BOQ_SOURCE_TYPES).toContain('application/pdf');
    expect(file.maxSourceBytes('application/pdf')).toBe(10 * 1024 * 1024);
    expect(file.maxSourceBytes('text/csv')).toBe(file.MAX_BOQ_BYTES);
  });

  it('checks the request again: a name and the buyer’s uploaded file', () => {
    expect(pdf.parsePdfRead({ name: ' Flat 402 ', sourceMediaId: MEDIA })).toEqual({
      ok: true,
      value: { name: 'Flat 402', sourceMediaId: MEDIA },
    });
    expect(pdf.parsePdfRead({ name: ' ', sourceMediaId: MEDIA })).toEqual({
      ok: false,
      error: 'boq_name',
    });
    expect(pdf.parsePdfRead({ name: 'x'.repeat(81), sourceMediaId: MEDIA })).toMatchObject({
      error: 'boq_name',
    });
    expect(pdf.parsePdfRead({ name: 'Flat', sourceMediaId: 'med_bad' })).toEqual({
      ok: false,
      error: 'form',
    });
    expect(pdf.parsePdfRead({ name: 'Flat', sourceMediaId: MEDIA, rows: [] })).toMatchObject({
      ok: false,
    });
  });

  it('says why no BOQ was made, always with the way to type the rows instead', () => {
    for (const reason of ['disabled', 'quota', 'refused', 'invalid_output', 'failed', 'odd']) {
      expect(pdf.pdfReasonText(reason, 'en'), reason).toMatch(/type or paste the rows instead./i);
    }
    expect(pdf.pdfReasonText('disabled', 'en')).toMatch(/^Reading PDFs is switched off/);
    expect(pdf.pdfReasonText('upload', 'en')).toContain('under 10 MB');
    expect(boqs.boqErrorText('BOQ_PDF_EMPTY', 'en')).toMatch(/^No BOQ rows could be read/);
    expect(pdf.pdfReasonText('quota', 'hi')).not.toBe(pdf.pdfReasonText('quota', 'en'));
  });

  it('explains on the upload page that the rows come back as drafts', () => {
    const html = renderToStaticMarkup(
      <BoqPdfReader
        file={new File(['%PDF-1.7'], 'boq.pdf', { type: 'application/pdf' })}
        name="Flat 402"
        sourceDays={365}
        maxRows={200}
      />,
    );
    expect(html).toContain('Have the AI read this PDF');
    expect(html).toContain('Each row comes back as a draft with its page');
    expect(html).toContain('None is matched or goes in your cart until you accept it');
    expect(html).toContain('You can always type or paste the rows instead.');
    expect(html).toContain('kept with the BOQ for 365 days, for you alone');
    expect(html).toMatch(/<button type="button" class="[^"]+">Read the PDF<\/button>/);
  });
});

describe('a BOQ’s draft rows under review (B9)', () => {
  it('offers accepting as read only a draft with a quantity, not left out', () => {
    expect(pdf.canAcceptDraft(draft(2))).toBe(true);
    expect(pdf.canAcceptDraft(ambiguous)).toBe(false);
    expect(pdf.canAcceptDraft(draft(2, { review: [] }))).toBe(false);
    const leftOut = draft(2, { match: { ...draft(2).match, status: 'left_out' } });
    expect(pdf.canAcceptDraft(leftOut)).toBe(false);
    expect(pdf.draftsToReview([draft(2), ambiguous, leftOut, draft(4, { review: [] })])).toBe(2);
  });

  it('says a draft saved unchanged was accepted as read, and keeps drafts from the assist', () => {
    const unchanged = { before: {}, after: {}, actorId: 'u', correctedAt: '' };
    expect(boqs.correctionText(unchanged, 'en')).toBe('accepted as read');
    expect(boqs.canAssist(boq([draft(2), ambiguous]))).toBe(false);
    expect(boqs.canAssist(boq([draft(2, { review: [] })]))).toBe(true);
    expect(boqs.awaitsReview(draft(2))).toBe(true);
  });

  it('shows each draft’s page and confidence, and an accept form with its values unchanged', () => {
    const html = renderToStaticMarkup(<BoqReview boq={boq([ambiguous, draft(2)])} />);
    expect(html).toContain('Read from PDF page 2, written as: Wall putty · 20 kg · 4 · bags');
    expect(html).toContain('(read with 88% confidence)');
    expect(html).toContain('A draft the AI read from the PDF.');
    // Row 2 only: row 1's quantity reads two ways and is the buyer's to give.
    expect((html.match(/name="accept" value="1"/g) ?? []).length).toBe(1);
    expect(html).toContain('name="quantity" value="4"');
    expect(html).toContain('name="room" value="Living room"');
    expect(html).toContain('Accept as read<span class="sr-only">: row 2</span>');
  });
});
