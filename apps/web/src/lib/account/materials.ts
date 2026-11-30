// Project materials for the customer (docs/design/materials-orders.md §3, §5, §10): the list with
// each seller's offers, what each seller could supply of it in one order, an order's state in
// words, and what its page offers the customer. The API stays the authority: these rules only
// decide what to show and offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountMaterials } from '../../i18n/messages/lib-account-materials';
import { calendarDay, moment, rupees, type Tone } from './format';
import { formPhotoIds, MAX_PHOTOS } from './ids';

export { formPhotoIds, MAX_PHOTOS, MEDIA_ID, ORDER_ID } from './ids';

const t = (locale: Locale) => translator(locale, libAccountMaterials);

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type MaterialsList = Ok<'/v1/projects/{projectId}/materials', 'get'>;
export type ListItem = MaterialsList['items'][number];
export type Offer = ListItem['offers'][number];
export type Catalogue = Ok<'/v1/projects/{projectId}/materials/offers', 'get'>;
export type Preview = Ok<'/v1/projects/{projectId}/materials-orders/preview', 'post'>;
export type Order = Ok<'/v1/materials-orders/{id}', 'get'>;
export type OrderStatus = Order['status'];

export const ITEM_ID = /^mli_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;
export const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;

/** As the API takes them (materials-orders.md §5). */
export const MAX_LINE_QUANTITY = 100_000;

export const Quantity = z.coerce.number().int().min(1).max(MAX_LINE_QUANTITY);
export const ItemNote = z.string().trim().max(500);
export const SiteNote = z.string().trim().max(500);
export const CancelReason = z.string().trim().min(3).max(500);
export const ClaimText = z.string().trim().min(10).max(2000);
export const Search = z.string().trim().max(100);

/** "12 boxes", "1 bag" (GST unit quantity codes in words); an unknown code is shown as it is. */
export function quantityText(quantity: number, unit: string, locale: Locale): string {
  const key = `qty.${unit}`;
  if (!hasKey(libAccountMaterials, key)) return `${quantity} ${unit}`;
  return t(locale)(key, { n: quantity });
}

/** "₹1,000 a box". */
export const perUnit = (paise: string, unit: string, locale: Locale) => {
  const key = `one.${unit}`;
  const word = hasKey(libAccountMaterials, key) ? t(locale)(key) : unit;
  return t(locale)('perUnit', { price: rupees(paise), unit: word });
};

/** What is still to order of a line: listed less what live orders hold or delivered. */
export const remaining = (item: Pick<ListItem, 'quantity' | 'ordered'>) =>
  Math.max(0, item.quantity - item.ordered);

/** One seller's possible order: the lines it offers that still need ordering. */
export interface Basket {
  sellerOrgId: string;
  sellerName: string;
  lines: { item: ListItem; offer: Offer; quantity: number }[];
  /** Before GST, at the listed prices. */
  estimatePaise: bigint;
}

/**
 * What each seller could supply now (C1: one seller per order), most lines first, then cheapest.
 * A line is ordered at what remains, raised to the seller's minimum; an offer without a GST
 * rate cannot be ordered and is left out.
 */
export function baskets(items: readonly ListItem[]): Basket[] {
  const bySeller = new Map<string, Basket>();
  for (const item of items) {
    const left = remaining(item);
    if (left === 0) continue;
    for (const offer of item.offers) {
      if (offer.gstRateBps === null) continue;
      const quantity = Math.max(left, offer.minQuantity);
      const basket = bySeller.get(offer.sellerOrgId) ?? {
        sellerOrgId: offer.sellerOrgId,
        sellerName: offer.sellerName,
        lines: [],
        estimatePaise: 0n,
      };
      bySeller.set(offer.sellerOrgId, {
        ...basket,
        lines: [...basket.lines, { item, offer, quantity }],
        estimatePaise: basket.estimatePaise + BigInt(offer.pricePaise) * BigInt(quantity),
      });
    }
  }
  return [...bySeller.values()].sort(
    (a, b) =>
      b.lines.length - a.lines.length ||
      (a.estimatePaise < b.estimatePaise ? -1 : a.estimatePaise > b.estimatePaise ? 1 : 0),
  );
}

/** The cheapest offer of a line, if any seller offers it. */
export const cheapest = (item: Pick<ListItem, 'offers'>): Offer | undefined =>
  [...item.offers].sort((a, b) => (BigInt(a.pricePaise) < BigInt(b.pricePaise) ? -1 : 1))[0];

export const ORDER_TONE: Record<OrderStatus, Tone> = {
  pending_payment: 'waiting',
  paid: 'safe',
  confirmed: 'safe',
  dispatched: 'safe',
  delivered: 'safe',
  claimed: 'problem',
  released: 'done',
  refunding: 'problem',
  refunded: 'done',
  cancelled: 'neutral',
  // R1-13's returns: until its order pages, a return reads as the refund it leads to.
};

/** A materials order's state in words, and its tone. */
export const orderStatus = (
  status: OrderStatus,
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: ORDER_TONE[status],
});

/** Where the order is, as steps: placed, paid, confirmed, on its way, delivered. */
const STEP: Partial<Record<OrderStatus, number>> = {
  pending_payment: 0,
  paid: 1,
  confirmed: 2,
  dispatched: 3,
  delivered: 4,
  claimed: 4,
  released: 4,
};
/** The track's steps in words: placed, paid, confirmed, on its way, delivered. */
export const orderSteps = (locale: Locale): readonly string[] => {
  const say = t(locale);
  return [
    say('stepPlaced'),
    say('stepPaid'),
    say('stepConfirmed'),
    say('stepOnItsWay'),
    say('stepDelivered'),
  ];
};
/** The step reached, or null for an order that ended without delivery. */
export const orderStep = (status: OrderStatus): number | null => STEP[status] ?? null;

/** The customer cancels a paid order until the seller's tax invoice is issued (Q7). */
export const canCancel = (order: Pick<Order, 'status' | 'invoiceNumber'>) =>
  (order.status === 'paid' || order.status === 'confirmed') && order.invoiceNumber === null;

/**
 * Damage is claimed once, until `claimBy` (Q6): 48 hours after the customer confirms the goods
 * arrived, or until the seller is paid while they have not (SVC-5).
 */
export const canClaim = (order: Pick<Order, 'status' | 'claim' | 'claimBy'>, now: Date) =>
  order.status === 'delivered' &&
  order.claim === null &&
  order.claimBy !== null &&
  now.getTime() < Date.parse(order.claimBy);

/**
 * R1-52 SVC-5: the customer confirms the goods arrived, once, while they could still claim; the
 * seller's own delivery note starts no clock.
 */
export const canConfirmReceipt = (
  order: Pick<Order, 'status' | 'claim' | 'claimBy' | 'acknowledgedAt'>,
  now: Date,
) => order.acknowledgedAt === null && canClaim(order, now);

/**
 * The error code to show after pricing or placing an order: the API's `QUANTITY_INVALID` there
 * means a quantity below the seller's minimum.
 */
export const orderErrorCode = (code: string) =>
  code === 'QUANTITY_INVALID' ? 'material_minimum' : code;

/** Pages that wait on Payments or the seller read themselves again. */
export const settling = (status: OrderStatus) =>
  status === 'pending_payment' || status === 'refunding';

/** What the order asks of the customer now, or tells them, in one card. */
export type OrderNext =
  | { kind: 'pay'; amount: string }
  | { kind: 'waiting_seller' }
  | { kind: 'confirmed'; date: string | null }
  | { kind: 'on_its_way'; ewayBill: string | null }
  | { kind: 'check'; claimBy: string | null; releaseAt: string | null }
  | { kind: 'claim_review' }
  | { kind: 'complete' }
  | { kind: 'refund'; done: boolean }
  | { kind: 'cancelled'; reason: string | null };

export function orderNext(order: Order, now: Date): OrderNext {
  switch (order.status) {
    case 'pending_payment':
      return { kind: 'pay', amount: rupees(order.money.amountPaise) };
    case 'paid':
      return { kind: 'waiting_seller' };
    case 'confirmed':
      return { kind: 'confirmed', date: order.promisedDate };
    case 'dispatched':
      return { kind: 'on_its_way', ewayBill: order.ewayBillNumber };
    case 'delivered':
      return canClaim(order, now)
        ? { kind: 'check', claimBy: order.claimBy, releaseAt: order.releaseAt }
        : { kind: 'complete' };
    case 'claimed':
      return { kind: 'claim_review' };
    case 'released':
      return { kind: 'complete' };
    case 'refunding':
    case 'refunded':
      return { kind: 'refund', done: order.status === 'refunded' };
    case 'cancelled':
      return { kind: 'cancelled', reason: order.cancelReason };
  }
}

/** The money in one sentence (ui-direction.md §1): where it is and what happens next. */
export function orderMoneySentence(order: Order, locale: Locale): string {
  const say = t(locale);
  const amount = rupees(order.money.amountPaise);
  const seller = order.seller.name;
  switch (order.status) {
    case 'pending_payment':
      return say('moneyToPay', { amount, seller });
    case 'paid':
    case 'confirmed':
    case 'dispatched':
      return say('moneyHeld', { amount, seller });
    case 'delivered':
      return order.releaseAt
        ? say('moneyHeldUntil', { amount, when: moment(order.releaseAt), seller })
        : say('moneyHeldForOrder', { amount });
    case 'claimed':
      return say('moneyClaim', { amount, seller });
    case 'released':
      return say('moneyReleased', { amount, seller });
    case 'refunding':
      return say('moneyRefunding', { amount });
    case 'refunded':
      return say('moneyRefunded');
    case 'cancelled':
      return say('moneyCancelled');
  }
}

/** The dates the order page lists, in words, in order. */
export function orderDates(order: Order, locale: Locale): { label: string; value: string }[] {
  const say = t(locale);
  const out: { label: string; value: string }[] = [
    { label: say('dateOrdered'), value: moment(order.createdAt) },
  ];
  if (order.wantedBy) out.push({ label: say('dateWanted'), value: calendarDay(order.wantedBy) });
  if (order.promisedDate) {
    out.push({ label: say('datePromised'), value: calendarDay(order.promisedDate) });
  }
  if (order.dispatchedAt) {
    out.push({ label: say('dateDispatched'), value: moment(order.dispatchedAt) });
  }
  if (order.deliveredAt)
    out.push({ label: say('dateDelivered'), value: moment(order.deliveredAt) });
  if (order.acknowledgedAt) {
    out.push({ label: say('dateAcknowledged'), value: moment(order.acknowledgedAt) });
  }
  if (order.releasedAt) out.push({ label: say('dateReleased'), value: moment(order.releasedAt) });
  return out;
}

/**
 * The claimed lines from the form: `qty_<lineNo>` fields with a quantity, at most what came. Any
 * quantity that is not one makes the whole claim invalid (empty), so nothing is dropped unseen.
 */
export function claimLines(
  form: FormData,
  lines: readonly Pick<Order['lines'][number], 'lineNo' | 'quantity'>[],
): { lineNo: number; quantity: number }[] {
  const out: { lineNo: number; quantity: number }[] = [];
  for (const line of lines) {
    const raw = String(form.get(`qty_${line.lineNo}`) ?? '').trim();
    if (!raw) continue;
    const parsed = Quantity.safeParse(raw);
    if (!parsed.success || parsed.data > line.quantity) return [];
    out.push({ lineNo: line.lineNo, quantity: parsed.data });
  }
  return out;
}

/** A claim's photos: 1 to 10 uploaded ones. */
export function claimPhotoIds(form: FormData): { photoIds: string[]; error?: string } {
  const photoIds = formPhotoIds(form);
  return photoIds.length === 0 || photoIds.length > MAX_PHOTOS
    ? { photoIds, error: 'claim_photos' }
    : { photoIds };
}
