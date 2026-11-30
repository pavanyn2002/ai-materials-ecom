// A material order paid by bank transfer (docs/design/material-bank-transfer.md §6; plan
// TD-13): the account opened for this order alone, read from core-api as the customer each time
// the page opens and shown only once core-api verified it against Payments (T5), what to send and
// until when, the parts it pays, the price and goods kept meanwhile, the exact-amount rules and
// the warning before cancelling, and each transfer received. It works without scripts; a reload
// shows each transfer as it lands.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AutoRefresh } from '../../../../../../components/account/auto-refresh';
import { TransferPanel } from '../../../../../../components/account/bank-transfer';
import {
  TransferCredits,
  TransferKept,
  TransferParts,
} from '../../../../../../components/account/checkout-transfer';
import { AccountHead, AccountPage, Actions, Notice } from '../../../../../../components/account/ds';
import { cta } from '../../../../../../components/ds/styles';
import { ordersCheckoutTransfer } from '../../../../../../i18n/messages/orders-checkout-transfer';
import { getLocale, getT } from '../../../../../../i18n/server';
import {
  PROBLEM_KEYS,
  transferPanelOf,
  transferPath,
} from '../../../../../../lib/account/checkout-transfer';
import { errorCode, errorText } from '../../../../../../lib/account/messages';
import { CHECKOUT_ID } from '../../../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(ordersCheckoutTransfer);
  return { title: t('metaTitle') };
}

type Params = Promise<{ id: string }>;

/** Transfers clear in minutes to hours: read again every half minute, for half an hour. */
const OPEN_REFRESH = { seconds: 30, stopAfterSeconds: 1800 };

export default async function OrderTransferPage({ params }: { params: Params }) {
  const [locale, t] = await Promise.all([getLocale(), getT(ordersCheckoutTransfer)]);
  const { id } = await params;
  if (!CHECKOUT_ID.test(id)) notFound();
  const self = transferPath(id);
  const orderHref = `/account/orders/${id}`;
  const customer = await requireCustomer(self);
  const res = await coreApi(customer.token).GET('/v1/checkouts/{id}/bank-transfer', {
    params: { path: { id } },
  });
  if (res.response.status === 404) notFound();
  const head = (
    <AccountHead back={{ href: orderHref, label: t('backToOrder') }} title={t('title')} />
  );
  if (!res.data) {
    // T10: Payments cannot be read: no details, never a stale copy.
    return (
      <AccountPage narrow>
        {head}
        <Notice tone="warning">{errorText(errorCode(res.error), locale)}</Notice>
      </AccountPage>
    );
  }
  const view = res.data;
  const panel = transferPanelOf(view);
  const waiting = view.status === 'waiting';
  return (
    <AccountPage narrow>
      {head}
      {view.status === 'paid' ? <Notice tone="success">{t('paid')}</Notice> : null}
      {view.status === 'lapsed' ? <Notice tone="info">{t('lapsed')}</Notice> : null}
      {view.problem ? <Notice tone="danger">{t(PROBLEM_KEYS[view.problem])}</Notice> : null}
      {waiting && !panel && !view.problem ? (
        <Notice tone="warning">{t('closedWaiting')}</Notice>
      ) : null}
      {panel ? <TransferPanel view={panel} /> : null}
      {waiting ? <TransferKept view={view} /> : null}
      <TransferParts view={view} />
      <TransferCredits view={view} />
      <Actions>
        {waiting ? <AutoRefresh {...OPEN_REFRESH} /> : null}
        <a href={self} className={cta('outline', 'sm')}>
          {t('checkAgain')}
        </a>
        <Link href={orderHref} className={cta('outline', 'sm')}>
          {t('backToOrder')}
        </Link>
      </Actions>
    </AccountPage>
  );
}
