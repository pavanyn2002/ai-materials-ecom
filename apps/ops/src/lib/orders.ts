// Materials orders as Ops work them (materials-orders.md §3, §10): states in words, the seller's
// steps Ops may take for each state (Q3, Q7), the dispatch rules (C4), a claim's accepted lines
// (Q6) and the order's timeline. Pure: unit-tested.
import type { Tone } from '@brand/ui';

export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'confirmed',
  'dispatched',
  'delivered',
  'claimed',
  'released',
  'refunding',
  'refunded',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type ClaimStatus = 'open' | 'rejected' | 'accepted' | 'refunded' | 'settled';

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  pending_payment: { label: 'Waiting for the customer’s payment', tone: 'neutral' },
  paid: { label: 'Paid: waiting for the seller', tone: 'warning' },
  confirmed: { label: 'Confirmed by the seller', tone: 'info' },
  dispatched: { label: 'Dispatched', tone: 'info' },
  delivered: { label: 'Delivered: return window open', tone: 'success' },
  claimed: { label: 'Damage claimed', tone: 'danger' },
  released: { label: 'Released to the seller', tone: 'neutral' },
  refunding: { label: 'Being refunded', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const CLAIM_STATUS: Record<ClaimStatus, string> = {
  open: 'Open: Ops to decide',
  rejected: 'Rejected',
  accepted: 'Accepted: Finance to refund',
  refunded: 'Refunded',
  settled: 'Settled',
};

export interface ClaimFacts {
  status: ClaimStatus;
  createdAt: string;
  decidedAt: string | null;
  lines: { lineNo: number; quantity: number }[];
}

/** A rejection one Ops member asked for (R1-52 SVC-8): another approves or declines it. */
export interface RejectRequest {
  requestedBy: string;
  requestedAt: string;
  note: string;
}

/** What the rules below read from an order (a subset of core-api's OpsOrderDto). */
export interface OrderFacts {
  status: OrderStatus;
  invoiceNumber: string | null;
  claim: ClaimFacts | null;
  claimRejectRequest: RejectRequest | null;
  createdAt: string;
  confirmedAt: string | null;
  promisedDate: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  /** When the customer confirmed the goods arrived (SVC-5). */
  acknowledgedAt: string | null;
  claimBy: string | null;
  releaseAt: string | null;
  releasedAt: string | null;
  cancelReason: string | null;
  cancelledBy: string | null;
}

/** An open claim with a rejection waiting for a second Ops member. */
const rejectWaiting = (order: Pick<OrderFacts, 'claim' | 'claimRejectRequest'>) =>
  order.claim?.status === 'open' && order.claimRejectRequest !== null;

/** The claim's state in words, naming a rejection that waits for a second person. */
export const claimLabel = (order: Pick<OrderFacts, 'claim' | 'claimRejectRequest'>) =>
  rejectWaiting(order)
    ? 'Rejection asked for: a second Ops member to approve'
    : order.claim
      ? CLAIM_STATUS[order.claim.status]
      : null;

/**
 * SVC-8: what the signed-in Ops member may do with an open claim. `decide`: accept lines, or ask
 * to reject; `approve`: approve or decline the rejection another asked for; `own`: they asked, so
 * they wait for another (and may withdraw it); `view`: their role cannot decide claims. Null when
 * the claim is not open.
 */
export type ClaimReview = 'decide' | 'approve' | 'own' | 'view';

export function claimReview(
  order: Pick<OrderFacts, 'status' | 'claim' | 'claimRejectRequest'>,
  staffUserId: string,
  mayDecide: boolean,
): ClaimReview | null {
  if (order.status !== 'claimed' || order.claim?.status !== 'open') return null;
  const request = order.claimRejectRequest;
  if (request?.requestedBy === staffUserId) return 'own';
  if (!mayDecide) return 'view';
  return request ? 'approve' : 'decide';
}

export type OrderAction =
  'confirm' | 'decline' | 'invoice' | 'dispatch' | 'deliver' | 'cancel' | 'resolve';

/**
 * The steps Ops may take now, in the order they are offered (§3): the seller confirms or
 * declines a paid order, invoices and dispatches a confirmed one, delivers a dispatched one; Ops
 * cancel until delivery (Q7) and decide an open claim (Q6).
 */
export function orderActions(order: Pick<OrderFacts, 'status' | 'invoiceNumber' | 'claim'>) {
  const actions: OrderAction[] = [];
  switch (order.status) {
    case 'paid':
      actions.push('confirm', 'decline', 'cancel');
      break;
    case 'confirmed':
      if (!order.invoiceNumber) actions.push('invoice');
      actions.push('dispatch', 'cancel');
      break;
    case 'dispatched':
      actions.push('deliver', 'cancel');
      break;
    case 'claimed':
      if (order.claim?.status === 'open') actions.push('resolve');
      break;
    default:
      break;
  }
  return actions;
}

/** The queue's views: open work first (core-api sorts paid, then claimed, oldest first). */
export const QUEUE_VIEWS: { key: string; label: string; statuses: readonly OrderStatus[] }[] = [
  {
    key: 'open',
    label: 'Open work',
    statuses: ['paid', 'claimed', 'confirmed', 'dispatched', 'delivered', 'refunding'],
  },
  { key: 'waiting', label: 'Waiting for the seller', statuses: ['paid'] },
  { key: 'claims', label: 'Claims to decide', statuses: ['claimed'] },
  { key: 'moving', label: 'Confirmed or on the way', statuses: ['confirmed', 'dispatched'] },
  { key: 'window', label: 'Delivered, window open', statuses: ['delivered'] },
  {
    key: 'closed',
    label: 'Closed',
    statuses: ['released', 'refunding', 'refunded', 'cancelled', 'pending_payment'],
  },
  { key: 'all', label: 'All', statuses: ORDER_STATUSES },
];

const EWAY_BILL = /^\d{12}$/;
const VEHICLE = /^[A-Z0-9 -]{4,15}$/;

export type DispatchCheck =
  | { ok: true; body: { ewayBillNumber?: string; vehicleNumber?: string } }
  | { ok: false; error: 'VEHICLE_REQUIRED' | 'eway' | 'vehicle' };

/**
 * C4 and gst-services.md G2, as the API checks them: above the e-way bill threshold (a setting,
 * R2-73) the e-way bill number (12 digits), or the vehicle number so the platform generates the
 * bill; a vehicle number when given. The API says whether an order is above it.
 */
export function checkDispatch(
  input: { ewayBillNumber: string; vehicleNumber: string },
  ewayBillRequired: boolean,
): DispatchCheck {
  const eway = input.ewayBillNumber.replace(/\s+/g, '');
  const vehicle = input.vehicleNumber.trim().toUpperCase();
  if (eway && !EWAY_BILL.test(eway)) return { ok: false, error: 'eway' };
  if (vehicle && !VEHICLE.test(vehicle)) return { ok: false, error: 'vehicle' };
  if (!eway && !vehicle && ewayBillRequired) return { ok: false, error: 'VEHICLE_REQUIRED' };
  return {
    ok: true,
    body: {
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
  /** A marketplace order the platform's carrier delivers: the carrier makes its bill (L3). */
  deliveryMode?: 'seller' | 'platform' | 'pickup';
}

/**
 * An order's e-way bill in words (gst-services.md §4): its number, whether the platform generated
 * it from the seller's vehicle, and how long it is valid; or whether one is needed at dispatch.
 */
export function ewayBillText(order: EwayBillFacts): string {
  const carrier = order.deliveryMode === 'platform';
  if (!order.ewayBillNumber) {
    if (!order.ewayBillRequired) return 'Not needed';
    return carrier
      ? 'Needed (above the e-way bill threshold): the carrier makes it'
      : 'Needed at dispatch (above the e-way bill threshold): the seller’s own, or generated from the vehicle';
  }
  const how = order.ewayBillGenerated
    ? 'generated by us'
    : carrier
      ? 'the carrier’s'
      : 'the seller’s own';
  const until = order.ewayBillValidUntil ? `, valid until ${moment(order.ewayBillValidUntil)}` : '';
  return `${order.ewayBillNumber} · ${how}${until}`;
}

export type AcceptedLines =
  { ok: true; lines: { lineNo: number; quantity: number }[] } | { ok: false; error: 'claim_lines' };

/**
 * Q6: the quantities Ops accept for refund, per claimed line: whole numbers from 0 to what was
 * claimed; zeros are left out and at least one line must remain.
 */
export function acceptedClaimLines(
  claimed: readonly { lineNo: number; quantity: number }[],
  values: Record<number, string | undefined>,
): AcceptedLines {
  const lines: { lineNo: number; quantity: number }[] = [];
  for (const line of claimed) {
    const raw = (values[line.lineNo] ?? '').trim() || '0';
    if (!/^\d{1,6}$/.test(raw)) return { ok: false, error: 'claim_lines' };
    const quantity = Number(raw);
    if (quantity > line.quantity) return { ok: false, error: 'claim_lines' };
    if (quantity > 0) lines.push({ lineNo: line.lineNo, quantity });
  }
  return lines.length > 0 ? { ok: true, lines } : { ok: false, error: 'claim_lines' };
}

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
/** core-api accepts a promised date from today to 60 days on (IST). */
const MAX_PROMISE_DAYS = 60;

const istDay = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The dates the seller may promise, for the date field's bounds. */
export const promiseWindow = (now = new Date()) => ({
  min: istDay(now),
  max: istDay(new Date(now.getTime() + MAX_PROMISE_DAYS * DAY_MS)),
});

/** "12 Oct 2026" for a `YYYY-MM-DD` date, without a time zone shift. */
export const calendarDay = (date: string) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`))
    .replace('Sept', 'Sep');

/** "12 Oct 2026, 11:30 am" in IST. */
export const moment = (at: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
    .format(new Date(at))
    .replace('Sept', 'Sep');

const HOUR_MS = 3_600_000;

/** "5h", "3d": how long something has waited in a queue. */
export function age(since: string, now: Date): string {
  const hours = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / HOUR_MS));
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export interface Step {
  label: string;
  at: string | null;
  done: boolean;
  detail?: string;
}

const BY: Record<string, string> = {
  customer: 'By the customer',
  seller: 'By the seller',
  staff: 'By Ops',
  system: 'By the system',
};

const step = (label: string, at: string | null, done: boolean, detail?: string): Step =>
  detail ? { label, at, done, detail } : { label, at, done };

/** The order's story so far and what comes next, oldest first. */
export function timeline(order: OrderFacts): Step[] {
  const paid = order.status !== 'pending_payment';
  const steps: Step[] = [step(paid ? 'Paid' : 'Waiting for payment', order.createdAt, paid)];
  if (order.confirmedAt) {
    steps.push(
      step(
        'Confirmed',
        order.confirmedAt,
        true,
        order.promisedDate ? `Promised for ${calendarDay(order.promisedDate)}` : undefined,
      ),
    );
  }
  if (order.dispatchedAt) steps.push(step('Dispatched', order.dispatchedAt, true));
  if (order.deliveredAt) {
    steps.push(step('Delivered', order.deliveredAt, true, 'As the seller recorded it'));
  }
  if (order.acknowledgedAt) {
    steps.push(step('Customer confirmed receipt', order.acknowledgedAt, true));
  }
  if (order.claim) {
    steps.push(step('Claim raised', order.claim.createdAt, true));
    if (rejectWaiting(order)) {
      steps.push(
        step(
          'Rejection asked for',
          order.claimRejectRequest!.requestedAt,
          true,
          'Waiting for a second Ops member',
        ),
      );
    }
    if (order.claim.decidedAt) {
      steps.push(
        step('Claim decided', order.claim.decidedAt, true, CLAIM_STATUS[order.claim.status]),
      );
    }
  } else if (order.claimBy && order.status === 'delivered') {
    // SVC-5: the seller's delivery starts no clock; the customer's confirmation does.
    steps.push(
      step(
        'Claims close',
        order.claimBy,
        false,
        order.acknowledgedAt
          ? '48 hours after the customer confirmed receipt'
          : 'At the release, unless the customer confirms receipt first',
      ),
    );
  }
  if (order.releasedAt) steps.push(step('Released to the seller', order.releasedAt, true));
  else if (order.releaseAt) steps.push(step('Release to the seller', order.releaseAt, false));
  if (order.cancelledBy || order.cancelReason) {
    const by = BY[order.cancelledBy ?? ''] ?? 'Cancelled';
    steps.push(
      step('Cancelled', null, true, order.cancelReason ? `${by}: ${order.cancelReason}` : by),
    );
  }
  return steps;
}
