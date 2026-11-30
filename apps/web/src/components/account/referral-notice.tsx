'use client';
// What became of a referral code (docs/design/growth.md G1): sign-in, and the forms that take a
// code, add `referral=<outcome>` to the account page they return to, so the frame says it on
// whichever page that is. Codes only in the URL (W5): the words are ours. In the site's look
// (TF-UI-40): the @brand/site-ui Alert, announced at once when the code was refused.
import { Alert } from '@brand/site-ui';
import { useSearchParams } from 'next/navigation';
import { referralOutcome } from '../../lib/account/referrals';
import { useLocale } from '../../i18n/client';

export function ReferralNotice() {
  const locale = useLocale();
  const outcome = referralOutcome(useSearchParams().get('referral'), locale);
  if (!outcome) return null;
  return (
    <Alert tone={outcome.ok ? 'success' : 'danger'} className="mb-6">
      {outcome.text}
    </Alert>
  );
}
