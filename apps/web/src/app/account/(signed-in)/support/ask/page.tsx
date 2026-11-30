// Asking about one's own orders (docs/design/voice-support.md §3; plan TD-25): an answer
// written only from the buyer's own orders, each sentence with its order, its time and a link,
// beside the orders themselves and the way to a person at Support. Shown only when core-api says
// the capability is in force for the buyer's business (V1); otherwise the page says so and points
// to a support request, which always works.
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountHead, AccountPage, Notice, Surface } from '../../../../../components/account/ds';
import { SupportAsk } from '../../../../../components/account/support-ask';
import { cta } from '../../../../../components/ds/styles';
import { tradeVoice } from '../../../../../i18n/messages/trade-voice';
import { getT } from '../../../../../i18n/server';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeVoice);
  return { title: t('askMetaTitle') };
}

export default async function SupportAskPage() {
  const t = await getT(tradeVoice);
  const customer = await requireCustomer('/account/support/ask');
  const { data: terms } = await coreApi(customer.token).GET('/v1/voice');
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: '/account/support', label: t('askBack') }}
        title={t('askTitle')}
        lede={t('askLede')}
      />
      {terms?.supportAnswers.enabled ? (
        <Surface>
          <SupportAsk audio={terms.audio} maxChars={terms.maxTranscriptChars} />
        </Surface>
      ) : (
        <>
          <Notice tone="info">
            {t(
              terms?.supportAnswers.reason === 'disabled' ? 'askOffDisabled' : 'askOffNotEvaluated',
            )}
          </Notice>
          <Link href="/account/support/new" className={`${cta('outline', 'md')} self-start`}>
            {t('handoff')}
          </Link>
        </>
      )}
    </AccountPage>
  );
}
