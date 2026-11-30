'use server';
// The seller's steps on an order (seller-hub.md §9 Q9): the shop's orders (marketplace-orders.md
// §4: accept within 24 hours, decline, cancel before dispatch; when the seller delivers, invoice,
// dispatch and deliver with proof; a return's goods received back or its replacement delivered)
// and project orders (materials-orders.md §4: confirm with a date, decline, invoice, dispatch,
// deliver). Owners act (Q4); each step calls core-api as the seller and comes back with a code.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../lib/messages';
import {
  deliveryFrom,
  dispatchFrom,
  promisedDateFrom,
  reasonFrom,
  SELLER_ORDER_ID,
} from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { deliveryExtrasFrom, vehicleFrom } from '../../lib/handover';
import { deliveryCodeFrom } from '../../lib/delivery-code';
import { coreApi, requireOwner } from '../../lib/session';

type Kind = 'shop' | 'project';

const pageOf = (kind: Kind, id: string) =>
  kind === 'shop' ? `/seller-orders/${id}` : `/orders/${id}`;

async function context(form: FormData) {
  const kind: Kind = form.get('kind') === 'project' ? 'project' : 'shop';
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/orders');
  const page = pageOf(kind, id);
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  const path = { params: { path: { orgId: seller.org.id, id } } };
  return { kind, api: coreApi(seller.token), path, back };
}

/** What core-api answered: on to the page with a notice, or back with its error code. */
function answer(
  res: { data?: unknown; error?: unknown },
  back: (params: { notice?: NoticeCode; error?: string }) => never,
  notice: NoticeCode,
): never {
  return res.data ? back({ notice }) : back({ error: errorCode(res.error) });
}

/** Accept (the shop) or confirm (a project order); a date only when the seller delivers. */
export async function acceptOrder(form: FormData) {
  const { kind, api, path, back } = await context(form);
  const own = form.get('promisedDate') !== null;
  let promisedDate: string | undefined;
  if (own || kind === 'project') {
    const read = promisedDateFrom(form.get('promisedDate'), new Date());
    if (!read.ok) return back({ error: read.error });
    promisedDate = read.value;
  }
  const res =
    kind === 'shop'
      ? await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
          ...path,
          body: promisedDate ? { promisedDate } : {},
        })
      : await api.POST('/v1/orgs/{orgId}/materials-orders/{id}/confirm', {
          ...path,
          body: { promisedDate: promisedDate! },
        });
  answer(
    res,
    back,
    own || kind === 'project'
      ? 'order_accepted_own'
      : form.get('storePickup') === 'true'
        ? 'order_accepted_pickup'
        : 'order_accepted',
  );
}

export async function declineOrder(form: FormData) {
  const { kind, api, path, back } = await context(form);
  const reason = reasonFrom(form.get('reason'));
  if (!reason.ok) return back({ error: reason.error });
  const body = { reason: reason.value };
  const res =
    kind === 'shop'
      ? await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/decline', { ...path, body })
      : await api.POST('/v1/orgs/{orgId}/materials-orders/{id}/decline', { ...path, body });
  answer(res, back, 'order_declined');
}

/** After accepting and before dispatch (the shop's orders only, M6). */
export async function cancelOrder(form: FormData) {
  const { api, path, back } = await context(form);
  const reason = reasonFrom(form.get('reason'));
  if (!reason.ok) return back({ error: reason.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/cancel', {
      ...path,
      body: { reason: reason.value },
    }),
    back,
    'order_cancelled',
  );
}

export async function invoiceOrder(form: FormData) {
  const { kind, api, path, back } = await context(form);
  const res =
    kind === 'shop'
      ? await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/invoice', path)
      : await api.POST('/v1/orgs/{orgId}/materials-orders/{id}/invoice', path);
  answer(res, back, 'order_invoiced');
}

/** The e-way bill's number or a vehicle, as the form gives them (dispatch and store pickup). */
const papersFrom = (form: FormData) =>
  dispatchFrom(
    { ewayBillNumber: form.get('ewayBillNumber'), vehicleNumber: form.get('vehicleNumber') },
    form.get('ewayBillRequired') === 'true',
  );

export async function dispatchOrder(form: FormData) {
  const { kind, api, path, back } = await context(form);
  const read = papersFrom(form);
  if (!read.ok) return back({ error: read.error });
  const res =
    kind === 'shop'
      ? await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
          ...path,
          // handover.md V8 (TD-19): the vehicle sent, checked against the load and the site.
          body: {
            ...read.value,
            ...vehicleFrom(form.get('vehicleClass'), form.get('vehicleConfirmed')),
          },
        })
      : await api.POST('/v1/orgs/{orgId}/materials-orders/{id}/dispatch', {
          ...path,
          body: read.value,
        });
  // A bill we generated (gst-services.md G2) is said, so the seller looks for it on the slip.
  if (res.data?.ewayBillGenerated) back({ notice: 'order_dispatched_eway' });
  answer(res, back, 'order_dispatched');
}

export async function deliverOrder(form: FormData) {
  const { kind, api, path, back } = await context(form);
  const read = deliveryFrom(form.getAll('photoIds'), form.get('receivedBy'));
  if (!read.ok) return back({ error: read.error });
  // own-delivery.md D2 (FG-14): the buyer's delivery code, when the driver has it.
  const code = deliveryCodeFrom(form.get('deliveryCode'));
  if (!code.ok) return back({ error: code.error });
  const res =
    kind === 'shop'
      ? await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/deliver', {
          ...path,
          // handover.md H3 (TD-19): who received at the site, and their signature if uploaded.
          body: {
            ...read.value,
            ...deliveryExtrasFrom(form.get('receiverRole'), form.getAll('signatureId')),
            ...(code.value ? { deliveryCode: code.value } : {}),
          },
        })
      : await api.POST('/v1/orgs/{orgId}/materials-orders/{id}/deliver', {
          ...path,
          body: read.value,
        });
  answer(res, back, 'order_delivered');
}

/**
 * A store pickup packed (trade-extras.md E4): invoiced and ready; the buyer is sent a code. Above
 * ₹50,000 with the e-way bill's number, or the buyer's vehicle so one is generated (G2).
 */
export async function readyForPickup(form: FormData) {
  const { api, path, back } = await context(form);
  const read = papersFrom(form);
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/ready-for-pickup', {
      ...path,
      body: read.value,
    }),
    back,
    'order_ready_for_pickup',
  );
}

/** The seller collected a return itself (Q12): the buyer's refund goes ahead. */
export async function returnReceived(form: FormData) {
  const { api, path, back } = await context(form);
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', path),
    back,
    'return_received',
  );
}

/** The seller delivered the replacement itself (Q9), with proof. */
export async function returnReplaced(form: FormData) {
  const { api, path, back } = await context(form);
  const read = deliveryFrom(form.getAll('photoIds'), form.get('receivedBy'));
  if (!read.ok) return back({ error: read.error });
  answer(
    await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/return/replaced', {
      ...path,
      body: read.value,
    }),
    back,
    'return_replaced',
  );
}
