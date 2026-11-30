// The shop's orders for the customer (docs/design/marketplace-orders.md §3, §4, M6–M9; storefront
// slice F): a checkout and each seller's part of it, in words, and what its page offers: pay again,
// cancel before dispatch, confirm the goods arrived, claim doorstep damage, return within the
// window, withdraw a return. The API stays the authority: these rules decide what to show.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountOrders } from '../../i18n/messages/lib-account-orders';
import { calendarDay, moment, rupees, type Tone } from './format';
import { formPhotoIds, MAX_PHOTOS, Quantity } from './materials';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type Checkout = Ok<'/v1/checkouts/{id}', 'get'>;
export type ShopOrder = Checkout['orders'][number];
export type ShopOrderStatus = ShopOrder['status'];
export type ShopReturn = NonNullable<ShopOrder['return']>;
export type Refund = ShopOrder['refunds'][number];

export const CHECKOUT_ID = /^chk_[0-9A-HJKMNP-TV-Z]{26}$/;
export const SHOP_ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;

const t = (locale: Locale) => translator(locale, libAccountOrders);

export const SHOP_ORDER_TONE: Record<ShopOrderStatus, Tone> = {
  pending_payment: 'waiting',
  paid: 'safe',
  confirmed: 'safe',
  dispatched: 'safe',
  delivered: 'safe',
  claimed: 'problem',
  returning: 'waiting',
  released: 'done',
  refunding: 'problem',
  refunded: 'done',
  cancelled: 'neutral',
};

/** A seller's part's state in words, and its tone. */
export const shopOrderStatus = (
  status: ShopOrderStatus,
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: SHOP_ORDER_TONE[status],
});

/** The track's steps in words: placed, paid, accepted, on its way, delivered. */
export const shopOrderSteps = (locale: Locale): readonly string[] => {
  const say = t(locale);
  return [
    say('stepPlaced'),
    say('stepPaid'),
    say('stepAccepted'),
    say('stepOnItsWay'),
    say('stepDelivered'),
  ];
};

const STEP: Partial<Record<ShopOrderStatus, number>> = {
  pending_payment: 0,
  paid: 1,
  confirmed: 2,
  dispatched: 3,
  delivered: 4,
  claimed: 4,
  returning: 4,
  released: 4,
};
/** The step reached, or null for an order that ended without delivery. */
export const shopOrderStep = (status: ShopOrderStatus): number | null => STEP[status] ?? null;

/** Logistics' shipment states as the customer reads them (logistics.md §3); undefined if unknown. */
export function shipmentText(status: string, locale: Locale): string | undefined {
  const key = `shipment.${status}`;
  return hasKey(libAccountOrders, key) ? t(locale)(key) : undefined;
}

export const RETURN_REASON_CODES = [
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
  'not_needed',
] as const;
export type ReturnReason = (typeof RETURN_REASON_CODES)[number];

/** The reasons to return, as code and words, in the form's order. */
export const returnReasons = (locale: Locale): readonly (readonly [ReturnReason, string])[] =>
  RETURN_REASON_CODES.map((code) => [code, t(locale)(`reason.${code}`)] as const);

/** A return's reason in words, a shortfall credit's included (TD-11). */
export function returnReasonText(reason: string, locale: Locale): string {
  const key = `reason.${reason}`;
  return hasKey(libAccountOrders, key) ? t(locale)(key) : reason;
}

/** A return's state in words. */
export const returnStatusText = (status: ShopReturn['status'], locale: Locale): string =>
  t(locale)(`return.${status}`);

const before = (at: string | null, now: Date) => at !== null && now.getTime() < Date.parse(at);
const quiet = (order: Pick<ShopOrder, 'claim' | 'return'>) =>
  order.claim === null && order.return === null;

/** M6: the customer cancels before the goods leave the seller. */
export const canCancel = (order: Pick<ShopOrder, 'status'>) =>
  order.status === 'paid' || order.status === 'confirmed';

/** R1-11's claim for doorstep damage or shortage, once, until `claimBy`, with nothing else open. */
export const canClaim = (
  order: Pick<ShopOrder, 'status' | 'claim' | 'return' | 'claimBy'>,
  now: Date,
) => order.status === 'delivered' && quiet(order) && before(order.claimBy, now);

/** SVC-5: the customer's word that it all arrived, once, while they could still claim. */
export const canConfirmReceipt = (
  order: Pick<ShopOrder, 'status' | 'claim' | 'return' | 'claimBy' | 'acknowledgedAt'>,
  now: Date,
) => order.acknowledgedAt === null && canClaim(order, now);

/**
 * Q8: a return until the release (`returnBy`), with nothing else open: another once the last one
 * ended (TD-11, returns.md R1; core-api keeps it within what is left). Never of samples (D22,
 * samples.md S3).
 */
export const canReturn = (
  order: Pick<ShopOrder, 'status' | 'claim' | 'return' | 'returnBy'> &
    Partial<Pick<ShopOrder, 'sample'>>,
  now: Date,
) =>
  order.sample !== true &&
  order.status === 'delivered' &&
  order.claim === null &&
  (order.return === null || ['settled', 'withdrawn'].includes(order.return.status)) &&
  before(order.returnBy, now);

/** A return is withdrawn only before its pickup. */
export const canWithdraw = (order: Pick<ShopOrder, 'return'>) =>
  order.return?.status === 'requested';

/** Pages that wait on Payments, the carrier or the seller read themselves again. */
export const shopSettling = (checkout: Pick<Checkout, 'status' | 'orders'>) =>
  checkout.status === 'pending_payment' ||
  checkout.orders.some((o) => o.status === 'refunding' || o.return?.status === 'refunding');

/** M9: a refund to the way the customer paid, with when it is expected. */
export function refundText(
  refund: Pick<Refund, 'amountPaise' | 'expectedBy' | 'refundedAt'>,
  locale: Locale,
) {
  const say = t(locale);
  const amount = rupees(refund.amountPaise);
  if (refund.refundedAt) return say('refundDone', { amount, when: moment(refund.refundedAt) });
  return refund.expectedBy
    ? say('refundExpected', { amount, date: calendarDay(refund.expectedBy) })
    : say('refundOnItsWay', { amount });
}

export const refundCause = (refund: Pick<Refund, 'cause'>, locale: Locale) =>
  t(locale)(`cause.${refund.cause}`);

/**
 * What the customer pays for one seller's part: its total less what the platform paid of it for a
 * promotion (promotions.md P2). Its hold keeps the whole total for the seller.
 */
export const customerPaise = (money: Pick<ShopOrder['money'], 'totalPaise' | 'promotionPaise'>) =>
  BigInt(money.totalPaise) - BigInt(money.promotionPaise);

/** The money of one seller's part in a sentence (ui-direction.md §1). */
export function shopMoneySentence(
  order: Pick<ShopOrder, 'status' | 'money' | 'seller' | 'releaseAt'>,
  locale: Locale,
) {
  const say = t(locale);
  const amount = rupees(order.money.totalPaise);
  const yours = rupees(customerPaise(order.money));
  const seller = order.seller.name;
  switch (order.status) {
    case 'pending_payment':
      return say('moneyToPay', { yours, seller });
    case 'paid':
    case 'confirmed':
    case 'dispatched':
      return say('moneyHeld', { amount, seller });
    case 'delivered':
      return order.releaseAt
        ? say('moneyHeldUntil', { amount, when: moment(order.releaseAt), seller })
        : say('moneyHeldForOrder', { amount });
    case 'claimed':
    case 'returning':
      return say('moneyHeldOpen', {
        amount,
        kind: order.status === 'claimed' ? 'claim' : 'return',
        seller,
      });
    case 'released':
      return say('moneyReleased', { seller });
    case 'refunding':
      return say('moneyRefunding', { yours });
    case 'refunded':
      return say('moneyRefunded');
    case 'cancelled':
      return say('moneyCancelled');
  }
}

/** One line for the list of orders: "2 sellers · 1 delivered, 1 on its way". */
export function checkoutSummary(
  checkout: Pick<Checkout, 'status' | 'orders'>,
  locale: Locale,
): string {
  const say = t(locale);
  if (checkout.status === 'pending_payment') return say('status.pending_payment');
  if (checkout.status === 'lapsed') return say('summaryLapsed');
  const counts = new Map<string, number>();
  for (const order of checkout.orders) {
    const label = say(`status.${order.status}`).split(',')[0]!.toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const n = checkout.orders.length;
  const parts = [...counts.entries()].map(([label, count]) =>
    n === 1 ? label.replace(/^\w/, (c) => c.toUpperCase()) : say('summaryPart', { count, label }),
  );
  return n === 1 ? parts[0]! : say('summarySellers', { n, parts: parts.join(', ') });
}

/** Who takes the goods at the site and how to reach them (PRD §5.2), as checkout sends them. */
export const CheckoutContact = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z
    .string()
    .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|0)/, ''))
    .pipe(z.string().regex(/^[6-9]\d{9}$/)),
  floor: z.string().trim().max(100),
  note: z.string().trim().max(500),
});

/** The site contact from the form, or `contact` when the name or mobile is not one. */
export function checkoutContact(
  form: FormData,
): { ok: true; value: z.infer<typeof CheckoutContact> } | { ok: false; error: string } {
  const parsed = CheckoutContact.safeParse({
    name: form.get('contactName') ?? '',
    phone: form.get('contactPhone') ?? '',
    floor: form.get('floor') ?? '',
    note: form.get('note') ?? '',
  });
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: 'site_contact' };
}

export const ReturnText = z.string().trim().min(10).max(2000);

/**
 * A return from the form: its reason, outcome, words, photos (1 to 10, uploaded already) and the
 * lines with a quantity no more than came. Anything off names what to fix.
 */
export function returnRequest(
  form: FormData,
  lines: readonly Pick<ShopOrder['lines'][number], 'lineNo' | 'quantity'>[],
):
  | {
      ok: true;
      value: {
        reason: ReturnReason;
        outcome: 'refund' | 'replace';
        description: string;
        photoIds: string[];
        lines: { lineNo: number; quantity: number }[];
      };
    }
  | { ok: false; error: string } {
  const reason = RETURN_REASON_CODES.find((code) => code === form.get('reason'));
  const outcome = form.get('outcome') === 'replace' ? 'replace' : 'refund';
  if (!reason) return { ok: false, error: 'return_reason' };
  const description = ReturnText.safeParse(form.get('description'));
  if (!description.success) return { ok: false, error: 'return_text' };
  const photoIds = formPhotoIds(form);
  if (photoIds.length === 0 || photoIds.length > MAX_PHOTOS) {
    return { ok: false, error: 'return_photos' };
  }
  const chosen: { lineNo: number; quantity: number }[] = [];
  for (const line of lines) {
    const raw = String(form.get(`ret_${line.lineNo}`) ?? '').trim();
    if (!raw) continue;
    const quantity = Quantity.safeParse(raw);
    if (!quantity.success || quantity.data > line.quantity)
      return { ok: false, error: 'return_lines' };
    chosen.push({ lineNo: line.lineNo, quantity: quantity.data });
  }
  if (chosen.length === 0) return { ok: false, error: 'return_lines' };
  return {
    ok: true,
    value: { reason, outcome, description: description.data, photoIds, lines: chosen },
  };
}

/** "Buy these again": every line of the checkout's orders, once per item, as a cart merge. */
export function reorderLines(checkout: Pick<Checkout, 'orders'>) {
  const byVariant = new Map<string, number>();
  for (const order of checkout.orders) {
    for (const line of order.lines) {
      byVariant.set(line.variantId, (byVariant.get(line.variantId) ?? 0) + line.quantity);
    }
  }
  return [...byVariant.entries()].map(([variantId, quantity]) => ({
    variantId,
    quantity: Math.min(quantity, 100_000),
  }));
}
