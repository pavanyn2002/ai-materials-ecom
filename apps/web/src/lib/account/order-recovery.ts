// Why one seller's part of a paid shop order ended without the goods, in the customer's words
// (docs/design/marketplace-orders.md §11, plan TD-07): its stock had gone when the payment
// was confirmed, its seller rejected it, or did not accept it in time. Each is refunded in full;
// the page says so and, when other parts go on, that they are not affected. The customer's own
// cancellation and Ops' need no explaining here. The API stays the authority.
import { translator, type Locale } from '../../i18n/catalogue';
import { ordersPartEnding } from '../../i18n/messages/orders-part-ending';
import type { Checkout, ShopOrder } from './orders';

export type PartEnding = 'stockUnavailable' | 'sellerRejected' | 'notAccepted';

type Ended = Pick<ShopOrder, 'status' | 'cancelledBy' | 'cancelReason'>;

/** Parts whose money is going back, or went back. */
const REFUNDED: readonly ShopOrder['status'][] = ['refunding', 'refunded'];
/** Parts that never were, or are no longer, on their way to the customer. */
const ENDED: readonly ShopOrder['status'][] = [...REFUNDED, 'cancelled'];

/** How a refunded part ended, when it was not the customer or Ops who cancelled it. */
export function partEnding(order: Ended): PartEnding | null {
  if (!REFUNDED.includes(order.status)) return null;
  if (order.cancelledBy === 'seller') return 'sellerRejected';
  if (order.cancelledBy !== 'system') return null;
  if (order.cancelReason === 'stock_unavailable') return 'stockUnavailable';
  if (order.cancelReason === 'not_accepted') return 'notAccepted';
  return null;
}

/** Whether another part of the checkout still goes on. */
export const restStands = (checkout: Pick<Checkout, 'orders'>, orderId: string): boolean =>
  checkout.orders.some((o) => o.id !== orderId && !ENDED.includes(o.status));

/** The sentence under a part's status; null when there is nothing to explain. */
export function partEndingText(
  order: Ended & Pick<ShopOrder, 'seller'>,
  rest: boolean,
  locale: Locale,
): string | null {
  const ending = partEnding(order);
  if (!ending) return null;
  const say = translator(locale, ordersPartEnding);
  const why = say(ending, { seller: order.seller.name });
  return rest ? `${why} ${say('restStands')}` : why;
}

/** A checkout its customer may give up: waiting for payment, whoever is to pay it. */
export const canCancelCheckout = (checkout: Pick<Checkout, 'status'>): boolean =>
  checkout.status === 'pending_payment';
