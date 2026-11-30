// A business's own addresses (docs/design/purchasing.md P6, TD-01/TD-04; procurement-screens.md,
// FS-02): each with its label, street, city, PIN code and who takes the goods; for the owner,
// editing one (its fields filled in), archiving one, and adding one. Its sites take their address
// from this list. The business is the one in the link (`for`), made the session's as its purchases
// pages do. Only its members reach it; the others read the list.
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AddressFields } from '../../../../../components/account/address-fields';
import {
  AccountHead,
  AccountPage,
  Actions,
  EmptyState,
  FORM,
  Muted,
  Notice,
  Panel,
} from '../../../../../components/account/ds';
import { cta } from '../../../../../components/ds/styles';
import { hasKey } from '../../../../../i18n/catalogue';
import { tradeBusinessAddresses } from '../../../../../i18n/messages/trade-business-addresses';
import { getLocale, getT } from '../../../../../i18n/server';
import {
  businessAddressesHref,
  mayManageAddresses,
} from '../../../../../lib/account/business-addresses';
import { nationalMobile } from '../../../../../lib/account/format';
import { errorText } from '../../../../../lib/account/messages';
import { purchasesHref } from '../../../../../lib/account/saved-purchases';
import { identity, requireCustomer } from '../../../../../lib/account/session';
import { boqOrgsOf } from '../../boqs/org';
import { addBusinessAddress, archiveBusinessAddress, saveBusinessAddress } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeBusinessAddresses);
  return { title: t('metaTitle') };
}

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export default async function BusinessAddressesPage({
  searchParams,
}: {
  searchParams: Promise<{ for?: string; notice?: string; error?: string }>;
}) {
  const [search, t, locale] = await Promise.all([
    searchParams,
    getT(tradeBusinessAddresses),
    getLocale(),
  ]);
  if (!search.for) notFound();
  const customer = await requireCustomer(businessAddressesHref(search.for));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await identity(customer.token).GET('/v1/orgs/{orgId}/addresses', {
    params: { path: { orgId: acting.id } },
  });
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`business addresses failed with HTTP ${response.status}`);
  const notice = `notice.${search.notice ?? ''}`;
  const told = hasKey(tradeBusinessAddresses, notice) ? t(notice) : undefined;
  const problem = errorText(search.error, locale);
  const manages = mayManageAddresses(acting.role);
  const step = (addressId?: string) => (
    <>
      <input type="hidden" name="orgId" value={acting.id} />
      {addressId ? <input type="hidden" name="addressId" value={addressId} /> : null}
    </>
  );
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('eyebrow') }}
        eyebrow={t('eyebrow')}
        title={t('title')}
        lede={t('lede', { business: acting.displayName })}
      />
      {told ? <Notice tone="success">{told}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      {manages ? null : <Muted>{t('readOnly')}</Muted>}
      {data.addresses.length === 0 ? (
        <EmptyState title={t('none')}>{t('noneBody')}</EmptyState>
      ) : (
        <ul aria-label={t('listLabel')} className="flex min-w-0 flex-col gap-4">
          {data.addresses.map((a) => (
            <li
              key={a.id}
              className="flex min-w-0 flex-col gap-2 rounded-container border border-border bg-surface p-5"
            >
              <p className="font-heading text-base font-semibold break-words text-ink">{a.label}</p>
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
              {manages ? (
                <>
                  <details className="min-w-0">
                    <summary className="text-sm font-medium text-ink">
                      {t.rich('edit', { label: a.label, hidden })}
                    </summary>
                    <form action={saveBusinessAddress} className={`${FORM} mt-3`}>
                      {step(a.id)}
                      <AddressFields
                        withLabel
                        required
                        values={{
                          label: a.label,
                          line1: a.line1,
                          city: a.city,
                          stateCode: a.stateCode,
                          pincode: a.pincode,
                          contactName: a.contactName,
                          contactPhone: nationalMobile(a.contactPhone) || null,
                          floorNote: a.floorNote,
                        }}
                      />
                      <button type="submit" className={`${cta('brand', 'md')} self-start`}>
                        {t('save')}
                      </button>
                    </form>
                  </details>
                  <Actions>
                    <form action={archiveBusinessAddress}>
                      {step(a.id)}
                      <button type="submit" className={cta('ghost', 'sm')}>
                        {t.rich('archive', { label: a.label, hidden })}
                      </button>
                    </form>
                    <Muted>{t('archiveHint')}</Muted>
                  </Actions>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {manages ? (
        <Panel id="add" title={t('addTitle')}>
          <form action={addBusinessAddress} className={FORM}>
            {step()}
            <AddressFields withLabel required />
            <button type="submit" className={`${cta('brand', 'md')} self-start`}>
              {t('add')}
            </button>
          </form>
        </Panel>
      ) : null}
    </AccountPage>
  );
}
