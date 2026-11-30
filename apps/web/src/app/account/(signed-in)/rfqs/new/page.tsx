// Asking for a bulk quote (docs/design/rfqs.md §4, R1): the site from the customer's addresses,
// the date it is wanted by, and up to ten items, each a SKU or words within a category. In
// the site's look (TF-UI-40).
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { AccountHead, AccountPage, Notice } from '../../../../../components/account/ds';
import { RfqRequestForm } from '../../../../../components/account/rfq-view';
import { rfqErrorText, rowCount } from '../../../../../lib/account/rfqs';
import { identity, requireCustomer } from '../../../../../lib/account/session';
import { tree } from '../../../../../lib/storefront/data';
import { tradeRfqs } from '../../../../../i18n/messages/trade-rfqs';
import { getLocale, getT } from '../../../../../i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeRfqs);
  return { title: t('newMetaTitle') };
}

type Search = Promise<{ rows?: string; error?: string }>;

export default async function NewRfqPage({ searchParams }: { searchParams: Search }) {
  const [query, locale, t] = await Promise.all([searchParams, getLocale(), getT(tradeRfqs)]);
  const customer = await requireCustomer('/account/rfqs/new');
  const [addresses, categories] = await Promise.all([
    identity(customer.token).GET('/v1/me/addresses'),
    tree(),
  ]);
  // i18n-ignore: a developer error for the logs, never shown
  if (!addresses.data) throw new Error(`addresses failed with HTTP ${addresses.response.status}`);
  const error = rfqErrorText(query.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/rfqs', label: t('listTitle') }}
        title={t('newTitle')}
        lede={t('newLede')}
      />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {categories === null ? <Notice tone="danger">{t('categoriesUnavailable')}</Notice> : null}
      <RfqRequestForm
        addresses={addresses.data.addresses}
        categories={[...(categories ?? [])].sort((a, b) => a.name.localeCompare(b.name))}
        rows={rowCount(query.rows)}
        attempt={randomUUID()}
      />
    </AccountPage>
  );
}
