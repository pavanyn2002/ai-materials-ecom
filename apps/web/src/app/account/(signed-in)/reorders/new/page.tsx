// A new scheduled reorder (docs/design/trade-extras.md E3): from the cart as it is, priced for the
// business it is bought for, or from a paid order's items (`?from=`), with its name and schedule.
// In the site's look (TF-UI-40).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { createReorder } from '../actions';
import {
  AccountHead,
  AccountPage,
  FORM,
  INLINE_LINK,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { cta } from '../../../../../components/ds/styles';
import { ScheduleFields } from '../../../../../components/account/reorder-view';
import { ordersReorders } from '../../../../../i18n/messages/orders-reorders';
import { getLocale, getT } from '../../../../../i18n/server';
import { errorText } from '../../../../../lib/account/messages';
import { CHECKOUT_ID } from '../../../../../lib/account/orders';
import { requireCustomer } from '../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersReorders);
  return { title: t('newMetaTitle') };
}

type Search = Promise<{ from?: string; error?: string }>;

export default async function NewReorderPage({ searchParams }: { searchParams: Search }) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersReorders)]);
  const query = await searchParams;
  const from = query.from && CHECKOUT_ID.test(query.from) ? query.from : null;
  await requireCustomer(from ? `/account/reorders/new?from=${from}` : '/account/reorders/new');
  const problem = errorText(query.error, locale);
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: '/account/reorders', label: t('eyebrow') }}
        title={t('newTitle')}
        lede={
          from
            ? t.rich('newLedeOrder', {
                link: (chunks) => (
                  <Link href={`/account/orders/${from}`} className={INLINE_LINK}>
                    {chunks}
                  </Link>
                ),
              })
            : t.rich('newLedeCart', {
                link: (chunks) => (
                  <Link href="/cart" className={INLINE_LINK}>
                    {chunks}
                  </Link>
                ),
              })
        }
      />
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="new-reorder" title={t('nameSchedule')}>
        <form action={createReorder} className={FORM}>
          {from ? <input type="hidden" name="from" value={from} /> : null}
          <ScheduleFields />
          <button type="submit" className={cn(cta('signal', 'lg'), 'self-start')}>
            {t('save')}
          </button>
        </form>
      </Panel>
    </AccountPage>
  );
}
