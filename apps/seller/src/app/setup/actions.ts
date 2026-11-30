'use server';
// Choosing the seller organisation a session works for, or setting one up (identity.md §3).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode } from '../../lib/messages';
import { safeNext, withQuery } from '../../lib/paths';
import { currentUser, identity } from '../../lib/session';

export async function chooseOrg(form: FormData) {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  const orgId = String(form.get('orgId') ?? '');
  const next = safeNext(String(form.get('next') ?? ''));
  // Only one of the user's own seller organisations; Identity checks the membership too.
  if (!user.sellerOrgs.some((o) => o.id === orgId))
    redirect(withQuery('/setup', { error: 'form' }));
  const { error } = await identity(user.token).POST('/v1/me/active-org', { body: { orgId } });
  if (error) redirect(withQuery('/setup', { error: errorCode(error) }));
  redirect(next);
}

const NewOrg = z.object({ displayName: z.string().trim().min(2).max(120) });

export async function createOrg(form: FormData) {
  const user = await currentUser();
  if (!user) redirect('/sign-in');
  const parsed = NewOrg.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(withQuery('/setup', { error: 'name' }));
  const api = identity(user.token);
  const created = await api.POST('/v1/orgs', {
    body: { kind: 'seller', displayName: parsed.data.displayName },
  });
  if (!created.data) redirect(withQuery('/setup', { error: errorCode(created.error) }));
  await api.POST('/v1/me/active-org', { body: { orgId: created.data.id } });
  redirect('/onboarding?notice=org_created');
}
