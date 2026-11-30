'use server';
// The seller answers a return it authorises and inspects what came back (docs/design/returns.md
// R3, R6; plan TD-11). Owners act (seller-hub.md Q4); each calls core-api as the seller and
// comes back to the order with a code. core-api checks the order and the return are the seller's.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { inspectionFrom, RETURN_ID } from '../../lib/returns';
import { coreApi, requireOwner } from '../../lib/session';

async function context(form: FormData) {
  const id = String(form.get('orderId') ?? '');
  const returnId = String(form.get('returnId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  const page = `/seller-orders/${id}`;
  const seller = await requireOwner(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(`${withQuery(page, params)}#returns`);
  if (!RETURN_ID.test(returnId)) back({ error: 'GENERIC' });
  return { api: coreApi(seller.token), orgId: seller.org.id, id, returnId, back };
}

const noteOf = (form: FormData) => {
  const note = String(form.get('note') ?? '').trim();
  return note.length > 0 ? note.slice(0, 500) : null;
};

export async function answerReturn(form: FormData) {
  const { api, orgId, id, returnId, back } = await context(form);
  const decision = form.get('decision') === 'refuse' ? 'refuse' : 'accept';
  const note = noteOf(form);
  if (decision === 'refuse' && (!note || note.length < 3)) return back({ error: 'NOTE_REQUIRED' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/response', {
    params: { path: { orgId, id, returnId } },
    body: { decision, note },
  });
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ notice: decision === 'accept' ? 'return_accepted' : 'return_refused' });
}

export async function inspectReturn(form: FormData) {
  const { api, orgId, id, returnId, back } = await context(form);
  const view = await api.GET('/v1/orgs/{orgId}/seller-orders/{id}/returns', {
    params: { path: { orgId, id } },
  });
  const row = view.data?.returns.find((r) => r.id === returnId);
  if (!row) return back({ error: 'GENERIC' });
  const lines = inspectionFrom(form, row);
  if (!lines) return back({ error: 'INSPECTION_INVALID' });
  const objection = form.get('objection') === 'on';
  const note = noteOf(form);
  if (objection && (!note || note.length < 3)) return back({ error: 'NOTE_REQUIRED' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/returns/{returnId}/inspection', {
    params: { path: { orgId, id, returnId } },
    body: { lines, restock: form.get('restock') === 'on', objection, note },
  });
  if (!res.data) return back({ error: errorCode(res.error) });
  back({ notice: objection ? 'return_objected' : 'return_inspected' });
}
