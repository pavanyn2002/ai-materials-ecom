'use server';
// The seller attaches a test certificate to an order and withdraws a wrong one before the buyer
// checks it (docs/design/material-proof.md P1–P3; TP-06). Owners act (seller-hub.md Q4); each calls
// core-api as the seller and comes back to the order with a code. An attachment carries its own
// idempotency key, so a form sent twice attaches once.
import { redirect } from 'next/navigation';
import { istToday } from '../../lib/insights';
import { CERTIFICATE_ID, certificateFrom } from '../../lib/material-proof';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { reasonFrom, SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { coreApi, requireOwner } from '../../lib/session';

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  // A project order's page or a shop order's: both read the same certificates.
  const page = form.get('project') === '1' ? `/orders/${id}` : `/seller-orders/${id}`;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(page, params)}#certificates`);
  return { api: coreApi(seller.token), orgId: seller.org.id, id, back };
}

export async function attachCertificate(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  // core-api refuses an issue date after today in India (material-proof.md P1), not UTC's today.
  const read = certificateFrom(form, istToday());
  if (!read.ok) return back({ error: read.error });
  const key = String(form.get('idempotencyKey') ?? '');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return back({ error: 'IDEMPOTENCY_KEY_REQUIRED' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/certificates', {
    params: { path: { orgId, id }, header: { 'idempotency-key': key } },
    body: read.value,
  });
  return res.data
    ? back({ notice: 'certificate_attached' })
    : back({ error: errorCode(res.error) });
}

export async function withdrawCertificate(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const certificateId = String(form.get('certificateId') ?? '');
  if (!CERTIFICATE_ID.test(certificateId)) return back({ error: 'CERTIFICATE_INVALID' });
  const reason = reasonFrom(form.get('reason'));
  if (!reason.ok) return back({ error: reason.error });
  const res = await api.POST(
    '/v1/orgs/{orgId}/seller-orders/{id}/certificates/{certificateId}/withdraw',
    { params: { path: { orgId, id, certificateId } }, body: { reason: reason.value } },
  );
  return res.data
    ? back({ notice: 'certificate_withdrawn' })
    : back({ error: errorCode(res.error) });
}
