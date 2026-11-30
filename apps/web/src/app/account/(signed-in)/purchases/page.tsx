// A business's saved purchases (docs/design/purchasing.md §7; TD-04): each with where it stands,
// newest change first; for members who prepare its purchases, the form that saves their cart for
// the business and the one that buys an earlier order again for another site; and the way to its
// requests for approval and its approval policy (§8; TD-05). The business is the one in the link
// (`for`), made the session's as its BOQs page does. In the site's look.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  FORM,
  Muted,
  Notice,
  Panel,
} from '../../../../components/account/ds';
import { PurchaseStatusBadge } from '../../../../components/account/purchase-view';
import { CONTROL, cta, FIELD, HINT } from '../../../../components/ds/styles';
import { tradeApprovals } from '../../../../i18n/messages/trade-approvals';
import { accountSupplierDocuments } from '../../../../i18n/messages/account-supplier-documents';
import { tradeBudgets } from '../../../../i18n/messages/trade-budgets';
import { tradeBusinessAddresses } from '../../../../i18n/messages/trade-business-addresses';
import { tradeSiteStock } from '../../../../i18n/messages/trade-site-stock';
import { tradePurchaseOrders } from '../../../../i18n/messages/trade-purchase-orders';
import { tradePurchases } from '../../../../i18n/messages/trade-purchases';
import { tradeSuppliers } from '../../../../i18n/messages/trade-suppliers';
import { tradeOutsidePurchases } from '../../../../i18n/messages/trade-outside-purchases';
import { outsideHref } from '../../../../lib/account/outside-purchases';
import { tradeGstr2b } from '../../../../i18n/messages/trade-gstr2b';
import { gstr2bHref } from '../../../../lib/account/gstr2b';
import { agreementsHref, suppliersHref } from '../../../../lib/account/rate-agreements';
import { getLocale, getT } from '../../../../i18n/server';
import { boqsHref, mayPrepare } from '../../../../lib/account/boq-owners';
import { boqErrorText } from '../../../../lib/account/boqs';
import { budgetsHref } from '../../../../lib/account/budgets';
import { businessAddressesHref } from '../../../../lib/account/business-addresses';
import { stockHref } from '../../../../lib/account/site-stock';
import { supplierCreditHref } from '../../../../lib/account/supplier-credit';
import { tradeSupplierCredit } from '../../../../i18n/messages/trade-supplier-credit';
import { day, moment, rupees } from '../../../../lib/account/format';
import { noticeText } from '../../../../lib/account/messages';
import { approvalsHref, policyHref } from '../../../../lib/account/purchase-approvals';
import { purchaseOrdersHref } from '../../../../lib/account/purchase-orders';
import { quotationsHref } from '../../../../lib/account/supplier-documents';
import {
  MAX_PURCHASE_NAME,
  MAX_PURCHASE_NOTE,
  purchaseHref,
  purchasesHref,
} from '../../../../lib/account/saved-purchases';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { boqOrgsOf } from '../boqs/org';
import { savePurchase } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradePurchases);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function PurchasesPage({ searchParams }: { searchParams: Search }) {
  const [search, locale, t, ta, to, ts] = await Promise.all([
    searchParams,
    getLocale(),
    getT(tradePurchases),
    getT(tradeApprovals),
    getT(tradePurchaseOrders),
    getT(tradeSuppliers),
  ]);
  const customer = await requireCustomer(
    search.for ? purchasesHref(search.for) : '/account/purchases',
  );
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) {
    return (
      <AccountPage>
        <AccountHead eyebrow={t('eyebrow')} title={t('title')} />
        <Notice tone="warning">{t('noBusiness')}</Notice>
        <Link href={boqsHref()} className={`${cta('outline', 'md')} self-start`}>
          {t('backToBoqs')}
        </Link>
      </AccountPage>
    );
  }
  const tb = await getT(tradeBudgets);
  const tss = await getT(tradeSiteStock);
  const tsc = await getT(tradeSupplierCredit);
  const tq = await getT(accountSupplierDocuments);
  const tad = await getT(tradeBusinessAddresses);
  const tout = await getT(tradeOutsidePurchases);
  const tg = await getT(tradeGstr2b);
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const canPrepare = mayPrepare(acting);
  const [list, contexts, addresses, checkouts] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/saved-purchases', at),
    api.GET('/v1/orgs/{orgId}/procurement-contexts', at),
    identity(customer.token).GET('/v1/orgs/{orgId}/addresses', at),
    canPrepare ? api.GET('/v1/checkouts') : null,
  ]);
  // i18n-ignore: a developer error for the logs, never shown
  if (!list.data) throw new Error(`saved purchases failed with HTTP ${list.response.status}`);
  const told = noticeText(search.notice, locale);
  const problem = search.error ? boqErrorText(search.error, locale) : undefined;
  const placeOf = new Map((addresses.data?.addresses ?? []).map((a) => [a.id, a]));
  const sites = (contexts.data?.contexts ?? [])
    .filter((c) => c.status === 'open')
    .map((c) => ({ ...c, address: c.siteAddressId ? placeOf.get(c.siteAddressId) : undefined }));
  const withAddress = sites.filter((s) => s.address);
  // P8: the member's own paid orders for this business; core-api checks the order again.
  const orders = (checkouts?.data?.checkouts ?? []).filter(
    (c) => c.status === 'paid' && c.buyer?.orgId === acting.id,
  );
  const siteLabel = (s: (typeof sites)[number]) =>
    s.address
      ? t('siteWithAddress', { site: s.name, city: s.address.city, pincode: s.address.pincode })
      : s.name;
  const { purchases } = list.data;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: boqsHref(acting.id), label: t('backToBoqs') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <span className="flex flex-wrap items-center gap-3">
        <Link href={approvalsHref(acting.id)} className={cta('outline', 'md')}>
          {ta('approvalsLink')}
        </Link>
        <Link href={policyHref(acting.id)} className={cta('outline', 'md')}>
          {ta('policyLink')}
        </Link>
        <Link href={purchaseOrdersHref(acting.id)} className={cta('outline', 'md')}>
          {to('ordersLink')}
        </Link>
        <Link href={suppliersHref(acting.id)} className={cta('outline', 'md')}>
          {ts('suppliersLink')}
        </Link>
        <Link href={agreementsHref(acting.id)} className={cta('outline', 'md')}>
          {ts('agreementsLink')}
        </Link>
        <Link href={budgetsHref(acting.id)} className={cta('outline', 'md')}>
          {tb('budgetsLink')}
        </Link>
        <Link href={stockHref(acting.id)} className={cta('outline', 'md')}>
          {tss('stockLink')}
        </Link>
        <Link href={supplierCreditHref(acting.id)} className={cta('outline', 'md')}>
          {tsc('link')}
        </Link>
        <Link href={quotationsHref(acting.id)} className={cta('outline', 'md')}>
          {tq('quotationsTitle')}
        </Link>
        <Link href={outsideHref(acting.id)} className={cta('outline', 'md')}>
          {tout('link')}
        </Link>
        {acting.role === 'owner' ? (
          <Link href={gstr2bHref(acting.id)} className={cta('outline', 'md')}>
            {tg('link')}
          </Link>
        ) : null}
        <Link href={businessAddressesHref(acting.id)} className={cta('outline', 'md')}>
          {tad('link')}
        </Link>
      </span>
      {purchases.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul
          data-ds
          aria-label={t('listLabel')}
          className="flex min-w-0 flex-col divide-y divide-border rounded-container border border-border bg-surface"
        >
          {purchases.map((p) => (
            <li
              key={p.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-4"
            >
              <span className="flex min-w-0 flex-col gap-1">
                <span className="min-w-0 font-semibold break-words text-ink">{p.name}</span>
                <span className="text-sm text-ink-muted">
                  {t('rowMeta', { revision: p.revision, when: moment(p.updatedAt) })}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <PurchaseStatusBadge status={p.status} />
                <Link href={purchaseHref(acting.id, p.id)} className={cta('outline', 'sm')}>
                  {t.rich('open', { name: p.name, hidden })}
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      {canPrepare ? (
        <Panel id="save" title={t('saveTitle')} lede={t('saveLede')}>
          <form action={savePurchase} className={FORM}>
            <input type="hidden" name="orgId" value={acting.id} />
            <input type="hidden" name="attempt" value={randomUUID()} />
            <label className={FIELD}>
              <span>{t('nameLabel')}</span>
              <input className={CONTROL} name="name" required maxLength={MAX_PURCHASE_NAME} />
            </label>
            <label className={FIELD}>
              <span>{t('siteLabel')}</span>
              <select className={CONTROL} name="contextId" defaultValue="">
                <option value="">{t('noSite')}</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {siteLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <div className={FIELD_ROW}>
              <label className={FIELD}>
                <span>{t('cityLabel')}</span>
                <input className={CONTROL} name="city" maxLength={100} autoComplete="off" />
                <span className={HINT}>{t('cityHint')}</span>
              </label>
              <label className={FIELD}>
                <span>{t('pincodeLabel')}</span>
                <input
                  className={CONTROL}
                  name="pincode"
                  inputMode="numeric"
                  pattern="[1-9][0-9]{5}"
                  maxLength={6}
                  autoComplete="off"
                />
              </label>
            </div>
            <label className={FIELD}>
              <span>{t('noteLabel')}</span>
              <textarea className={CONTROL} name="note" rows={2} maxLength={MAX_PURCHASE_NOTE} />
            </label>
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('saveCart')}
            </button>
          </form>
        </Panel>
      ) : null}
      {canPrepare ? (
        <Panel id="again" title={t('againTitle')} lede={t('againLede')}>
          {orders.length === 0 || withAddress.length === 0 ? (
            <Muted>{t('againNeeds')}</Muted>
          ) : (
            <form action={savePurchase} className={FORM}>
              <input type="hidden" name="orgId" value={acting.id} />
              <input type="hidden" name="attempt" value={randomUUID()} />
              <label className={FIELD}>
                <span>{t('orderLabel')}</span>
                <select className={CONTROL} name="fromCheckoutId" required>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {t('orderOption', {
                        date: day(o.paidAt ?? o.createdAt),
                        amount: rupees(o.totals.payPaise),
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <label className={FIELD}>
                <span>{t('againSiteLabel')}</span>
                <select className={CONTROL} name="contextId" required>
                  {withAddress.map((s) => (
                    <option key={s.id} value={s.id}>
                      {siteLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={FIELD}>
                <span>{t('nameLabel')}</span>
                <input className={CONTROL} name="name" required maxLength={MAX_PURCHASE_NAME} />
              </label>
              <button type="submit" className={`${cta('outline', 'md')} self-start`}>
                {t('againButton')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}
    </AccountPage>
  );
}
