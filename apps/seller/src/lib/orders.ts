// The seller's orders in Seller Hub (docs/design/seller-hub.md §9 Q9; marketplace-orders.md §3,
// §4): each order's state in the seller's words, the time left to accept, the queue's groups, what
// the order offers the seller now, and the forms' readers. core-api decides; these only decide what
// to show and offer, and refuse a form before it is sent.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { moment } from './format';
import { MEDIA_ID } from './paths';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SellerOrder = Ok<'/v1/orgs/{orgId}/seller-orders/{id}', 'get'>;
export type SellerOrderStatus = SellerOrder['status'];
export type ProjectOrder = Ok<'/v1/orgs/{orgId}/materials-orders/{id}', 'get'>;
export type Tone = 'you' | 'waiting' | 'safe' | 'problem' | 'done';

export const SELLER_ORDER_ID = /^mto_[0-9A-HJKMNP-TV-Z]{26}$/;

export const ORDER_STATUS: Record<SellerOrderStatus, { label: string; tone: Tone }> = {
  pending_payment: { label: 'Waiting for the buyer to pay', tone: 'waiting' },
  paid: { label: 'New: accept or decline', tone: 'you' },
  confirmed: { label: 'Accepted: to ship', tone: 'you' },
  dispatched: { label: 'On the way', tone: 'safe' },
  delivered: { label: 'Delivered: return window open', tone: 'safe' },
  claimed: { label: 'Damage claim under review', tone: 'problem' },
  returning: { label: 'Return under way', tone: 'problem' },
  released: { label: 'Paid to you', tone: 'done' },
  refunding: { label: 'Being refunded to the buyer', tone: 'waiting' },
  refunded: { label: 'Refunded to the buyer', tone: 'done' },
  cancelled: { label: 'Cancelled', tone: 'done' },
};

/**
 * A store pickup (trade-extras.md E4) has no shipment: `confirmed` is packing for the counter and
 * `dispatched` is ready, waiting for the buyer and their code.
 */
const PICKUP_STATUS: Partial<Record<SellerOrderStatus, { label: string; tone: Tone }>> = {
  confirmed: { label: 'Accepted: pack for pickup', tone: 'you' },
  dispatched: { label: 'Ready: waiting for the buyer', tone: 'safe' },
};

/** The order's state in the seller's words, a store pickup's in its own. */
export function orderStatus(order: Pick<SellerOrder, 'status' | 'deliveryMode'>) {
  return (
    (order.deliveryMode === 'pickup' ? PICKUP_STATUS[order.status] : undefined) ??
    ORDER_STATUS[order.status]
  );
}

/** Who moves the goods (marketplace-orders.md Q12; trade-extras.md E4). */
export const DELIVERY_TEXT: Record<SellerOrder['deliveryMode'], string> = {
  platform: 'our carrier collects',
  seller: 'you deliver',
  pickup: 'the buyer collects from your store, no freight',
};

/** Logistics' shipment states as the seller reads them (logistics.md §3). */
export const SHIPMENT_TEXT: Record<string, string> = {
  quoted: 'Pickup being arranged',
  booked: 'Pickup booked',
  picked_up: 'Collected by the carrier',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  failed: 'Delivery attempt failed',
  cancelled: 'Shipment cancelled',
  returned: 'Returned to you undelivered',
};

export const RETURN_TEXT: Record<string, string> = {
  requested: 'The buyer asked to return it; the pickup is booked',
  picked_up: 'Collected from the buyer',
  received: 'Back with you',
  refunding: 'The buyer is being refunded',
  refunded: 'Refunded to the buyer',
  replacing: 'A replacement is on its way',
  replaced: 'Replaced',
  settled: 'Settled',
  withdrawn: 'Withdrawn by the buyer',
};

/**
 * A shortfall credit (returns.md R2) has no goods to collect, so its first two states read
 * without a pickup; the later ones read as a return's do.
 */
const SHORTFALL_TEXT: Record<string, string> = {
  requested: 'The buyer asked for a credit for goods that never arrived; waiting to be agreed',
  received: 'Agreed; the buyer’s refund is next',
};

type ReturnFacts = Pick<NonNullable<SellerOrder['return']>, 'kind' | 'status'>;

/** What the buyer asked for, as a title: a return, or a credit with nothing to send back. */
export const returnTitle = (r: Pick<ReturnFacts, 'kind'>) =>
  r.kind === 'shortfall' ? 'Shortfall credit' : 'Return';

/** A return's or a shortfall credit's state in the seller's words. */
export const returnText = (r: ReturnFacts) =>
  (r.kind === 'shortfall' ? SHORTFALL_TEXT[r.status] : undefined) ??
  RETURN_TEXT[r.status] ??
  r.status;

export const RETURN_REASON_TEXT: Record<string, string> = {
  not_delivered: 'Never arrived',
  damaged: 'Arrived damaged',
  defective: 'Defective',
  wrong_item: 'Wrong item sent',
  not_as_described: 'Not as described',
  not_needed: 'No longer needed',
};

const HOUR_MS = 3_600_000;
/** Under this, the time to accept shows as closing (M4: 24 hours from payment). */
export const CLOSING_MS = 2 * HOUR_MS;

/** The time left to accept, in words, and whether it is closing or closed. */
export function acceptWindow(
  acceptBy: string | null,
  now: Date,
): { state: 'open' | 'closing' | 'closed'; text: string } | null {
  if (!acceptBy) return null;
  const left = Date.parse(acceptBy) - now.getTime();
  if (left <= 0) return { state: 'closed', text: 'The time to accept has passed' };
  const hours = Math.floor(left / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / 60_000);
  const text =
    hours > 0 ? `${hours} h ${minutes} min left to accept` : `${minutes} min left to accept`;
  return { state: left < CLOSING_MS ? 'closing' : 'open', text };
}

export const ORDER_GROUPS = [
  { key: 'accept', label: 'To accept', statuses: ['paid'] },
  { key: 'ship', label: 'To ship', statuses: ['confirmed'] },
  { key: 'way', label: 'On the way', statuses: ['dispatched'] },
  { key: 'delivered', label: 'Delivered', statuses: ['delivered', 'claimed', 'returning'] },
  { key: 'closed', label: 'Closed', statuses: ['released', 'refunding', 'refunded', 'cancelled'] },
] as const;

/**
 * How many orders of each kind core-api lists (commerce/seller-orders.ts and commerce/orders.ts,
 * listForSeller): open ones first, then the newest, with no further page. A list that comes back
 * this long may be missing older closed orders, and the page says so.
 */
export const ORDERS_CAP = 200;

/** What the page says under a list that came back full; nothing for a shorter one. */
export const cappedNote = (count: number, what: string): string | null =>
  count >= ORDERS_CAP
    ? `Showing ${ORDERS_CAP} ${what}: those still open first, then the newest. Older closed ones are not listed.`
    : null;

/** The queue in its groups, each in core-api's order (those to accept first, by `acceptBy`). */
export function groupOrders<T extends { status: SellerOrderStatus }>(orders: readonly T[]) {
  return ORDER_GROUPS.map((group) => ({
    key: group.key,
    label: group.label,
    orders: orders.filter((o) => (group.statuses as readonly string[]).includes(o.status)),
  })).filter((group) => group.orders.length > 0);
}

/** What the order offers the seller now; owners act, members read (seller-hub.md Q4). */
export function allowedSteps(order: SellerOrder, now: Date, isOwner: boolean) {
  const own = order.deliveryMode === 'seller';
  const pickup = order.deliveryMode === 'pickup';
  // A pickup's return comes back to the seller's own counter, as its own delivery's does.
  const ownReturn = own || pickup;
  const open = order.acceptBy === null || now.getTime() < Date.parse(order.acceptBy);
  const steps = {
    accept: order.status === 'paid' && open,
    decline: order.status === 'paid',
    // trade-extras.md §7: a ready pickup the buyer never came for may be cancelled and refunded.
    cancel: order.status === 'confirmed' || (pickup && order.status === 'dispatched'),
    invoice: own && order.status === 'confirmed' && order.invoiceNumber === null,
    dispatch: own && order.status === 'confirmed' && order.invoiceNumber !== null,
    deliver: own && order.status === 'dispatched',
    // E4: ready once packed; again if the buyer's first code was never sent.
    readyForPickup:
      pickup &&
      (order.status === 'confirmed' ||
        (order.status === 'dispatched' && order.counterPickup?.state === 'not_issued')),
    // A shortfall credit has no goods to come back, and core-api refuses the step for one.
    returnReceived:
      ownReturn &&
      order.return?.kind !== 'shortfall' &&
      (order.return?.status === 'requested' || order.return?.status === 'picked_up'),
    returnReplaced: ownReturn && order.return?.status === 'replacing',
  };
  if (isOwner) return steps;
  return Object.fromEntries(Object.keys(steps).map((k) => [k, false])) as typeof steps;
}

/** Today in IST and the last day a promised delivery may be (60 days on), as `YYYY-MM-DD`. */
export function promiseBounds(now: Date): { min: string; max: string } {
  const ist = (at: number) => new Date(at + 330 * 60_000).toISOString().slice(0, 10);
  return { min: ist(now.getTime()), max: ist(now.getTime() + 60 * 24 * HOUR_MS) };
}

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/** A reason to decline or cancel: 3 to 500 characters. */
export function reasonFrom(value: unknown): Read<string> {
  const reason = String(value ?? '').trim();
  return reason.length >= 3 && reason.length <= 500
    ? { ok: true, value: reason }
    : { ok: false, error: 'reason' };
}

/** A promised delivery date within the bounds. */
export function promisedDateFrom(value: unknown, now: Date): Read<string> {
  const date = String(value ?? '');
  const { min, max } = promiseBounds(now);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= min && date <= max
    ? { ok: true, value: date }
    : { ok: false, error: 'promised_date' };
}

/**
 * Dispatch's papers: a 12-digit e-way bill number or a vehicle number. Above ₹50,000 (D9) the goods
 * need an e-way bill: the seller's own number, or none and the vehicle, so we generate it
 * (gst-services.md G2); the API refuses the same way (VEHICLE_REQUIRED).
 */
export function dispatchFrom(
  form: { ewayBillNumber: unknown; vehicleNumber: unknown },
  ewayBillRequired: boolean,
): Read<{ ewayBillNumber?: string; vehicleNumber?: string }> {
  const eway = String(form.ewayBillNumber ?? '').replace(/\s/g, '');
  const vehicle = String(form.vehicleNumber ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
  if (eway !== '' && !/^\d{12}$/.test(eway)) return { ok: false, error: 'eway_bill' };
  if (vehicle !== '' && !/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(vehicle)) {
    return { ok: false, error: 'vehicle' };
  }
  if (eway === '' && vehicle === '' && ewayBillRequired) {
    return { ok: false, error: 'VEHICLE_REQUIRED' };
  }
  return {
    ok: true,
    value: {
      ...(eway ? { ewayBillNumber: eway } : {}),
      ...(vehicle ? { vehicleNumber: vehicle } : {}),
    },
  };
}

export interface EwayBillFacts {
  ewayBillNumber: string | null;
  ewayBillRequired: boolean;
  ewayBillGenerated: boolean;
  ewayBillValidUntil: string | null;
}

/**
 * The order's e-way bill in the seller's words (gst-services.md §4): the number, whether we
 * generated it, and until when it is valid; before dispatch, whether one is needed. Null when the
 * order needs none and has none.
 */
export function ewayBillText(
  order: EwayBillFacts,
  deliveryMode: SellerOrder['deliveryMode'] = 'seller',
): string | null {
  if (!order.ewayBillNumber) {
    if (!order.ewayBillRequired) return null;
    return {
      seller:
        'Needed: the goods are worth more than ₹50,000. Give its number at dispatch, or your vehicle number and we generate it.',
      pickup:
        'Needed: the goods are worth more than ₹50,000. Give its number when you mark it ready, or the buyer’s vehicle number and we generate it.',
      platform: 'Needed: the goods are worth more than ₹50,000; the carrier makes it.',
    }[deliveryMode];
  }
  if (!order.ewayBillGenerated) return order.ewayBillNumber;
  const until = order.ewayBillValidUntil ? `, valid until ${moment(order.ewayBillValidUntil)}` : '';
  return `${order.ewayBillNumber}, generated by us${until}`;
}

/** As the API takes proof photos (rules MAX_PROOF_PHOTOS). */
export const MAX_PROOF_PHOTOS = 10;

/** Delivery's proof: 1 to 10 uploaded photos and who received the goods. */
export function deliveryFrom(
  photoIds: readonly unknown[],
  receivedBy: unknown,
): Read<{ proofPhotoIds: string[]; receivedBy: string }> {
  const ids = [
    ...new Set(photoIds.filter((v): v is string => typeof v === 'string' && MEDIA_ID.test(v))),
  ];
  if (ids.length === 0 || ids.length > MAX_PROOF_PHOTOS)
    return { ok: false, error: 'proof_photos' };
  const who = String(receivedBy ?? '').trim();
  if (who.length < 2 || who.length > 100) return { ok: false, error: 'received_by' };
  return { ok: true, value: { proofPhotoIds: ids, receivedBy: who } };
}

/**
 * Who the goods go to, for the packing slip: the city and PIN code when the platform's carrier
 * delivers (the label is the carrier's), the site and its contact when the seller does (Q12), and
 * no address when the buyer collects them at the counter (trade-extras.md E4).
 */
export function shipTo(order: Pick<SellerOrder, 'deliveryMode' | 'city' | 'pincode' | 'site'>) {
  if (order.deliveryMode === 'pickup') {
    return {
      lines: ['Collected at your counter by the buyer, against their pickup code'],
      contact: null,
    };
  }
  if (order.deliveryMode === 'seller' && order.site) {
    const s = order.site;
    return {
      lines: [s.line1, s.line2, `${s.city} ${s.pincode}`].filter((l): l is string => Boolean(l)),
      contact: `${s.contactName}, ${s.contactPhone}${s.floor ? `, ${s.floor}` : ''}`,
    };
  }
  return { lines: [`${order.city} ${order.pincode}`], contact: null };
}

/** A project order's steps (materials-orders.md §3): the seller always delivers it itself. */
export function projectSteps(
  order: Pick<ProjectOrder, 'status' | 'invoiceNumber'>,
  isOwner: boolean,
) {
  const steps = {
    accept: order.status === 'paid',
    decline: order.status === 'paid',
    cancel: false,
    invoice: order.status === 'confirmed' && order.invoiceNumber === null,
    dispatch: order.status === 'confirmed' && order.invoiceNumber !== null,
    deliver: order.status === 'dispatched',
    readyForPickup: false,
    returnReceived: false,
    returnReplaced: false,
  };
  if (isOwner) return steps;
  return Object.fromEntries(Object.keys(steps).map((k) => [k, false])) as typeof steps;
}
