// A business's credit from its suppliers (docs/design/supplier-credit.md §6; TD-17): each
// supplier's account with its limit, what is owed and not yet paid, what is available, overdue and
// due now, the days to pay, whether it is paused or blocked by what is overdue, and the terms in
// force to accept (Q7). Each account opens its orders, payments and requests above the limit. The
// business is the one in the link (`for`), made the session's as its purchases page does; only
// its members reach it (`org:purchases:read`). The supplier is the creditor: the page says the
// business pays it directly and the platform neither collects nor lends.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { boqOrgsOf } from '../../boqs/org';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import {
  AcceptTerms,
  AccountFigures,
  AccountState,
} from '../../../../../components/account/supplier-credit-account';
import { cta, TEXT_LINK } from '../../../../../components/ds/styles';
import { tradeSupplierCredit } from '../../../../../i18n/messages/trade-supplier-credit';
import { getLocale, getT } from '../../../../../i18n/server';
import { runtimeBrand } from '../../../../../lib/brand';
import { errorText } from '../../../../../lib/account/messages';
import { msmeDuesHref } from '../../../../../lib/account/msme-dues';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  creditNoticeOf,
  supplierCreditAccountHref,
  supplierCreditHref,
} from '../../../../../lib/account/supplier-credit';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSupplierCredit);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function SupplierCreditPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradeSupplierCredit),
  ]);
  if (!search.for) notFound();
  const customer = await requireCustomer(supplierCreditHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const brand = await runtimeBrand();
  const read = await coreApi(customer.token).GET('/v1/orgs/{orgId}/supplier-credit', {
    params: { path: { orgId: acting.id } },
  });
  if (read.response.status === 404 || read.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!read.data) throw new Error(`supplier credit failed with HTTP ${read.response.status}`);
  const told = creditNoticeOf(search.notice, locale);
  const problem = errorText(search.error, locale);
  const { accounts } = read.data;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName, brand: brand.names.product })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {accounts.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul data-ds aria-label={t('listLabel')} className="flex min-w-0 flex-col gap-4">
          {accounts.map((a) => {
            const supplier = a.supplierName ?? t('theSupplier');
            return (
              <li key={a.id}>
                <Panel id={a.id} title={supplier} data-slot="supplier-credit-account">
                  <AccountState account={a} />
                  <AccountFigures account={a} />
                  {a.msmeMaxDays !== null ? (
                    <Muted>
                      {t.rich('msmeLine', {
                        supplier,
                        days: a.msmeMaxDays,
                        link: (chunks) => (
                          <Link href={msmeDuesHref(acting.id)} className={TEXT_LINK}>
                            {chunks}
                          </Link>
                        ),
                      })}
                    </Muted>
                  ) : null}
                  <AcceptTerms account={a} orgId={acting.id} business={acting.displayName} />
                  <Link
                    href={supplierCreditAccountHref(acting.id, a.id)}
                    className={`${cta('outline', 'sm')} self-start`}
                  >
                    {t.rich('open', { supplier, hidden })}
                  </Link>
                </Panel>
              </li>
            );
          })}
        </ul>
      )}
    </AccountPage>
  );
}
