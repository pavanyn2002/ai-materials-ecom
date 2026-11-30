'use server';
// Ops' steps on a marketplace order (marketplace-orders.md §4; marketplace-operations.md §1): the
// seller's accept, decline and cancel taken for it, a claim's decisions (two people to reject,
// SVC-8), a return withdrawn or its goods recorded back, and Ops' working notes. Each checks the
// staff member's permission, calls core-api as them (which checks the state, records who acted and
// audits it) and comes back to the order with a notice or the refusal as a code.
import { redirect } from 'next/navigation';
import { readAcceptance } from '../../../../../lib/marketplace';
import { readClear } from '../../../../../lib/debit-notes';
import { errorCode, withQuery, type NoticeCode } from '../../../../../lib/messages';
import { noteOf } from '../../../../../lib/network';
import { readOverride } from '../../../../../lib/order-matching';
import { readRecoveryDecision } from '../../../../../lib/order-payments';
import { acceptedClaimLines } from '../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../lib/server';

const ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;
/** The moment a rejection was asked for, as core-api gives it: it names the request. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
/** Deciding a claim (R1-52 SVC-8). */
const CLAIMS = 'commerce:claims:resolve';
const MAX_REASON = 500;
const MAX_NOTE = 1000;

const back = (id: string, params: { notice?: NoticeCode; error?: string }, anchor = ''): never =>
  redirect(`${withQuery(`/marketplace/orders/${id}`, params)}${anchor}`);

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** The order from the form, and an API client for a staff member who may act on it. */
async function context(form: FormData, anchor: string, permission = 'commerce:manage') {
  const id = text(form, 'orderId');
  if (!ORDER_ID.test(id)) redirect('/marketplace');
  const staff = await requireStaff();
  if (!can(staff, permission)) back(id, { error: 'forbidden' }, anchor);
  return { id, api: coreApi(staff.token), path: { id } };
}

/** A reason of 3 to 500 characters, as core-api takes it; else back with the form's error. */
function reasonOf(form: FormData, id: string, anchor: string): string {
  const reason = noteOf(text(form, 'reason'), MAX_REASON);
  return reason ?? back(id, { error: 'reason' }, anchor);
}

/** pickup-otp.md: the shipment of the order a pickup-code form names. */
function shipmentOf(form: FormData, id: string): string {
  const shipmentId = text(form, 'shipmentId');
  return /^shp_[0-9A-HJKMNP-TV-Z]{26}$/.test(shipmentId)
    ? shipmentId
    : back(id, { error: 'form' }, '#pickup-code');
}

/** The driver's code a seller reads out on the phone (pickup-otp.md Q2). */
export async function confirmPickupForSeller(form: FormData) {
  const { id, api } = await context(form, '#pickup-code', 'logistics:manage');
  const shipmentId = shipmentOf(form, id);
  const code = text(form, 'code').replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(code)) return back(id, { error: 'pickup_code' }, '#pickup-code');
  const { error } = await api.POST('/admin/logistics/shipments/{id}/pickup', {
    params: { path: { id: shipmentId } },
    body: { code },
  });
  if (error) back(id, { error: errorCode(error) }, '#pickup-code');
  back(id, { notice: 'pickup_confirmed' });
}

/** The carrier sends the driver a new pickup code (P4). */
export async function renewPickupCode(form: FormData) {
  const { id, api } = await context(form, '#pickup-code', 'logistics:manage');
  const shipmentId = shipmentOf(form, id);
  const { error } = await api.POST('/admin/logistics/shipments/{id}/pickup-code', {
    params: { path: { id: shipmentId } },
  });
  if (error) back(id, { error: errorCode(error) }, '#pickup-code');
  back(id, { notice: 'pickup_code_sent' }, '#pickup-code');
}

export async function acceptOrder(form: FormData) {
  const { id, api, path } = await context(form, '#accept');
  const asked = text(form, 'deliveryMode');
  const mode = asked === 'seller' || asked === 'pickup' ? asked : 'platform';
  const accepted = readAcceptance(mode, text(form, 'promisedDate'), new Date());
  if (!accepted.ok) return back(id, { error: accepted.error }, '#accept');
  const { error } = await api.POST('/admin/seller-orders/{id}/accept', {
    params: { path },
    body: accepted.body,
  });
  if (error) back(id, { error: errorCode(error) }, '#accept');
  back(id, { notice: 'order_accepted' });
}

export async function declineOrder(form: FormData) {
  const { id, api, path } = await context(form, '#decline');
  const reason = reasonOf(form, id, '#decline');
  const { error } = await api.POST('/admin/seller-orders/{id}/decline', {
    params: { path },
    body: { reason },
  });
  if (error) back(id, { error: errorCode(error) }, '#decline');
  back(id, { notice: 'order_declined' });
}

export async function cancelOrder(form: FormData) {
  const { id, api, path } = await context(form, '#cancel');
  const reason = reasonOf(form, id, '#cancel');
  const { error } = await api.POST('/admin/seller-orders/{id}/cancel', {
    params: { path },
    body: { reason },
  });
  if (error) back(id, { error: errorCode(error) }, '#cancel');
  back(id, { notice: 'order_cancelled' });
}

/** Accepting lines decides at once; rejecting asks a second Ops member to approve (SVC-8). */
export async function resolveClaim(form: FormData) {
  const { id, api, path } = await context(form, '#claim', CLAIMS);
  const outcome = text(form, 'outcome');
  if (outcome !== 'reject' && outcome !== 'refund') return back(id, { error: 'form' }, '#claim');
  const note = noteOf(text(form, 'note'), MAX_NOTE);
  if (!note) return back(id, { error: 'note' }, '#claim');
  let lines: { lineNo: number; quantity: number }[] | undefined;
  if (outcome === 'refund') {
    // What the customer claimed comes from core-api, never from the form.
    const order = await api.GET('/admin/seller-orders/{id}', { params: { path } });
    const claimed = order.data?.claim?.lines;
    if (!claimed) return back(id, { error: errorCode(order.error) }, '#claim');
    const values = Object.fromEntries(
      claimed.map((l) => [l.lineNo, text(form, `accept-${l.lineNo}`)] as const),
    );
    const accepted = acceptedClaimLines(claimed, values);
    if (!accepted.ok) return back(id, { error: accepted.error }, '#claim');
    lines = accepted.lines;
  }
  const { error } = await api.POST('/admin/seller-orders/{id}/claim/resolve', {
    params: { path },
    body: { outcome, ...(lines ? { lines } : {}), note },
  });
  if (error) back(id, { error: errorCode(error) }, '#claim');
  back(id, { notice: outcome === 'refund' ? 'claim_refund' : 'claim_reject_requested' });
}

/** The rejection the form names, by when it was asked; anything else goes back as a form error. */
function requestedAtOf(form: FormData, id: string): string {
  const requestedAt = text(form, 'requestedAt');
  return MOMENT.test(requestedAt) ? requestedAt : back(id, { error: 'form' }, '#claim');
}

/** SVC-8: the second Ops member approves the rejection another asked for. */
export async function approveClaimReject(form: FormData) {
  const { id, api, path } = await context(form, '#claim', CLAIMS);
  const requestedAt = requestedAtOf(form, id);
  const { error } = await api.POST('/admin/seller-orders/{id}/claim/reject/approve', {
    params: { path },
    body: { requestedAt },
  });
  if (error) back(id, { error: errorCode(error) }, '#claim');
  back(id, { notice: 'claim_rejected' });
}

/** SVC-8: the rejection is declined by another Ops member, or withdrawn by whoever asked. */
export async function declineClaimReject(form: FormData) {
  const { id, api, path } = await context(form, '#claim', CLAIMS);
  const requestedAt = requestedAtOf(form, id);
  const note = noteOf(text(form, 'note'), MAX_NOTE);
  if (!note) return back(id, { error: 'note' }, '#claim');
  const { error } = await api.POST('/admin/seller-orders/{id}/claim/reject/decline', {
    params: { path },
    body: { requestedAt, note },
  });
  if (error) back(id, { error: errorCode(error) }, '#claim');
  back(id, {
    notice: form.get('withdraw') === 'true' ? 'claim_reject_withdrawn' : 'claim_reject_declined',
  });
}

/** Before pickup: the customer keeps the goods and the release goes ahead. */
export async function withdrawReturn(form: FormData) {
  const { id, api, path } = await context(form, '#return');
  const { error } = await api.POST('/admin/seller-orders/{id}/return/withdraw', {
    params: { path },
  });
  if (error) back(id, { error: errorCode(error) }, '#return');
  back(id, { notice: 'return_withdrawn' }, '#return');
}

/** R1-48's stuck return: the seller has the goods but the carrier's proof will not come. */
export async function receiveReturn(form: FormData) {
  const { id, api, path } = await context(form, '#return');
  const { error } = await api.POST('/admin/seller-orders/{id}/return/received', {
    params: { path },
  });
  if (error) back(id, { error: errorCode(error) }, '#return');
  back(id, { notice: 'return_received' }, '#return');
}

/** Ops' working note (M5): never shown to the customer or the seller. */
export async function addNote(form: FormData) {
  const { id, api, path } = await context(form, '#notes');
  const note = noteOf(text(form, 'note'), MAX_NOTE);
  if (!note) return back(id, { error: 'NOTE_INVALID' }, '#notes');
  const { error } = await api.POST('/admin/seller-orders/{id}/notes', {
    params: { path },
    body: { note },
  });
  if (error) back(id, { error: errorCode(error) }, '#notes');
  back(id, { notice: 'order_noted' }, '#notes');
}

/** payment-visibility.md Y6 (TD-12): the order checked against Payments now, in its history. */
export async function checkPayments(form: FormData) {
  const { id, api, path } = await context(form, '#money');
  const { error } = await api.POST('/admin/seller-orders/{id}/payments/check', {
    params: { path },
  });
  if (error) back(id, { error: errorCode(error) }, '#money');
  back(id, { notice: 'payments_checked' }, '#money');
}

/** Y8: what the seller owes back for a return refunded after it was paid, recovered or waived. */
export async function decideRecovery(form: FormData) {
  const { id, api, path } = await context(form, '#money', CLAIMS);
  const recoveryId = text(form, 'recoveryId');
  if (!/^prc_[0-9A-HJKMNP-TV-Z]{26}$/.test(recoveryId))
    return back(id, { error: 'form' }, '#money');
  const decision = readRecoveryDecision(form);
  if (!decision) return back(id, { error: 'recovery_form' }, '#money');
  const { error } = await api.POST('/admin/seller-orders/{id}/recoveries/{recoveryId}/decision', {
    params: { path: { ...path, recoveryId } },
    body: decision,
  });
  if (error) back(id, { error: errorCode(error) }, '#money');
  back(id, { notice: 'recovery_decided' }, '#money');
}

/** invoice-matching.md M12 (TD-15): the order matched again now, in its exception's history. */
export async function checkMatching(form: FormData) {
  const { id, api, path } = await context(form, '#matching');
  const { error } = await api.POST('/admin/seller-orders/{id}/matching/check', {
    params: { path },
  });
  if (error) back(id, { error: errorCode(error) }, '#matching');
  back(id, { notice: 'matching_checked' }, '#matching');
}

/** M11: one finding overridden for the figures shown, with a reason, once. */
export async function overrideFinding(form: FormData) {
  const { id, api, path } = await context(form, '#matching', CLAIMS);
  const body = readOverride(form);
  if (!body) return back(id, { error: 'override_form' }, '#matching');
  const { error } = await api.POST('/admin/seller-orders/{id}/matching/overrides', {
    params: { path },
    body,
  });
  if (error) back(id, { error: errorCode(error) }, '#matching');
  back(id, { notice: 'finding_overridden' }, '#matching');
}

/**
 * money-edges.md M5 (FG-12): a price increase stuck paid, issued now or voided (its money back to
 * the buyer from the hold), with a reason; core-api audits it.
 */
export async function clearDebitNote(form: FormData) {
  const { id, api, path } = await context(form, '#price-increases', CLAIMS);
  const noteId = text(form, 'noteId');
  if (!/^odn_[0-9A-HJKMNP-TV-Z]{26}$/.test(noteId))
    return back(id, { error: 'form' }, '#price-increases');
  const body = readClear(form);
  if (!body) return back(id, { error: 'debit_clear_form' }, '#price-increases');
  const { error } = await api.POST('/admin/seller-orders/{id}/debit-notes/{noteId}/clear', {
    params: { path: { ...path, noteId } },
    body,
  });
  if (error) back(id, { error: errorCode(error) }, '#price-increases');
  back(
    id,
    { notice: body.action === 'issue' ? 'debit_note_issued' : 'debit_note_voided' },
    '#price-increases',
  );
}
