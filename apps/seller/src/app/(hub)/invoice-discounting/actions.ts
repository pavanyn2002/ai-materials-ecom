'use server';
// Invoice discounting (docs/design/lender-financing.md §6, L1, L3, L4; TX-05 screens): an owner
// asks the lender for an advance on one invoice with the consent ticked to the version shown,
// accepts an offer by the version of the key fact statement read, withdraws a request before the
// lender pays, or revokes a consent. Owners only (`org:money:manage`, as the routes require); each
// comes back with a code. Nothing here moves money.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, requireOwner } from '../../../lib/session';
import {
  askHref,
  CONSENT_ID,
  HOME,
  parseAccept,
  parseAsk,
  REQUEST_ID,
  requestHref,
} from '../../../lib/invoice-discounting';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const back = (page: string, params: { notice?: string; error?: string }): never =>
  redirect(withQuery(page, params));

/** L1: the consent and the ask go together; the lender hears nothing before the consent commits. */
export async function askForAdvance(form: FormData) {
  const orderId = text(form, 'orderId');
  const page = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/.test(orderId) ? askHref(orderId) : HOME;
  const parsed = parseAsk(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const seller = await requireOwner(page);
  const { data, error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/invoice-discounting/requests',
    { params: { path: { orgId: seller.org.id } }, body: parsed.value },
  );
  if (!data) return back(page, { error: errorCode(error) });
  back(requestHref(data.id), { notice: 'asked' });
}

/** L4: the offer accepted by the KFS version the owner read on the request's page. */
export async function acceptOffer(form: FormData) {
  const requestId = text(form, 'requestId');
  const page = REQUEST_ID.test(requestId) ? requestHref(requestId) : HOME;
  const parsed = parseAccept(form);
  if (!parsed.ok) return back(page, { error: parsed.error });
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/accept',
    {
      params: { path: { orgId: seller.org.id, requestId: parsed.value.requestId } },
      body: { kfsVersion: parsed.value.kfsVersion },
    },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'accepted' });
}

/** Before the lender pays only; after, an exit is the lender's own process. */
export async function withdrawRequest(form: FormData) {
  const requestId = text(form, 'requestId');
  if (!REQUEST_ID.test(requestId)) return back(HOME, { error: 'form' });
  const page = requestHref(requestId);
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/invoice-discounting/requests/{requestId}/withdraw',
    { params: { path: { orgId: seller.org.id, requestId } } },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'withdrawn' });
}

/** L3: nothing more is shared, and a request the lender has not paid is withdrawn with it. */
export async function revokeConsent(form: FormData) {
  const consentId = text(form, 'consentId');
  const requestId = text(form, 'requestId');
  const page = REQUEST_ID.test(requestId) ? requestHref(requestId) : HOME;
  if (!CONSENT_ID.test(consentId)) return back(page, { error: 'form' });
  const seller = await requireOwner(page);
  const { error } = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/invoice-discounting/consents/{consentId}/revoke',
    { params: { path: { orgId: seller.org.id, consentId } } },
  );
  if (error) return back(page, { error: errorCode(error) });
  back(page, { notice: 'revoked' });
}
