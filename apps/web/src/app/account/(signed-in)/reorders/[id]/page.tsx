// One scheduled reorder (docs/design/trade-extras.md E3, §7): its schedule and state, its items
// priced now at its place for its business, naming any that cannot be bought (and those the cart
// just skipped), and its actions. In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { PricedLines, ReorderActions } from '../../../../../components/account/reorder-view';
import { ordersReorders } from '../../../../../i18n/messages/orders-reorders';
import { getLocale, getT } from '../../../../../i18n/server';
import { calendarDay } from '../../../../../lib/account/format';
import { errorText, noticeText } from '../../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  readSkippedVariants,
  REORDER_ID,
  reorderStatus,
  scheduleText,
} from '../../../../../lib/account/trade-extras';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersReorders);
  return { title: t('oneMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string; skipped?: string }>;

export default async function ReorderPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersReorders)]);
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!REORDER_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/reorders/${id}`);
  const { data: priced, response } = await coreApi(customer.token).GET('/v1/reorders/{id}/priced', {
    params: { path: { id } },
  });
  if (response.status === 404) notFound();
  if (!priced) throw new Error(`reorder failed with HTTP ${response.status}`);
  const reorder = priced.reorder;
  const status = reorderStatus(reorder.status, locale);
  const told = noticeText(query.notice, locale);
  const problem = errorText(query.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/reorders', label: t('eyebrow') }}
        title={reorder.name}
        meta={
          <>
            {scheduleText(reorder.schedule, locale)} · {reorder.city}
            {reorder.status === 'active'
              ? ` · ${t('nextOn', { date: calendarDay(reorder.nextOn) })}`
              : ''}
          </>
        }
      >
        <StatusBadge label={status.label} tone={status.tone} />
      </AccountHead>
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="reorder-items" title={t('itemsPriced')}>
        <PricedLines priced={priced} skipped={readSkippedVariants(query.skipped)} />
      </Panel>
      <ReorderActions reorder={reorder} />
    </AccountPage>
  );
}
