// A business's quotations (docs/design/invoice-matching.md M9; procurement-screens.md, FS-02): the
// quotations dealers handed it, newest first, each with its supplier, number, date, validity,
// total, state and file; for one who prepares its purchases, confirming a checked draft,
// withdrawing one, and the form that records a new one from its uploaded file. The business is the
// one in the link (`for`), made the session's as its purchases pages do. Only its members reach it.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { SupplierDocumentForm } from '../../../../../components/account/supplier-document-form';
import { SupplierDocumentSteps } from '../../../../../components/account/supplier-document-steps';
import { accountSupplierDocuments } from '../../../../../i18n/messages/account-supplier-documents';
import { getLocale, getT } from '../../../../../i18n/server';
import { mayPrepare } from '../../../../../lib/account/boq-owners';
import { day, rupees, type Tone } from '../../../../../lib/account/format';
import { errorText } from '../../../../../lib/account/messages';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  documentError,
  documentNotice,
  quotationsHref,
  type SupplierDocumentView,
} from '../../../../../lib/account/supplier-documents';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountSupplierDocuments);
  return { title: t('quotationsMetaTitle') };
}

const STATE = {
  draft: { key: 'stateDraft', tone: 'waiting' },
  confirmed: { key: 'stateConfirmed', tone: 'done' },
  withdrawn: { key: 'stateWithdrawn', tone: 'neutral' },
} as const satisfies Record<
  SupplierDocumentView['status'],
  { key: 'stateDraft' | 'stateConfirmed' | 'stateWithdrawn'; tone: Tone }
>;

export default async function QuotationsPage({
  searchParams,
}: {
  searchParams: Promise<{ for?: string; documents?: string; error?: string }>;
}) {
  const [search, t, locale] = await Promise.all([
    searchParams,
    getT(accountSupplierDocuments),
    getLocale(),
  ]);
  if (!search.for) notFound();
  const customer = await requireCustomer(quotationsHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET('/v1/orgs/{orgId}/quotations', {
    params: { path: { orgId: acting.id } },
  });
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`quotations failed with HTTP ${response.status}`);
  const told = documentNotice(search.documents);
  const own = documentError(search.error);
  const problem = own ? t(`error.${own}`) : errorText(search.error, locale);
  const prepares = mayPrepare(acting);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('quotationsEyebrow') }}
        eyebrow={t('quotationsEyebrow')}
        title={t('quotationsTitle')}
        lede={t('quotationsLede')}
      />
      {told ? <Notice tone="success">{t(`notice.${told}`)}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {data.quotations.length === 0 ? (
        <EmptyState title={t('quotationsNone')}>{t('quotationsLede')}</EmptyState>
      ) : (
        <ul
          id="quotations"
          aria-label={t('quotationsTitle')}
          className="flex min-w-0 flex-col divide-y divide-border"
        >
          {data.quotations.map((q) => (
            <li key={q.id} className="flex min-w-0 flex-col gap-2 py-4">
              <span className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <span className="min-w-0 font-medium break-words text-ink">
                  {t('quotationLine', {
                    supplier: q.supplierName ?? t('unnamedSupplier'),
                    number: q.number,
                    date: day(q.issuedOn),
                    amount: rupees(q.totalPaise),
                  })}
                </span>
                <StatusBadge label={t(STATE[q.status].key)} tone={STATE[q.status].tone} />
              </span>
              <Muted>
                {[
                  q.validUntil ? t('quotationValid', { date: day(q.validUntil) }) : null,
                  t('quotationLines', { n: q.lines.length }),
                  q.ai ? t('readByAi') : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Muted>
              {q.withdrawReason ? (
                <Muted>{t('withdrawnWhy', { reason: q.withdrawReason })}</Muted>
              ) : null}
              {q.fileUrl ? (
                <a
                  href={q.fileUrl}
                  className="self-start text-sm text-ink underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('openFile')}
                </a>
              ) : null}
              {prepares ? <SupplierDocumentSteps doc={q} orgId={acting.id} /> : null}
            </li>
          ))}
        </ul>
      )}
      {prepares ? (
        <Panel id="record" title={t('formTitleQuotation')} lede={t('formLedeQuotation')}>
          <SupplierDocumentForm orgId={acting.id} attempt={randomUUID()} />
        </Panel>
      ) : null}
    </AccountPage>
  );
}
