// Using a referral code (docs/design/growth.md §4, G1; R2-02): the one a `?ref=` link left in this
// device's cookie, claimed once right after signing in, and one typed on the Refer a friend or
// Trade page. Server only: the cookie is cleared from server actions, and pages only read it.
import 'server-only';
import { cookies } from 'next/headers';
import { REFERRAL_COOKIE, referralCode } from './referral-code';
import { claimOutcome, type ReferralOutcome } from './referrals';
import { coreApi } from './session';

/** The person's claim of `code`; a refusal, or core-api being down, is an outcome too. */
export async function claimAsPerson(token: string, code: string): Promise<ReferralOutcome> {
  try {
    const { response, error } = await coreApi(token).POST('/v1/me/referral/claim', {
      body: { code },
    });
    return claimOutcome(response.status, error, 'customer');
  } catch {
    return 'unavailable';
  }
}

/** A trade account's claim of another trade account's `code` (its owner, the session's org). */
export async function claimAsTradeAccount(
  token: string,
  orgId: string,
  code: string,
): Promise<ReferralOutcome> {
  try {
    const { response, error } = await coreApi(token).POST('/v1/orgs/{orgId}/referral/claim', {
      params: { path: { orgId } },
      body: { code },
    });
    return claimOutcome(response.status, error, 'trade');
  } catch {
    return 'unavailable';
  }
}

/** The code a link left on this device, to fill the form with (pages read; they cannot clear). */
export async function keptReferral(): Promise<string | null> {
  return referralCode((await cookies()).get(REFERRAL_COOKIE)?.value);
}

/** The link's code is used up, whatever the answer was. */
export async function forgetReferral(): Promise<void> {
  const jar = await cookies();
  if (jar.has(REFERRAL_COOKIE)) jar.delete({ name: REFERRAL_COOKIE, path: '/' });
}

/**
 * At sign-in: the code a link left, claimed once and then forgotten whatever the answer, so a
 * refusal is said once and never retried. Null when there was none (or it was not a code).
 */
export async function claimKeptReferral(token: string): Promise<ReferralOutcome | null> {
  const code = await keptReferral();
  await forgetReferral();
  return code ? claimAsPerson(token, code) : null;
}
