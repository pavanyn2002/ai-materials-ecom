// The buyer's BOQs (docs/design/boq.md §4): newest first, each with where it came from, its rows
// and how many are matched, and its state in words; the ways to make another. A buyer in a business
// that buys switches to the business's BOQs and its sites (B11, purchasing.md P2). In the site's
// look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { OrgScheduleAlerts } from '../../../../components/account/boq-schedule';
import { BoqSites } from '../../../../components/account/boq-sites';
import { BoqList } from '../../../../components/account/boq-view';
import {
  AccountHead,
  AccountPage,
  Actions,
  Notice,
  ViewSwitch,
} from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import { boqsHref, mayPrepare, newBoqHref } from '../../../../lib/account/boq-owners';
import { scheduleHref } from '../../../../lib/account/boq-schedule';
import { boqErrorText, listed } from '../../../../lib/account/boqs';
import { noticeText } from '../../../../lib/account/messages';
import { purchasesHref } from '../../../../lib/account/saved-purchases';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { tradeBoqs } from '../../../../i18n/messages/trade-boqs';
import { tradePurchases } from '../../../../i18n/messages/trade-purchases';
import { getLocale, getT } from '../../../../i18n/server';
import { boqOrgsOf } from './org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoqs);
  return { title: t('listMetaTitle') };
}

type Search = Promise<{ notice?: string; error?: string; for?: string }>;

export default async function BoqsPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t, say] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradeBoqs),
    getT(tradePurchases),
  ]);
  const customer = await requireCustomer(boqsHref(search.for));
  const { orgs, acting } = await boqOrgsOf(customer.token, search.for);
  const api = coreApi(customer.token);
  const [list, sites, alerts, addresses] = await Promise.all([
    api.GET('/v1/boqs', { params: { query: acting ? { orgId: acting.id } : {} } }),
    acting
      ? api.GET('/v1/orgs/{orgId}/procurement-contexts', {
          params: { path: { orgId: acting.id } },
        })
      : null,
    // TD-23 (need-by.md N4): the business's rows to order, its workspace for the alerts.
    acting
      ? api.GET('/v1/orgs/{orgId}/schedule-alerts', { params: { path: { orgId: acting.id } } })
      : null,
    // P6: the business's own addresses, for its sites; a member who may not read them sees none.
    acting
      ? identity(customer.token)
          .GET('/v1/orgs/{orgId}/addresses', { params: { path: { orgId: acting.id } } })
          .then((res) => res.data?.addresses ?? [])
          .catch(() => [])
      : [],
  ]);
  // i18n-ignore: a developer error for the logs, never shown
  if (!list.data) throw new Error(`boqs failed with HTTP ${list.response.status}`);
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const canMake = acting === null || mayPrepare(acting);
  const owner = acting ? { orgId: acting.id, contextId: null } : null;
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('listTitle')} lede={t('listLede')}>
        {canMake ? (
          <Actions>
            <Link href={newBoqHref(owner)} className={cta('signal', 'md')}>
              {t('upload')}
            </Link>
            <Link href={`${newBoqHref(owner)}#templates`} className={cta('outline', 'md')}>
              {t('startFromTemplate')}
            </Link>
          </Actions>
        ) : null}
      </AccountHead>
      {orgs.length > 0 ? (
        <ViewSwitch
          label={t('whoseBoqs')}
          views={[
            { href: boqsHref(), label: t('mine'), current: acting === null },
            ...orgs.map((o) => ({
              href: boqsHref(o.id),
              label: o.displayName,
              current: acting?.id === o.id,
            })),
          ]}
        />
      ) : null}
      {search.for && !acting ? <Notice tone="warning">{t('businessUnavailable')}</Notice> : null}
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {acting && alerts?.data ? (
        <OrgScheduleAlerts
          alerts={alerts.data.alerts}
          href={(boqId) => scheduleHref(boqId, acting.id)}
        />
      ) : null}
      {acting ? (
        <Link href={purchasesHref(acting.id)} className={`${cta('outline', 'md')} self-start`}>
          {say('purchasesLink')}
        </Link>
      ) : null}
      {acting && sites?.data ? (
        <BoqSites
          org={acting}
          sites={sites.data.contexts}
          canPrepare={mayPrepare(acting)}
          addresses={addresses}
        />
      ) : null}
      <BoqList boqs={listed(list.data.boqs)} />
    </AccountPage>
  );
}
