// What arrived of one of a business's orders at its site (docs/design/goods-receiving.md R3 to
// R10; plan TD-10): its lines, deliveries and receipts; the receiver's form for each delivery
// not yet received; held goods for one who approves to decide. The business is the one in the link
// (`for`), made the session's as its purchases pages do. Only its members reach it. In the site's
// look.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage } from '../../../../../../components/account/ds';
import { OrderReceiving } from '../../../../../../components/account/order-receiving';
import { OrderCertificates } from '../../../../../../components/account/order-certificates';
import { certificateNotice } from '../../../../../../lib/account/material-proof';
import { cta } from '../../../../../../components/ds/styles';
import { accountReceiving } from '../../../../../../i18n/messages/account-receiving';
import { getT } from '../../../../../../i18n/server';
import {
  mayInspect,
  mayReceive,
  ORDER_ID,
  receivingNotice,
  specApprovalsHref,
} from '../../../../../../lib/account/receiving';
import { purchasesHref } from '../../../../../../lib/account/saved-purchases';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';
import { boqOrgsOf } from '../../../boqs/org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountReceiving);
  return { title: t('title') };
}

export default async function BusinessReceivingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ for?: string; receiving?: string; certificate?: string }>;
}) {
  const [{ orderId }, search, t] = await Promise.all([
    params,
    searchParams,
    getT(accountReceiving),
  ]);
  if (!ORDER_ID.test(orderId) || !search.for) notFound();
  const customer = await requireCustomer(`/account/purchases/receiving/${orderId}`);
  const { acting } = await boqOrgsOf(customer.token, search.for);
  if (!acting) notFound();
  const { data, response } = await coreApi(customer.token).GET(
    '/v1/orgs/{orgId}/receiving/{orderId}',
    { params: { path: { orgId: acting.id, orderId } } },
  );
  if (response.status === 404 || response.status === 403) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!data) throw new Error(`receiving failed with HTTP ${response.status}`);
  // material-proof.md P5 (TP-06): the seller's test certificates; left out unread.
  const certificates = await coreApi(customer.token)
    .GET('/v1/orgs/{orgId}/receiving/{orderId}/certificates', {
      params: { path: { orgId: acting.id, orderId } },
    })
    .then((r) => r.data ?? null)
    .catch(() => null);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: purchasesHref(acting.id), label: t('specsEyebrow') }}
        title={t('title')}
        lede={t('lede')}
      />
      <Link href={specApprovalsHref(acting.id)} className={`${cta('outline', 'md')} self-start`}>
        {t('specsTitle')}
      </Link>
      <OrderReceiving
        view={data}
        place={{ orgId: acting.id }}
        canReceive={mayReceive(acting.role)}
        canInspect={mayInspect(acting.role)}
        notice={receivingNotice(search.receiving)}
      />
      {certificates ? (
        <OrderCertificates
          view={certificates}
          place={{ orgId: acting.id }}
          canCheck={mayReceive(acting.role)}
          notice={certificateNotice(search.certificate)}
        />
      ) : null}
    </AccountPage>
  );
}
