'use server';
// The seller sends its own delivery in parts, marks each part delivered with its proof, and closes
// what it will not send (goods-receiving.md R1, R2; plan TD-10). Owners act (seller-hub.md
// Q4); each calls core-api as the seller and comes back to the order with a code. A part carries
// its own idempotency key, so a form sent twice sends the part once.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { deliveryFrom, reasonFrom, SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { DISPATCH_ID, partFrom } from '../../lib/receiving';
import { deliveryExtrasFrom, vehicleFrom } from '../../lib/handover';
import { deliveryCodeFrom } from '../../lib/delivery-code';
import { coreApi, requireOwner } from '../../lib/session';

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  const page = `/seller-orders/${id}`;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(page, params)}#parts`);
  return { api: coreApi(seller.token), orgId: seller.org.id, id, back };
}

const answer = (
  res: { data?: unknown; error?: unknown },
  back: (params: { notice?: NoticeCode; error?: string }) => never,
  notice: NoticeCode,
): never => (res.data ? back({ notice }) : back({ error: errorCode(res.error) }));

export async function sendPart(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const lineNos = String(form.get('lineNos') ?? '')
    .split(',')
    .filter((n) => /^\d{1,4}$/.test(n))
    .map(Number);
  const read = partFrom(form, lineNos);
  if (!read.ok) return back({ error: read.error });
  // M4: the key the form was shown with: a double submit sends the part once.
  const key = String(form.get('idempotencyKey') ?? '');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return back({ error: 'IDEMPOTENCY_KEY_REQUIRED' });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/parts', {
      params: { path: { orgId, id }, header: { 'idempotency-key': key } },
      // handover.md V8 (TD-19): the vehicle this part leaves in, checked against what it carries.
      body: {
        ...read.value,
        ...vehicleFrom(form.get('vehicleClass'), form.get('vehicleConfirmed')),
      },
    }),
    back,
    'part_sent',
  );
}

export async function partDelivered(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const dispatchId = String(form.get('dispatchId') ?? '');
  if (!DISPATCH_ID.test(dispatchId)) return back({ error: 'PART_INVALID' });
  const read = deliveryFrom(form.getAll('photoIds'), form.get('receivedBy'));
  if (!read.ok) return back({ error: read.error });
  // own-delivery.md D2 (FG-14): the buyer's code, when the driver has it.
  const code = deliveryCodeFrom(form.get('deliveryCode'));
  if (!code.ok) return back({ error: code.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered', {
      params: { path: { orgId, id, dispatchId } },
      body: {
        ...read.value,
        ...deliveryExtrasFrom(form.get('receiverRole'), form.getAll('signatureId')),
        ...(code.value ? { deliveryCode: code.value } : {}),
      },
    }),
    back,
    'part_delivered',
  );
}

export async function closeRest(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const read = reasonFrom(form.get('reason'));
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/parts/close', {
      params: { path: { orgId, id } },
      body: { reason: read.value },
    }),
    back,
    'rest_closed',
  );
}
