// A business's purchases from suppliers outside the platform (docs/design/off-platform-purchases.md
// §6; FG-23): its outside orders with their state, number, supplier, site and total; its outside
// suppliers, with the forms to add and archive one for members who prepare its purchases; and the
// forms that draft a new order from typed lines or from a BOQ's rows. The business is the one in
// the link (`for`), made the session's as its other purchases pages do.
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  FIELD_ROW,
  FIELD_ROW_3,
  FORM,
  GROUP,
  GROUP_LEGEND,
  Muted,
  Notice,
  Panel,
  StatusBadge,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../components/ds/styles';
import { hasKey } from '../../../../../i18n/catalogue';
import { tradeOutsidePurchases } from '../../../../../i18n/messages/trade-outside-purchases';
import { getT } from '../../../../../i18n/server';
import { mayPrepare } from '../../../../../lib/account/boq-owners';
import { rupees } from '../../../../../lib/account/format';
import {
  outsideHref,
  outsideOrderHref,
  PO_TONE,
  STATE_CODES,
} from '../../../../../lib/account/outside-purchases';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { OutsideLineFields } from '../../../../../components/account/outside-line-fields';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import {
  addOutsideSupplier,
  archiveOutsideSupplier,
  draftOutsideFromBoq,
  draftOutsideOrder,
} from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeOutsidePurchases);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;
const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;
/** Empty rows a new order's form offers. */
const ROWS = 5;

export default async function OutsidePurchasesPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeOutsidePurchases)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(outsideHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const api = coreApi(customer.token);
  const at = { params: { path: { orgId: acting.id } } };
  const [orders, suppliers, contexts, boqs] = await Promise.all([
    api.GET('/v1/orgs/{orgId}/outside-purchase-orders', at),
    api.GET('/v1/orgs/{orgId}/outside-suppliers', at),
    api.GET('/v1/orgs/{orgId}/procurement-contexts', at),
    api.GET('/v1/boqs', { params: { query: { orgId: acting.id } } }),
  ]);
  if (orders.response.status === 403 || orders.response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!orders.data) throw new Error(`outside orders failed with HTTP ${orders.response.status}`);
  const notice = `notice.${search.notice ?? ''}`;
  const error = `error.${search.error ?? ''}`;
  const told = hasKey(tradeOutsidePurchases, notice) ? t(notice) : undefined;
  const problem = search.error
    ? t(hasKey(tradeOutsidePurchases, error) ? error : 'error.GENERIC')
    : undefined;
  const canPrepare = mayPrepare(acting);
  const active = suppliers.data?.suppliers ?? [];
  const sites = (contexts.data?.contexts ?? []).filter((c) => c.status === 'open');
  const ownBoqs = (boqs.data?.boqs ?? []).filter((b) => b.status !== 'discarded');
  const ready = active.length > 0 && sites.length > 0;
  const chooseTerms = (
    <div className={FIELD_ROW}>
      <label className={FIELD}>
        <span>{t('supplierLabel')}</span>
        <select className={CONTROL} name="supplierId" required>
          {active.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD}>
        <span>{t('siteLabel')}</span>
        <select className={CONTROL} name="contextId" required>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('backToPurchases') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}

      <Panel id="orders" title={t('ordersTitle')}>
        {orders.data.orders.length === 0 ? (
          <EmptyState title={t('ordersEmpty')} />
        ) : (
          <ul
            aria-label={t('ordersTitle')}
            className="flex min-w-0 flex-col divide-y divide-border"
          >
            {orders.data.orders.map((o) => (
              <li
                key={o.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="min-w-0 font-semibold break-words text-ink">
                    {o.number ?? t('draftNumber')}
                  </span>
                  <span className="text-sm text-ink-muted">
                    {t('orderRow', {
                      supplier: o.supplierName,
                      site: o.siteName,
                      total: rupees(o.totalPaise),
                    })}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-3">
                  <StatusBadge label={t(`status.${o.status}`)} tone={PO_TONE[o.status]} />
                  <Link href={outsideOrderHref(acting.id, o.id)} className={cta('outline', 'sm')}>
                    {t.rich('open', { name: o.number ?? o.supplierName, hidden })}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="suppliers" title={t('suppliersTitle')} lede={t('suppliersLede')}>
        {active.length === 0 ? (
          <Muted>{t('suppliersEmpty')}</Muted>
        ) : (
          <ul
            aria-label={t('suppliersTitle')}
            className="flex min-w-0 flex-col divide-y divide-border"
          >
            {active.map((s) => (
              <li
                key={s.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="font-semibold break-words text-ink">{s.name}</span>
                  <span className="text-sm text-ink-muted">
                    {s.gstin ? t('gstinLine', { gstin: s.gstin }) : t('noGstin')}
                    {s.udyam ? ` · ${t('udyamLine', { udyam: s.udyam })}` : ''}
                    {` · ${s.city}`}
                  </span>
                </span>
                {canPrepare ? (
                  <form action={archiveOutsideSupplier}>
                    <input type="hidden" name="orgId" value={acting.id} />
                    <input type="hidden" name="supplierId" value={s.id} />
                    <input type="hidden" name="version" value={s.version} />
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t.rich('archive', { name: s.name, hidden })}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canPrepare ? (
          <form action={addOutsideSupplier} className={FORM} aria-label={t('addSupplierTitle')}>
            <input type="hidden" name="orgId" value={acting.id} />
            <fieldset className={GROUP}>
              <legend className={GROUP_LEGEND}>{t('addSupplierTitle')}</legend>
              <label className={FIELD}>
                <span>{t('nameLabel')}</span>
                <input className={CONTROL} name="name" required maxLength={200} />
              </label>
              <div className={FIELD_ROW}>
                <label className={FIELD}>
                  <span>{t('gstinLabel')}</span>
                  <input
                    className={CONTROL}
                    name="gstin"
                    maxLength={15}
                    autoComplete="off"
                    pattern="[0-9A-Za-z]{15}"
                  />
                  <span className={HINT}>{t('gstinHint')}</span>
                </label>
                <label className={FIELD}>
                  <span>{t('udyamLabel')}</span>
                  <input className={CONTROL} name="udyam" maxLength={19} autoComplete="off" />
                </label>
              </div>
              <div className={FIELD_ROW_3}>
                <label className={FIELD}>
                  <span>{t('contactLabel')}</span>
                  <input className={CONTROL} name="contactName" maxLength={120} />
                </label>
                <label className={FIELD}>
                  <span>{t('phoneLabel')}</span>
                  <input className={CONTROL} name="phone" type="tel" maxLength={20} />
                </label>
                <label className={FIELD}>
                  <span>{t('emailLabel')}</span>
                  <input className={CONTROL} name="email" type="email" maxLength={200} />
                </label>
              </div>
              <label className={FIELD}>
                <span>{t('addressLabel')}</span>
                <input className={CONTROL} name="addressLine" maxLength={300} />
              </label>
              <div className={FIELD_ROW_3}>
                <label className={FIELD}>
                  <span>{t('cityLabel')}</span>
                  <input className={CONTROL} name="city" required maxLength={100} />
                </label>
                <label className={FIELD}>
                  <span>{t('stateLabel')}</span>
                  <select className={CONTROL} name="stateCode" required defaultValue="29">
                    {STATE_CODES.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={FIELD}>
                  <span>{t('pincodeLabel')}</span>
                  <input
                    className={CONTROL}
                    name="pincode"
                    inputMode="numeric"
                    pattern="[1-9][0-9]{5}"
                    maxLength={6}
                  />
                </label>
              </div>
            </fieldset>
            <button type="submit" className={`${cta('outline', 'md')} self-start`}>
              {t('addSupplier')}
            </button>
          </form>
        ) : null}
      </Panel>

      {canPrepare ? (
        <Panel id="new" title={t('newOrderTitle')} lede={t('newOrderLede')}>
          {!ready ? (
            <Muted>{active.length === 0 ? t('noSuppliers') : t('noSites')}</Muted>
          ) : (
            <form action={draftOutsideOrder} className={FORM}>
              <input type="hidden" name="orgId" value={acting.id} />
              <input type="hidden" name="attempt" value={randomUUID()} />
              <input type="hidden" name="rows" value={ROWS} />
              {chooseTerms}
              <p className={HINT}>{t('linesHint')}</p>
              {Array.from({ length: ROWS }, (_, n) => (
                <OutsideLineFields key={n} n={n} />
              ))}
              <div className={FIELD_ROW_3}>
                <label className={FIELD}>
                  <span>{t('freightLabel')}</span>
                  <input className={CONTROL} name="freight" inputMode="decimal" />
                </label>
                <label className={FIELD}>
                  <span>{t('freightGstLabel')}</span>
                  <input className={CONTROL} name="freightGst" inputMode="decimal" />
                </label>
                <label className={FIELD}>
                  <span>{t('wantedByLabel')}</span>
                  <input className={CONTROL} name="wantedBy" type="date" />
                </label>
              </div>
              <label className={FIELD}>
                <span>{t('termsLabel')}</span>
                <textarea className={CONTROL} name="termsNote" rows={2} maxLength={1000} />
              </label>
              <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                {t('saveDraft')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}

      {canPrepare && ready ? (
        <Panel id="boq" title={t('fromBoqTitle')} lede={t('fromBoqLede')}>
          {ownBoqs.length === 0 ? (
            <Muted>{t('noBoqs')}</Muted>
          ) : (
            <form action={draftOutsideFromBoq} className={FORM}>
              <input type="hidden" name="orgId" value={acting.id} />
              <input type="hidden" name="attempt" value={randomUUID()} />
              {chooseTerms}
              <div className={FIELD_ROW}>
                <label className={FIELD}>
                  <span>{t('boqLabel')}</span>
                  <select className={CONTROL} name="boqId" required>
                    {ownBoqs.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={FIELD}>
                  <span>{t('rowsLabel')}</span>
                  <input className={CONTROL} name="rows" required maxLength={200} />
                  <span className={HINT}>{t('rowsHint')}</span>
                </label>
              </div>
              <button type="submit" className={`${cta('outline', 'md')} self-start`}>
                {t('fromBoqButton')}
              </button>
            </form>
          )}
        </Panel>
      ) : null}
    </AccountPage>
  );
}
