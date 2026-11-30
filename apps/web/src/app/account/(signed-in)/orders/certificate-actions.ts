'use server';
// The buying side records its check of a seller's test certificate (docs/design/material-proof.md
// P5, P6; TP-06): a person on their own shop order's page or project order's page, a business's
// receiver on the business's receiving page. core-api checks whose order it is, who may check and
// what counts as evidence; the page comes back with what happened. Each check carries its own
// idempotency key, so a resubmitted form records it once.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import {
  CERTIFICATE_ID,
  checkFrom,
  noticeOfCode,
  type CertificateNotice,
} from '../../../../lib/account/material-proof';
import { CHECKOUT_ID } from '../../../../lib/account/orders';
import { businessReceivingHref, ORDER_ID, ORG_ID } from '../../../../lib/account/receiving';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

/** Where the form came from: a business's receiving page, a shop order's or a project order's. */
function placeOf(form: FormData) {
  const orderId = String(form.get('orderId') ?? '');
  const orgId = String(form.get('orgId') ?? '');
  const checkoutId = String(form.get('checkoutId') ?? '');
  if (!ORDER_ID.test(orderId)) redirect('/account/orders');
  if (ORG_ID.test(orgId)) return { orderId, orgId, page: businessReceivingHref(orgId, orderId) };
  if (CHECKOUT_ID.test(checkoutId)) {
    return { orderId, orgId: null, page: `/account/orders/${checkoutId}` };
  }
  return { orderId, orgId: null, page: `/account/materials-orders/${orderId}` };
}

const back = (page: string, orderId: string, certificate: CertificateNotice): never =>
  redirect(
    `${page}${page.includes('?') ? '&' : '?'}${new URLSearchParams({ certificate })}#certificates-${orderId}`,
  );

export async function checkCertificate(form: FormData) {
  const place = placeOf(form);
  const customer = await requireCustomer(place.page);
  const certificateId = String(form.get('certificateId') ?? '');
  const body = checkFrom(form);
  if (!body || !CERTIFICATE_ID.test(certificateId)) {
    return back(place.page, place.orderId, 'failed');
  }
  const header = { 'idempotency-key': String(form.get('idempotencyKey') ?? '') };
  const api = coreApi(customer.token);
  const { data, error } = place.orgId
    ? await api.POST('/v1/orgs/{orgId}/receiving/{orderId}/certificates/{certificateId}/checks', {
        params: { path: { orgId: place.orgId, orderId: place.orderId, certificateId }, header },
        body,
      })
    : await api.POST('/v1/materials-orders/{id}/certificates/{certificateId}/checks', {
        params: { path: { id: place.orderId, certificateId }, header },
        body,
      });
  return back(place.page, place.orderId, data ? 'checked' : noticeOfCode(errorCode(error)));
}
