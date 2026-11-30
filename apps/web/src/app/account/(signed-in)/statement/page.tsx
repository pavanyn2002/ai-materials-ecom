// The customer's statement (TF-UI-11, a reconciliation statement): what is
// held for them now, then every payment and refund at Payments, newest first, each naming what it
// paid for and leading to it. No filters or export. Payments down: said
// so.
import type { Metadata } from 'next';
import { AccountHead, AccountPage, EmptyState, Notice } from '../../../../components/account/ds';
import { PaymentStatement } from '../../../../components/account/payment-statement';
import { accountStatement } from '../../../../i18n/messages/account-statement';
import { getT } from '../../../../i18n/server';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { serviceNames } from '../../../../lib/account/services';
import { edition, pathOn } from '../../../../lib/edition';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountStatement);
  return { title: t('metaTitle') };
}

export default async function StatementPage() {
  const t = await getT(accountStatement);
  const customer = await requireCustomer('/account/statement');
  const [{ data }, names, view] = await Promise.all([
    coreApi(customer.token).GET('/v1/me/statement'),
    serviceNames(),
    edition(),
  ]);
  return (
    <AccountPage>
      <AccountHead eyebrow={t('eyebrow')} title={t('title')} lede={t('lede')} />
      {!data ? (
        <Notice tone="danger">{t('loadError')}</Notice>
      ) : data.lines.length === 0 ? (
        <EmptyState title={t('emptyTitle')}>{t('emptyText')}</EmptyState>
      ) : (
        <PaymentStatement
          statement={data}
          serviceNames={names}
          isOn={(path) => pathOn(view, path)}
        />
      )}
    </AccountPage>
  );
}
