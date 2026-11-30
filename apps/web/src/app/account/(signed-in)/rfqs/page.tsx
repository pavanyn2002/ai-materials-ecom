// The buyer's requests for bulk quotes (docs/design/rfqs.md §4): newest first, each with where it
// goes, the date wanted, its items and bids, and its state in words. In the site's look (TF-UI-40).
// TD-03: `?for=<orgId>` lists a business's requests (made from its BOQs), the business made the
// session's working organisation first, as the BOQs' list does (B11).
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountHead, AccountPage, Actions } from '../../../../components/account/ds';
import { RfqList } from '../../../../components/account/rfq-view';
import { cta } from '../../../../components/ds/styles';
import { newestFirst } from '../../../../lib/account/rfqs';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { tradeRfqs } from '../../../../i18n/messages/trade-rfqs';
import { getT } from '../../../../i18n/server';
import { boqOrgsOf } from '../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeRfqs);
  return { title: t('listMetaTitle') };
}

type Search = Promise<{ for?: string }>;

export default async function RfqsPage({ searchParams }: { searchParams: Search }) {
  const [t, { for: forOrg }] = await Promise.all([getT(tradeRfqs), searchParams]);
  const customer = await requireCustomer('/account/rfqs');
  const acting = forOrg ? (await boqOrgsOf(customer.token, forOrg)).acting : null;
  const { data, response } = await coreApi(customer.token).GET('/v1/rfqs', {
    params: { query: acting ? { orgId: acting.id } : {} },
  });
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`rfqs failed with HTTP ${response.status}`);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('listTitle')} lede={t('listLede')}>
        <Actions>
          <Link href="/account/rfqs/new" className={cta('signal', 'md')}>
            {t('ask')}
          </Link>
        </Actions>
      </AccountHead>
      <RfqList rfqs={newestFirst(data.rfqs)} />
    </AccountPage>
  );
}
