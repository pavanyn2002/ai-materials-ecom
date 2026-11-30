'use server';
// A business records a supplier's invoice, credit note or quotation it was handed (docs/design/
// invoice-matching.md M6, M9; procurement-screens.md, FS-02): the uploaded file read by AI into a
// draft to check, the checked document saved as a draft and confirmed at once when ticked so, a
// draft confirmed on the version shown, or a document withdrawn with a reason. An order's
// documents are its receivers' (`org:purchases:receive`), quotations its purchasers'
// (`org:purchases:prepare`). The business is made the session's (core-api acts for the active
// organisation and decides again who may do what), each write calls core-api as the customer and
// the page comes back with a code. Nothing here pays or issues anything.
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import { matchingHref, ORDER_ID } from '../../../../../lib/account/matching';
import { OUTSIDE_PO_ID, outsideOrderHref } from '../../../../../lib/account/outside-purchases';
import { errorCode } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  DOCUMENT_ID,
  MAX_REASON,
  MEDIA_ID,
  NO_DRAFT_KEYS,
  quotationsHref,
  readDocumentForm,
  type DocumentDraft,
  type DocumentPlace,
  type ExtractAnswer,
  type ReadMessage,
} from '../../../../../lib/account/supplier-documents';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const ATTEMPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/**
 * The business and, for an order's document, the order (or, FG-23, the outside order); the page
 * each comes back to.
 */
async function context(form: FormData) {
  const orgId = text(form, 'orgId');
  const orderId = text(form, 'orderId');
  const outsidePoId = text(form, 'outsidePoId');
  if (
    !ORG_ID.test(orgId) ||
    (orderId && !ORDER_ID.test(orderId)) ||
    (outsidePoId && !OUTSIDE_PO_ID.test(outsidePoId))
  ) {
    redirect(BOQS);
  }
  const page = outsidePoId
    ? outsideOrderHref(orgId, outsidePoId)
    : orderId
      ? matchingHref(orgId, orderId)
      : quotationsHref(orgId);
  const customer = await requireCustomer(page);
  const { acting } = await boqOrgsOf(customer.token, orgId);
  if (!acting) redirect(BOQS);
  const anchor = outsidePoId ? '#invoices' : orderId ? '#match-documents' : '#quotations';
  const back = (params: Record<string, string>): never =>
    redirect(`${page}&${new URLSearchParams(params).toString()}${anchor}`);
  return {
    api: coreApi(customer.token),
    orgId,
    orderId: orderId || null,
    outsidePoId: outsidePoId || null,
    back,
  };
}

/** What the reading form shows: the file read, and the reading or why there is none. */
export interface ReadState {
  fileId: string | null;
  extractionId: string | null;
  draft: DocumentDraft | null;
  /** Why there is no reading, as a message key of the documents' catalogue. */
  message: ReadMessage | null;
}

/** M9: the uploaded file read by AI into a draft to check; nothing is saved but the reading. */
export async function readSupplierDocument(_prev: ReadState, form: FormData): Promise<ReadState> {
  const { api, orgId, orderId, outsidePoId } = await context(form);
  const fileId = text(form, 'fileId');
  if (!MEDIA_ID.test(fileId)) {
    return { fileId: null, extractionId: null, draft: null, message: 'uploadFirst' };
  }
  const kind =
    orderId || outsidePoId
      ? text(form, 'kind') === 'credit_note'
        ? 'credit_note'
        : 'invoice'
      : 'quotation';
  const res = outsidePoId
    ? await api.POST('/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents/extract', {
        params: { path: { orgId, poId: outsidePoId } },
        body: { fileId, kind },
      })
    : orderId
      ? await api.POST('/v1/orgs/{orgId}/matching/{orderId}/documents/extract', {
          params: { path: { orgId, orderId } },
          body: { fileId, kind },
        })
      : await api.POST('/v1/orgs/{orgId}/quotations/extract', {
          params: { path: { orgId } },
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
      message: waiting ? 'readWaiting' : 'readFailed',
    };
  }
  if (answer.draft === null) {
    return { fileId, extractionId: null, draft: null, message: NO_DRAFT_KEYS[answer.reason] };
  }
  return {
    fileId,
    extractionId: answer.draft.extractionId,
    draft: answer.draft.draft,
    message: null,
  };
}

/** M6: the checked document saved as a draft, and confirmed at once when ticked so. */
export async function recordSupplierDocument(form: FormData) {
  const { api, orgId, orderId, outsidePoId, back } = await context(form);
  const attempt = text(form, 'attempt');
  if (!ATTEMPT.test(attempt)) return back({ error: 'document_form' });
  let place: DocumentPlace = { kind: 'quotation' };
  if (outsidePoId) {
    const view = await api.GET('/v1/orgs/{orgId}/outside-purchase-orders/{poId}', {
      params: { path: { orgId, poId: outsidePoId } },
    });
    if (!view.data) return back({ error: errorCode(view.error) });
    place = { kind: 'order', lines: view.data.order.lines };
  } else if (orderId) {
    const view = await api.GET('/v1/orgs/{orgId}/matching/{orderId}', {
      params: { path: { orgId, orderId } },
    });
    if (!view.data) return back({ error: errorCode(view.error) });
    place = { kind: 'order', lines: view.data.lines };
  }
  const read = readDocumentForm(form, place);
  if (!read.ok) return back({ error: 'document_form' });
  const header = { 'idempotency-key': attempt };
  const made = outsidePoId
    ? await api.POST('/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents', {
        params: { path: { orgId, poId: outsidePoId }, header },
        body: read.body,
      })
    : orderId
      ? await api.POST('/v1/orgs/{orgId}/matching/{orderId}/documents', {
          params: { path: { orgId, orderId }, header },
          body: read.body,
        })
      : await api.POST('/v1/orgs/{orgId}/quotations', {
          params: { path: { orgId }, header },
          body: read.body,
        });
  if (!made.data) return back({ error: errorCode(made.error) });
  if (form.get('checked') !== 'on') return back({ documents: 'recorded' });
  const done = await confirm(api, orgId, orderId, made.data.id, made.data.version, outsidePoId);
  if (!done.data) return back({ error: errorCode(done.error) });
  back({ documents: 'confirmed' });
}

function confirm(
  api: ReturnType<typeof coreApi>,
  orgId: string,
  orderId: string | null,
  documentId: string,
  version: number,
  outsidePoId: string | null = null,
) {
  const body = { version };
  if (outsidePoId) {
    return api.POST(
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents/{documentId}/confirm',
      { params: { path: { orgId, poId: outsidePoId, documentId } }, body },
    );
  }
  return orderId
    ? api.POST('/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/confirm', {
        params: { path: { orgId, orderId, documentId } },
        body,
      })
    : api.POST('/v1/orgs/{orgId}/quotations/{documentId}/confirm', {
        params: { path: { orgId, documentId } },
        body,
      });
}

/** The document and the version the page showed; null when the form does not name them. */
function shown(form: FormData): { documentId: string; version: number } | null {
  const documentId = text(form, 'documentId');
  const version = Number(text(form, 'version'));
  if (!DOCUMENT_ID.test(documentId) || !Number.isInteger(version) || version < 1) return null;
  return { documentId, version };
}

/** M6: a draft confirmed on the version shown, once the person ticks that they checked it. */
export async function confirmSupplierDocument(form: FormData) {
  const { api, orgId, orderId, outsidePoId, back } = await context(form);
  const doc = shown(form);
  if (!doc) return back({ error: 'document_form' });
  if (form.get('checked') !== 'on') return back({ error: 'document_check' });
  const res = await confirm(api, orgId, orderId, doc.documentId, doc.version, outsidePoId);
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ documents: 'confirmed' });
}

/** M6: a document withdrawn with a reason (record it again to correct it). */
export async function withdrawSupplierDocument(form: FormData) {
  const { api, orgId, orderId, outsidePoId, back } = await context(form);
  const doc = shown(form);
  if (!doc) return back({ error: 'document_form' });
  const reason = text(form, 'reason');
  if (reason.length < 3 || reason.length > MAX_REASON) return back({ error: 'document_reason' });
  const body = { version: doc.version, reason };
  if (outsidePoId) {
    const res = await api.POST(
      '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/documents/{documentId}/withdraw',
      { params: { path: { orgId, poId: outsidePoId, documentId: doc.documentId } }, body },
    );
    if (!res.data) return back({ error: errorCode(res.error) });
    return back({ documents: 'withdrawn' });
  }
  const res = orderId
    ? await api.POST('/v1/orgs/{orgId}/matching/{orderId}/documents/{documentId}/withdraw', {
        params: { path: { orgId, orderId, documentId: doc.documentId } },
        body,
      })
    : await api.POST('/v1/orgs/{orgId}/quotations/{documentId}/withdraw', {
        params: { path: { orgId, documentId: doc.documentId } },
        body,
      });
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ documents: 'withdrawn' });
}
