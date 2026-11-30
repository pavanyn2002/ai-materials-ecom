// A business's site details (docs/design/supplier-fulfilment.md F1, a business's site;
// ops-order-operations.md, FS-01): the same facts a person gives for their own address, for one
// of the business's own addresses: who unloads, the floor and lift, the largest vehicle that
// reaches it, when it takes deliveries and how to reach it. Members read them; owners and
// purchasers change them. Another business's address, or one not the business's, is not found.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  FORM,
  Muted,
  Notice,
  Panel,
} from '../../../../../../components/account/ds';
import { SiteFactsFields } from '../../../../../../components/account/site-facts-fields';
import { cta } from '../../../../../../components/ds/styles';
import { accountFulfilment } from '../../../../../../i18n/messages/account-fulfilment';
import { getT } from '../../../../../../i18n/server';
import { boqsHref, mayPrepare } from '../../../../../../lib/account/boq-owners';
import { ADDRESS_ID, orgSiteFactsHref } from '../../../../../../lib/account/fulfilment';
import { coreApi, identity, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';
import { saveOrgSiteFacts } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountFulfilment);
  return { title: t('siteMetaTitle') };
}

type Params = Promise<{ addressId: string }>;
type Search = Promise<{ for?: string; notice?: string; error?: string }>;

export default async function OrgSiteDetailsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ addressId }, search, t] = await Promise.all([
    params,
    searchParams,
    getT(accountFulfilment),
  ]);
  if (!ADDRESS_ID.test(addressId) || !search.for) notFound();
  const customer = await requireCustomer(orgSiteFactsHref(search.for, addressId));
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const at = { params: { path: { orgId: acting.id } } };
  const [book, site] = await Promise.all([
    identity(customer.token).GET('/v1/orgs/{orgId}/addresses', at),
    coreApi(customer.token).GET('/v1/orgs/{orgId}/addresses/{addressId}/site-facts', {
      params: { path: { orgId: acting.id, addressId } },
    }),
  ]);
  const address = book.data?.addresses.find((a) => a.id === addressId);
  if (!address || site.response.status === 404 || site.response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!site.data) throw new Error(`org site facts failed with HTTP ${site.response.status}`);
  const facts = site.data.facts;
  const canChange = mayPrepare(acting);
  const problem =
    search.error === 'changed'
      ? t('siteChanged')
      : search.error === 'invalid'
        ? t('siteInvalid')
        : search.error
          ? t('siteFailed')
          : null;
  return (
    <AccountPage>
      <AccountHead
        back={{
          href: `${boqsHref(acting.id)}#sites`,
          label: t('orgSiteBack', { business: acting.displayName }),
        }}
        title={t('orgSiteTitle', { site: address.label })}
        lede={t('orgSiteLede', { business: acting.displayName })}
      />
      {search.notice === 'saved' ? <Notice tone="success">{t('siteSaved')}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="site" title={t('siteMetaTitle')}>
        <form action={saveOrgSiteFacts} className={FORM}>
          <input type="hidden" name="orgId" value={acting.id} />
          <input type="hidden" name="addressId" value={addressId} />
          {/* Members who only read see the same fields, fixed. */}
          <fieldset disabled={!canChange} className="flex min-w-0 flex-col gap-5">
            <SiteFactsFields facts={facts} />
          </fieldset>
          {canChange ? (
            <div>
              <button type="submit" className={cta('brand', 'md')}>
                {t('siteSave')}
              </button>
            </div>
          ) : (
            <Muted>{t('orgSiteReadOnly')}</Muted>
          )}
        </form>
      </Panel>
    </AccountPage>
  );
}
