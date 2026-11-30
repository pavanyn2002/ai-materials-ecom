'use server';
// Inviting buyers by phone (supplier-invites.md §3, Q1): owners send up to 50 numbers; core-api
// answers each number's invite with the full number this once, so the page can write each
// invitee's message. Afterwards only the last four digits and the name are kept (V4).
import { revalidatePath } from 'next/cache';
import { NOT_INVITED, phonesFrom, type InviteState } from '../../../lib/invites';
import { errorCode } from '../../../lib/messages';
import { coreApi, requireSeller } from '../../../lib/session';

const PAGE = '/invites';

export async function invitePhones(_previous: InviteState, form: FormData): Promise<InviteState> {
  const seller = await requireSeller(PAGE);
  if (String(form.get('orgId') ?? '') !== seller.org.id) {
    return { ...NOT_INVITED, error: 'ORG_CHANGED' };
  }
  if (!seller.isOwner) return { ...NOT_INVITED, error: 'owners_only' };
  const read = phonesFrom(form.get('phones'));
  if (!read.ok) {
    return { ...NOT_INVITED, error: read.error, lines: 'lines' in read ? read.lines : [] };
  }
  const res = await coreApi(seller.token).POST('/v1/orgs/{orgId}/supplier-invites/phones', {
    params: { path: { orgId: seller.org.id } },
    body: { phones: read.phones },
  });
  if (!res.data) return { ...NOT_INVITED, error: errorCode(res.error) };
  revalidatePath(PAGE);
  return { invites: res.data.invites, error: null, lines: [] };
}
