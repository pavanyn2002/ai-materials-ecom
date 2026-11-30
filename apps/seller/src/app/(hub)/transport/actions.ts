'use server';
// Transport options (docs/design/buyer-transport.md T2; TD-30): the supplier's card, sent with the
// version it was read at; a change made meanwhile comes back to be read again (CARD_CHANGED), and a
// card core-api cannot take comes back with its code (CARD_INVALID).
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';
import { cardFrom } from '../../../lib/transport';

const PAGE = '/transport';

export async function saveTransportCard(form: FormData) {
  const seller = await requireSeller(PAGE);
  const card = cardFrom(form);
  if (!card) redirect(`${PAGE}?error=form`);
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/transport-card', {
    params: { path: { orgId: seller.org.id } },
    body: card,
  });
  if (!res.data) redirect(`${PAGE}?error=${errorCode(res.error)}`);
  redirect(`${PAGE}?notice=transport_card_saved`);
}
