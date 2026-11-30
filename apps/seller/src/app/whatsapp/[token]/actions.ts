'use server';
// The hand-over from WhatsApp (docs/design/whatsapp-onboarding.md §6.3): the signed-in person
// claims the draft the link names (W3); a seller without a business gets one under the name given
// on WhatsApp; then the business details open filled from the draft.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { coreApi, currentUser, identity } from '../../../lib/session';
import { DRAFT_TOKEN } from '../../../lib/whatsapp';

export async function claimDraft(form: FormData) {
  const token = String(form.get('token') ?? '');
  if (!DRAFT_TOKEN.test(token)) redirect('/');
  const page = `/whatsapp/${token}`;
  const user = await currentUser();
  if (!user) redirect(`/sign-in?next=${encodeURIComponent(page)}`);
  const claimed = await coreApi(user.token).POST('/v1/me/onboarding-drafts/claim', {
    body: { token },
  });
  if (!claimed.data) redirect(withQuery(page, { error: errorCode(claimed.error) }));
  const draft = claimed.data;
  if (draft.kind !== 'seller') redirect(withQuery(page, { error: 'draft_kind' }));
  if (user.sellerOrgs.length === 0) {
    const api = identity(user.token);
    const created = await api.POST('/v1/orgs', {
      body: { kind: 'seller', displayName: draft.displayName },
    });
    if (!created.data) redirect(withQuery(page, { error: errorCode(created.error) }));
    await api.POST('/v1/me/active-org', { body: { orgId: created.data.id } });
  }
  redirect(`/whatsapp/draft/${draft.id}`);
}
