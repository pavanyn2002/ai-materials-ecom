'use server';
// Following a shop order (docs/design/marketplace-orders.md §3, §4): pay again while the window
// is open; for each seller's part, cancel before dispatch, confirm the goods arrived (the 48 hours
// to claim start, SVC-5), claim doorstep damage, return within the window and withdraw a return
// before pickup; and buy the same things again. Each checks the session, calls core-api as the
// customer and comes back with a code (W5). A trade buyer changes the order's client and project
// labels (trade-extras.md E1) and asks a new code for a store pickup, shown once (E4).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { translator } from '../../../../i18n/catalogue';
import { ordersPickupCode } from '../../../../i18n/messages/orders-pickup-code';
import { getLocale } from '../../../../i18n/server';
import { checkoutPath } from '../../../../lib/account/checkout';
import {
  CancelReason,
  ClaimText,
  claimLines,
  claimPhotoIds,
} from '../../../../lib/account/materials';
import { errorCode, errorText, type NoticeCode } from '../../../../lib/account/messages';
import {
  CHECKOUT_ID,
  reorderLines,
  returnRequest,
  SHOP_ORDER_ID,
} from '../../../../lib/account/orders';
import { coreApi, requireCustomer, sessionToken } from '../../../../lib/account/session';
import { mockPaymentsEnabled, postLenderCredit } from '../../../../lib/mock-providers';
import { labelsOf, type PickupCodeState } from '../../../../lib/account/trade-extras';
import { DEBIT_NOTE_ID } from '../../../../lib/account/debit-notes';

const orderPath = (id: string) => `/account/orders/${id}`;
/** The aggregator's lapse on the shop reads differently from a booking's. */
const shopCode = (code: string) => (code === 'PAYMENT_LAPSED' ? 'shop_payment_lapsed' : code);
const back = (id: string, params: { notice?: NoticeCode; error?: string }, part?: string): never =>
  redirect(`${orderPath(id)}?${new URLSearchParams(params).toString()}${part ? `#${part}` : ''}`);

async function context(form: FormData) {
  const id = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(id)) redirect('/account/orders');
  const customer = await requireCustomer(orderPath(id));
  return { id, api: coreApi(customer.token) };
}

/** One seller's part of the customer's checkout. */
async function part(form: FormData) {
  const { id, api } = await context(form);
  const orderId = String(form.get('orderId') ?? '');
  if (!SHOP_ORDER_ID.test(orderId)) back(id, { error: 'GENERIC' });
  return { id, api, orderId, path: { params: { path: { id, orderId } } } };
}

export async function payCheckout(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/checkouts/{id}/pay', { params: { path: { id } } });
  if (!data) back(id, { error: shopCode(errorCode(error)) });
  const target = checkoutPath(data!.payment, orderPath(id));
  if (target) redirect(target);
  back(id, { error: 'payment_unavailable' });
}

/**
 * partial-payments.md D4 (TD-16): the balance of one seller's part, paid on the aggregator's page
 * as a first payment is; once per press (W3), and core-api keeps one payment of it open.
 */
export async function payBalance(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back(id, { error: 'form' }, orderId);
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/balance/pay', {
    ...path,
    headers: { 'idempotency-key': attempt.data! },
  });
  if (!data) back(id, { error: errorCode(error) }, orderId);
  const target = checkoutPath(data!.payment, orderPath(id));
  if (target) redirect(target);
  back(id, { error: 'payment_unavailable' }, orderId);
}

/** FG-05 (gst-documents.md §3): one of a part's price increases, by its id. */
async function debitNote(form: FormData) {
  const at = await part(form);
  const noteId = String(form.get('noteId') ?? '');
  if (!DEBIT_NOTE_ID.test(noteId)) back(at.id, { error: 'GENERIC' }, at.orderId);
  return { ...at, notePath: { params: { path: { id: at.id, orderId: at.orderId, noteId } } } };
}

/**
 * FG-05: a seller's price increase, paid into the part's hold on the aggregator's page as its
 * balance is (partial-payments.md D4); once per press, and core-api keeps one payment open.
 */
export async function payDebitNote(form: FormData) {
  const { id, api, orderId, notePath } = await debitNote(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back(id, { error: 'form' }, orderId);
  const { data, error } = await api.POST(
    '/v1/checkouts/{id}/orders/{orderId}/debit-notes/{noteId}/pay',
    { ...notePath, headers: { 'idempotency-key': attempt.data! } },
  );
  if (!data) back(id, { error: errorCode(error) }, orderId);
  const target = checkoutPath(data!.payment, orderPath(id));
  if (target) redirect(target);
  back(id, { error: 'payment_unavailable' }, orderId);
}

/** FG-05: the buyer declines a seller's price increase; the part stays at the price paid. */
export async function declineDebitNote(form: FormData) {
  const { id, api, orderId, notePath } = await debitNote(form);
  const { data, error } = await api.POST(
    '/v1/checkouts/{id}/orders/{orderId}/debit-notes/{noteId}/decline',
    notePath,
  );
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'debit_note_declined' }, orderId);
}

/**
 * marketplace-orders.md §11: the customer gives up an order that waits for payment. Its items
 * are free at once and stay in the cart; one being paid at this moment is refused.
 */
export async function cancelCheckout(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/checkouts/{id}/cancel', {
    params: { path: { id } },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'checkout_cancelled' });
}

/**
 * Development and CI only (trade-credit.md §8): the mock lender's transfer into a trade credit
 * checkout's account, as a real lender would make it. Refused where the mock aggregator is not
 * configured (production).
 */
export async function mockLenderPaysCheckout(form: FormData) {
  const { id, api } = await context(form);
  if (!mockPaymentsEnabled()) back(id, { error: 'payment_unavailable' });
  const { data, error } = await api.POST('/v1/checkouts/{id}/pay', { params: { path: { id } } });
  if (!data) back(id, { error: shopCode(errorCode(error)) });
  const vaRef = data!.payment['vaRef'];
  const amount = data!.payment['amountPaise'];
  if (typeof vaRef !== 'string' || typeof amount !== 'string') {
    back(id, { error: 'payment_unavailable' });
  }
  const paid = await postLenderCredit(vaRef as string, amount as string);
  back(id, paid ? { notice: 'lender_paid' } : { error: 'payment_unavailable' });
}

export async function cancelSellerOrder(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const reason = CancelReason.safeParse(form.get('reason'));
  if (!reason.success) back(id, { error: 'reason' }, orderId);
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/cancel', {
    ...path,
    body: { reason: reason.data! },
  });
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'order_cancelled' }, orderId);
}

/** SVC-5: the customer's own word that the goods arrived; their 48 hours to claim run from it. */
export async function confirmShopReceived(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/received', path);
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'order_received' }, orderId);
}

async function linesOf(api: ReturnType<typeof coreApi>, id: string, orderId: string) {
  const { data, error } = await api.GET('/v1/checkouts/{id}', { params: { path: { id } } });
  if (!data) back(id, { error: errorCode(error) }, orderId);
  const order = data!.orders.find((o) => o.id === orderId);
  if (!order) back(id, { error: 'GENERIC' });
  return order!.lines;
}

export async function claimShopOrder(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const description = ClaimText.safeParse(form.get('description'));
  if (!description.success) back(id, { error: 'claim_text' }, orderId);
  const { photoIds, error: photoError } = claimPhotoIds(form);
  if (photoError) back(id, { error: photoError }, orderId);
  const lines = claimLines(form, await linesOf(api, id, orderId));
  if (lines.length === 0) back(id, { error: 'claim_lines' }, orderId);
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/claim', {
    ...path,
    body: { description: description.data!, photoIds, lines },
  });
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'claim_raised' }, orderId);
}

export async function returnShopOrder(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const request = returnRequest(form, await linesOf(api, id, orderId));
  if (!request.ok) return back(id, { error: request.error }, orderId);
  const { data, error } = await api.POST('/v1/checkouts/{id}/orders/{orderId}/return', {
    ...path,
    body: request.value,
  });
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'return_requested' }, orderId);
}

export async function withdrawShopReturn(form: FormData) {
  const { id, api, orderId, path } = await part(form);
  const { data, error } = await api.POST(
    '/v1/checkouts/{id}/orders/{orderId}/return/withdraw',
    path,
  );
  if (!data) back(id, { error: errorCode(error) }, orderId);
  back(id, { notice: 'return_withdrawn' }, orderId);
}

/** Every item of the order back in the cart, at today's best offers; once per press (W3). */
export async function reorder(form: FormData) {
  const { id, api } = await context(form);
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back(id, { error: 'form' });
  const checkout = await api.GET('/v1/checkouts/{id}', { params: { path: { id } } });
  if (!checkout.data) back(id, { error: errorCode(checkout.error) });
  const lines = reorderLines(checkout.data!);
  const { data, error } = await api.POST('/v1/cart/merge', {
    headers: { 'idempotency-key': attempt.data! },
    body: { lines, city: checkout.data!.city, pincode: checkout.data!.pincode },
  });
  if (!data) back(id, { error: errorCode(error) });
  redirect(`/cart?cart=${data!.skipped.length > 0 ? 'reordered_some' : 'reordered'}`);
}

/** E1: the order's client and project, in the buyer's words; empty clears one. */
export async function setCheckoutLabels(form: FormData) {
  const { id, api } = await context(form);
  const labels = labelsOf(form);
  if (!labels.ok) return back(id, { error: labels.error }, 'labels');
  const { data, error } = await api.PUT('/v1/checkouts/{id}/labels', {
    params: { path: { id } },
    body: labels.value,
  });
  if (!data) back(id, { error: errorCode(error) }, 'labels');
  back(id, { notice: 'labels_saved' }, 'labels');
}

/**
 * E4: a new code for a pickup waiting at the store; the earlier one stops working. The code is
 * shown once, as this form's state, never in a URL.
 */
export async function askPickupCode(
  _previous: PickupCodeState,
  form: FormData,
): Promise<PickupCodeState> {
  const locale = await getLocale();
  const id = String(form.get('checkoutId') ?? '');
  const orderId = String(form.get('orderId') ?? '');
  if (!CHECKOUT_ID.test(id) || !SHOP_ORDER_ID.test(orderId)) {
    return { status: 'error', message: errorText('GENERIC', locale)! };
  }
  const token = await sessionToken();
  if (!token) {
    return { status: 'error', message: translator(locale, ordersPickupCode)('signedOut') };
  }
  try {
    const { data, error } = await coreApi(token).POST(
      '/v1/checkouts/{id}/orders/{orderId}/pickup-code',
      { params: { path: { id, orderId } } },
    );
    if (!data) return { status: 'error', message: errorText(errorCode(error), locale)! };
    return { status: 'issued', code: data.code, issuesLeft: data.issuesLeft };
  } catch {
    return { status: 'error', message: errorText('GENERIC', locale)! };
  }
}
