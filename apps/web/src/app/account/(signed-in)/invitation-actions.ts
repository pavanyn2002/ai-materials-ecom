'use server';
// Answering an invitation to a business (pro-team.md §4, R2-30). Identity matches it to the
// signed-in person's verified phone or email and refuses anyone else's; accepting also makes the
// business the session's working one, so its cart and orders are there at once.
import { redirect } from 'next/navigation';
import {
  invitationBack,
  invitationError,
  invitationPage,
  MEMBERSHIP_ID,
} from '../../../lib/account/invitations';
import { errorCode } from '../../../lib/account/messages';
import { identity, requireCustomer } from '../../../lib/account/session';

function answerOf(form: FormData) {
  const page = invitationPage(form.get('back'));
  const membershipId = String(form.get('membershipId') ?? '');
  if (!MEMBERSHIP_ID.test(membershipId)) redirect(invitationBack(page, { error: 'form' }));
  return { page, membershipId };
}

export async function acceptInvitation(form: FormData) {
  const { page, membershipId } = answerOf(form);
  const customer = await requireCustomer(page);
  const people = identity(customer.token);
  const { data, error } = await people.POST('/v1/me/invitations/{membershipId}/accept', {
    params: { path: { membershipId } },
  });
  if (!data) redirect(invitationBack(page, { error: invitationError(errorCode(error)) }));
  // Joined either way; a refused switch only means the business is chosen later.
  await people.POST('/v1/me/active-org', { body: { orgId: data.orgId } });
  redirect(invitationBack(page, { notice: 'invitation_accepted' }));
}

export async function declineInvitation(form: FormData) {
  const { page, membershipId } = answerOf(form);
  const customer = await requireCustomer(page);
  const { error } = await identity(customer.token).POST(
    '/v1/me/invitations/{membershipId}/decline',
    { params: { path: { membershipId } } },
  );
  if (error) redirect(invitationBack(page, { error: invitationError(errorCode(error)) }));
  redirect(invitationBack(page, { notice: 'invitation_declined' }));
}
