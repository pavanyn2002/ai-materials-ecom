// A delivery address's site details (docs/design/supplier-fulfilment.md F1; plan TD-09): who
// unloads, the floor and lift, the largest vehicle that reaches it, when it takes deliveries and
// how to reach it. Freight is quoted with them, and each order keeps what it was quoted for.
// Another person's address is not found.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  FORM,
  Notice,
  Panel,
} from '../../../../../../components/account/ds';
import { SiteFactsFields } from '../../../../../../components/account/site-facts-fields';
import { cta } from '../../../../../../components/ds/styles';
import { accountFulfilment } from '../../../../../../i18n/messages/account-fulfilment';
import { getT } from '../../../../../../i18n/server';
import { ADDRESS_ID } from '../../../../../../lib/account/fulfilment';
import { coreApi, identity, requireCustomer } from '../../../../../../lib/account/session';
import { saveSiteFacts } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountFulfilment);
  return { title: t('siteMetaTitle') };
}

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

export default async function SiteDetailsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, { notice, error }, t] = await Promise.all([
    params,
    searchParams,
    getT(accountFulfilment),
  ]);
  if (!ADDRESS_ID.test(id)) notFound();
  const customer = await requireCustomer(`/account/addresses/${id}/site`);
  const [book, site] = await Promise.all([
    identity(customer.token).GET('/v1/me/addresses'),
    coreApi(customer.token).GET('/v1/addresses/{addressId}/site-facts', {
      params: { path: { addressId: id } },
    }),
  ]);
  const address = book.data?.addresses.find((a) => a.id === id);
  if (!address || site.response.status === 404) notFound();
  if (!site.data) throw new Error(`site facts failed with HTTP ${site.response.status}`);
  const facts = site.data.facts;
  const problem =
    error === 'changed'
      ? t('siteChanged')
      : error === 'invalid'
        ? t('siteInvalid')
        : error
          ? t('siteFailed')
          : null;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/addresses', label: t('siteEyebrow') }}
        title={t('siteTitle', { label: address.label })}
        lede={t('siteLede')}
      />
      {notice === 'saved' ? <Notice tone="success">{t('siteSaved')}</Notice> : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
      <Panel id="site" title={t('siteMetaTitle')}>
        <form action={saveSiteFacts} className={FORM}>
          <input type="hidden" name="addressId" value={id} />
          <SiteFactsFields facts={facts} />
          <div>
            <button type="submit" className={cta('brand', 'md')}>
              {t('siteSave')}
            </button>
          </div>
        </form>
      </Panel>
    </AccountPage>
  );
}
