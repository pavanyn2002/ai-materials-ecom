'use server';
// Shared transport (docs/design/shared-transport.md S2; plan TD-24): the supplier's own
// choice, sent with the version it was read at; a change made meanwhile comes back to be read
// again (OPT_IN_CHANGED).
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';
import { optInFrom } from '../../../lib/shared-transport';

const PAGE = '/shared-transport';

export async function saveSharedTransport(form: FormData) {
  const seller = await requireSeller(PAGE);
  const choice = optInFrom(form);
  if (!choice) redirect(`${PAGE}?error=form`);
  const res = await coreApi(seller.token).PUT('/v1/orgs/{orgId}/shared-transport', {
    params: { path: { orgId: seller.org.id } },
    body: choice,
  });
  if (!res.data) redirect(`${PAGE}?error=${errorCode(res.error)}`);
  redirect(`${PAGE}?notice=shared_transport_saved`);
}
