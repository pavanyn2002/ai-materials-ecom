'use server';
// Answering an invitation to a seller business (identity.md §4.4, pro-team.md R2-30). The invitee
// may have no business yet, so this needs a signed-in person, not a seller. Identity checks that
// the invitation is theirs and still open; accepting makes the business the one this session
// works for.
import { redirect } from 'next/navigation';
import { MEMBERSHIP_ID } from '../../../lib/account';
import { errorCode } from '../../../lib/messages';
import { safeNext, withQuery } from '../../../lib/paths';
import { currentUser, identity } from '../../../lib/session';

/** An invitation answered after it lapsed or was withdrawn says so, not "no longer available". */
const refusal = (error: unknown) => {
  const code = errorCode(error);
  return code === 'NOT_FOUND' ? 'invitation_gone' : code;
};

async function answer(form: FormData) {
  const back = safeNext(String(form.get('back') ?? ''));
  const user = await currentUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(back)}`);
  const membershipId = String(form.get('membershipId') ?? '');
  if (!MEMBERSHIP_ID.test(membershipId)) redirect(withQuery(back, { error: 'form' }));
  return { api: identity(user.token), membershipId, back };
}

export async function acceptInvitation(form: FormData) {
  const { api, membershipId, back } = await answer(form);
  const accepted = await api.POST('/v1/me/invitations/{membershipId}/accept', {
    params: { path: { membershipId } },
  });
  if (!accepted.data) redirect(withQuery(back, { error: refusal(accepted.error) }));
  // The business joined is the one this session works for; /setup asks if that fails.
  const switched = await api.POST('/v1/me/active-org', { body: { orgId: accepted.data.orgId } });
  if (switched.error) redirect(withQuery('/setup', { error: errorCode(switched.error) }));
  redirect(withQuery('/', { notice: 'invitation_accepted' }));
}

export async function declineInvitation(form: FormData) {
  const { api, membershipId, back } = await answer(form);
  const { error } = await api.POST('/v1/me/invitations/{membershipId}/decline', {
    params: { path: { membershipId } },
  });
  redirect(withQuery(back, error ? { error: refusal(error) } : { notice: 'invitation_declined' }));
}
