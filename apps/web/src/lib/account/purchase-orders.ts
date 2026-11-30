// A business's purchase orders on the web (docs/design/purchasing.md §9; TD-06): the links
// that carry the business, a purchase order's tone, what a member may do with one as it stands,
// the amendment's and the cancellation's forms read into core-api's bodies (all checked again
// there), and each supplier's commitment as the checkout states it before the order is placed.
// Pure: unit-tested.
import { ORG_ID } from './boq-owners';
import type { Tone } from './format';

export const PURCHASE_ORDER_ID = /^cpo_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MAX_PO_TERMS_NOTE = 1000;
export const MAX_PO_REASON = 500;
const MIN_PO_REASON = 3;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const PURCHASE_ORDER_STATUSES = ['issued', 'cancelled'] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

const query = (orgId: string, revision?: number) =>
  new URLSearchParams({
    for: orgId,
    ...(revision ? { revision: String(revision) } : {}),
  }).toString();
/** The business's purchase orders, one of them (at a revision), and its copy for paper. */
export const purchaseOrdersHref = (orgId: string) => `/account/purchases/orders?${query(orgId)}`;
export const purchaseOrderHref = (orgId: string, id: string, revision?: number) =>
  `/account/purchases/orders/${id}?${query(orgId, revision)}`;
export const purchaseOrderPrintHref = (orgId: string, id: string, revision?: number) =>
  `/account/purchase-order/${id}?${query(orgId, revision)}`;

/** The revision a link asks for: a whole number from 1; undefined for the one in force. */
export function revisionOf(value: string | undefined): number | undefined {
  if (!value || !/^[1-9]\d{0,5}$/.test(value)) return undefined;
  return Number(value);
}

export const PURCHASE_ORDER_TONE: Readonly<Record<PurchaseOrderStatus, Tone>> = {
  issued: 'safe',
  cancelled: 'neutral',
};

/** P18: where a purchase order's goods stand, as core-api reads its fulfilment order. */
export const PURCHASE_ORDER_PROGRESS = [
  'issued',
  'acknowledged',
  'dispatched',
  'delivered',
  'cancelled',
] as const;
export type PurchaseOrderProgress = (typeof PURCHASE_ORDER_PROGRESS)[number];

export const PROGRESS_TONE: Readonly<Record<PurchaseOrderProgress, Tone>> = {
  issued: 'waiting',
  acknowledged: 'safe',
  dispatched: 'safe',
  delivered: 'done',
  cancelled: 'neutral',
};

/** A cart's consignment, as far as a commitment reads it (core-api's cart, P14). */
export interface ConsignmentFacts {
  origin?: { city: string; pincode: string } | null | undefined;
  totals?:
    | {
        gstPaise: string;
        goodsPaise: string;
        freightPaise: string;
        freightGstPaise: string;
        totalPaise: string;
      }
    | null
    | undefined;
}

export interface Commitment {
  /** Where it ships from; null when its seller delivers a city-wide offer itself. */
  origin: { city: string; pincode: string } | null;
  /** Null while the cart cannot be priced. The three parts add up to the total. */
  money: { goodsPaise: bigint; gstPaise: bigint; freightPaise: bigint; totalPaise: bigint } | null;
}

/**
 * P14: one supplier's and origin's commitment before the order is placed: the goods before GST
 * (with any levy), the GST on them, the delivery with its GST, and what they come to. Null when
 * core-api said neither where it ships from nor what it comes to.
 */
export function commitmentOf(consignment: ConsignmentFacts): Commitment | null {
  const origin = consignment.origin ?? null;
  const totals = consignment.totals ?? null;
  if (!origin && !totals) return null;
  return {
    origin,
    money: totals
      ? {
          goodsPaise: BigInt(totals.goodsPaise) - BigInt(totals.gstPaise),
          gstPaise: BigInt(totals.gstPaise),
          freightPaise: BigInt(totals.freightPaise) + BigInt(totals.freightGstPaise),
          totalPaise: BigInt(totals.totalPaise),
        }
      : null,
  };
}

export interface PurchaseOrderFacts {
  status: PurchaseOrderStatus;
  /** core-api's answer: nothing is dispatched and it has not ended. */
  outstanding: boolean;
}

export interface PurchaseOrderActions {
  amend: boolean;
  cancel: boolean;
}

/**
 * P19: what the viewer may do with a purchase order as it stands: amend or cancel it while it is
 * outstanding, when they place the business's purchases. core-api decides again; this only
 * chooses the forms.
 */
export function purchaseOrderActions(
  order: PurchaseOrderFacts,
  viewer: { canPlace: boolean },
): PurchaseOrderActions {
  const open = order.status === 'issued' && order.outstanding && viewer.canPlace;
  return { amend: open, cancel: open };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export interface PurchaseOrderStep {
  orgId: string;
  purchaseOrderId: string;
  /** The revision the page showed as in force. */
  revision: number;
}

/** The hidden fields every purchase order form carries. */
export function parsePurchaseOrderStep(
  form: FormData,
): { ok: true; value: PurchaseOrderStep } | { ok: false } {
  const orgId = text(form, 'orgId');
  const purchaseOrderId = text(form, 'purchaseOrderId');
  const revision = Number(text(form, 'revision'));
  if (!ORG_ID.test(orgId) || !PURCHASE_ORDER_ID.test(purchaseOrderId)) return { ok: false };
  if (!Number.isInteger(revision) || revision < 1) return { ok: false };
  return { ok: true, value: { orgId, purchaseOrderId, revision } };
}

export type AmendError = 'po_date' | 'po_terms';

/**
 * P19: an amendment's form: the date wanted (empty takes it off) and the buyer's terms and
 * instructions (empty takes them off). Both are sent as the form has them; core-api writes a
 * revision only when something changed.
 */
export function parseAmendment(
  form: FormData,
):
  | { ok: true; value: { wantedBy: string | null; termsNote: string | null } }
  | { ok: false; error: AmendError } {
  const wantedBy = text(form, 'wantedBy');
  const termsNote = text(form, 'termsNote');
  if (wantedBy && (!DATE.test(wantedBy) || Number.isNaN(Date.parse(`${wantedBy}T00:00:00Z`)))) {
    return { ok: false, error: 'po_date' };
  }
  if (termsNote.length > MAX_PO_TERMS_NOTE) return { ok: false, error: 'po_terms' };
  return { ok: true, value: { wantedBy: wantedBy || null, termsNote: termsNote || null } };
}

/** P19: why it is cancelled, in the member's words: 3 to 500 characters. */
export function parseCancelReason(form: FormData): { ok: true; value: string } | { ok: false } {
  const reason = text(form, 'reason');
  if (reason.length < MIN_PO_REASON || reason.length > MAX_PO_REASON) return { ok: false };
  return { ok: true, value: reason };
}

/** Basis points as a percentage in words: `1800` is `18`, `250` is `2.5`. */
export const percentOf = (bps: number): string =>
  bps % 100 === 0 ? `${bps / 100}` : `${Number((bps / 100).toFixed(2))}`;
