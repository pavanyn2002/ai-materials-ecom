'use server';
// A business's purchase orders (docs/design/purchasing.md §9; TD-06): amend one (the date
// wanted, the buyer's terms and instructions) or cancel it, while nothing is dispatched. Each
// makes the business the session's (core-api acts for the active organisation and decides again
// who may do what), calls core-api as the customer and comes back with a code (W5).
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../../../../lib/account/messages';
import {
  parseAmendment,
  parseCancelReason,
  parsePurchaseOrderStep,
  purchaseOrderHref,
} from '../../../../../lib/account/purchase-orders';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const back = (path: string, params: Record<string, string>): never =>
  redirect(`${path}&${new URLSearchParams(params).toString()}`);
const notice = (path: string, code: NoticeCode) => back(path, { notice: code });

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** P19: the next revision, on the revision the page showed. */
export async function amendPurchaseOrder(form: FormData) {
  const parsed = parsePurchaseOrderStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, purchaseOrderId, revision } = parsed.value;
  const page = purchaseOrderHref(orgId, purchaseOrderId);
  const change = parseAmendment(form);
  if (!change.ok) return back(page, { error: change.error });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/amend',
    { params: { path: { orgId, purchaseOrderId } }, body: { revision, ...change.value } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'po_amended');
}

/** P19: every quantity of it cancelled, by the order's own cancellation and refund. */
export async function cancelPurchaseOrder(form: FormData) {
  const parsed = parsePurchaseOrderStep(form);
  if (!parsed.ok) redirect(BOQS);
  const { orgId, purchaseOrderId, revision } = parsed.value;
  const page = purchaseOrderHref(orgId, purchaseOrderId);
  const reason = parseCancelReason(form);
  if (!reason.ok) return back(page, { error: 'po_reason' });
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/cancel',
    { params: { path: { orgId, purchaseOrderId } }, body: { revision, reason: reason.value } },
  );
  if (!data) return back(page, { error: errorCode(error) });
  notice(page, 'po_cancelled');
}
