// Where a payment or a signature is completed (project-home.md §6, public-site.md §9 Q7). The
// development mocks live on this site and come back to `returnTo` when done; a real provider's
// page is on its own origin. Until the aggregator is procured, only the mock checkout can be
// opened from here. And the shop checkout's price check (promotions.md §7): the amount the page
// showed goes with the order, so a price that changed meanwhile is refused and shown again.
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountCheckout } from '../../i18n/messages/lib-account-checkout';
import { rupees } from './format';

const PAISE = /^(0|[1-9]\d{0,14})$/;

/** The amount the checkout page showed the customer to pay, from its form, or null. */
export function expectedPay(value: unknown): string | null {
  return typeof value === 'string' && PAISE.test(value) ? value : null;
}

/**
 * PRICE_CHANGED in words, with the amount the checkout now asks for: read from the cart priced
 * again for this page, never from the URL (W5).
 */
export function priceChangedText(payPaise: string | null, locale: Locale): string {
  const t = translator(locale, libAccountCheckout);
  return payPaise !== null && PAISE.test(payPaise)
    ? t('priceChangedNow', { amount: rupees(payPaise) })
    : t('priceChanged');
}

interface Checkout {
  provider?: unknown;
  orderRef?: unknown;
  amountPaise?: unknown;
  /** An EMI-only order (financing.md F3): its plan, which the mock page pays by. */
  method?: unknown;
  emiTenureMonths?: unknown;
  emiIssuer?: unknown;
}

const ISSUER = /^[A-Z0-9_]{2,20}$/;

const ORDER_REF = /^order_mock_[A-Za-z0-9_]{1,80}$/;
const AMOUNT = /^[1-9]\d{0,13}$/;

/** The mock aggregator's page for this checkout, or null when it is not the mock's. */
export function checkoutPath(checkout: unknown, returnTo: string): string | null {
  const c = (checkout ?? {}) as Checkout;
  if (c.provider !== 'mock' || typeof c.orderRef !== 'string' || !ORDER_REF.test(c.orderRef)) {
    return null;
  }
  const amount =
    typeof c.amountPaise === 'string' && AMOUNT.test(c.amountPaise) ? c.amountPaise : '';
  const query = new URLSearchParams({ amount, return: returnTo });
  // An EMI-only order is paid by its plan on the mock page too.
  if (
    c.method === 'emi' &&
    typeof c.emiTenureMonths === 'number' &&
    Number.isInteger(c.emiTenureMonths) &&
    typeof c.emiIssuer === 'string' &&
    ISSUER.test(c.emiIssuer)
  ) {
    query.set('emi', `${c.emiIssuer}:${c.emiTenureMonths}`);
  }
  return `/pay/mock/${encodeURIComponent(c.orderRef)}?${query.toString()}`;
}

/**
 * A signing page: the mock on our own origin comes back to `returnTo`; a provider's page on its
 * own origin is opened as it is.
 */
export function signingPath(url: string, siteUrl: string, returnTo: string): string {
  const target = new URL(url);
  if (target.origin !== new URL(siteUrl).origin) return target.toString();
  return `${target.pathname}?return=${encodeURIComponent(returnTo)}`;
}
