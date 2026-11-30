// Checkout recovery on the customer's order page (docs/design/marketplace-orders.md §11, plan
// TD-07): why a seller's part ended with a refund (and that the rest stands), and giving up an
// order that waits for payment. Stable hooks: `data-slot` `order-ending` and `cancel-checkout`.
import { cancelCheckout } from '../../app/account/(signed-in)/orders/actions';
import { ordersPartEnding } from '../../i18n/messages/orders-part-ending';
import { requestLocale, serverT } from '../../i18n/server';
import { canCancelCheckout, partEndingText } from '../../lib/account/order-recovery';
import type { Checkout, ShopOrder } from '../../lib/account/orders';
import { cta, HINT } from '../ds/styles';
import { NEXT_TEXT } from './ds';

/** Under a part's status: why it was cancelled and refunded; nothing when it was not. */
export function PartEnding({ order, rest }: { order: ShopOrder; rest: boolean }) {
  const text = partEndingText(order, rest, requestLocale());
  if (!text) return null;
  return (
    <p data-slot="order-ending" role="status" className={NEXT_TEXT}>
      {text}
    </p>
  );
}

/** Beside "Pay now": the customer gives the order up, and its items are free at once. */
export function CancelCheckout({ checkout }: { checkout: Checkout }) {
  if (!canCancelCheckout(checkout)) return null;
  const t = serverT(ordersPartEnding);
  return (
    <form action={cancelCheckout} data-slot="cancel-checkout">
      <input type="hidden" name="checkoutId" value={checkout.id} />
      <button type="submit" className={cta('outline', 'md')}>
        {t('cancelCheckout')}
      </button>
      <p className={HINT}>{t('cancelCheckoutHint')}</p>
    </form>
  );
}
