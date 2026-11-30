// A business's GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md §6; FG-29): the periods
// it imported, newest first, each with its documents and warnings, and for owners the form that
// imports the portal's file for a period. The business is the one in the link (`for`), made the
// session's as its other purchases pages do; core-api decides who reads (`org:money:read`).
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { Gstr2bUpload } from '../../../../../components/account/gstr2b-upload';
import { cta } from '../../../../../components/ds/styles';
import { tradeGstr2b } from '../../../../../i18n/messages/trade-gstr2b';
import { getT } from '../../../../../i18n/server';
import { day, istToday } from '../../../../../lib/account/format';
import { gstr2bHref, gstr2bPeriodHref } from '../../../../../lib/account/gstr2b';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeGstr2b);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string }>;

export default async function Gstr2bPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeGstr2b)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(gstr2bHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const back = { href: purchasesHref(acting.id), label: t('backToPurchases') };
  const list = await coreApi(customer.token).GET('/v1/orgs/{orgId}/gstr2b', {
    params: { path: { orgId: acting.id } },
  });
  if (list.response.status === 403) {
    return (
      <AccountPage>
        <AccountHead back={back} eyebrow={t('eyebrow')} title={t('title')} />
        <Notice tone="warning">{t('cannotRead')}</Notice>
      </AccountPage>
    );
  }
  // i18n-ignore: a developer error for the logs, never shown
  if (!list.data) throw new Error(`GSTR-2B imports failed with HTTP ${list.response.status}`);
  // The newest import of each period is the period's (G2).
  const periods = [...new Map(list.data.imports.map((i) => [i.period, i])).values()];
  // The month just ended is the usual one to import; the current month has begun too.
  const thisMonth = istToday().slice(0, 7);
  return (
    <AccountPage>
      <AccountHead
        back={back}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      <Panel id="periods" title={t('importsTitle')}>
        {periods.length === 0 ? (
          <EmptyState title={t('importsEmpty')} />
        ) : (
          <ul
            aria-label={t('importsTitle')}
            className="flex min-w-0 flex-col divide-y divide-border"
          >
            {periods.map((p) => (
              <li
                key={p.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-semibold text-ink">
                    {t('importRow', {
                      period: p.period,
                      entries: p.entriesCount,
                      when: day(p.importedAt),
                    })}
                  </span>
                  {p.warningsCount > 0 ? (
                    <Muted>{t('warningsCount', { count: p.warningsCount })}</Muted>
                  ) : null}
                </span>
                <Link href={gstr2bPeriodHref(acting.id, p.period)} className={cta('outline', 'sm')}>
                  {t('openPeriod', { period: p.period })}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {list.data.may.manage ? (
        <Panel id="import" title={t('uploadTitle')} lede={t('uploadLede')}>
          <Gstr2bUpload orgId={acting.id} attempt={randomUUID()} defaultPeriod={thisMonth} />
        </Panel>
      ) : null}
    </AccountPage>
  );
}
