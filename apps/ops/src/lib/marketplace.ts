// Marketplace orders as Ops work them (marketplace-operations.md §4.1, §9; marketplace-orders.md
// §3, §4): the exceptions board's kinds in words and its rows, the orders list, the steps Ops may
// take on an order and on its return, the order's and its shipment's timelines, and the accept
// form's reading. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import {
  age,
  calendarDay,
  claimReview,
  CLAIM_STATUS,
  moment,
  ORDER_STATUS,
  promiseWindow,
  type ClaimReview,
  type Step,
} from './orders';
import { statusWords } from './search';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type SellerOrder = Json<'/admin/seller-orders/{id}'>;
export type SellerOrderSummary = Json<'/admin/seller-orders'>['orders'][number];
export type OrderException = Json<'/admin/seller-orders/exceptions'>['exceptions'][number];
export type ExceptionKind = OrderException['kinds'][number];
export type MarketplaceStatus = SellerOrder['status'];
export type OrderNote = Json<'/admin/seller-orders/{id}/notes'>['notes'][number];
export type Shipment = Json<'/admin/logistics/shipments/{id}'>;
export type OrderReturn = NonNullable<SellerOrder['return']>;
export type VehicleClass = NonNullable<Shipment['vehicleClass']>;
type PickupCode = Shipment['pickupCode'];

/** The vehicle the carrier sends (pickup-otp.md P7). */
export const VEHICLE: Record<VehicleClass, string> = {
  two_wheeler: 'Two-wheeler',
  three_wheeler: 'Three-wheeler',
  mini_truck: 'Mini truck',
  pickup_truck: 'Pickup truck',
  truck: 'Truck',
};

/**
 * The driver's pickup code at the seller's door (pickup-otp.md), as Ops read it: its state in
 * words, and whether a code a seller reads out can be entered, or a new one sent. Null when the
 * pickup needs none.
 */
export function pickupCodeView(
  code: PickupCode,
  now: Date,
): { text: string; tone: Tone; canEnter: boolean; canRenew: boolean } | null {
  if (!code.required) return null;
  if (code.state === 'confirmed') {
    return {
      text: `Handed over against the code${code.confirmedAt ? `, ${moment(code.confirmedAt)}` : ''}`,
      tone: 'success',
      canEnter: false,
      canRenew: false,
    };
  }
  const renew = code.issuesLeft > 0;
  const lapsed =
    code.state === 'expired' ||
    (code.expiresAt !== null && Date.parse(code.expiresAt) <= now.getTime());
  if (code.state === 'locked') {
    return {
      text: 'Locked after five wrong codes',
      tone: 'danger',
      canEnter: false,
      canRenew: renew,
    };
  }
  if (lapsed) return { text: 'Expired', tone: 'warning', canEnter: false, canRenew: renew };
  return {
    text: `Waiting for the driver’s code, until ${code.expiresAt ? moment(code.expiresAt) : '—'} (${code.attemptsLeft} tries, ${code.issuesLeft} new codes left)`,
    tone: 'info',
    canEnter: true,
    canRenew: renew,
  };
}

/** R1-11's states in words, and the marketplace's own `returning`. */
export const MARKETPLACE_STATUS: Record<MarketplaceStatus, { label: string; tone: Tone }> = {
  ...ORDER_STATUS,
  returning: { label: 'Return under way', tone: 'warning' },
};

export const MARKETPLACE_STATUSES = Object.keys(MARKETPLACE_STATUS) as MarketplaceStatus[];

export const isMarketplaceStatus = (value: string): value is MarketplaceStatus =>
  Object.hasOwn(MARKETPLACE_STATUS, value);

export const DELIVERY_MODE: Record<SellerOrder['deliveryMode'], string> = {
  platform: 'By the platform’s carrier',
  seller: 'By the seller (city-wide offer)',
  pickup: 'Collected by the buyer at the seller’s location (no shipment)',
};

/**
 * A pickup order's code at the seller's counter (trade-extras.md E4) in words; null otherwise. A
 * ready order (`dispatched`) without a code had its first one not sent.
 */
export function counterPickupText(
  pickup: SellerOrder['counterPickup'],
  status: SellerOrder['status'],
): string | null {
  if (!pickup) return null;
  switch (pickup.state) {
    case 'not_issued':
      return status === 'dispatched'
        ? 'Ready, but no code sent yet: the seller marks it ready again to send it'
        : 'Not ready yet: no code issued';
    case 'active':
      return `Code with the buyer: ${pickup.attemptsLeft} tries, ${pickup.issuesLeft} new codes left`;
    case 'locked':
      return `Locked after wrong codes: the buyer asks a new one (${pickup.issuesLeft} left)`;
    case 'picked_up':
      return `Collected${pickup.pickedUpAt ? ` ${moment(pickup.pickedUpAt)}` : ''}`;
  }
}

/** §4.1's kinds, in the board's order, each with what Ops do about it (§1, §9 Q3, Q4). */
export const EXCEPTION_KINDS: readonly ExceptionKind[] = [
  'acceptance_due',
  'late',
  'delivery_failed',
  'proof_pending',
  'pickup_unconfirmed',
  'returned_to_seller',
  'damage',
  'return_stuck',
];

export const EXCEPTION_KIND: Record<ExceptionKind, { label: string; tone: Tone; hint: string }> = {
  acceptance_due: {
    label: 'Acceptance due',
    tone: 'warning',
    hint: 'Paid and not accepted, with 4 hours or less to accept. Remind the seller, or accept or decline for it; when the time passes the order is cancelled and refunded.',
  },
  late: {
    label: 'Late',
    tone: 'warning',
    hint: 'Accepted or on its way, past the promised date (India). Ask the seller or the carrier for a new date and tell the customer.',
  },
  delivery_failed: {
    label: 'Delivery failed',
    tone: 'danger',
    hint: 'The carrier could not deliver. Call the customer and note it; the carrier tries again or brings it back, and then it is cancelled and refunded.',
  },
  proof_pending: {
    label: 'Proof pending',
    tone: 'info',
    hint: 'The carrier says delivered but its proof has not arrived; the order stays dispatched until it does. Check the shipment’s tracking.',
  },
  pickup_unconfirmed: {
    label: 'Pickup code missing',
    tone: 'warning',
    hint: 'The carrier says it collected, but the seller has not entered the driver’s pickup code, so the order is not dispatched. Ask the seller for the code the driver showed, enter it on the order, or send the driver a new one.',
  },
  returned_to_seller: {
    label: 'Returned to seller',
    tone: 'neutral',
    hint: 'The carrier brought it back undelivered in the last 14 days: cancelled and refunded. Check the seller has the goods back.',
  },
  damage: {
    label: 'Damage',
    tone: 'danger',
    hint: 'A claim is open, or a return for damaged or defective goods is not settled. Decide the claim, or follow the return.',
  },
  return_stuck: {
    label: 'Return stuck',
    tone: 'warning',
    hint: 'The return’s pickup failed, or it was picked up over 7 days ago and not received. Chase the carrier; once the seller has the goods, record them received.',
  },
};

export interface ExceptionRow {
  id: string;
  orderId: string;
  seller: string;
  statusLabel: string;
  tone: Tone;
  /** The order's other kinds: an order may be in several (§4.1). */
  alsoIn: string[];
  since: string;
  age: string;
  due: string;
  amount: string;
  note: string | null;
  shipmentId: string | null;
}

/** When the order is due: the accept-by while acceptance is the matter, else the promise. */
export function dueText(
  e: Pick<OrderException, 'acceptBy' | 'promisedDate'>,
  kind: ExceptionKind,
): string {
  if (kind === 'acceptance_due' && e.acceptBy) return `Accept by ${moment(e.acceptBy)}`;
  if (e.promisedDate) return `Promised ${calendarDay(e.promisedDate)}`;
  return e.acceptBy ? `Accept by ${moment(e.acceptBy)}` : '—';
}

export function exceptionRow(e: OrderException, kind: ExceptionKind, now: Date): ExceptionRow {
  const status = MARKETPLACE_STATUS[e.status];
  return {
    id: `${kind}:${e.orderId}`,
    orderId: e.orderId,
    seller: e.sellerName,
    statusLabel: status.label,
    tone: status.tone,
    alsoIn: e.kinds.filter((k) => k !== kind).map((k) => EXCEPTION_KIND[k].label),
    since: moment(e.since),
    age: age(e.since, now),
    due: dueText(e, kind),
    amount: rupees(e.amountPaise),
    note: e.note,
    shipmentId: e.shipmentId,
  };
}

export interface ExceptionSection {
  kind: ExceptionKind;
  label: string;
  tone: Tone;
  hint: string;
  rows: ExceptionRow[];
}

/** One section per kind in §4.1's order, each keeping core-api's order (oldest first). */
export function exceptionSections(
  exceptions: readonly OrderException[],
  now: Date,
): ExceptionSection[] {
  return EXCEPTION_KINDS.map((kind) => ({
    kind,
    ...EXCEPTION_KIND[kind],
    rows: exceptions.filter((e) => e.kinds.includes(kind)).map((e) => exceptionRow(e, kind, now)),
  }));
}

export interface OrderRow {
  id: string;
  /** An order of samples only (samples.md §4): badged in the list. */
  sample: boolean;
  seller: string;
  place: string;
  statusLabel: string;
  tone: Tone;
  lines: string;
  amount: string;
  placed: string;
  promised: string;
}

export function sellerOrderRow(o: SellerOrderSummary): OrderRow {
  const status = MARKETPLACE_STATUS[o.status];
  const noun = o.sample ? ['sample', 'samples'] : ['line', 'lines'];
  return {
    id: o.id,
    sample: o.sample,
    seller: o.seller.name,
    place: `${o.city} ${o.pincode}`,
    statusLabel: status.label,
    tone: status.tone,
    lines: `${o.lines.length} ${o.lines.length === 1 ? noun[0] : noun[1]}`,
    amount: rupees(o.money.totalPaise),
    placed: moment(o.createdAt),
    promised: o.promisedDate ? calendarDay(o.promisedDate) : '—',
  };
}

/** A sample's fee (samples.md S5, S6), as Ops read it. */
export const SAMPLE_REFUND_STATUS: Record<
  SellerOrder['sampleRefunds'][number]['status'],
  { label: string; tone: Tone }
> = {
  waiting: { label: 'Waiting for the product’s order', tone: 'neutral' },
  due: { label: 'Due: asking Payments', tone: 'warning' },
  requested: { label: 'Refunding to source', tone: 'info' },
  refunded: { label: 'Refunded to source', tone: 'success' },
  expired: { label: 'Window closed', tone: 'neutral' },
  not_qualifying: { label: 'Does not qualify', tone: 'neutral' },
  not_refundable: { label: 'Nothing left to refund', tone: 'neutral' },
};

/** Why a sample's fee is not refunded (samples.md S7–S9), as Ops read it. */
export const SAMPLE_REFUND_CLOSED: Record<
  NonNullable<SellerOrder['sampleRefunds'][number]['closedReason']>,
  string
> = {
  over_cap: 'The product order’s goods were worth less than the fees it would bring back',
  seller_member: 'The customer belongs to the selling organisation',
  nothing_left: 'A claim or cancellation already gave back what the customer paid',
};

export type MarketplaceAction = 'accept' | 'decline' | 'cancel';

/**
 * The seller's steps Ops may take for it now (marketplace-orders.md §3, §4): accept or decline a
 * paid order; cancel before dispatch. Once the carrier has it, Ops wait for the delivery or the
 * return (§9 Q3); a seller's own delivery may still be cancelled until delivered (Q7).
 */
export function marketplaceActions(
  order: Pick<SellerOrder, 'status' | 'deliveryMode'>,
): MarketplaceAction[] {
  switch (order.status) {
    case 'paid':
      return ['accept', 'decline', 'cancel'];
    case 'confirmed':
      return ['cancel'];
    case 'dispatched':
      // trade-extras.md §7: a pickup the buyer never came for may be cancelled too.
      return order.deliveryMode === 'platform' ? [] : ['cancel'];
    default:
      return [];
  }
}

/** What Ops may do with an open claim on the order (R1-11 Q6, SVC-8); null when there is none. */
export function sellerClaimReview(
  order: Pick<SellerOrder, 'status' | 'claim' | 'claimRejectRequest'>,
  staffUserId: string,
  mayDecide: boolean,
): ClaimReview | null {
  if (order.status === 'returning') return null;
  const facts = {
    status: order.status,
    claim: order.claim,
    claimRejectRequest: order.claimRejectRequest,
  };
  return claimReview(facts, staffUserId, mayDecide);
}

export const RETURN_STATUS: Record<OrderReturn['status'], { label: string; tone: Tone }> = {
  requested: { label: 'Asked for: pickup booked', tone: 'warning' },
  picked_up: { label: 'Picked up: on its way back', tone: 'info' },
  received: { label: 'Back with the seller', tone: 'info' },
  refunding: { label: 'Being refunded', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'success' },
  replacing: { label: 'Replacement on its way', tone: 'info' },
  replaced: { label: 'Replaced', tone: 'success' },
  settled: { label: 'Settled', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

export const RETURN_REASON: Record<OrderReturn['reason'], string> = {
  damaged: 'Damaged',
  defective: 'Defective',
  wrong_item: 'Wrong item',
  not_as_described: 'Not as described',
  not_needed: 'Not needed',
  not_delivered: 'Never arrived',
};

export type ReturnAction = 'withdraw' | 'received';

/**
 * Ops' steps on a return (marketplace-orders.md §3, §4): withdraw it before pickup; record the
 * goods back with the seller when the carrier's proof will not come (R1-48's stuck return).
 */
export function returnActions(ret: Pick<OrderReturn, 'status'> | null): ReturnAction[] {
  if (ret?.status === 'requested') return ['withdraw', 'received'];
  if (ret?.status === 'picked_up') return ['received'];
  return [];
}

export const SHIPMENT_STATUS: Record<Shipment['status'], { label: string; tone: Tone }> = {
  quoted: { label: 'Quoted', tone: 'neutral' },
  booked: { label: 'Booked: waiting for pickup', tone: 'info' },
  picked_up: { label: 'Picked up', tone: 'info' },
  in_transit: { label: 'In transit', tone: 'info' },
  out_for_delivery: { label: 'Out for delivery', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'success' },
  failed: { label: 'Delivery failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  returned: { label: 'Returned to the seller', tone: 'warning' },
};

/** A shipment's state in words; the order's copy of it is a plain string. */
export const shipmentStatus = (status: string): { label: string; tone: Tone } =>
  Object.hasOwn(SHIPMENT_STATUS, status)
    ? SHIPMENT_STATUS[status as Shipment['status']]
    : { label: statusWords(status), tone: 'neutral' };

const TRACKING: Record<Shipment['timeline'][number]['status'], string> = {
  picked_up: 'Picked up',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  failed: 'Delivery attempt failed',
  returned: 'Returned to the seller',
  info: 'Carrier update',
};

/** The carrier's tracking, oldest first, each with where and the carrier's note. */
export function trackingSteps(timeline: Shipment['timeline']): Step[] {
  return [...timeline]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((event) => {
      const detail = [event.location, event.note].filter(Boolean).join(' · ');
      const step = { label: TRACKING[event.status], at: event.at, done: true };
      return detail ? { ...step, detail } : step;
    });
}

const step = (label: string, at: string | null, done: boolean, detail?: string): Step =>
  detail ? { label, at, done, detail } : { label, at, done };

/** The return's own story, from the customer's request to its settlement. */
function returnSteps(ret: OrderReturn): Step[] {
  const reason = `${RETURN_REASON[ret.reason]}, for a ${ret.outcome === 'refund' ? 'refund' : 'replacement'}`;
  const moments: [label: string, at: string | null][] = [
    ['Goods received back', ret.receivedAt],
    ['Refund asked of Payments', ret.refundRequestedAt],
    ['Refunded', ret.refundedAt],
    ['Replaced', ret.replacedAt],
    ['Return settled', ret.settledAt],
    ['Return withdrawn', ret.withdrawnAt],
  ];
  return [
    step('Return asked for', ret.createdAt, true, reason),
    ...moments.filter(([, at]) => at !== null).map(([label, at]) => step(label, at, true)),
  ];
}

const CANCELLED_BY: Record<string, string> = {
  customer: 'By the customer',
  seller: 'By the seller',
  staff: 'By Ops',
  system: 'By the system',
};

/** The order's story so far and what comes next, oldest first. */
export function orderSteps(order: SellerOrder): Step[] {
  const paid = order.status !== 'pending_payment';
  const steps: Step[] = [step(paid ? 'Paid' : 'Waiting for payment', order.createdAt, paid)];
  if (order.acceptedAt) {
    const promise = order.promisedDate ? `Promised for ${calendarDay(order.promisedDate)}` : '';
    steps.push(step('Accepted', order.acceptedAt, true, promise || undefined));
  } else if (order.status === 'paid' && order.acceptBy) {
    steps.push(step('Accept by', order.acceptBy, false, 'Cancelled and refunded if not accepted'));
  }
  if (order.dispatchedAt) steps.push(step('Dispatched', order.dispatchedAt, true));
  if (order.deliveredAt) steps.push(step('Delivered', order.deliveredAt, true));
  if (order.acknowledgedAt) {
    steps.push(step('Customer confirmed receipt', order.acknowledgedAt, true));
  }
  if (order.claim) {
    steps.push(step('Claim raised', order.claim.createdAt, true));
    if (order.claim.decidedAt) {
      const outcome = CLAIM_STATUS[order.claim.status];
      steps.push(step('Claim decided', order.claim.decidedAt, true, outcome));
    }
  }
  if (order.return) steps.push(...returnSteps(order.return));
  if (order.releasedAt) steps.push(step('Released to the seller', order.releasedAt, true));
  else if (order.releaseAt && order.deliveredAt) {
    steps.push(step('Release to the seller', order.releaseAt, false, 'Unless a claim or return'));
  }
  if (order.cancelledBy || order.cancelReason) {
    const by = CANCELLED_BY[order.cancelledBy ?? ''] ?? 'Cancelled';
    const detail = order.cancelReason ? `${by}: ${order.cancelReason}` : by;
    steps.push(step('Cancelled', null, true, detail));
  }
  return steps;
}

export type Acceptance =
  { ok: true; body: { promisedDate?: string } } | { ok: false; error: 'date' };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Accepting for the seller (marketplace-orders.md §4): the carrier's booking sets a platform
 * order's promise; a seller's own delivery promises a date from today to 60 days on.
 */
export function readAcceptance(
  mode: SellerOrder['deliveryMode'],
  promisedDate: string,
  now: Date,
): Acceptance {
  if (mode === 'platform') return { ok: true, body: {} };
  const day = promisedDate.trim();
  // E4: a pickup is ready by its lead days' date unless the seller promises another.
  if (mode === 'pickup' && day === '') return { ok: true, body: {} };
  const { min, max } = promiseWindow(now);
  if (!DAY.test(day) || day < min || day > max) return { ok: false, error: 'date' };
  return { ok: true, body: { promisedDate: day } };
}
