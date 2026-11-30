// A supplier's invite claimed (docs/design/supplier-invites.md V1–V3; R2-53): by the signed-in
// person, from the join page's Continue, or right after sign-in from the code the cookie kept, then
// forgotten whatever the answer. Server only: the cookie is cleared from server actions; pages
// only read the attribution.
import 'server-only';
import { cookies } from 'next/headers';
import { coreApi } from './session';
import {
  INVITE_COOKIE,
  inviteCode,
  inviteCookie,
  inviteOutcome,
  type InviteOutcome,
  type SupplierAttribution,
} from './supplier-invite';

/** V1: the signed-in person uses `code`; a refusal, or core-api being down, is an outcome too. */
export async function claimInvite(token: string, code: string): Promise<InviteOutcome> {
  try {
    const { response, error } = await coreApi(token).POST('/v1/me/supplier-invite', {
      body: { code },
    });
    return inviteOutcome(response.status, error);
  } catch {
    return 'unavailable';
  }
}

/** V3: the code kept on this device until sign-in. */
export async function keepInvite(code: string): Promise<void> {
  const { name, value, ...options } = inviteCookie(code, process.env.NODE_ENV === 'production');
  (await cookies()).set(name, value, options);
}

/** The kept code is used up, whatever the answer was. */
export async function forgetInvite(): Promise<void> {
  const jar = await cookies();
  if (jar.has(INVITE_COOKIE)) jar.delete({ name: INVITE_COOKIE, path: '/' });
}

/**
 * At sign-in: the code a link kept, claimed once and then forgotten whatever the answer, so a
 * refusal is said once and never retried. Null when there was none (or it was not a code).
 */
export async function claimKeptInvite(token: string): Promise<InviteOutcome | null> {
  const code = inviteCode((await cookies()).get(INVITE_COOKIE)?.value);
  await forgetInvite();
  return code ? claimInvite(token, code) : null;
}

/** The person's attribution, or null without one or while core-api cannot answer. */
export async function myInvite(token: string): Promise<SupplierAttribution | null> {
  try {
    const { data } = await coreApi(token).GET('/v1/me/supplier-invite');
    return data?.attribution ?? null;
  } catch {
    return null;
  }
}
