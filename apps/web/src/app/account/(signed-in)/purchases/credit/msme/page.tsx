// A business's dues to its MSME suppliers (docs/design/msme-payments.md MP5, §6; FG-03): orders on
// the credit of suppliers with a Udyam number, delivered and not yet paid, those past the day the
// MSMED Act allows first, each with its day and where it stands for the business's income tax
// (s.43B(h)), and why the day matters in plain words. The business is the one in the link (`for`),
// made the session's as its credit page does; only its members reach it (`org:purchases:read`).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { boqOrgsOf } from '../../../boqs/org';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Facts,
  Muted,
  Panel,
} from '../../../../../../components/account/ds';
import { DueItem } from '../../../../../../components/account/msme-dues';
import { tradeMsmeDues } from '../../../../../../i18n/messages/trade-msme-dues';
import { getT } from '../../../../../../i18n/server';
import { runtimeBrand } from '../../../../../../lib/brand';
import { rupees } from '../../../../../../lib/account/format';
import { msmeDuesHref, splitDues, totalOwed } from '../../../../../../lib/account/msme-dues';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { supplierCreditHref } from '../../../../../../lib/account/supplier-credit';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeMsmeDues);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string }>;

export default async function MsmeDuesPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeMsmeDues)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(msmeDuesHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const brand = await runtimeBrand();
  const read = await coreApi(customer.token).GET('/v1/orgs/{orgId}/supplier-credit/msme-dues', {
    params: { path: { orgId: acting.id } },
  });
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`msme dues failed with HTTP ${read.response.status}`);
  const { dues } = read.data;
  const { late, toPay } = splitDues(dues);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: supplierCreditHref(acting.id), label: t('backToCredit') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName, brand: brand.names.product })}
      />
      {dues.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <>
          <Facts
            items={[
              { key: 'owed', label: t('fig.owed'), value: rupees(totalOwed(dues)) },
              { key: 'late', label: t('fig.late'), value: rupees(totalOwed(late)) },
              { key: 'count', label: t('fig.count'), value: String(dues.length) },
            ]}
          />
          {late.length > 0 ? (
            <Panel id="late" title={t('lateTitle')}>
              <ul aria-label={t('lateTitle')} className="flex min-w-0 flex-col gap-4">
                {late.map((d) => (
                  <DueItem key={d.entryId} due={d} />
                ))}
              </ul>
            </Panel>
          ) : null}
          {toPay.length > 0 ? (
            <Panel id="to-pay" title={t('toPayTitle')}>
              <ul aria-label={t('toPayTitle')} className="flex min-w-0 flex-col gap-4">
                {toPay.map((d) => (
                  <DueItem key={d.entryId} due={d} />
                ))}
              </ul>
            </Panel>
          ) : null}
        </>
      )}
      <Panel id="why" title={t('explainTitle')}>
        <Muted>{t('explainLaw')}</Muted>
        <Muted>{t('explainTax')}</Muted>
        <Muted>{t('explainInterest')}</Muted>
        <Muted>{t('explainNote')}</Muted>
      </Panel>
    </AccountPage>
  );
}
