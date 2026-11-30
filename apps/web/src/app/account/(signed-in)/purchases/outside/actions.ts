'use server';
// A business's purchases from suppliers outside the platform (docs/design/off-platform-purchases.md
// §6; FG-23): add or archive a supplier; draft an order from typed lines or a BOQ's rows, edit the
// draft, ask for its approval, issue, cancel or close it; record what arrived; accept a difference
// the match found; record or void a payment; and enter a site's opening stock. Each makes the
// business the session's (core-api acts for the active organisation and decides again who may do
// what), calls core-api as the customer and comes back with a code. Nothing here moves money.
import { redirect } from 'next/navigation';
import { ORG_ID } from '../../../../../lib/account/boq-owners';
import { errorCode } from '../../../../../lib/account/messages';
import {
  OUTSIDE_PO_ID,
  outsideHref,
  outsideOrderHref,
  parseBoqRows,
  parseDraftTerms,
  parseLines,
  parsePayment,
  parseReason,
  parseReceiptLines,
  parseSupplier,
  PAYMENT_ID,
  SUPPLIER_ID,
  UNITS,
} from '../../../../../lib/account/outside-purchases';
import { siteStockHref } from '../../../../../lib/account/site-stock';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

const BOQS = '/account/boqs';
const ATTEMPT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITE_ID = /^pcx_[0-9A-HJKMNP-TV-Z]{26}$/;
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (path: string, params: Record<string, string>, anchor = ''): never =>
  redirect(
    `${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams(params).toString()}${anchor}`,
  );

/** The customer acting for the business: it is made the session's, or the page is left. */
async function acting(orgId: string, from: string) {
  const customer = await requireCustomer(from);
  const { acting: org } = await boqOrgsOf(customer.token, orgId);
  if (!org) redirect(BOQS);
  return coreApi(customer.token);
}

/** The business named by the form, or away to the BOQs. */
function orgOf(form: FormData): string {
  const orgId = text(form, 'orgId');
  if (!ORG_ID.test(orgId)) redirect(BOQS);
  return orgId;
}

/** The business and the order named by the form, with the order's page and version shown. */
function orderOf(form: FormData) {
  const orgId = orgOf(form);
  const poId = text(form, 'poId');
  if (!OUTSIDE_PO_ID.test(poId)) redirect(outsideHref(orgId));
  const version = Number(text(form, 'version'));
  return { orgId, poId, version, page: outsideOrderHref(orgId, poId) };
}

const keyed = (form: FormData) => {
  const attempt = text(form, 'attempt');
  return ATTEMPT.test(attempt) ? { 'idempotency-key': attempt } : null;
};

/** O-S1: a supplier added. */
export async function addOutsideSupplier(form: FormData) {
  const orgId = orgOf(form);
  const page = outsideHref(orgId);
  const parsed = parseSupplier(form);
  if (!parsed.ok) return back(page, { error: parsed.error }, '#suppliers');
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/outside-suppliers', {
    params: { path: { orgId } },
    body: parsed.value,
  });
  if (!data) return back(page, { error: errorCode(error) }, '#suppliers');
  back(page, { notice: 'supplier_added' }, '#suppliers');
}

/** O-S1: a supplier archived on the version shown. */
export async function archiveOutsideSupplier(form: FormData) {
  const orgId = orgOf(form);
  const page = outsideHref(orgId);
  const supplierId = text(form, 'supplierId');
  const version = Number(text(form, 'version'));
  if (!SUPPLIER_ID.test(supplierId) || !Number.isInteger(version)) redirect(page);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-suppliers/{supplierId}/archive',
    { params: { path: { orgId, supplierId } }, body: { version } },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#suppliers');
  back(page, { notice: 'supplier_archived' }, '#suppliers');
}

/** O-P1: a draft from the form's lines. */
export async function draftOutsideOrder(form: FormData) {
  const orgId = orgOf(form);
  const page = outsideHref(orgId);
  const header = keyed(form);
  const terms = parseDraftTerms(form);
  const lines = parseLines(form, Number(text(form, 'rows')) || 0);
  if (!header || !terms.ok || !lines.ok) return back(page, { error: 'OUTSIDE_PO_INVALID' }, '#new');
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/outside-purchase-orders', {
    params: { path: { orgId }, header },
    body: { ...terms.value, lines: lines.value },
  });
  if (!data) return back(page, { error: errorCode(error) }, '#new');
  back(outsideOrderHref(orgId, data.order.id), { notice: 'drafted' });
}

/** O-P2: a draft from a BOQ's rows; its rates are typed on the draft. */
export async function draftOutsideFromBoq(form: FormData) {
  const orgId = orgOf(form);
  const page = outsideHref(orgId);
  const header = keyed(form);
  const supplierId = text(form, 'supplierId');
  const contextId = text(form, 'contextId');
  const rows = parseBoqRows(form);
  if (!header || !SUPPLIER_ID.test(supplierId) || !SITE_ID.test(contextId) || !rows.ok) {
    return back(page, { error: 'OUTSIDE_PO_INVALID' }, '#boq');
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/outside-purchase-orders', {
    params: { path: { orgId }, header },
    body: { supplierId, contextId, fromBoq: rows.value },
  });
  if (!data) return back(page, { error: errorCode(error) }, '#boq');
  back(outsideOrderHref(orgId, data.order.id), { notice: 'drafted' }, '#edit');
}

/** O-P3: the draft written again whole, on the version shown. */
export async function reviseOutsideOrder(form: FormData) {
  const { orgId, poId, version, page } = orderOf(form);
  const terms = parseDraftTerms(form);
  const lines = parseLines(form, Number(text(form, 'rows')) || 0);
  if (!terms.ok || !lines.ok) return back(page, { error: 'OUTSIDE_PO_INVALID' }, '#edit');
  const api = await acting(orgId, page);
  const { data, error } = await api.PUT('/v1/orgs/{orgId}/outside-purchase-orders/{poId}', {
    params: { path: { orgId, poId } },
    body: { ...terms.value, lines: lines.value, version },
  });
  if (!data) return back(page, { error: errorCode(error) }, '#edit');
  back(page, { notice: 'saved' });
}

/** O-P4: approval asked for, under the business's purchase policy. */
export async function askOutsideApproval(form: FormData) {
  const { orgId, poId, version, page } = orderOf(form);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/approval',
    { params: { path: { orgId, poId } }, body: { version } },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#steps');
  back(page, { notice: 'asked' }, '#steps');
}

/** O-P3 to O-P5: the draft issued (numbered, committed to the site's budgets). */
export async function issueOutsideOrder(form: FormData) {
  const { orgId, poId, version, page } = orderOf(form);
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/outside-purchase-orders/{poId}/issue', {
    params: { path: { orgId, poId } },
    body: { version },
  });
  if (!data) return back(page, { error: errorCode(error) }, '#steps');
  back(page, { notice: 'issued' });
}

/** O-P3: cancelled, or its rest closed, with a reason. */
export async function endOutsideOrder(form: FormData) {
  const { orgId, poId, version, page } = orderOf(form);
  const reason = parseReason(form);
  if (!reason) return back(page, { error: 'reason' }, '#end');
  const how = text(form, 'how') === 'close' ? 'close' : 'cancel';
  const api = await acting(orgId, page);
  const body = { version, reason };
  const params = { path: { orgId, poId } };
  const res =
    how === 'close'
      ? await api.POST('/v1/orgs/{orgId}/outside-purchase-orders/{poId}/close', { params, body })
      : await api.POST('/v1/orgs/{orgId}/outside-purchase-orders/{poId}/cancel', { params, body });
  if (!res.data) return back(page, { error: errorCode(res.error) }, '#end');
  back(page, { notice: how === 'close' ? 'closed' : 'cancelled' });
}

/** O-R1: what arrived, line by line. */
export async function recordOutsideReceipt(form: FormData) {
  const { orgId, poId, page } = orderOf(form);
  const header = keyed(form);
  const lineNos = text(form, 'lineNos')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  const lines = parseReceiptLines(form, lineNos);
  const at = text(form, 'receivedAt');
  const receivedAt = new Date(at.length === 16 ? `${at}:00+05:30` : at);
  if (!header || !lines.ok || Number.isNaN(receivedAt.getTime())) {
    return back(page, { error: 'RECEIPT_INVALID' }, '#receive');
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/receipts',
    {
      params: { path: { orgId, poId }, header },
      body: {
        receivedAt: receivedAt.toISOString(),
        deliveryNote: text(form, 'deliveryNote') || null,
        vehicleNumber: text(form, 'vehicleNumber') || null,
        lines: lines.value,
      },
    },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#receive');
  back(page, { notice: 'received' }, '#lines');
}

/** O-I3: a difference the match found, accepted for its figures with a reason. */
export async function overrideOutsideFinding(form: FormData) {
  const { orgId, poId, page } = orderOf(form);
  const reason = parseReason(form);
  const findingKey = text(form, 'findingKey');
  const fingerprint = text(form, 'fingerprint');
  if (!reason || !findingKey || !/^[0-9a-f]{1,64}$/.test(fingerprint)) {
    return back(page, { error: 'reason' }, '#match');
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/overrides',
    { params: { path: { orgId, poId } }, body: { findingKey, fingerprint, reason } },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#match');
  back(page, { notice: 'overridden' }, '#match');
}

/** O-M1: a payment the business made, recorded. */
export async function recordOutsidePayment(form: FormData) {
  const { orgId, poId, page } = orderOf(form);
  const header = keyed(form);
  const parsed = parsePayment(form);
  if (!header || !parsed.ok) return back(page, { error: 'PAYMENT_INVALID' }, '#payments');
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/payments',
    { params: { path: { orgId, poId }, header }, body: parsed.value },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#payments');
  const warned = data.warnings.includes('cash_over_limit');
  back(page, { notice: 'paid', ...(warned ? { warning: 'cash' } : {}) }, '#payments');
}

/** O-M1: a payment recorded in error, voided with a reason. */
export async function voidOutsidePayment(form: FormData) {
  const { orgId, poId, page } = orderOf(form);
  const paymentId = text(form, 'paymentId');
  const reason = parseReason(form);
  if (!PAYMENT_ID.test(paymentId) || !reason) return back(page, { error: 'reason' }, '#payments');
  const api = await acting(orgId, page);
  const { data, error } = await api.POST(
    '/v1/orgs/{orgId}/outside-purchase-orders/{poId}/payments/{paymentId}/void',
    { params: { path: { orgId, poId, paymentId } }, body: { reason } },
  );
  if (!data) return back(page, { error: errorCode(error) }, '#payments');
  back(page, { notice: 'voided' }, '#payments');
}

/** O-R3: a site's opening stock, counted once per item and lot. */
export async function recordOpeningStock(form: FormData) {
  const orgId = orgOf(form);
  const contextId = text(form, 'contextId');
  if (!SITE_ID.test(contextId)) redirect(outsideHref(orgId));
  const page = siteStockHref(orgId, contextId);
  const header = keyed(form);
  const description = text(form, 'description');
  const unit = text(form, 'unit').toUpperCase();
  const quantity = Number(text(form, 'quantity'));
  const reason = parseReason(form);
  if (
    !header ||
    !description ||
    !(UNITS as readonly string[]).includes(unit) ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    !reason
  ) {
    return back(page, { opening: 'STOCK_MOVE_INVALID' }, '#opening');
  }
  const api = await acting(orgId, page);
  const { data, error } = await api.POST('/v1/orgs/{orgId}/site-stock/{contextId}/opening', {
    params: { path: { orgId, contextId }, header },
    body: {
      description,
      unit: unit as (typeof UNITS)[number],
      quantity,
      reason,
      lot: text(form, 'lot') || null,
      occurredAt: new Date().toISOString(),
    },
  });
  if (!data) return back(page, { opening: errorCode(error) }, '#opening');
  back(page, { opening: 'done' }, '#opening');
}
