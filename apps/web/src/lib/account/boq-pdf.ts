// A BOQ read from a PDF by the AI (docs/design/boq.md B9; TD-02 item 5): which chosen file is a
// PDF, the form the server action checks again, the AI's answer in words when it made no BOQ
// (always with the way to type the rows instead), and which draft rows the buyer may accept as
// read. Pure, so unit-tested; the uploader (boq-pdf-reader.tsx) and the review (boq-view.tsx) render them.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountBoqs } from '../../i18n/messages/lib-account-boqs';
import { MAX_BOQ_NAME, maxSourceBytes } from './boq-file';
import { CONTEXT_ID, ORG_ID } from './boq-owners';
import { MEDIA_ID } from './boqs';
import type { BoqRowView } from './types';

export const PDF_TYPE = 'application/pdf';
/** B9: Media's `boq_source` PDF limit (purposes.ts), larger than a workbook's 1 MB read here. */
export const MAX_BOQ_PDF_BYTES = maxSourceBytes(PDF_TYPE);

/** Whether a chosen file is a PDF, for the AI to read rather than the browser. */
export const isBoqPdf = (file: { name: string; type?: string }) =>
  file.type === PDF_TYPE || file.name.toLowerCase().endsWith('.pdf');

/** What `readBoqPdf` (actions.ts) answers the uploader. */
export type PdfReadAnswer =
  { ok: true; id: string } | { ok: false; reason: string } | { ok: false; error: string };

const PdfRead = z.strictObject({
  name: z.string().trim().min(1).max(MAX_BOQ_NAME),
  sourceMediaId: z.string().regex(MEDIA_ID),
  /** B11: the business it is for, and perhaps its site; none for the customer's own. */
  orgId: z.string().regex(ORG_ID).optional(),
  contextId: z.string().regex(CONTEXT_ID).optional(),
});
export type PdfRead = z.infer<typeof PdfRead>;

/** The uploader's request, checked again on the server: the BOQ's name and the uploaded PDF. */
export function parsePdfRead(
  input: unknown,
): { ok: true; value: PdfRead } | { ok: false; error: string } {
  const parsed = PdfRead.safeParse(input);
  if (parsed.success) return { ok: true, value: parsed.data };
  const named = z.object({ name: z.string().trim().min(1).max(MAX_BOQ_NAME) }).safeParse(input);
  return { ok: false, error: named.success ? 'form' : 'boq_name' };
}

/**
 * Why no BOQ was made, in words (G6): the AI switched off, its day's reads used, its answer
 * unusable, or it failed; each says the rows can be typed or pasted instead.
 */
export function pdfReasonText(reason: string, locale: Locale): string {
  const key = `pdf.${reason}`;
  return translator(locale, libAccountBoqs)(hasKey(libAccountBoqs, key) ? key : 'pdf.failed');
}

/**
 * B9: a draft row the buyer may accept as read in one step: read from the PDF, not left out, and
 * with a quantity (one that reads two ways, or none, is theirs to give in the correction).
 */
export const canAcceptDraft = (row: Pick<BoqRowView, 'review' | 'quantity' | 'match'>) =>
  row.review.includes('pdf_draft') && row.quantity !== null && row.match.status !== 'left_out';

/** B9: rows read from the PDF the buyer has yet to look at. */
export const draftsToReview = (rows: readonly Pick<BoqRowView, 'review' | 'match'>[]) =>
  rows.filter((r) => r.review.includes('pdf_draft') && r.match.status !== 'left_out').length;
