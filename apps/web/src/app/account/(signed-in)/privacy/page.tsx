// The customer's privacy page (docs/design/compliance.md §6, K5; data-rights.md §6): the notice,
// consents with one tap, download my data, erase my account, and the Grievance Officer. In
// the site's look (TF-UI-12).
import type { Metadata } from 'next';
import { DataRightsView } from '../../../../components/account/data-rights-view';
import { AccountHead, AccountPage, Notice } from '../../../../components/account/ds';
import { PrivacyView } from '../../../../components/account/privacy-view';
import { accountPrivacy } from '../../../../i18n/messages/account-privacy';
import { getLocale, getT } from '../../../../i18n/server';
import { runtimeBrand } from '../../../../lib/brand';
import { consentRows, downloadState, erasureState } from '../../../../lib/account/data-rights';
import { errorText, noticeText } from '../../../../lib/account/messages';
import { privacyFacts } from '../../../../lib/account/privacy';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountPrivacy);
  return { title: t('metaTitle') };
}

type Search = Promise<{ notice?: string; error?: string }>;

export default async function PrivacyPage({ searchParams }: { searchParams: Search }) {
  const customer = await requireCustomer('/account/privacy');
  const [{ notice, error }, consents, requests, brand, locale, t] = await Promise.all([
    searchParams,
    identity(customer.token).GET('/v1/me/consents'),
    coreApi(customer.token).GET('/v1/me/data-requests'),
    runtimeBrand(),
    getLocale(),
    getT(accountPrivacy),
  ]);
  if (!consents.data) throw new Error(`consents failed with HTTP ${consents.response.status}`);
  if (!requests.data) throw new Error(`data requests failed with HTTP ${requests.response.status}`);
  const mine = requests.data.requests;
  return (
    <AccountPage narrow>
      <AccountHead title={t('title')} />
      {noticeText(notice, locale) ? (
        <Notice tone="success">{noticeText(notice, locale)}</Notice>
      ) : null}
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      <PrivacyView facts={privacyFacts(consents.data.consents)} />
      <DataRightsView
        download={downloadState(mine, locale)}
        erasure={erasureState(mine, locale)}
        consents={consentRows(consents.data.consents, locale)}
        grievance={brand.support.grievanceOfficer}
      />
    </AccountPage>
  );
}
