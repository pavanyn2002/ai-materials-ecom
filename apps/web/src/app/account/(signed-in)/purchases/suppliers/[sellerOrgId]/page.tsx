// A supplier's performance over a business's own orders with it (docs/design/
// supplier-statements.md S8, S9; plan TD-18): eight figures from the orders' records, each
// with its counts, what was left out and its formula; "not enough history" said plainly; no
// overall score. The business is the one in the link (`for`), made the session's as its purchases
// pages do. Absent when the business's view is off or it never bought from the supplier.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Muted, Panel } from '../../../../../../components/account/ds';
import { accountSupplierPerformance } from '../../../../../../i18n/messages/account-supplier-performance';
import { getT } from '../../../../../../i18n/server';
import { calendarDay } from '../../../../../../lib/account/format';
import { purchasesHref } from '../../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import {
  EXCLUSION_KEYS,
  METRIC_KEYS,
  metricCounts,
  metricValue,
  ORG_ID,
} from '../../../../../../lib/account/supplier-performance';
import { boqOrgsOf } from '../../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountSupplierPerformance);
  return { title: t('title') };
}

export default async function SupplierPerformancePage({
  params,
  searchParams,
}: {
  params: Promise<{ sellerOrgId: string }>;
  searchParams: Promise<{ for?: string }>;
}) {
  const [{ sellerOrgId }, search, t] = await Promise.all([
    params,
    searchParams,
    getT(accountSupplierPerformance),
  ]);
  if (!ORG_ID.test(sellerOrgId) || !search.for) notFound();
  const customer = await requireCustomer(`/account/purchases/suppliers/${sellerOrgId}`);
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/suppliers/{sellerOrgId}/performance',
    { params: { path: { orgId: acting.id, sellerOrgId } } },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`supplier performance failed with HTTP ${response.status}`);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backLabel') }}
        title={t('title')}
        lede={t('lede')}
      />
      <Muted>
        {t('windowLine', {
          orders: data.orders,
          from: calendarDay(data.window.from),
          to: calendarDay(data.window.to),
        })}{' '}
        {t('minSample', { n: data.minSample })}
      </Muted>
      {data.metrics.map((m) => {
        const value = metricValue(m, data.minSample);
        const counts = metricCounts(m);
        return (
          <Panel key={m.key} id={m.key} title={t(METRIC_KEYS[m.key].title)}>
            <p className="text-lg font-semibold text-ink tabular-nums">
              {t(value.key, value.values)}
            </p>
            <p className="text-sm text-ink">{t(counts.key, counts.values)}</p>
            {m.exclusions.length > 0 ? (
              <p className="text-sm text-ink">
                {t('leftOut', {
                  list: m.exclusions
                    .map((e) => t('leftOutItem', { n: e.orders, why: t(EXCLUSION_KEYS[e.reason]) }))
                    .join('; '),
                })}
              </p>
            ) : null}
            <Muted>{t(METRIC_KEYS[m.key].formula)}</Muted>
          </Panel>
        );
      })}
    </AccountPage>
  );
}
