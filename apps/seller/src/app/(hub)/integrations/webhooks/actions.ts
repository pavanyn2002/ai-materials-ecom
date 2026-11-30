'use server';
// Webhooks (docs/design/seller-api.md §4.3, §5): owners add endpoints (the signing secret answered
// once), rotate their secrets, send a test, turn them off or on, delete them, and replay a
// delivery from the log or the dead-letter list.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { eventsFrom, NOT_ISSUED, type IssuedState } from '../../../../lib/integrations';
import { errorCode, type NoticeCode } from '../../../../lib/messages';
import { withQuery } from '../../../../lib/paths';
import { coreApi, requireOwner, requireSeller } from '../../../../lib/session';

const PAGE = '/integrations/webhooks';
const ENDPOINT_ID = /^whe_[0-9A-HJKMNP-TV-Z]{26}$/;
const DELIVERY_ID = /^whd_[0-9A-HJKMNP-TV-Z]{26}$/;

const back = (params: { notice?: NoticeCode; error?: string }): never =>
  redirect(withQuery(PAGE, params));

/** A new endpoint or a rotated secret: the secret is answered in place, this once (W2). */
export async function issueSecret(_previous: IssuedState, form: FormData): Promise<IssuedState> {
  const seller = await requireSeller(PAGE);
  if (String(form.get('orgId') ?? '') !== seller.org.id)
    return { ...NOT_ISSUED, error: 'ORG_CHANGED' };
  if (!seller.isOwner) return { ...NOT_ISSUED, error: 'owners_only' };
  const orgId = seller.org.id;
  if (form.get('mode') === 'rotate') {
    const endpointId = String(form.get('endpointId') ?? '');
    if (!ENDPOINT_ID.test(endpointId)) return { ...NOT_ISSUED, error: 'form' };
    const res = await coreApi(seller.token).POST(
      '/v1/orgs/{orgId}/webhooks/{endpointId}/rotate-secret',
      { params: { path: { orgId, endpointId } } },
    );
    if (!res.data) return { ...NOT_ISSUED, error: errorCode(res.error) };
    revalidatePath(PAGE);
    return { error: null, secret: res.data.secret, id: res.data.endpoint.id };
  }
  const url = String(form.get('url') ?? '').trim();
  const description = String(form.get('description') ?? '').trim();
  const events = eventsFrom(form);
  if (url.length < 9 || url.length > 500 || description.length > 100) {
    return { ...NOT_ISSUED, error: 'form' };
  }
  if (events.length === 0) return { ...NOT_ISSUED, error: 'events_none' };
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/webhooks', {
    params: { path: { orgId } },
    body: { url, events, description: description || null },
  });
  if (!res.data) return { ...NOT_ISSUED, error: errorCode(res.error) };
  revalidatePath(PAGE);
  return { error: null, secret: res.data.secret, id: res.data.endpoint.id };
}

function endpointOf(form: FormData): string {
  const endpointId = String(form.get('endpointId') ?? '');
  return ENDPOINT_ID.test(endpointId) ? endpointId : back({ error: 'form' });
}

export async function testEndpoint(form: FormData) {
  const seller = await requireOwner(PAGE);
  const endpointId = endpointOf(form);
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
    params: { path: { orgId: seller.org.id, endpointId } },
  });
  if (res.error) return back({ error: errorCode(res.error) });
  return back({ notice: 'webhook_tested' });
}

export async function switchEndpoint(form: FormData) {
  const seller = await requireOwner(PAGE);
  const endpointId = endpointOf(form);
  const status = form.get('status') === 'active' ? 'active' : 'disabled';
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/webhooks/{endpointId}', {
    params: { path: { orgId: seller.org.id, endpointId } },
    body: { status },
  });
  if (res.error) return back({ error: errorCode(res.error) });
  return back({ notice: status === 'active' ? 'webhook_enabled' : 'webhook_disabled' });
}

export async function deleteEndpoint(form: FormData) {
  const seller = await requireOwner(PAGE);
  const endpointId = endpointOf(form);
  const res = await coreApi(seller.token).DELETE('/v1/orgs/{orgId}/webhooks/{endpointId}', {
    params: { path: { orgId: seller.org.id, endpointId } },
  });
  if (res.error) return back({ error: errorCode(res.error) });
  return back({ notice: 'webhook_deleted' });
}

export async function replayDelivery(form: FormData) {
  const seller = await requireOwner(PAGE);
  const deliveryId = String(form.get('deliveryId') ?? '');
  if (!DELIVERY_ID.test(deliveryId)) return back({ error: 'form' });
  const res = await coreApi(seller.token).POST(
    '/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}/replay',
    { params: { path: { orgId: seller.org.id, deliveryId } } },
  );
  if (res.error) return back({ error: errorCode(res.error) });
  return back({ notice: 'webhook_replayed' });
}
