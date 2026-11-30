// Where the WhatsApp link lands (docs/design/whatsapp-onboarding.md §6.3): signed in, one tap
// claims the trade application started on WhatsApp. A POST, so a link preview cannot claim it. In
// the site's look (TF-UI-40).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Notice, Surface } from '../../../../../../components/account/ds';
import { cta } from '../../../../../../components/ds/styles';
import { errorText } from '../../../../../../lib/account/messages';
import { requireCustomer } from '../../../../../../lib/account/session';
import { DRAFT_TOKEN } from '../../../../../../lib/account/whatsapp';
import { claimTradeDraft } from './actions';
import { tradeAccount } from '../../../../../../i18n/messages/trade-account';
import { getLocale, getT } from '../../../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeAccount);
  return { title: t('whatsappMetaTitle') };
}

type Params = Promise<{ token: string }>;
type Search = Promise<Record<string, string | undefined>>;

export default async function TradeWhatsappPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ token }, locale, t] = await Promise.all([params, getLocale(), getT(tradeAccount)]);
  if (!DRAFT_TOKEN.test(token)) notFound();
  const { error } = await searchParams;
  await requireCustomer(`/account/trade/whatsapp/${token}`);
  return (
    <AccountPage narrow>
      <AccountHead eyebrow={t('eyebrow')} title={t('whatsappTitle')} lede={t('whatsappLede')} />
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <Surface>
        <form action={claimTradeDraft}>
          <input type="hidden" name="token" value={token} />
          <button type="submit" className={cta('signal', 'lg')}>
            {t('continue')}
          </button>
        </form>
      </Surface>
    </AccountPage>
  );
}
