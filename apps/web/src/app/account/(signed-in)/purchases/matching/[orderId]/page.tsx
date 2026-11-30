// One of a business's orders matched with its invoices and receipts
// (docs/design/invoice-matching.md §6; plan TD-15): what was ordered, received and invoiced,
// the documents, what does not match, and for an approver where the business allows it, accepting a
// finding as it stands. The business is the one in the link (`for`), made the session's as its
// purchases pages do. Only its members reach it. FS-02: one who receives the business's goods
// records the supplier's invoice it was handed, and confirms or withdraws it.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Notice } from '../../../../../../components/account/ds';
import { OrderMatching } from '../../../../../../components/account/order-matching';
import { accountMatching } from '../../../../../../i18n/messages/account-matching';
import { accountSupplierDocuments } from '../../../../../../i18n/messages/account-supplier-documents';
import { getLocale, getT } from '../../../../../../i18n/server';
import {
  MATCHING_ERROR_KEYS,
  matchingNotice,
  ORDER_ID,
} from '../../../../../../lib/account/matching';
import { errorText } from '../../../../../../lib/account/messages';
import { mayReceive } from '../../../../../../lib/account/receiving';
import { purchasesHref } from '../../../../../../lib/account/saved-purchases';
import { documentError, documentNotice } from '../../../../../../lib/account/supplier-documents';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountMatching);
  return { title: t('title') };
}

export default async function BusinessMatchingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ for?: string; matching?: string; documents?: string; error?: string }>;
}) {
  const [{ orderId }, search, t, say, locale] = await Promise.all([
    params,
    searchParams,
    getT(accountMatching),
    getT(accountSupplierDocuments),
    getLocale(),
  ]);
  if (!ORDER_ID.test(orderId) || !search.for) notFound();
  const customer = await requireCustomer(`/account/purchases/matching/${orderId}`);
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/matching/{orderId}',
    { params: { path: { orgId: acting.id, orderId } } },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`matching failed with HTTP ${response.status}`);
  const told = matchingNotice(search.matching);
  const recorded = documentNotice(search.documents);
  const ownError = search.error ? MATCHING_ERROR_KEYS[search.error] : undefined;
  const docError = documentError(search.error);
  const problem = ownError
    ? t(ownError)
    : docError
      ? say(`error.${docError}`)
      : errorText(search.error, locale);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backLabel') }}
        title={t('title')}
        lede={t('lede')}
      />
      {told ? <Notice tone="success">{t('overridden')}</Notice> : null}
      {recorded ? <Notice tone="success">{say(`notice.${recorded}`)}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <OrderMatching
        view={data}
        orgId={acting.id}
        record={mayReceive(acting.role) ? { attempt: randomUUID() } : null}
      />
    </AccountPage>
  );
}
