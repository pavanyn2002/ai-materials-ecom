'use server';
// The seller's own invoices and credit notes against a business's purchase order
// (docs/design/invoice-matching.md M6, M9; plan TD-15): its uploaded document read by AI into
// a draft it checks, saved as a draft, confirmed once checked, or withdrawn. Owners act
// (seller-hub.md Q4); each calls core-api as the seller, which checks the order is its own, and
// comes back to the order with a code. Nothing here pays or issues anything.
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import {
  DOCUMENT_ID,
  MEDIA_ID,
  NO_DRAFT,
  readInvoiceForm,
  type ExtractAnswer,
  type InvoiceDraft,
} from '../../lib/invoices';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { coreApi, requireOwner } from '../../lib/session';

/** core-api's FILE_INVALID has the invoice's own words here (Tally's file keeps its own). */
const invoiceError = (code: string) => (code === 'FILE_INVALID' ? 'invoice_file' : code);

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  const page = `/seller-orders/${id}`;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(page, params)}#invoices`);
  return { api: coreApi(seller.token), orgId: seller.org.id, id, back };
}

/** What the reading form shows: the file, and the reading or why there is none. */
export interface ReadState {
  fileId: string | null;
  extractionId: string | null;
  draft: InvoiceDraft | null;
  message: string | null;
}

/** M9: the uploaded document read by AI into a draft to check; nothing is saved but the reading. */
export async function readInvoice(_prev: ReadState, form: FormData): Promise<ReadState> {
  const { api, orgId, id } = await context(form);
  const fileId = String(form.get('fileId') ?? '');
  if (!MEDIA_ID.test(fileId)) {
    return { fileId: null, extractionId: null, draft: null, message: 'Upload the invoice first.' };
  }
  const kind = form.get('kind') === 'credit_note' ? 'credit_note' : 'invoice';
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoices/extract', {
    params: { path: { orgId, id } },
    body: { fileId, kind },
  });
  // The answer is a draft with its meta, or none with why (G6).
  const answer = res.data as unknown as ExtractAnswer | undefined;
  if (!answer) {
    // A photo is read once its copy without location data is made, a moment after the upload.
    const waiting = errorCode(res.error) === 'PHOTO_NOT_READY';
    return {
      fileId,
      extractionId: null,
      draft: null,
      message: waiting
        ? 'The photo is still being prepared. Read it again in a moment, or type it in.'
        : 'The invoice could not be read just now. Type it in.',
    };
  }
  if (answer.draft === null) {
    return { fileId, extractionId: null, draft: null, message: NO_DRAFT[answer.reason] };
  }
  return {
    fileId,
    extractionId: answer.draft.extractionId,
    draft: answer.draft.draft,
    message: null,
  };
}

/** M6: the checked invoice saved as a draft, and confirmed at once when the seller ticks so. */
export async function recordInvoice(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const view = await api.GET('/v1/orgs/{orgId}/seller-orders/{id}/matching', {
    params: { path: { orgId, id } },
  });
  if (!view.data) return back({ error: errorCode(view.error) });
  const read = readInvoiceForm(form, view.data.lines);
  if ('problem' in read) return back({ error: 'invoice_form' });
  const made = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoices', {
    params: { path: { orgId, id }, header: { 'idempotency-key': randomUUID() } },
    body: read.body,
  });
  if (!made.data) return back({ error: invoiceError(errorCode(made.error)) });
  if (form.get('checked') !== 'on') return back({ notice: 'invoice_recorded' });
  const done = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoices/{documentId}/confirm', {
    params: { path: { orgId, id, documentId: made.data.id } },
    body: { version: made.data.version },
  });
  if (!done.data) return back({ error: errorCode(done.error) });
  back({ notice: 'invoice_confirmed' });
}

/** M6: a draft confirmed on the version shown, once the seller ticks that it checked it. */
export async function confirmInvoice(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const documentId = String(form.get('documentId') ?? '');
  const version = Number(form.get('version'));
  if (!DOCUMENT_ID.test(documentId) || !Number.isInteger(version))
    return back({ error: 'GENERIC' });
  if (form.get('checked') !== 'on') return back({ error: 'invoice_check' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoices/{documentId}/confirm', {
    params: { path: { orgId, id, documentId } },
    body: { version },
  });
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ notice: 'invoice_confirmed' });
}

/** M6: the seller's own document withdrawn with a reason (record it again to correct it). */
export async function withdrawInvoice(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const documentId = String(form.get('documentId') ?? '');
  const version = Number(form.get('version'));
  const reason = String(form.get('reason') ?? '').trim();
  if (!DOCUMENT_ID.test(documentId) || !Number.isInteger(version))
    return back({ error: 'GENERIC' });
  if (reason.length < 3 || reason.length > 500) return back({ error: 'NOTE_REQUIRED' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoices/{documentId}/withdraw', {
    params: { path: { orgId, id, documentId } },
    body: { version, reason },
  });
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ notice: 'invoice_withdrawn' });
}
