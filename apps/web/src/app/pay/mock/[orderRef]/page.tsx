// The mock aggregator's checkout (development and CI only; docs/design/payments-ledger.md): paying
// here sends the signed `payment.captured` webhook the real aggregator would, so Payments holds
// the money and the milestone shows funded.
import type { Metadata } from 'next';
import { MOCK_ACTIONS, MockProviderPanel } from '../../../../components/mock-provider-panel';
import { cta } from '../../../../components/ds/styles';
import { notFound, redirect } from 'next/navigation';
import { accountMockProviders } from '../../../../i18n/messages/account-mock-providers';
import { getT } from '../../../../i18n/server';
import { rupees } from '../../../../lib/account/format';
import {
  mockPaymentsEnabled,
  postCapture,
  returnPath,
  vendorPaidReturn,
} from '../../../../lib/mock-providers';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountMockProviders);
  return { title: t('payMetaTitle'), robots: { index: false } };
}

type Params = Promise<{ orderRef: string }>;
type Search = Promise<{ amount?: string; return?: string; error?: string; emi?: string }>;

const ORDER = /^order_mock_[A-Za-z0-9_]{1,80}$/;
const AMOUNT = /^[1-9]\d{0,13}$/;
/** An EMI-only order's plan (financing.md F3), `HDFC:6`. */
const EMI = /^([A-Z0-9_]{2,20}):([1-9]\d?)$/;
const planOf = (value: string | undefined) => {
  const match = value ? EMI.exec(value) : null;
  return match ? { issuer: match[1]!, tenureMonths: Number(match[2]) } : undefined;
};

async function pay(form: FormData) {
  'use server';
  const orderRef = String(form.get('orderRef') ?? '');
  const amount = String(form.get('amount') ?? '');
  const requested = String(form.get('return') ?? '');
  // A vendor who paid from Pro goes back there; anyone else to the customer area.
  const pro = vendorPaidReturn(requested);
  const back = pro ?? returnPath(requested);
  if (!mockPaymentsEnabled() || !ORDER.test(orderRef) || !AMOUNT.test(amount)) notFound();
  const emi = planOf(String(form.get('emi') ?? ''));
  if (!(await postCapture(orderRef, amount, emi))) {
    redirect(`/pay/mock/${orderRef}?amount=${amount}&error=1&return=${encodeURIComponent(back)}`);
  }
  redirect(pro ?? `${back}?notice=paid`);
}

export default async function MockCheckoutPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const { orderRef } = await params;
  const query = await searchParams;
  const t = await getT(accountMockProviders);
  if (!mockPaymentsEnabled() || !ORDER.test(orderRef) || !AMOUNT.test(query.amount ?? '')) {
    notFound();
  }
  const back = vendorPaidReturn(query.return) ?? returnPath(query.return);
  const emi = planOf(query.emi);
  return (
    <MockProviderPanel
      id="mock-pay-title"
      badge={t('payBadge')}
      title={t('payAmount', { amount: rupees(query.amount!) })}
      note={t('escrowNote')}
      error={query.error ? t('payFailed') : undefined}
    >
      <form action={pay} className={MOCK_ACTIONS}>
        <input type="hidden" name="orderRef" value={orderRef} />
        <input type="hidden" name="amount" value={query.amount} />
        <input type="hidden" name="return" value={back} />
        {emi ? (
          <input type="hidden" name="emi" value={`${emi.issuer}:${emi.tenureMonths}`} />
        ) : null}
        <button type="submit" className={cta('signal', 'md')}>
          {emi ? t('payEmi', { issuer: emi.issuer, months: emi.tenureMonths }) : t('payUpi')}
        </button>
        <a href={back} className={cta('outline', 'md')}>
          {t('cancel')}
        </a>
      </form>
    </MockProviderPanel>
  );
}
