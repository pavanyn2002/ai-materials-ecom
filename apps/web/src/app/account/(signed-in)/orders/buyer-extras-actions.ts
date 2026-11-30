'use server';
// Changing an unpaid order and asking for its payment receipt (docs/design/buyer-extras.md
// DL2–DL7; FG-13), on the buyer's own order page. core-api checks whose order it is, whether it may
// be changed and what was paid; the page comes back with what happened.
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { editedLines } from '../../../../lib/account/buyer-extras';
import { errorCode } from '../../../../lib/account/messages';
import { CHECKOUT_ID } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

const page = (checkoutId: string, query: Record<string, string>, hash = '') =>
  `/account/orders/${checkoutId}?${new URLSearchParams(query).toString()}${hash}`;

/** DL3: the changed quantities; the order is priced again and the buyer lands on the new one. */
export async function changeOrder(form: FormData) {
  const checkoutId = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(checkoutId)) redirect('/account/orders');
  const customer = await requireCustomer(`/account/orders/${checkoutId}`);
  const api = coreApi(customer.token);
  const path = { params: { path: { id: checkoutId } } };
  const { data: view, error: readError } = await api.GET('/v1/checkouts/{id}/edit', path);
  if (!view) redirect(page(checkoutId, { error: errorCode(readError) }, '#change'));
  const lines = editedLines(form, view.lines);
  if (!lines || lines.length === 0) {
    redirect(page(checkoutId, { error: 'EDIT_INVALID' }, '#change'));
  }
  const { data, error } = await api.POST('/v1/checkouts/{id}/edit', {
    params: { path: { id: checkoutId }, header: { 'idempotency-key': randomUUID() } },
    body: { lines },
  });
  if (!data) redirect(page(checkoutId, { error: errorCode(error) }, '#change'));
  redirect(page(data.checkout.id, { notice: 'order_changed' }));
}

/** DL6: the receipt asked for; the page then shows its PDF once Media has it ready. */
export async function downloadReceipt(form: FormData) {
  const checkoutId = String(form.get('checkoutId') ?? '');
  if (!CHECKOUT_ID.test(checkoutId)) redirect('/account/orders');
  const customer = await requireCustomer(`/account/orders/${checkoutId}`);
  const { data, error } = await coreApi(customer.token).POST('/v1/checkouts/{id}/receipt', {
    params: { path: { id: checkoutId } },
  });
  redirect(
    page(checkoutId, data ? { receipt: data.mediaId } : { error: errorCode(error) }, '#receipt'),
  );
}
