// Branch stock transfers (docs/design/branch-transfers.md; plan TD-21): a supplier moves units
// of one product from one of its pickup addresses to another. Sent units leave the source's on
// hand at dispatch and reach the destination's only when received, so while in transit no outlet
// counts them and no buyer can buy them (B4). Pure, so tested without a database.
import { stateMachine } from '@platform/kernel';
import { MAX_STOCK } from './offer-rules';

export const TRANSFER_STATUSES = ['in_transit', 'received', 'cancelled', 'reversed'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** B4 to B7: sent, then received or cancelled; a received transfer may be reversed once. */
export const TRANSFER = stateMachine<TransferStatus>('stock_transfer', {
  in_transit: ['received', 'cancelled'],
  received: ['reversed'],
  cancelled: [],
  reversed: [],
});

/** A reason's bounds, as a stock adjustment's (offers.md §3.1). */
export const REASON_MIN = 3;
export const REASON_MAX = 500;
/** The seller's own reference for the movement (its delivery challan, a vehicle number). */
export const REFERENCE_MAX = 60;
export const NOTE_MAX = 500;
/** The in-transit view lists at most this many transfers, open ones first. */
export const TRANSFERS_SHOWN = 200;

/** Shipped defaults (branch-transfers.md §5), each for the owner to confirm. */
export const REVERSE_DAYS = 7;
export const REVERSE_DAYS_CEILING = 90;
export const OVERDUE_DAYS = 3;
export const OVERDUE_DAYS_CEILING = 60;
export const TRANSFER_WRITES = 120;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Refusal {
  code: string;
  status: number;
  message: string;
}

const refuse = (code: string, status: number, message: string): Refusal => ({
  code,
  status,
  message,
});

/** An offer as a transfer weighs it. */
export interface TransferOffer {
  id: string;
  sellerOrgId: string;
  variantId: string;
  locationId: string | null;
  stockTracked: boolean;
  stockOnHand: number;
  stockReserved: number;
}

/** A location as a transfer weighs it. */
export interface TransferPlace {
  id: string;
  sellerOrgId: string;
  stateCode: string;
  status: 'active' | 'closed';
}

export interface SendInput {
  quantity: number;
  reference?: string | null | undefined;
  note?: string | null | undefined;
}

/**
 * Characters as the database's `char_length` counts them (code points, not UTF-16 units), so a
 * text the rules accept never fails the table's check.
 */
export const chars = (text: string) => [...text].length;

/** Blank is none; otherwise at most `max` characters once trimmed. */
const fits = (value: string | null | undefined, max: number) => chars(value?.trim() ?? '') <= max;

/** The form's own checks: whole units, a short reference and note (blank is none). */
export function sendInputProblem(input: SendInput): Refusal | undefined {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_STOCK) {
    return refuse('TRANSFER_INVALID', 422, `Send 1 to ${MAX_STOCK} whole units.`);
  }
  if (!fits(input.reference, REFERENCE_MAX) || !fits(input.note, NOTE_MAX)) {
    return refuse(
      'TRANSFER_INVALID',
      422,
      `A reference is at most ${REFERENCE_MAX} characters and a note at most ${NOTE_MAX}.`,
    );
  }
  return undefined;
}

export interface SendFacts {
  source: TransferOffer;
  /** The seller's offer of the same variant at the destination; undefined when it has none. */
  destination: TransferOffer | undefined;
  from: TransferPlace;
  to: TransferPlace;
  quantity: number;
  /** `commerce.transfers.inter_state` for this supplier (B2). */
  interStateAllowed: boolean;
}

/**
 * B1 to B4, B12: whether these units may leave the source for the destination now, read under
 * both offers' locks. The same seller's two open addresses (the source may be closed: emptying a
 * branch is a transfer), in one state unless the supplier allows otherwise, the same product
 * tracked at both, and the source's available units (on hand less what checkouts hold) covering
 * what is sent.
 */
export function sendProblem(facts: SendFacts): Refusal | undefined {
  const { source, destination, from, to } = facts;
  if (source.locationId === null || source.locationId !== from.id) {
    return refuse('TRANSFER_INVALID', 422, 'Send from an offer at one of your pickup addresses.');
  }
  if (from.id === to.id) {
    return refuse('TRANSFER_INVALID', 422, 'Choose another pickup address to send to.');
  }
  if (from.sellerOrgId !== source.sellerOrgId || to.sellerOrgId !== source.sellerOrgId) {
    return refuse('NOT_FOUND', 404, 'No such pickup address.');
  }
  if (to.status !== 'active') {
    return refuse('LOCATION_CLOSED', 409, 'That pickup address is closed; reopen it first.');
  }
  if (from.stateCode !== to.stateCode && !facts.interStateAllowed) {
    return refuse(
      'TRANSFER_INTER_STATE',
      409,
      'These addresses are in different states: under GST that is a supply with a tax invoice, not a branch transfer.',
    );
  }
  if (!destination || destination.locationId !== to.id) {
    return refuse(
      'TRANSFER_DESTINATION_MISSING',
      409,
      'List this product at the destination, with its stock tracked, before sending it there.',
    );
  }
  if (
    destination.sellerOrgId !== source.sellerOrgId ||
    destination.variantId !== source.variantId
  ) {
    return refuse('TRANSFER_INVALID', 422, 'A transfer moves one product of yours.');
  }
  if (!source.stockTracked || !destination.stockTracked) {
    return refuse(
      'STOCK_UNTRACKED',
      409,
      'Track stock at both addresses to move units between them.',
    );
  }
  const available = source.stockOnHand - source.stockReserved;
  if (available < facts.quantity) {
    return refuse(
      'OUT_OF_STOCK',
      409,
      `Only ${available} available to send: units held for checkouts stay.`,
    );
  }
  return undefined;
}

export interface ReceiptInput {
  received: number;
  damaged: number;
  reason?: string | null | undefined;
}

/** What a receipt records: units into stock, damaged and short (never arrived). */
export interface Receipt {
  received: number;
  damaged: number;
  short: number;
  reason: string | null;
}

const isCount = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_STOCK;

/**
 * B5: what arrived of `sent`. Received and damaged are whole units adding up to at most what was
 * sent; the rest never arrived (short). Any damaged or short unit needs a reason; a reason on a
 * full receipt is kept as a note.
 */
export function receiptOf(sent: number, input: ReceiptInput): Receipt | Refusal {
  if (!isCount(input.received) || !isCount(input.damaged)) {
    return refuse('RECEIPT_INVALID', 422, 'Say whole units received and damaged, 0 or more.');
  }
  if (input.received + input.damaged > sent) {
    return refuse(
      'RECEIPT_INVALID',
      422,
      `Received and damaged add up to at most the ${sent} sent.`,
    );
  }
  const short = sent - input.received - input.damaged;
  const reason = input.reason?.trim() || null;
  if (reason !== null && (chars(reason) < REASON_MIN || chars(reason) > REASON_MAX)) {
    return refuse('REASON_REQUIRED', 422, `A reason is ${REASON_MIN} to ${REASON_MAX} characters.`);
  }
  if ((short > 0 || input.damaged > 0) && reason === null) {
    return refuse(
      'REASON_REQUIRED',
      422,
      'Say what happened to the units damaged or missing on the way.',
    );
  }
  return { received: input.received, damaged: input.damaged, short, reason };
}

export const isRefusal = (value: unknown): value is Refusal =>
  typeof value === 'object' && value !== null && 'code' in value && 'status' in value;

/** B6, B7: a cancellation's or a reversal's reason. */
export function reasonProblem(reason: string | null | undefined): Refusal | undefined {
  const text = reason?.trim() ?? '';
  if (chars(text) < REASON_MIN || chars(text) > REASON_MAX) {
    return refuse('REASON_REQUIRED', 422, `Say why, in ${REASON_MIN} to ${REASON_MAX} characters.`);
  }
  return undefined;
}

/** B10: in transit longer than the supplier's days. */
export const isOverdue = (
  transfer: { status: TransferStatus; dispatchedAt: Date },
  overdueDays: number,
  now: Date,
) =>
  transfer.status === 'in_transit' &&
  now.getTime() - transfer.dispatchedAt.getTime() > overdueDays * DAY_MS;

/** B7: until when a received transfer may be reversed; null when it cannot be (0 days). */
export function reversibleUntil(
  transfer: { status: TransferStatus; receivedAt: Date | null },
  reverseDays: number,
): Date | null {
  if (transfer.status !== 'received' || !transfer.receivedAt || reverseDays <= 0) return null;
  return new Date(transfer.receivedAt.getTime() + reverseDays * DAY_MS);
}

/**
 * B7: the whole transfer undone, as if it had been booked in error: the units received leave the
 * destination, every unit sent comes back to the source. Never below what checkouts hold at the
 * destination (O2).
 */
export function reversalProblem(
  transfer: { status: TransferStatus; receivedAt: Date | null; receivedQuantity: number | null },
  destination: Pick<TransferOffer, 'stockTracked' | 'stockOnHand' | 'stockReserved'>,
  source: Pick<TransferOffer, 'stockTracked'>,
  reverseDays: number,
  now: Date,
): Refusal | undefined {
  if (transfer.status !== 'received') {
    return refuse('TRANSFER_DONE', 409, 'Only a received transfer is reversed, once.');
  }
  const until = reversibleUntil(transfer, reverseDays);
  if (!until || now.getTime() > until.getTime()) {
    return refuse(
      'TRANSFER_REVERSE_CLOSED',
      409,
      'Too late to reverse this transfer: send the units back with a new one.',
    );
  }
  if (!source.stockTracked || !destination.stockTracked) {
    return refuse('STOCK_UNTRACKED', 409, 'Track stock at both addresses again first.');
  }
  const received = transfer.receivedQuantity ?? 0;
  const available = destination.stockOnHand - destination.stockReserved;
  if (available < received) {
    return refuse(
      'STOCK_BELOW_RESERVED',
      409,
      `The destination has ${available} available of the ${received} received: the rest are sold or held.`,
    );
  }
  return undefined;
}

/**
 * B7: what a reversal moves. The units received leave the destination and go back to the source;
 * the damaged and the missing stay written off (they are not sellable stock anywhere), unless the
 * supplier's `reverse_restores_discrepancy` says the transfer was booked in error and nothing
 * left the source, when every unit sent goes back.
 */
export function reversalUnits(
  transfer: { quantity: number; receivedQuantity: number | null },
  restoresDiscrepancy: boolean,
): { fromDestination: number; toSource: number } {
  const received = transfer.receivedQuantity ?? 0;
  return {
    fromDestination: received,
    toSource: restoresDiscrepancy ? transfer.quantity : received,
  };
}

/** B8: the offers' ids in the order their rows are locked, the lower id first. */
export const lockOrder = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
