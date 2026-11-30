// A business's BOQ need-by schedule (docs/design/need-by.md; plan TD-23): opened as the
// business (its session switched first, as the BOQ page does), it shows what the dates say today,
// the open alerts, the rows with their need-by and order-by dates and the history of moved dates;
// owners and purchasers set the dates. A person's own BOQ has none: back to the BOQ. In the site's
// look (TF-UI-40).
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import {
  ScheduleAlerts,
  ScheduleHistory,
  ScheduleRows,
  ScheduleSummary,
} from '../../../../../../components/account/boq-schedule';
import { AccountHead, AccountPage, Notice } from '../../../../../../components/account/ds';
import { BOQ_ID } from '../../../../../../lib/account/boqs';
import { mayPrepare, ORG_ID } from '../../../../../../lib/account/boq-owners';
import { scheduleErrorKey, scheduleHref } from '../../../../../../lib/account/boq-schedule';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { visitorPlace } from '../../../../../../lib/site-data';
import { tradeBoqSchedule } from '../../../../../../i18n/messages/trade-boq-schedule';
import { getT } from '../../../../../../i18n/server';
import { boqOrgsOf } from '../../org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBoqSchedule);
  return { title: t('metaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ saved?: string; error?: string; for?: string }>;

export default async function SchedulePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search, t] = await Promise.all([params, searchParams, getT(tradeBoqSchedule)]);
  if (!BOQ_ID.test(id)) notFound();
  // Signing in comes back as the business (`for`): the alert's link names it, and without it the
  // BOQ is not found.
  const customer = await requireCustomer(
    scheduleHref(id, search.for && ORG_ID.test(search.for) ? search.for : null),
  );
  const { acting } = await boqOrgsOf(customer.token, search.for);
  const { data: view, response } = await coreApi(customer.token).GET('/v1/boqs/{id}/schedule', {
    params: { path: { id } },
  });
  if (response.status === 404) notFound();
  if (response.status === 409) redirect(`/account/boqs/${id}`);
  // i18n-ignore: a developer error for the logs, never shown
  if (!view) throw new Error(`schedule failed with HTTP ${response.status}`);
  const { place } = await visitorPlace();
  const problem = scheduleErrorKey(search.error);
  const canPrepare = acting !== null && acting.id === view.buyerOrgId && mayPrepare(acting);
  const boqHref = `/account/boqs/${id}?${new URLSearchParams({ for: view.buyerOrgId }).toString()}`;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: boqHref, label: t('backToBoq') }}
        title={t('title')}
        lede={t('lede')}
        meta={view.name}
      />
      {search.saved ? <Notice tone="success">{t('saved')}</Notice> : null}
      {problem ? <Notice tone="danger">{t(problem)}</Notice> : null}
      <ScheduleSummary view={view} />
      <ScheduleAlerts view={view} />
      <ScheduleRows view={view} canPrepare={canPrepare} defaultCity={place.city} />
      <ScheduleHistory view={view} />
    </AccountPage>
  );
}
