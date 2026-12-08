// The customer's shop orders (docs/design/marketplace-orders.md §4): newest first, each with its
// total and where its sellers' parts are, in words. Project materials orders stay on their project.
// A trade buyer's labels show on each, and the list is filtered by client or project
// (trade-extras.md E1: exactly as typed). In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  RecordList,
  Surface,
} from '../../../../components/account/ds';
import { NewestOnly } from '../../../../components/account/newest-only';
import { CONTROL, cta, FIELD, TEXT_LINK } from '../../../../components/ds/styles';
import { accountBuyerExtras } from '../../../../i18n/messages/account-buyer-extras';
import { ordersPages } from '../../../../i18n/messages/orders-pages';
import { getLocale, getT } from '../../../../i18n/server';
import { moment, rupees } from '../../../../lib/account/format';
import { checkoutSummary } from '../../../../lib/account/orders';
import { LIST_CAP } from '../../../../lib/account/list-caps';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { LABEL_MAX, labelFilter, labelText } from '../../../../lib/account/trade-extras';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersPages);
  return { title: t('listMetaTitle') };
}

type Search = Promise<{ client?: string; project?: string }>;

/** A checkout's state as a badge colour: waiting to be paid, lapsed, or under way. */
const toneOf = (status: string): 'warning' | 'neutral' | 'brand' =>
  status === 'pending_payment' ? 'warning' : status === 'lapsed' ? 'neutral' : 'brand';

export default async function OrdersPage({ searchParams }: { searchParams: Search }) {
  const [locale, t, tl] = await Promise.all([
    getLocale(),
    getT(ordersPages),
    getT(accountBuyerExtras),
  ]);
  const query = await searchParams;
  const client = labelFilter(query.client);
  const project = labelFilter(query.project);
  const filtered = client !== undefined || project !== undefined;
  const customer = await requireCustomer('/account/orders');
  const { data, response } = await coreApi(customer.token).GET('/v1/checkouts', {
    params: { query: { ...(client ? { client } : {}), ...(project ? { project } : {}) } },
  });
  if (!data) throw new Error(`orders failed with HTTP ${response.status}`);
  const checkouts = data.checkouts;
  return (
    <AccountPage>
      <AccountHead
        eyebrow={t('listEyebrow')}
        title={t('listTitle')}
        meta={
          <>
            <Link href="/account/addresses" className={TEXT_LINK}>
              {t('addresses')}
            </Link>{' '}
            ·{' '}
            <Link href="/account/reorders" className={TEXT_LINK}>
              {t('scheduledReorders')}
            </Link>{' '}
            ·{' '}
            <Link href="/account/returns" className={TEXT_LINK}>
              {tl('returnsLink')}
            </Link>
          </>
        }
      />
      <Surface>
        <form method="get" className="flex flex-col gap-4" aria-label={t('findLabel')}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={FIELD}>
              <span>{t('client')}</span>
              <input
                className={CONTROL}
                name="client"
                maxLength={LABEL_MAX}
                defaultValue={client ?? ''}
              />
            </label>
            <label className={FIELD}>
              <span>{t('project')}</span>
              <input
                className={CONTROL}
                name="project"
                maxLength={LABEL_MAX}
                defaultValue={project ?? ''}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button type="submit" className={cta('outline', 'md')}>
              {t('find')}
            </button>
            {filtered ? (
              <Link href="/account/orders" className={TEXT_LINK}>
                {t('showEvery')}
              </Link>
            ) : null}
          </div>
        </form>
      </Surface>
      {filtered && checkouts.length === 0 ? (
        <Muted role="status">{t('noneLabelled')}</Muted>
      ) : checkouts.length === 0 ? (
        <EmptyState title={t('noneTitle')}>
          {t.rich('noneBody', {
            link: (chunks) => (
              <Link href="/products" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
      ) : (
        <RecordList
          label={t('listLabel')}
          rows={checkouts.map((c) => {
            const labels = labelText(c, locale);
            return {
              key: c.id,
              href: `/account/orders/${c.id}`,
              title: rupees(c.totals.payPaise),
              meta: `${moment(c.createdAt)} · ${c.city}${labels ? ` · ${labels}` : ''}`,
              status: { label: checkoutSummary(c, locale), tone: toneOf(c.status) },
            };
          })}
        />
      )}
      <NewestOnly count={checkouts.length} cap={LIST_CAP.checkouts} />
    </AccountPage>
  );
}
