// The customer's delivery addresses (storefront slice F): each with who takes the goods, their
// mobile and the floor, which checkout fills in for the carrier; the default first. In the site's
// look (TF-UI-12).
import { cn } from '@brand/site-ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { addAddress, makeDefaultAddress, removeAddress } from './actions';
import { AddressFields } from '../../../../components/account/address-fields';
import {
  AccountHead,
  AccountPage,
  Actions,
  EmptyState,
  Notice,
  Panel,
} from '../../../../components/account/ds';
import { cta } from '../../../../components/ds/styles';
import { accountAddresses } from '../../../../i18n/messages/account-addresses';
import { accountFulfilment } from '../../../../i18n/messages/account-fulfilment';
import { getLocale, getT } from '../../../../i18n/server';
import { nationalMobile } from '../../../../lib/account/format';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountAddresses);
  return { title: t('metaTitle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

export default async function AddressesPage({ searchParams }: { searchParams: Search }) {
  const [{ notice, error }, customer, locale, t, site] = await Promise.all([
    searchParams,
    requireCustomer('/account/addresses'),
    getLocale(),
    getT(accountAddresses),
    getT(accountFulfilment),
  ]);
  const { data, response } = await identity(customer.token).GET('/v1/me/addresses');
  if (!data) throw new Error(`addresses failed with HTTP ${response.status}`);
  const addresses = [...data.addresses].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('title')} />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {addresses.length > 0 ? (
        <ul aria-label={t('listLabel')} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {addresses.map((a) => (
            <li
              key={a.id}
              className={cn(
                'flex min-w-0 flex-col gap-2 rounded-container border bg-surface p-5',
                a.isDefault ? 'border-brand' : 'border-border',
              )}
            >
              <p className="font-heading text-base font-semibold break-words text-ink">
                {a.label}
                {a.isDefault ? (
                  <span className="text-sm font-medium text-brand-ink"> {t('suggestedFirst')}</span>
                ) : null}
              </p>
              <p className="text-sm break-words text-ink">
                {a.line1}, {a.city} {a.pincode}
              </p>
              {a.contactName || a.contactPhone || a.floorNote ? (
                <p className="text-sm break-words text-ink-muted">
                  {[a.contactName, nationalMobile(a.contactPhone), a.floorNote]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null}
              <Actions className="mt-auto pt-2">
                {/* What sellers and the carrier need to deliver here (supplier-fulfilment.md F1). */}
                <Link href={`/account/addresses/${a.id}/site`} className={cta('outline', 'sm')}>
                  {site.rich('siteLink', {
                    label: a.label,
                    hidden: (chunks) => <span className="sr-only">{chunks}</span>,
                  })}
                </Link>
                {a.isDefault ? null : (
                  <form action={makeDefaultAddress}>
                    <input type="hidden" name="addressId" value={a.id} />
                    <button type="submit" className={cta('outline', 'sm')}>
                      {t.rich('suggestFirst', {
                        label: a.label,
                        hidden: (chunks) => <span className="sr-only">{chunks}</span>,
                      })}
                    </button>
                  </form>
                )}
                <form action={removeAddress}>
                  <input type="hidden" name="addressId" value={a.id} />
                  <button
                    type="submit"
                    className={cta('ghost', 'sm')}
                    aria-label={t('removeLabel', { label: a.label })}
                  >
                    {t('remove')}
                  </button>
                </form>
              </Actions>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title={t('emptyTitle')}>{t('emptyBody')}</EmptyState>
      )}
      <Panel id="add" title={t('addTitle')}>
        <form action={addAddress} className="flex flex-col gap-4">
          <AddressFields withLabel required look="ds" />
          <div>
            <button type="submit" className={cta('brand', 'md')}>
              {t('save')}
            </button>
          </div>
        </form>
      </Panel>
    </AccountPage>
  );
}
