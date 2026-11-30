// The buyer's returns and credits across their shop orders in one list (docs/design/
// buyer-extras.md DL1; FG-13): newest first, each with its state in words, the refund, how many
// units and whose, and a link to its order, where returns are asked for and moved on.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  AccountHead,
  AccountPage,
  EmptyState,
  RecordList,
} from '../../../../components/account/ds';
import { TEXT_LINK } from '../../../../components/ds/styles';
import { accountBuyerExtras } from '../../../../i18n/messages/account-buyer-extras';
import { getLocale, getT } from '../../../../i18n/server';
import { returnKindText, returnTone } from '../../../../lib/account/buyer-extras';
import { moment, rupees } from '../../../../lib/account/format';
import { returnStatusText } from '../../../../lib/account/orders';
import { coreApi, requireCustomer } from '../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountBuyerExtras);
  return { title: t('returnsMetaTitle') };
}

export default async function ReturnsPage() {
  const [locale, t] = await Promise.all([getLocale(), getT(accountBuyerExtras)]);
  const customer = await requireCustomer('/account/returns');
  const { data, response } = await coreApi(customer.token).GET('/v1/returns');
  if (!data) throw new Error(`returns failed with HTTP ${response.status}`);
  return (
    <AccountPage>
      <AccountHead
        back={{ href: '/account/orders', label: t('returnsEyebrow') }}
        title={t('returnsTitle')}
        meta={t('returnsMeta')}
      />
      {data.returns.length === 0 ? (
        <EmptyState title={t('returnsNoneTitle')}>
          {t.rich('returnsNoneBody', {
            link: (chunks) => (
              <Link href="/account/orders" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </EmptyState>
      ) : (
        <RecordList
          label={t('returnsLabel')}
          rows={data.returns.map((r) => ({
            key: r.id,
            href: `/account/orders/${r.checkoutId}#returns-${r.orderId}`,
            title: t('returnTitle', { amount: rupees(r.refundPaise) }),
            meta: t('returnRow', {
              kind: returnKindText(r.kind, locale),
              n: r.units,
              seller: r.sellerName,
              when: moment(r.createdAt),
            }),
            status: { label: returnStatusText(r.status, locale), tone: returnTone(r.status) },
          }))}
        />
      )}
    </AccountPage>
  );
}
