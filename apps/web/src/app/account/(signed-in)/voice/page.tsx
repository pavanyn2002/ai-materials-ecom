// Saying or typing an order (docs/design/voice-support.md §2; plan TD-25): the buyer's words
// become a transcript they correct and a draft of lines they check and add to their own cart, one
// at a time. Shown only when core-api says the capability is in force for the buyer's business
// (off until a language's evaluation passed, V1); otherwise the page says so and the cart stands.
import type { Metadata } from 'next';
import { AccountHead, AccountPage, Notice, Surface } from '../../../../components/account/ds';
import { VoiceDraft } from '../../../../components/account/voice-draft';
import { tradeVoice } from '../../../../i18n/messages/trade-voice';
import { getT } from '../../../../i18n/server';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeVoice);
  return { title: t('metaTitle') };
}

export default async function VoiceOrderPage() {
  const t = await getT(tradeVoice);
  const customer = await requireCustomer('/account/voice');
  const { data: terms } = await coreApi(customer.token).GET('/v1/voice');
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: '/cart', label: t('backLabel') }}
        title={t('title')}
        lede={t('lede')}
      />
      {terms?.orderDrafts.enabled ? (
        <Surface>
          <VoiceDraft audio={terms.audio} maxChars={terms.maxTranscriptChars} />
        </Surface>
      ) : (
        <Notice tone="info">
          {t(terms?.orderDrafts.reason === 'disabled' ? 'offDisabled' : 'offNotEvaluated')}
        </Notice>
      )}
    </AccountPage>
  );
}
