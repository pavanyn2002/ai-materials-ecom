// A business's own suppliers (docs/design/rate-agreements.md A1, A2, §6; TD-27): each with where
// it stands, the one-time code to hand over while an invite waits, whether a joined supplier is
// ready to sell; for members who place, the invite form and ending a supplier; for members who
// prepare, a private quote asked of a joined supplier. The business is the one in the link
// (`for`), made the session's as its purchases page does. In the site's look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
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
  StatusBadge,
} from '../../../../../components/account/ds';
import { CONTROL, cta, FIELD, HINT } from '../../../../../components/ds/styles';
import { hasKey } from '../../../../../i18n/catalogue';
import { tradeSuppliers } from '../../../../../i18n/messages/trade-suppliers';
import { getT } from '../../../../../i18n/server';
import { mayPrepare } from '../../../../../lib/account/boq-owners';
import {
  agreementsHref,
  LINK_TONE,
  MAX_SUPPLIER_LABEL,
  suppliersHref,
} from '../../../../../lib/account/rate-agreements';
import { mayPlace, purchasesHref } from '../../../../../lib/account/saved-purchases';
import { coreApi, identity, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { askSupplierQuote, endSupplier, inviteSupplier } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeSuppliers);
  return { title: t('metaTitle') };
}

type Search = Promise<{ for?: string; notice?: string; error?: string }>;

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function SuppliersPage({ searchParams }: { searchParams: Search }) {
  const [search, t] = await Promise.all([searchParams, getT(tradeSuppliers)]);
  if (!search.for) notFound();
  const customer = await requireCustomer(suppliersHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const at = { params: { path: { orgId: acting.id } } };
  const [list, addresses] = await Promise.all([
    coreApi(customer.token).GET('/v1/orgs/{orgId}/suppliers', at),
    identity(customer.token).GET('/v1/me/addresses'),
  ]);
  if (list.response.status === 403 || list.response.status === 404) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!list.data) throw new Error(`suppliers failed with HTTP ${list.response.status}`);
  const notice = `notice.${search.notice ?? ''}`;
  const error = `error.${search.error ?? ''}`;
  const told = hasKey(tradeSuppliers, notice) ? t(notice) : undefined;
  const problem = search.error
    ? t(hasKey(tradeSuppliers, error) ? error : 'error.GENERIC')
    : undefined;
  const canPlace = mayPlace(acting);
  const canPrepare = mayPrepare(acting);
  const own = addresses.data?.addresses ?? [];
  const { suppliers } = list.data;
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
      <Link href={agreementsHref(acting.id)} className={`${cta('outline', 'md')} self-start`}>
        {t('agreementsLink')}
      </Link>
      {suppliers.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <ul data-ds aria-label={t('listLabel')} className="flex min-w-0 flex-col gap-4">
          {suppliers.map((s) => {
            const name = s.supplierName ?? s.label;
            return (
              <li
                key={s.id}
                className="flex min-w-0 flex-col gap-3 rounded-container border border-border bg-surface px-5 py-4"
              >
                <span className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="min-w-0 font-semibold break-words text-ink">{s.label}</span>
                    {s.supplierName ? <Muted>{s.supplierName}</Muted> : null}
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    <StatusBadge label={t(`status.${s.status}`)} tone={LINK_TONE[s.status]} />
                    {s.ready === null ? null : (
                      <StatusBadge
                        label={s.ready ? t('ready') : t('notReady')}
                        tone={s.ready ? 'safe' : 'waiting'}
                      />
                    )}
                    {canPlace && (s.status === 'invited' || s.status === 'active') ? (
                      <form action={endSupplier}>
                        <input type="hidden" name="orgId" value={acting.id} />
                        <input type="hidden" name="linkId" value={s.id} />
                        <button type="submit" className={cta('outline', 'sm')}>
                          {t.rich('end', { name, hidden })}
                        </button>
                      </form>
                    ) : null}
                  </span>
                </span>
                {s.code ? <Notice tone="info">{t('codeLine', { code: s.code })}</Notice> : null}
                {canPrepare && s.status === 'active' ? (
                  <details className="flex flex-col gap-3">
                    <summary className="cursor-pointer font-medium text-ink">
                      {t('quoteTitle', { name })}
                    </summary>
                    {own.length === 0 ? (
                      <Muted>{t('noAddress')}</Muted>
                    ) : (
                      <form action={askSupplierQuote} className={FORM}>
                        <input type="hidden" name="orgId" value={acting.id} />
                        <input type="hidden" name="linkId" value={s.id} />
                        <span className={HINT}>{t('quoteLede')}</span>
                        <label className={FIELD}>
                          <span>{t('addressLabel')}</span>
                          <select className={CONTROL} name="addressId" required>
                            {own.map((a) => (
                              <option key={a.id} value={a.id}>
                                {[a.line1, a.city, a.pincode].filter(Boolean).join(', ')}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className={FIELD_ROW}>
                          <label className={FIELD}>
                            <span>{t('skuLabel')}</span>
                            <input className={CONTROL} name="sku" required maxLength={64} />
                          </label>
                          <label className={FIELD}>
                            <span>{t('qtyLabel')}</span>
                            <input
                              className={CONTROL}
                              name="quantity"
                              type="number"
                              min={1}
                              required
                            />
                          </label>
                          <label className={FIELD}>
                            <span>{t('wantedLabel')}</span>
                            <input className={CONTROL} name="wantedBy" type="date" required />
                          </label>
                        </div>
                        <button type="submit" className={`${cta('signal', 'md')} self-start`}>
                          {t('ask')}
                        </button>
                      </form>
                    )}
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canPlace ? (
        <Panel id="invite" title={t('inviteTitle')} lede={t('inviteLede')}>
          <form action={inviteSupplier} className={FORM}>
            <input type="hidden" name="orgId" value={acting.id} />
            <label className={FIELD}>
              <span>{t('labelLabel')}</span>
              <input
                className={CONTROL}
                name="label"
                required
                maxLength={MAX_SUPPLIER_LABEL}
                autoComplete="off"
              />
            </label>
            <button type="submit" className={`${cta('signal', 'md')} self-start`}>
              {t('invite')}
            </button>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}
