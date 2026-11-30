'use server';
// The buying side records what arrived of a delivery and decides held goods
// (docs/design/goods-receiving.md R3, R7; plan TD-10): a person on their own order's page, a
// business's receiver or approver on the business's receiving page. core-api checks whose order
// it is and who may act; the page comes back with what happened. Each submission carries its own
// idempotency key, so a resubmitted form never counts the goods twice. FS-02: a receipt corrected
// as a new version with its reason (R4), from either page.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID } from '../../../../lib/account/orders';
import {
  businessReceivingHref,
  correctionReason,
  DISPATCH_ID,
  inspectionFrom,
  noticeOfCode,
  ORDER_ID,
  ORG_ID,
  RECEIPT_ID,
  receiptFrom,
  type ReceivingNotice,
} from '../../../../lib/account/receiving';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

/** Where the form came from: a person's order page, or a business's receiving page. */
function placeOf(form: FormData) {
  const orderId = String(form.get('orderId') ?? '');
  const checkoutId = String(form.get('checkoutId') ?? '');
  const orgId = String(form.get('orgId') ?? '');
  if (!ORDER_ID.test(orderId)) redirect('/account/orders');
  if (ORG_ID.test(orgId)) {
    const page = businessReceivingHref(orgId, orderId);
    return { orderId, orgId, checkoutId: null, page, anchor: '#receiving' };
  }
  if (!CHECKOUT_ID.test(checkoutId)) redirect('/account/orders');
  return {
    orderId,
    orgId: null,
    checkoutId,
    page: `/account/orders/${checkoutId}`,
    anchor: `#receiving-${orderId}`,
  };
}

/** M4: the key the form was shown with, so a double submit is sent once. */
const keyFrom = (form: FormData) => String(form.get('idempotencyKey') ?? '');

const back = (page: string, anchor: string, receiving: ReceivingNotice): never =>
  redirect(
    `${page}${page.includes('?') ? '&' : '?'}${new URLSearchParams({ receiving })}${anchor}`,
  );

export async function recordReceipt(form: FormData) {
  const place = placeOf(form);
  const customer = await requireCustomer(place.page);
  const dispatchId = String(form.get('dispatchId') ?? '');
  const lineNos = String(form.get('lineNos') ?? '')
    .split(',')
    .filter((n) => /^\d{1,4}$/.test(n))
    .map(Number);
  const read = receiptFrom(form, lineNos, new Date());
  if (!read || (dispatchId && !DISPATCH_ID.test(dispatchId))) {
    return back(place.page, place.anchor, 'invalid');
  }
  const body = { ...read, ...(dispatchId ? { dispatchId } : {}) };
  const header = { 'idempotency-key': keyFrom(form) };
  const api = coreApi(customer.token);
  const { data, error } = place.orgId
    ? await api.POST('/v1/orgs/{orgId}/receiving/{orderId}/receipts', {
        params: { path: { orgId: place.orgId, orderId: place.orderId }, header },
        body,
      })
    : await api.POST('/v1/checkouts/{id}/orders/{orderId}/receipts', {
        params: { path: { id: place.checkoutId!, orderId: place.orderId }, header },
        body,
      });
  return back(place.page, place.anchor, data ? 'received' : noticeOfCode(errorCode(error)));
}

/** R4: the receipt's figures as they should have been, with why; a new version replaces it. */
export async function correctReceipt(form: FormData) {
  const place = placeOf(form);
  const customer = await requireCustomer(place.page);
  const receiptId = String(form.get('receiptId') ?? '');
  const lineNos = String(form.get('lineNos') ?? '')
    .split(',')
    .filter((n) => /^\d{1,4}$/.test(n))
    .map(Number);
  const read = receiptFrom(form, lineNos, new Date());
  if (!read || !RECEIPT_ID.test(receiptId)) return back(place.page, place.anchor, 'invalid');
  const reason = correctionReason(form);
  if (!reason) return back(place.page, place.anchor, 'reason');
  const body = { ...read, reason };
  const header = { 'idempotency-key': keyFrom(form) };
  const api = coreApi(customer.token);
  const { data, error } = place.orgId
    ? await api.POST('/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections', {
        params: { path: { orgId: place.orgId, orderId: place.orderId, receiptId }, header },
        body,
      })
    : await api.POST('/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/corrections', {
        params: { path: { id: place.checkoutId!, orderId: place.orderId, receiptId }, header },
        body,
      });
  return back(place.page, place.anchor, data ? 'corrected' : noticeOfCode(errorCode(error)));
}

export async function inspectReceipt(form: FormData) {
  const place = placeOf(form);
  const customer = await requireCustomer(place.page);
  const receiptId = String(form.get('receiptId') ?? '');
  const read = inspectionFrom(form);
  if (!read || !RECEIPT_ID.test(receiptId)) return back(place.page, place.anchor, 'invalid');
  const header = { 'idempotency-key': keyFrom(form) };
  const api = coreApi(customer.token);
  const { data, error } = place.orgId
    ? await api.POST('/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/inspections', {
        params: { path: { orgId: place.orgId, orderId: place.orderId, receiptId }, header },
        body: read,
      })
    : await api.POST('/v1/checkouts/{id}/orders/{orderId}/receipts/{receiptId}/inspections', {
        params: { path: { id: place.checkoutId!, orderId: place.orderId, receiptId }, header },
        body: read,
      });
  return back(place.page, place.anchor, data ? 'inspected' : noticeOfCode(errorCode(error)));
}
