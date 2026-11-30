// The buyer's scheduled reorders (docs/design/trade-extras.md E3, Q3): each with its schedule,
// next day and state; on its day it is priced again and the buyer is told, and nothing is paid
// until they check out. In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountHead, AccountPage, Actions, Notice } from '../../../../components/account/ds';
import { ReorderList } from '../../../../components/account/reorder-view';
import { cta } from '../../../../components/ds/styles';
import { ordersReorders } from '../../../../i18n/messages/orders-reorders';
import { getLocale, getT } from '../../../../i18n/server';
import { noticeText } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersReorders);
  return { title: t('listMetaTitle') };
}

type Search = Promise<{ notice?: string }>;

export default async function ReordersPage({ searchParams }: { searchParams: Search }) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersReorders)]);
  const { notice } = await searchParams;
  const customer = await requireCustomer('/account/reorders');
  const { data, response } = await coreApi(customer.token).GET('/v1/reorders');
  if (!data) throw new Error(`reorders failed with HTTP ${response.status}`);
  const told = noticeText(notice, locale);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('listEyebrow')} title={t('listTitle')} lede={t('listLede')}>
        <Actions>
          <Link href="/account/reorders/new" className={cta('signal', 'md')}>
            {t('saveCart')}
          </Link>
          <Link href="/account/orders" className={cta('outline', 'md')}>
            {t('fromOrder')}
          </Link>
        </Actions>
      </AccountHead>
      {told ? <Notice tone="success">{told}</Notice> : null}
      <ReorderList reorders={data.reorders} />
    </AccountPage>
  );
}
