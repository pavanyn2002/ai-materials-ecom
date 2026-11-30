'use server';
// Following a materials order (docs/design/materials-orders.md §3, §5): pay again while the
// checkout is open, cancel before the seller's invoice, confirm the goods arrived (which starts the
// customer's 48 hours to claim, SVC-5), and claim damage with photos already uploaded through
// /api/uploads (APP-16). Each action checks the session, calls core-api as the customer, and comes
// back with a code the page turns into fixed words (W5).
import { redirect } from 'next/navigation';
import { checkoutPath } from '../../lib/account/checkout';
import {
  CancelReason,
  ClaimText,
  claimLines,
  claimPhotoIds,
  ORDER_ID,
} from '../../lib/account/materials';
import { errorCode, type NoticeCode } from '../../lib/account/messages';
import { coreApi, requireCustomer } from '../../lib/account/session';

const orderPath = (id: string) => `/account/materials-orders/${id}`;
const back = (id: string, params: { notice?: NoticeCode; error?: string }): never =>
  redirect(`${orderPath(id)}?${new URLSearchParams(params).toString()}`);

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  if (!ORDER_ID.test(id)) redirect('/account/projects');
  const customer = await requireCustomer(orderPath(id));
  return { id, api: coreApi(customer.token) };
}

export async function payOrder(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/materials-orders/{id}/pay', {
    params: { path: { id } },
  });
  if (!data) back(id, { error: errorCode(error) });
  const target = checkoutPath(data!.checkout, orderPath(id));
  if (target) redirect(target);
  back(id, { error: 'payment_unavailable' });
}

export async function cancelOrder(form: FormData) {
  const { id, api } = await context(form);
  const reason = CancelReason.safeParse(form.get('reason'));
  if (!reason.success) back(id, { error: 'reason' });
  const { data, error } = await api.POST('/v1/materials-orders/{id}/cancel', {
    params: { path: { id } },
    body: { reason: reason.data! },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'order_cancelled' });
}

/** SVC-5: the customer's own word that the goods arrived; their 48 hours to claim run from it. */
export async function confirmReceived(form: FormData) {
  const { id, api } = await context(form);
  const { data, error } = await api.POST('/v1/materials-orders/{id}/received', {
    params: { path: { id } },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'order_received' });
}

export async function claimOrder(form: FormData) {
  const { id, api } = await context(form);
  const description = ClaimText.safeParse(form.get('description'));
  if (!description.success) back(id, { error: 'claim_text' });
  const { photoIds, error: photoError } = claimPhotoIds(form);
  if (photoError) back(id, { error: photoError });
  const order = await api.GET('/v1/materials-orders/{id}', { params: { path: { id } } });
  if (!order.data) back(id, { error: errorCode(order.error) });
  const lines = claimLines(form, order.data!.lines);
  if (lines.length === 0) back(id, { error: 'claim_lines' });
  const { data, error } = await api.POST('/v1/materials-orders/{id}/claim', {
    params: { path: { id } },
    body: { description: description.data!, photoIds, lines },
  });
  if (!data) back(id, { error: errorCode(error) });
  back(id, { notice: 'claim_raised' });
}
