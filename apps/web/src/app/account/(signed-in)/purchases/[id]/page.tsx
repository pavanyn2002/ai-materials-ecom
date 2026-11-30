// One saved purchase of a business (docs/design/purchasing.md §7; TD-04): where it stands, its
// preparer's note or why it was sent back, what changed since the revision before, each line
// priced at its site now with the BOQ rows it carries, and the steps open to the member looking.
// While the business's policy asks for approval (§8; TD-05), where this revision's approval
// stands, and the form that asks for one.
// Only the business's members reach it; anyone else is told it does not exist. In the site's look.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Muted, Notice } from '../../../../../components/account/ds';
import { PurchaseApprovalPanel } from '../../../../../components/account/purchase-approval';
import {
  PurchaseChanges,
  PurchaseLines,
  PurchaseNote,
  PurchaseStatusBadge,
  PurchaseSteps,
} from '../../../../../components/account/purchase-view';
import { cta } from '../../../../../components/ds/styles';
import { tradePurchases } from '../../../../../i18n/messages/trade-purchases';
import { getLocale, getT } from '../../../../../i18n/server';
import { mayPrepare } from '../../../../../lib/account/boq-owners';
import { checkoutSiteHref } from '../../../../../lib/account/checkout-site';
import { boqErrorText } from '../../../../../lib/account/boqs';
import { moment } from '../../../../../lib/account/format';
import { noticeText } from '../../../../../lib/account/messages';
import { approvalOfPurchase } from '../../../../../lib/account/purchase-approvals';
import {
  countParam,
  mayPlace,
  purchaseActions,
  purchaseHref,
  purchasesHref,
  PURCHASE_ID,
} from '../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePurchases);
  return { title: t('detailMetaTitle') };
}

type Search = Promise<{
  for?: string;
  notice?: string;
  error?: string;
  skipped?: string;
  rows?: string;
}>;

export default async function PurchasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Search;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(tradePurchases),
  ]);
  if (!PURCHASE_ID.test(id) || !search.for) notFound();
  const customer = await requireCustomer(purchaseHref(search.for, id));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [{ data: purchase, response }, policy, approvals] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/saved-purchases/{purchaseId}', {
      params: { path: { orgId: acting.id, purchaseId: id } },
    }),
    api.GET('/v1/orgs/{orgId}/purchase-policy', at),
    api.GET('/v1/orgs/{orgId}/purchase-approvals', at),
  ]);
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!purchase) throw new Error(`saved purchase failed with HTTP ${response.status}`);
  const actions = purchaseActions(purchase, {
    userId: customer.userId,
    canPrepare: mayPrepare(acting),
    canPlace: mayPlace(acting),
  });
  // §8: the latest request for the revision shown; the panel shows while the policy asks for
  // approval, or a request for this revision exists.
  const approval = approvalOfPurchase(approvals.data?.approvals ?? [], purchase);
  const asksApproval = policy.data?.enabled === true || approval !== undefined;
  const open = ['saved', 'handed', 'returned'].includes(purchase.status);
  const canAsk =
    policy.data?.enabled === true &&
    open &&
    (mayPlace(acting) || (mayPrepare(acting) && purchase.preparedBy === customer.userId));
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const left = { lines: countParam(search.skipped), rows: countParam(search.rows) };
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('title') }}
        title={purchase.name}
        meta={
          <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-1">
            {t('revisionLine', { revision: purchase.revision, when: moment(purchase.savedAt) })} ·{' '}
            <PurchaseStatusBadge status={purchase.status} />
          </span>
        }
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {purchase.status === 'taken' && left.lines + left.rows > 0 ? (
        <Notice tone="warning">{t('takenLeft', left)}</Notice>
      ) : null}
      {search.notice === 'purchase_taken' ? (
        // P6: a purchase for a site is checked out for that site, at the business's address.
        <span className="flex flex-wrap items-center gap-3">
          {purchase.procurementContextId ? (
            <Link
              href={checkoutSiteHref(purchase.procurementContextId)}
              className={cta('signal', 'md')}
            >
              {t('checkOutForSite')}
            </Link>
          ) : null}
          <Link
            href="/cart"
            className={cta(purchase.procurementContextId ? 'outline' : 'signal', 'md')}
          >
            {t('goToCart')}
          </Link>
        </span>
      ) : null}
      <Muted>
        {purchase.preparedBy === customer.userId ? t('preparedByYou') : t('preparedByOther')}
        {purchase.origin === 'reorder' ? ` ${t('fromOrder')}` : null}
      </Muted>
      {purchase.status === 'returned' && purchase.returnNote ? (
        <PurchaseNote id="returned" title={t('returnedTitle')} text={purchase.returnNote} />
      ) : null}
      {purchase.note ? (
        <PurchaseNote id="note" title={t('noteTitle')} text={purchase.note} />
      ) : null}
      <PurchaseChanges changes={purchase.changes} />
      <PurchaseLines lines={purchase.lines} />
      {asksApproval ? (
        <PurchaseApprovalPanel
          orgId={acting.id}
          purchase={purchase}
          approval={approval}
          canAsk={canAsk}
        />
      ) : null}
      <PurchaseSteps
        orgId={acting.id}
        purchase={purchase}
        actions={actions}
        attempts={{ take: randomUUID(), revise: randomUUID() }}
      />
    </AccountPage>
  );
}
