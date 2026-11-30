// Branch stock transfers in Seller Hub (docs/design/branch-transfers.md §6; plan TD-21): the
// "Send stock", "Receive", "Cancel" and "Reverse" forms read into core-api's bodies, core-api's
// answers turned into the page's notice or error code, and the page's rows (each transfer with its
// product and addresses, what is on the way per product). Pure: unit-tested.
//
// Each form carries the Idempotency-Key it was rendered with, so a double submit or a retried
// request moves units once (branch-transfers.md B8).
import { count } from './format';
import { MAX_STOCK, whole } from './offers';
import { LOCATION_ID, OFFER_ID } from './paths';
import type { LocationView, OfferView, TransferView } from './types';

/** core-api's bounds (`transfer-rules.ts`). */
export const REASON_MIN = 3;
export const REASON_MAX = 500;
export const REFERENCE_MAX = 60;
export const NOTE_MAX = 500;

export const TRANSFER_ID = /^sxf_[0-9A-HJKMNP-TV-Z]{26}$/;
const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Idempotency-Key a form was rendered with: a UUID, or not one of ours. */
export const isFormKey = (value: string) => KEY.test(value);

export type TransferStatus = TransferView['status'];

/** Each state as the page says it. */
export const STATUS_WORDS: Record<TransferStatus, string> = {
  in_transit: 'On the way',
  received: 'Received',
  cancelled: 'Cancelled',
  reversed: 'Reversed',
};

export interface SendBody {
  fromOfferId: string;
  toLocationId: string;
  quantity: number;
  reference?: string;
  note?: string;
}

export interface ReceiptBody {
  received: number;
  damaged: number;
  reason?: string;
}

export type Read<T> = { body: T } | { error: string };

const units = (raw: string | undefined, min: number) => {
  const n = whole(raw ?? '', MAX_STOCK);
  return n === null || n === undefined || n < min ? undefined : n;
};

const optional = (raw: string | undefined, max: number): string | undefined | false => {
  const text = (raw ?? '').trim();
  if (!text) return undefined;
  return text.length <= max ? text : false;
};

/** "Send stock": the product at an address, where it goes, the units, and the seller's words. */
export function sendBody(fields: Record<string, string>): Read<SendBody> {
  const fromOfferId = (fields['fromOfferId'] ?? '').trim();
  if (!OFFER_ID.test(fromOfferId)) return { error: 'transfer_offer' };
  const toLocationId = (fields['toLocationId'] ?? '').trim();
  if (!LOCATION_ID.test(toLocationId)) return { error: 'transfer_to' };
  const quantity = units(fields['quantity'], 1);
  if (quantity === undefined) return { error: 'transfer_quantity' };
  const reference = optional(fields['reference'], REFERENCE_MAX);
  const note = optional(fields['note'], NOTE_MAX);
  if (reference === false || note === false) return { error: 'transfer_words' };
  return {
    body: {
      fromOfferId,
      toLocationId,
      quantity,
      ...(reference ? { reference } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/**
 * "Receive": units whole and damaged; the rest of what was sent never arrived. A reason is needed
 * when any unit is damaged or short (core-api checks it again).
 */
export function receiptBody(fields: Record<string, string>, sent: number): Read<ReceiptBody> {
  const received = units(fields['received'], 0);
  const damaged = units(fields['damaged'] || '0', 0);
  if (received === undefined || damaged === undefined || received + damaged > sent) {
    return { error: 'receipt_units' };
  }
  const reason = (fields['reason'] ?? '').trim();
  const missing = sent - received - damaged;
  if (reason && (reason.length < REASON_MIN || reason.length > REASON_MAX)) {
    return { error: 'reason' };
  }
  if ((missing > 0 || damaged > 0) && !reason) return { error: 'receipt_reason' };
  return { body: { received, damaged, ...(reason ? { reason } : {}) } };
}

/** "Cancel" and "Reverse": the reason. */
export function reasonBody(fields: Record<string, string>): Read<{ reason: string }> {
  const reason = (fields['reason'] ?? '').trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return { error: 'reason' };
  return { body: { reason } };
}

/**
 * core-api's refusals as this page says them: the stock codes the adjustment form shares mean
 * something else here, so they get the transfer's own words.
 */
export function transferError(code: string): string {
  switch (code) {
    case 'STOCK_UNTRACKED':
      return 'transfer_untracked';
    case 'STOCK_BELOW_RESERVED':
      return 'transfer_sold';
    case 'OUT_OF_STOCK':
      return 'transfer_short';
    default:
      return code;
  }
}

/** A transfer as the page shows it: its product and both addresses by name. */
export interface TransferRow {
  transfer: TransferView;
  product: string;
  sku: string | null;
  from: string;
  to: string;
}

/** The product and addresses a transfer names, from the seller's offers and addresses. */
export function transferRows(
  transfers: readonly TransferView[],
  offers: readonly Pick<OfferView, 'id' | 'title' | 'sku'>[],
  places: readonly Pick<LocationView, 'id' | 'code' | 'name'>[],
): TransferRow[] {
  const offer = new Map(offers.map((o) => [o.id, o]));
  const place = new Map(places.map((p) => [p.id, p]));
  const where = (id: string) => {
    const p = place.get(id);
    return p ? `${p.code} · ${p.name}` : 'An address no longer listed';
  };
  return transfers.map((transfer) => {
    const o = offer.get(transfer.fromOfferId) ?? offer.get(transfer.toOfferId);
    return {
      transfer,
      product: o ? o.title || o.sku : 'A product no longer listed',
      sku: o?.sku ?? null,
      from: where(transfer.fromLocationId),
      to: where(transfer.toLocationId),
    };
  });
}

/**
 * B7: what a reversal moves, in words: the units received go back; the damaged and the missing
 * stay written off unless the supplier restores them (then every unit sent goes back).
 */
export function reversalWords(
  transfer: Pick<TransferView, 'quantity' | 'receipt'>,
  row: { from: string; to: string },
  restoresDiscrepancy: boolean,
): string {
  const r = transfer.receipt;
  const received = r?.received ?? 0;
  const lead = `Takes the ${count(received)} received off ${row.to}`;
  if (restoresDiscrepancy)
    return `${lead} and puts all ${count(transfer.quantity)} sent back at ${row.from}.`;
  const kept = [
    r && r.damaged > 0 ? `${count(r.damaged)} damaged` : '',
    r && r.short > 0 ? `${count(r.short)} missing` : '',
  ].filter(Boolean);
  const rest = kept.length > 0 ? ` The ${kept.join(' and ')} stay written off.` : '';
  return `${lead} and puts them back at ${row.from}.${rest}`;
}

/**
 * The offers a transfer can leave from: tracked, at one of the seller's addresses, with units
 * free to send (on hand less what checkouts hold), and listed at another of its open addresses.
 */
export function sendable<T extends Pick<OfferView, 'id' | 'variantId' | 'locationId' | 'stock'>>(
  offers: readonly T[],
  places: readonly Pick<LocationView, 'id' | 'status'>[],
): T[] {
  const open = new Set(places.filter((p) => p.status === 'active').map((p) => p.id));
  return offers.filter(
    (o) =>
      o.locationId !== null &&
      o.stock.tracked &&
      (o.stock.available ?? 0) > 0 &&
      offers.some(
        (d) =>
          d.variantId === o.variantId &&
          d.id !== o.id &&
          d.locationId !== null &&
          d.locationId !== o.locationId &&
          d.stock.tracked &&
          open.has(d.locationId),
      ),
  );
}

/** "Received 38 · damaged 1 · short 1". */
export function receiptLine(receipt: NonNullable<TransferView['receipt']>): string {
  const parts = [`Received ${count(receipt.received)}`];
  if (receipt.damaged > 0) parts.push(`damaged ${count(receipt.damaged)}`);
  if (receipt.short > 0) parts.push(`short ${count(receipt.short)}`);
  return parts.join(' · ');
}
