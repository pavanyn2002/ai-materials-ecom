'use server';
// Sign-in with a one-time code (identity.md §4.1): Identity sends the code by email or SMS;
// verifying it returns a session token, kept in an httpOnly cookie.
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode } from '../../lib/messages';
import { safeNext, withQuery } from '../../lib/paths';
import { identity, SESSION_COOKIE, SESSION_DAYS } from '../../lib/session';
import { SIGN_IN_CONTACT_COOKIE, SIGN_IN_PATH } from './contact';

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

const back = (params: Record<string, string | undefined>) => withQuery(SIGN_IN_PATH, params);

export async function requestCode(form: FormData) {
  const parsed = Contact.safeParse(Object.fromEntries(form));
  const next = safeNext(parsed.data?.next ?? null);
  if (!parsed.success) redirect(back({ next, error: 'contact' }));
  const { kind, value } = parsed.data;
  const { data, error } = await identity().POST('/v1/auth/otp/request', {
    body: { kind, value, purpose: 'login' },
  });
  if (!data) redirect(back({ next, error: errorCode(error) }));
  (await cookies()).set(SIGN_IN_CONTACT_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: SIGN_IN_PATH,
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
  if (!data) redirect(back({ next, challenge: challengeId, error: errorCode(error) }));
  const jar = await cookies();
  jar.delete({ name: SIGN_IN_CONTACT_COOKIE, path: SIGN_IN_PATH });
  jar.set(SESSION_COOKIE, data.sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  });
  redirect(next);
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  // Identity revokes the session everywhere; the cookie goes either way.
  if (token)
    await identity(token)
      .POST('/v1/auth/logout')
      .catch(() => undefined);
  jar.delete(SESSION_COOKIE);
  redirect('/sign-in');
}
