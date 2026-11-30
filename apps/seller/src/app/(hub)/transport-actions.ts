'use server';
// A buyer's ask to change how one of the supplier's orders comes (docs/design/buyer-transport.md
// T14; TD-30): the supplier agrees or declines it, with a note. core-api checks the order is the
// supplier's own and that nothing has left; the page comes back to the order with a code.
import { redirect } from 'next/navigation';
import { errorCode, type NoticeCode } from '../../lib/messages';
import { SELLER_ORDER_ID } from '../../lib/orders';
import { withQuery } from '../../lib/paths';
import { coreApi, requireSeller } from '../../lib/session';
import { noteFrom } from '../../lib/transport';

const CHANGE_ID = /^tcr_[0-9A-HJKMNP-TV-Z]{26}$/;

async function decide(form: FormData, decision: 'agree' | 'decline') {
  const id = String(form.get('orderId') ?? '');
  if (!SELLER_ORDER_ID.test(id)) redirect('/queue');
  const page = `/seller-orders/${id}`;
  const seller = await requireSeller(page);
  const back = (params: { notice?: NoticeCode; error?: string }): never =>
    redirect(withQuery(page, params));
  const changeId = String(form.get('changeId') ?? '');
  const note = noteFrom(form.get('note'));
  if (!CHANGE_ID.test(changeId) || note === undefined) return back({ error: 'form' });
  const request = {
    params: { path: { orgId: seller.org.id, id, changeId } },
    body: note ? { note } : {},
  };
  const api = coreApi(seller.token);
  const res =
    decision === 'agree'
      ? await api.POST(
          '/v1/orgs/{orgId}/seller-orders/{id}/transport/changes/{changeId}/agree',
          request,
        )
      : await api.POST(
          '/v1/orgs/{orgId}/seller-orders/{id}/transport/changes/{changeId}/decline',
          request,
        );
  return res.data
    ? back({
        notice: decision === 'agree' ? 'transport_change_agreed' : 'transport_change_declined',
      })
    : back({ error: errorCode(res.error) });
}

export async function agreeTransportChange(form: FormData) {
  await decide(form, 'agree');
}

export async function declineTransportChange(form: FormData) {
  await decide(form, 'decline');
}
