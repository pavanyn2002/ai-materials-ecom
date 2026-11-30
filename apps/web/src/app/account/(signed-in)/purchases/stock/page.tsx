// A business's site stock (docs/design/site-inventory.md §6; TD-26): each of its sites with what its
// store holds, what crews have and what is on the way, and the business's usable surplus before
// anyone buys more. The business is the one in the link (`for`), made the session's as its
// purchases page does. Only its members reach it. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { cta } from '../../../../../components/ds/styles';
import { tradeSiteStock } from '../../../../../i18n/messages/trade-site-stock';
import { getT } from '../../../../../i18n/server';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { siteStockHref, stockHref } from '../../../../../lib/account/site-stock';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSiteStock);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function SiteStockPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeSiteStock)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(stockHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [read, extra] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/site-stock', at),
    api.GET('/v1/orgs/{orgId}/site-stock-surplus', at),
  ]);
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`site stock failed with HTTP ${read.response.status}`);
  const { sites } = read.data;
  const surplus = extra.data?.surplus ?? [];
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {sites.length === 0 ? (
        <EmptyState title={t('sitesLabel')}>{t('noSites')}</EmptyState>
      ) : (
        <ul data-ds aria-label={t('sitesLabel')} className="flex min-w-0 flex-col gap-4">
          {sites.map((s) => (
            <li key={s.id}>
              <Panel id={s.id} title={s.name}>
                {s.status === 'closed' ? <StatusBadge label={t('closed')} tone="neutral" /> : null}
                <Muted>
                  {s.lines === 0
                    ? t('siteEmpty')
                    : t('siteLine', {
                        available: s.available,
                        issued: s.issued,
                        inTransit: s.inTransit,
                      })}
                </Muted>
                {s.transfersIn > 0 ? (
                  <StatusBadge
                    label={t('transfersWaiting', { count: s.transfersIn })}
                    tone="waiting"
                  />
                ) : null}
                <Link
                  href={siteStockHref(acting.id, s.id)}
                  className={`${cta('outline', 'sm')} self-start`}
                >
                  {t.rich('open', { name: s.name, hidden })}
                </Link>
              </Panel>
            </li>
          ))}
        </ul>
      )}
      <Panel id="surplus" title={t('surplusTitle')} lede={t('surplusLede')}>
        {surplus.length === 0 ? (
          <Muted>{t('surplusEmpty')}</Muted>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {surplus.map((x) => (
              <li key={`${x.variantId}|${x.unit}`} className="flex min-w-0 flex-col gap-1 py-3">
                <span className="min-w-0 text-sm font-semibold break-words text-ink">
                  {t('surplusLine', { name: x.name, available: x.available, unit: x.unit })}
                </span>
                <span className="min-w-0 text-sm break-words text-ink-muted">
                  {x.sites
                    .map((s) => t('surplusSite', { site: s.name, available: s.available }))
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </AccountPage>
  );
}
