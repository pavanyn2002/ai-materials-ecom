'use server';
// The seller raises an invoiced order's price, or withdraws the increase before the buyer pays it
// (docs/design/gst-documents.md §3; FG-05). Owners act (seller-hub.md Q4); each calls core-api as
// the seller and comes back to the order with a code.
import { redirect } from 'next/navigation';
import { DEBIT_NOTE_ID, debitNoteFrom } from '../../lib/debit-notes';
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
    redirect(`${withQuery(page, params)}#price-increase`);
  return { api: coreApi(seller.token), orgId: seller.org.id, id, back };
}

export async function proposeDebitNote(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const read = debitNoteFrom(form);
  if (!read.ok) return back({ error: read.error });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/debit-notes', {
    params: { path: { orgId, id } },
    body: read.value,
  });
  return res.data ? back({ notice: 'debit_proposed' }) : back({ error: errorCode(res.error) });
}

export async function withdrawDebitNote(form: FormData) {
  const { api, orgId, id, back } = await context(form);
  const noteId = String(form.get('noteId') ?? '');
  if (!DEBIT_NOTE_ID.test(noteId)) return back({ error: 'DEBIT_NOTE_INVALID' });
  const res = await api.POST('/v1/orgs/{orgId}/seller-orders/{id}/debit-notes/{noteId}/withdraw', {
    params: { path: { orgId, id, noteId } },
  });
  return res.data ? back({ notice: 'debit_withdrawn' }) : back({ error: errorCode(res.error) });
}
