// A business's sites (docs/design/purchasing.md P2): its open sites, each with a BOQ to make for it
// and a way to close it, and a site to add; who only reads sees the list. A closed site keeps its
// BOQs and leaves the list. Each site has its address, one of the business's own (P6, TD-04):
// where a purchase for it is priced and delivered. Server rendered; the forms post to the BOQ
// and purchases actions.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { closeSite, openSite } from '../../app/account/(signed-in)/boqs/actions';
import { setSiteAddress } from '../../app/account/(signed-in)/purchases/actions';
import { newBoqHref, type BuyingOrg } from '../../lib/account/boq-owners';
import { orgSiteFactsHref } from '../../lib/account/fulfilment';
import { accountFulfilment } from '../../i18n/messages/account-fulfilment';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { tradePurchases } from '../../i18n/messages/trade-purchases';
import { serverT } from '../../i18n/server';
import { CONTROL, cta, FIELD } from '../ds/styles';
import { FORM, Muted, Panel } from './ds';

/** The longest site name core-api takes (purchasing.md P2). */
const MAX_SITE_NAME = 80;

export interface SiteView {
  id: string;
  name: string;
  status: 'open' | 'closed';
  /** P6: the site's address, one of the business's own; none until one is chosen. */
  siteAddressId?: string | null;
}

/** One of the business's own addresses, as Identity lists them. */
export interface SiteAddressView {
  id: string;
  label: string;
  line1: string;
  city: string;
  pincode: string;
}

/** P6: a site's address: chosen by those who prepare, read by everyone else. */
function SiteAddress({
  orgId,
  site,
  addresses,
  canPrepare,
}: {
  orgId: string;
  site: SiteView;
  addresses: readonly SiteAddressView[];
  canPrepare: boolean;
}) {
  const say = serverT(tradePurchases);
  const option = (a: SiteAddressView) =>
    say('siteAddressOption', { label: a.label, line1: a.line1, city: a.city, pincode: a.pincode });
  const current = addresses.find((a) => a.id === site.siteAddressId);
  if (!canPrepare || addresses.length === 0) {
    return (
      <span className="text-sm text-ink-muted">
        {current ? option(current) : say('siteNoAddress')}
      </span>
    );
  }
  return (
    <form action={setSiteAddress} className="flex min-w-0 flex-wrap items-end gap-2">
      <input type="hidden" name="orgId" value={orgId} />
      <input type="hidden" name="contextId" value={site.id} />
      <label className={FIELD}>
        <span>{say.rich('siteAddressLabel', { site: site.name, hidden })}</span>
        <select className={CONTROL} name="siteAddressId" defaultValue={current?.id ?? ''}>
          <option value="">{say('siteNoAddress')}</option>
          {addresses.map((a) => (
            <option key={a.id} value={a.id}>
              {option(a)}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={cta('outline', 'sm')}>
        {say.rich('siteAddressSave', { site: site.name, hidden })}
      </button>
    </form>
  );
}

const hidden = (chunks: ReactNode) => <span className="sr-only">{chunks}</span>;

export function BoqSites({
  org,
  sites,
  canPrepare,
  addresses = [],
}: {
  org: Pick<BuyingOrg, 'id' | 'displayName'>;
  sites: readonly SiteView[];
  /** Owners and purchasers open, close and make BOQs for sites; members only read. */
  canPrepare: boolean;
  /** P6: the business's own addresses, for each site's address. */
  addresses?: readonly SiteAddressView[];
}) {
  const say = serverT(tradeBoqs);
  const facts = serverT(accountFulfilment);
  const open = sites.filter((s) => s.status === 'open');
  /** F1 (FS-01): a site with one of the business's addresses has its delivery details. */
  const hasAddress = (site: SiteView) =>
    Boolean(site.siteAddressId && addresses.some((a) => a.id === site.siteAddressId));
  return (
    <Panel
      id="sites"
      title={say('sitesTitle')}
      lede={say('sitesLede', { business: org.displayName })}
    >
      {open.length === 0 ? (
        <Muted>{say('noSites')}</Muted>
      ) : (
        <ul aria-label={say('sitesTitle')} className="flex min-w-0 flex-col divide-y divide-border">
          {open.map((site) => (
            <li
              key={site.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
            >
              <span className="flex min-w-0 flex-col gap-2">
                <span className="min-w-0 font-medium break-words text-ink">{site.name}</span>
                <SiteAddress
                  orgId={org.id}
                  site={site}
                  addresses={addresses}
                  canPrepare={canPrepare}
                />
                {hasAddress(site) ? (
                  <Link
                    href={orgSiteFactsHref(org.id, site.siteAddressId!)}
                    className={`${cta('outline', 'sm')} self-start`}
                  >
                    {facts.rich('orgSiteLink', { site: site.name, hidden })}
                  </Link>
                ) : null}
              </span>
              {canPrepare ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Link
                    href={newBoqHref({ orgId: org.id, contextId: site.id })}
                    className={cta('outline', 'sm')}
                  >
                    {say.rich('newForSite', { site: site.name, hidden })}
                  </Link>
                  <form action={closeSite}>
                    <input type="hidden" name="orgId" value={org.id} />
                    <input type="hidden" name="contextId" value={site.id} />
                    <button type="submit" className={cta('ghost', 'sm')}>
                      {say.rich('closeSite', { site: site.name, hidden })}
                    </button>
                  </form>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canPrepare ? (
        <form action={openSite} className={FORM}>
          <input type="hidden" name="orgId" value={org.id} />
          <label className={FIELD}>
            <span>{say('siteNameLabel')}</span>
            <input
              className={CONTROL}
              name="name"
              required
              maxLength={MAX_SITE_NAME}
              placeholder={say('siteNamePlaceholder')}
            />
          </label>
          <button type="submit" className={`${cta('signal', 'md')} self-start`}>
            {say('addSite')}
          </button>
        </form>
      ) : null}
    </Panel>
  );
}
