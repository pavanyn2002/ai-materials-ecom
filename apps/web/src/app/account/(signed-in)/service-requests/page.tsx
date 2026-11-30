// The customer's service requests and warranty claims (docs/design/warranties.md §4), newest
// first: what each is for, who answers it, and its state in words. Each is asked from a warranty.
// In the site's look (TF-UI-40).
import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountHead, AccountPage, EmptyState, Notice } from '../../../../components/account/ds';
import { RequestList } from '../../../../components/account/service-request-form';
import { TEXT_LINK } from '../../../../components/ds/styles';
import { careServiceRequests } from '../../../../i18n/messages/care-service-requests';
import { getT } from '../../../../i18n/server';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careServiceRequests);
  return { title: t('yourRequests') };
}

export default async function ServiceRequestsPage() {
  const t = await getT(careServiceRequests);
  const customer = await requireCustomer('/account/service-requests');
  const { data } = await coreApi(customer.token).GET('/v1/service-requests');
  const requests = data?.requests ?? [];
  return (
    <AccountPage>
      <AccountHead eyebrow={t('afterTheWork')} title={t('yourRequests')} />
      {!data ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : requests.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>
          {t.rich('emptyText', {
            link: (chunks) => (
              <Link href="/account/warranties" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
      ) : (
        <RequestList requests={requests} />
      )}
    </AccountPage>
  );
}
