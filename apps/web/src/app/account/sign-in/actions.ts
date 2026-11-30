'use server';
// Sign-in with a one-time code (docs/design/identity.md §4.1): Identity sends the code by email or
// SMS; verifying it returns a session token, kept in an httpOnly cookie.
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getLocale } from '../../../i18n/server';
import { adoptPersonLocale } from '../../../lib/account/language';
import { errorCode } from '../../../lib/account/messages';
import { safeNext } from '../../../lib/account/paths';
import { claimKeptReferral } from '../../../lib/account/referral-claim';
import { identity, SESSION_COOKIE, SESSION_DAYS } from '../../../lib/account/session';
import { INVITED_PARAM } from '../../../lib/account/supplier-invite';
import { claimKeptInvite } from '../../../lib/account/supplier-invite-claim';
import { moveGuestStyleInto } from '../../../lib/storefront/style-move';
import { moveGuestShopInto } from '../../../editions';
import { SIGN_IN_CONTACT_COOKIE } from './contact';

const Contact = z.object({
  kind: z.enum(['email', 'phone']),
  value: z.string().trim().min(5).max(254),
  next: z.string().optional(),
});
const Code = z.object({
  challengeId: z.string().min(1).max(64),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
  next: z.string().optional(),
});

const back = (params: Record<string, string>) =>
  `/account/sign-in?${new URLSearchParams(params).toString()}`;

export async function requestCode(form: FormData) {
  const parsed = Contact.safeParse(Object.fromEntries(form));
  const next = safeNext(parsed.data?.next ?? null);
  if (!parsed.success) redirect(back({ next, error: 'contact' }));
  const { kind, value } = parsed.data;
  const { data, error } = await identity().POST('/v1/auth/otp/request', {
    body: { kind, value, purpose: 'login' },
  });
  if (!data) redirect(back({ next, error: errorCode(error) }));
  // Where the code went is shown on the next page from a cookie, not the URL, so the contact
  // stays out of access logs and browser history (R1-52).
  (await cookies()).set(SIGN_IN_CONTACT_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/account/sign-in',
    maxAge: 600,
  });
  redirect(back({ next, challenge: data.challengeId }));
}

export async function verifyCode(form: FormData) {
  const parsed = Code.safeParse(Object.fromEntries(form));
  const next = safeNext(parsed.data?.next ?? null);
  if (!parsed.success) {
    const challenge = String(form.get('challengeId') ?? '');
    redirect(back({ next, challenge, error: 'code' }));
  }
  const { challengeId, code } = parsed.data;
  // A new account needs the person's declaration that they are 18 or over (DPDP Rules 2025 r.10).
  const adultDeclared = form.get('adult') === 'yes';
  const { data, error } = await identity().POST('/v1/auth/otp/verify', {
    body: { challengeId, code, adultDeclared },
  });
  if (!data) {
    redirect(back({ next, challenge: challengeId, error: errorCode(error) }));
  }
  const jar = await cookies();
  jar.delete({ name: SIGN_IN_CONTACT_COOKIE, path: '/account/sign-in' });
  jar.set(SESSION_COOKIE, data.sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  });
  // The person's language follows them to this browser (R3-02, i18n.md §5).
  const locale = (await adoptPersonLocale(data.sessionToken)) ?? (await getLocale());
  // A board saved, a cart filled and a style quiz taken before signing in move into the account
  // now (storefront.md SF7, SF11; style-quiz.md ST4). If core-api cannot take them, sign-in still
  // succeeds and the boards, cart and style pages offer the move again; a cart line no seller
  // offers now is left out and said so. The moved board is named in the person's language.
  const cart = await moveGuestShopInto(data.sessionToken, locale);
  await moveGuestStyleInto(data.sessionToken);
  // A friend's referral link followed before signing in (growth.md G1): used once, now, and
  // forgotten whatever the answer; the account's pages say what became of it.
  const referral = await claimKeptReferral(data.sessionToken);
  // A supplier's invite link followed before signing in (supplier-invites.md V1, V3): claimed once,
  // now, and forgotten whatever the answer; the Trade page says what became of it.
  const invite = await claimKeptInvite(data.sessionToken);
  const extra = new URLSearchParams();
  if (cart.skipped > 0) extra.set('cart', 'moved_some');
  if (referral) extra.set('referral', referral);
  if (invite) extra.set(INVITED_PARAM, invite);
  const query = extra.toString();
  redirect(query ? `${next}${next.includes('?') ? '&' : '?'}${query}` : next);
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  // Identity revokes the session everywhere (I4); the cookie goes either way.
  if (token)
    await identity(token)
      .POST('/v1/auth/logout')
      .catch(() => undefined);
  jar.delete(SESSION_COOKIE);
  redirect('/account/sign-in');
}
