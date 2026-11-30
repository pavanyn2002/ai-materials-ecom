'use server';
// A supplier's invite taken up (docs/design/supplier-invites.md V1, V3): signed in, the code is
// claimed now and the Trade page says what became of it; signed out, it waits in this browser's
// `trade_invite` cookie and sign-in claims it once, then brings the person to the Trade page.
import { redirect } from 'next/navigation';
import { signInPath } from '../../../lib/account/paths';
import { TRADE_PAGE } from '../../../lib/account/referral-code';
import { sessionToken } from '../../../lib/account/session';
import { inviteCode, invitedPath, JOIN_PATH } from '../../../lib/account/supplier-invite';
import { claimInvite, forgetInvite, keepInvite } from '../../../lib/account/supplier-invite-claim';

export async function joinWithInvite(form: FormData) {
  const code = inviteCode(form.get('invite'));
  if (!code) redirect(JOIN_PATH);
  const token = await sessionToken();
  if (token) {
    const outcome = await claimInvite(token, code);
    // An expired session claims nothing: the code waits for sign-in as when signed out.
    if (outcome !== 'signed_out') {
      await forgetInvite();
      redirect(invitedPath(outcome));
    }
  }
  await keepInvite(code);
  redirect(signInPath(TRADE_PAGE));
}
