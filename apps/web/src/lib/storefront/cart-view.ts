// The cart as the storefront shows it (docs/design/storefront.md §10 slice F; marketplace-orders.md
// §4, M1): core-api prices every line on the server; these rules only group the lines by the
// seller's consignment, say each line's problem in words and decide whether checkout can start.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopCartView } from '../../i18n/messages/lib-shop-cart-view';
import type { BuyBox, Offer, Seller } from './buy-box';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type CartView = Ok<'/v1/cart', 'get'>;
export type CartLine = CartView['lines'][number];
export type Consignment = CartView['consignments'][number];
export type LineProblem = CartLine['problems'][number];

/**
 * What reading the customer's cart came to: the cart; `signed_out` when the session is no longer
 * accepted (the visitor's own cart is then the one to show); `unavailable` when core-api answered
 * with an error or not at all — never to be shown as an empty cart.
 */
export type CartRead =
  { state: 'ok'; cart: CartView } | { state: 'signed_out' } | { state: 'unavailable' };

/** A cart read's outcome from its answer: the body, else the status (none when nothing answered). */
export function cartReadOf(cart: CartView | undefined, status: number | null): CartRead {
  if (cart) return { state: 'ok', cart };
  return status === 401 || status === 403 ? { state: 'signed_out' } : { state: 'unavailable' };
}

/** Each problem core-api reports on a line, in words a customer can act on. */
export const lineProblemText = (problem: LineProblem, locale: Locale): string =>
  translator(locale, libShopCartView)(problem);

/** One seller's part of the cart: its lines and, with an address, its freight and promise. */
export interface CartGroup {
  key: string;
  /** A seller's samples (samples.md S3): their own delivery, free, never returnable. */
  sample: boolean;
  sellerOrgId: string | null;
  sellerName: string | null;
  lines: CartLine[];
  consignment: Consignment | null;
}

const keyOf = (sellerOrgId: string | null, locationId: string | null, sample: boolean) =>
  `${sellerOrgId ?? ''}|${locationId ?? ''}${sample ? '|sample' : ''}`;

/**
 * Lines grouped by seller and origin (Q2), a seller's samples apart (samples.md S3), in the
 * cart's own order, each with its quote.
 */
export function cartGroups(cart: Pick<CartView, 'lines' | 'consignments'>): CartGroup[] {
  const groups = new Map<string, CartGroup>();
  for (const line of cart.lines) {
    const key = keyOf(line.sellerOrgId, line.locationId, line.sample);
    const group = groups.get(key) ?? {
      key,
      sample: line.sample,
      sellerOrgId: line.sellerOrgId,
      sellerName: line.sellerName,
      lines: [],
      consignment:
        cart.consignments.find((c) => keyOf(c.sellerOrgId, c.locationId, c.sample) === key) ?? null,
    };
    groups.set(key, { ...group, lines: [...group.lines, line] });
  }
  return [...groups.values()];
}

/** The goods before freight, as priced now, or null while any line has no price. */
export function goodsTotal(lines: readonly Pick<CartLine, 'totalPaise'>[]): bigint | null {
  let total = 0n;
  for (const line of lines) {
    if (line.totalPaise === null) return null;
    total += BigInt(line.totalPaise);
  }
  return total;
}

/**
 * Checkout can start: there are lines and none has a problem (an address adds the freight), nor a
 * ticked installation that cannot be had now (installation.md N1).
 */
export const canCheckOut = (cart: Pick<CartView, 'lines'>) =>
  cart.lines.length > 0 &&
  cart.lines.every(
    (l) => l.problems.length === 0 && !(l.installation?.selected && l.installation.unavailable),
  );

/** Paying needs the freight too: an address priced every consignment and each is served. */
export const canPay = (cart: Pick<CartView, 'lines' | 'consignments' | 'totals'>) =>
  canCheckOut(cart) && cart.totals !== null && cart.consignments.every((c) => c.serviceable);

/**
 * How a consignment reaches the site, in words (marketplace-orders.md Q6, Q12), with the vehicle
 * our carrier sends for its weight (pickup-otp.md P7).
 */
export function deliveryText(
  consignment: Pick<Consignment, 'deliveryMode' | 'serviceable' | 'promisedDate'> &
    Partial<Pick<Consignment, 'vehicleClass' | 'sample'>>,
  day: (date: string) => string,
  locale: Locale,
): string {
  const t = translator(locale, libShopCartView);
  // trade-extras.md E4: collected at the seller's counter, so no carrier and no freight.
  if (consignment.deliveryMode === 'pickup') return t('pickup');
  if (!consignment.serviceable) return t('notServiceable');
  // samples.md S3, S4: samples travel free, next day in the launch city where the seller can.
  if (consignment.sample) {
    return consignment.promisedDate
      ? t('samplesBy', { date: day(consignment.promisedDate) })
      : t('samples');
  }
  if (consignment.deliveryMode === 'seller') return t('bySeller');
  const when = consignment.promisedDate
    ? t('arrivesBy', { date: day(consignment.promisedDate) })
    : t('dateAtAccept');
  return consignment.vehicleClass
    ? t('withVehicle', { when, vehicle: consignment.vehicleClass })
    : when;
}

/**
 * A guest's line priced from the public buy box asked for its quantity: its own offer (or the
 * winner when it named none), who sells it and the line with GST at today's price as Commerce
 * answers it (SF1), or null when nobody offers it for delivery there now. Checkout prices it again
 * on the server.
 */
export function guestLinePrice(
  line: { offerId: string | null; quantity: number },
  box: Pick<BuyBox, 'winner' | 'others' | 'sellers'> | null,
): { offer: Offer; seller: Seller | null; totalPaise: bigint | null } | null {
  if (!box) return null;
  const offer = line.offerId
    ? [box.winner, ...box.others].find((o) => o?.offerId === line.offerId)
    : box.winner;
  if (!offer) return null;
  return {
    offer,
    seller: box.sellers.find((s) => s.orgId === offer.sellerOrgId) ?? null,
    totalPaise: offer.lineTotalPaise === null ? null : BigInt(offer.lineTotalPaise),
  };
}
