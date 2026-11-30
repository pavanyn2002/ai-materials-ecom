'use server';
// The seller's fulfilment reports on one of the shop's orders (supplier-fulfilment.md F5, F6;
// plan TD-09): packed, a delay with the date now expected, a failed attempt of its own
// delivery, and an extra charge asked of the buyer or withdrawn. Owners act (seller-hub.md Q4);
// each calls core-api as the seller and comes back to the order with a code.
import { redirect } from 'next/navigation';
import { attemptFrom, delayFrom, EXTRA_ID, extraFrom } from '../../lib/fulfilment';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { coreApi, requireOwner } from '../../lib/session';

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  const page = `/seller-orders/${id}`;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  return {
    api: coreApi(seller.token),
    path: { params: { path: { orgId: seller.org.id, id } } },
    orgId: seller.org.id,
    id,
    back,
  };
}

/** What core-api answered: on to the order with a notice, or back with its error code. */
function answer(
  res: { data?: unknown; error?: unknown },
  back: (params: { notice?: NoticeCode; error?: string }) => never,
  notice: NoticeCode,
): never {
  return res.data ? back({ notice }) : back({ error: errorCode(res.error) });
}

export async function markPacked(form: FormData) {
  const { api, path, back } = await context(form);
  answer(await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/packed', path), back, 'order_packed');
}

export async function reportDelay(form: FormData) {
  const { api, path, back } = await context(form);
  const promised = String(form.get('promisedDate') ?? '');
  const read = delayFrom(
    { expectedDate: form.get('expectedDate'), reason: form.get('reason') },
    /^\d{4}-\d{2}-\d{2}$/.test(promised) ? promised : null,
  );
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/delay', { ...path, body: read.value }),
    back,
    'order_delayed',
  );
}

export async function reportAttempt(form: FormData) {
  const { api, path, back } = await context(form);
  const read = attemptFrom({ outcome: form.get('outcome'), note: form.get('note') });
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/delivery-attempt', {
      ...path,
      body: read.value,
    }),
    back,
    'attempt_reported',
  );
}

export async function proposeExtra(form: FormData) {
  const { api, path, back } = await context(form);
  const read = extraFrom({
    kind: form.get('kind'),
    amount: form.get('amount'),
    reason: form.get('reason'),
  });
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/extras', { ...path, body: read.value }),
    back,
    'extra_proposed',
  );
}

export async function withdrawExtra(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const extraId = String(form.get('extraId') ?? '');
  if (!EXTRA_ID.test(extraId)) return back({ error: 'form' });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/extras/{extraId}/withdraw', {
      params: { path: { orgId, id, extraId } },
    }),
    back,
    'extra_withdrawn',
  );
}
