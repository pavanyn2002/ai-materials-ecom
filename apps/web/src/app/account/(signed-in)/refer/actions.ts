'use server';
// A friend's referral code typed on Refer a friend (docs/design/growth.md §4, G1): claimed for the
// signed-in person, and the code a link left on this device forgotten, as it has had its answer.
import { redirect } from 'next/navigation';
import { claimAsPerson, forgetReferral } from '../../../../lib/account/referral-claim';
import { referralCode } from '../../../../lib/account/referral-code';
import { requireCustomer } from '../../../../lib/account/session';

const PAGE = '/account/refer';

export async function claimMyReferral(form: FormData) {
  const customer = await requireCustomer(PAGE);
  const code = referralCode(form.get('code'));
  if (!code) redirect(`${PAGE}?referral=format`);
  const outcome = await claimAsPerson(customer.token, code);
  await forgetReferral();
  redirect(`${PAGE}?referral=${outcome}`);
}
