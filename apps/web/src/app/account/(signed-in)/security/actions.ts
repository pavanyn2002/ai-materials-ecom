'use server';
// Signed-in devices (ASVS 3.3.4, pro-team.md T6): sign out one, or every other. Identity only lets
// a customer revoke their own sessions.
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/security';
const SESSION_ID = /^ses_[0-9A-HJKMNP-TV-Z]{26}$/;

export async function signOutDevice(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const sessionId = String(form.get('sessionId') ?? '');
  if (!SESSION_ID.test(sessionId)) redirect(`${PAGE}?error=GENERIC`);
  const { error } = await identity(customer.token).DELETE('/v1/me/sessions/{sessionId}', {
    params: { path: { sessionId } },
  });
  redirect(error ? `${PAGE}?error=${errorCode(error)}` : `${PAGE}?notice=device_signed_out`);
}

export async function signOutOthers() {
  const customer = await requireCustomer(PAGE);
  const { error } = await identity(customer.token).POST('/v1/me/sessions/revoke-others');
  redirect(error ? `${PAGE}?error=${errorCode(error)}` : `${PAGE}?notice=others_signed_out`);
}
