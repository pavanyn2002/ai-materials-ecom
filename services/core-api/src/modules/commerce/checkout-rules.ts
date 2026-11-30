// Checkout rules (docs/design/marketplace-orders.md §1–§3, M1, M4, M7–M9): a cart grouped into
// seller orders (one per seller and origin) and priced by Pricing's goods-line formula with each
// consignment's freight; the states of checkouts and returns; a return's refund and the freight
// rule; the windows; the refund timeline; the e-way bill invoice of a consignment. Pure, so tested
// without a database.
import { RETURN_STATUSES, type ReturnStatus } from '@platform/contracts/statuses';
import { AppError, stateMachine } from '@platform/kernel';
import { splitGst } from '../pricing';
import { MAX_SAMPLES_PER_ORDER } from './sample-rules';
import {
  priceOrder,
  RELEASE_AFTER_MS,
  refundLines,
  type ClaimLine,
  type LineInput,
  type OrderLine,
  type PricedOrder,
  contributionOf,
  type RefundLine,
} from './rules';

/** One Logistics quote's items (logistics.md §4): a cart is at most this many lines. */
export const MAX_CART_LINES = 50;
/** A quote asks the carrier once per consignment: at most this many in one checkout. */
export const MAX_CART_CONSIGNMENTS = 10;
/** Q4: a checkout's stock is held the payment window and this long for the capture's event. */
export const STOCK_HOLD_GRACE_MINUTES = 5;
/** Q4: the shipped 30-minute payment window and its grace: the least a hold may be. */
export const STOCK_HOLD_MINUTES = 30 + STOCK_HOLD_GRACE_MINUTES;
/** M4, Q5: the seller accepts within 24 hours of the payment. */
export const ACCEPT_WITHIN_MS = 24 * 3_600_000;
/** M9, Q11: a refund is expected within this many working days (Monday to Friday). */
export const REFUND_WORKING_DAYS = 7;
/**
 * Q6: freight's invoice text at release; its SAC is `invoice.freight.sac` in force when the order
 * was priced (logistics.md Q6).
 */
export const FREIGHT_DESCRIPTION = 'Freight: delivery of the goods to the site';

/** Who carries it: Logistics, the seller, or the buyer from the seller's counter (trade-extras.md E4). */
export const DELIVERY_MODES = ['platform', 'seller', 'pickup'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const CHECKOUT_STATUSES = ['pending_payment', 'paid', 'lapsed'] as const;
export type CheckoutStatus = (typeof CHECKOUT_STATUSES)[number];
/** §3: one capture funds every hold, so the first held event pays the checkout. */
export const CHECKOUT = stateMachine<CheckoutStatus>('checkout', {
  pending_payment: ['paid', 'lapsed'],
  paid: [],
  lapsed: [],
});

export const RETURN_REASONS = [
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
  'not_needed',
  // TD-11 (returns.md R2): a shortfall credit's: the goods never arrived.
  'not_delivered',
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];
export const RETURN_OUTCOMES = ['refund', 'replace'] as const;
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number];
/**
 * A customer's return (M7), a seller's warranty return (warranties.md W6), or a shortfall credit
 * of goods that never arrived, with no pickup (returns.md R2, TD-11).
 */
export const RETURN_KINDS = ['return', 'warranty', 'shortfall'] as const;
export type ReturnKind = (typeof RETURN_KINDS)[number];
export { RETURN_STATUSES, type ReturnStatus };
/** §3: the money moves only once the goods are back with the seller. */
export const RETURN = stateMachine<ReturnStatus>('return', {
  // A warranty return also ends picked up or received when its claim is closed (warranties.md
  // Q4); a customer's return is withdrawn only before pickup (its code checks).
  requested: ['picked_up', 'received', 'withdrawn'],
  picked_up: ['received', 'withdrawn'],
  received: ['refunding', 'replacing', 'withdrawn'],
  // TD-11 (returns.md R7): a refund the aggregator failed is asked again from `received`.
  refunding: ['refunded', 'received'],
  refunded: ['settled'],
  replacing: ['replaced'],
  replaced: ['settled'],
  settled: [],
  withdrawn: [],
});
/** A return still holding the order's hold (M7). */
export const RETURN_OPEN: readonly ReturnStatus[] = [
  'requested',
  'picked_up',
  'received',
  'refunding',
  'refunded',
  'replacing',
  'replaced',
];

/** A cart line priced from its offer, with where it ships from. */
export interface CheckoutLineInput extends LineInput {
  sellerOrgId: string;
  /** The offer's location; null for a city-wide offer, which its seller delivers (Q12). */
  locationId: string | null;
}

/** A consignment's freight as Logistics quoted it (L1): excluding GST, and its GST. */
export interface ConsignmentFreight {
  freightPaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

/** One seller order of a checkout, priced (M1). */
export interface PricedConsignment {
  key: string;
  sellerOrgId: string;
  locationId: string | null;
  deliveryMode: DeliveryMode;
  /** A seller order of samples only (samples.md S3): delivered free, never returnable. */
  sample: boolean;
  interstate: boolean;
  priced: PricedOrder;
  freightPaise: bigint;
  freightGstRateBps: number;
  freightGstPaise: bigint;
  /** What its hold holds: the goods and the freight with GST (M2). */
  holdPaise: bigint;
}

export interface CheckoutTotals {
  taxablePaise: bigint;
  gstPaise: bigint;
  /** The goods with GST and any levies besides it (R3-15). */
  goodsPaise: bigint;
  freightPaise: bigint;
  freightGstPaise: bigint;
  totalPaise: bigint;
  /** The levies besides GST across the orders, only when a line bears one (R3-15). */
  levyPaise?: bigint;
}

export interface PricedCheckout {
  orders: PricedConsignment[];
  totals: CheckoutTotals;
}

/** Q2: one seller order per seller and origin (a location, or a city-wide offer's city). */
export const consignmentKey = (sellerOrgId: string, locationId: string | null): string =>
  `${sellerOrgId}|${locationId ?? 'city'}`;

/** samples.md S3: a seller's samples from one origin travel as their own seller order. */
export const sampleKey = (sellerOrgId: string, locationId: string | null): string =>
  `${consignmentKey(sellerOrgId, locationId)}|sample`;

/** Whether a seller order's key is a sample box's. */
export const isSampleKey = (key: string): boolean => key.endsWith('|sample');

/** A line's seller order: its consignment, or its consignment's sample box. */
export const lineKey = (line: {
  sellerOrgId: string;
  locationId: string | null;
  sample?: boolean | undefined;
}): string =>
  line.sample
    ? sampleKey(line.sellerOrgId, line.locationId)
    : consignmentKey(line.sellerOrgId, line.locationId);

const refused = (code: string, message: string) => new AppError(code, 422, message);

/**
 * M1: the cart grouped by seller and origin, each group priced as R1-11 prices an order (lines
 * by variant, so the cart's order never matters), with its freight; the totals are the sums.
 */
export function priceCheckout(input: {
  lines: readonly CheckoutLineInput[];
  siteStateCode: string;
  sellerStateCodes: ReadonlyMap<string, string>;
  /**
   * Each platform consignment's freight by its key; none for a seller's own delivery, unless the
   * buyer chose it at the seller's rate (buyer-transport.md T8).
   */
  freight: ReadonlyMap<string, ConsignmentFreight>;
  /** The locations the buyer collects from (trade-extras.md E4): their goods carry no freight. */
  pickup?: ReadonlySet<string> | undefined;
  /**
   * buyer-transport.md T3 (TD-30): who carries each consignment the buyer chose a way for, by its
   * key; the seller's own delivery and a truck carry the seller's freight.
   */
  modes?: ReadonlyMap<string, DeliveryMode> | undefined;
  /** The `commerce.samples.max_per_order` setting now (D22). */
  maxSamples?: number | undefined;
  /** `commerce.cart.max_lines` and `…max_consignments` now. */
  maxLines?: number | undefined;
  maxConsignments?: number | undefined;
}): PricedCheckout {
  const maxLines = input.maxLines ?? MAX_CART_LINES;
  const maxConsignments = input.maxConsignments ?? MAX_CART_CONSIGNMENTS;
  if (input.lines.length === 0) throw refused('CART_EMPTY', 'The cart is empty.');
  if (input.lines.length > maxLines) {
    throw refused('CART_INVALID', `A checkout has at most ${maxLines} lines.`);
  }
  // D22, S2: at most five samples (the setting) in one checkout, whatever the cart let in.
  const maxSamples = input.maxSamples ?? MAX_SAMPLES_PER_ORDER;
  if (input.lines.filter((l) => l.sample).length > maxSamples) {
    throw refused('SAMPLE_LIMIT', `A checkout has at most ${maxSamples} samples.`);
  }
  const groups = new Map<string, CheckoutLineInput[]>();
  for (const line of input.lines) {
    const key = lineKey(line);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  if (groups.size > maxConsignments) {
    throw refused(
      'CART_INVALID',
      `A checkout ships from at most ${maxConsignments} sellers' locations.`,
    );
  }
  const orders = [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]): PricedConsignment => {
      const { sellerOrgId, locationId } = group[0]!;
      const sample = group[0]!.sample === true;
      const sellerState = input.sellerStateCodes.get(sellerOrgId);
      if (!sellerState) throw refused('SELLER_INELIGIBLE', 'A seller in the cart cannot sell now.');
      const interstate = sellerState !== input.siteStateCode;
      const lines = [...group].sort((a, b) => a.variantId.localeCompare(b.variantId));
      const priced = priceOrder(lines, interstate);
      // E4: a located consignment the buyer collects; samples are still delivered (S3).
      const deliveryMode: DeliveryMode =
        (!sample ? input.modes?.get(key) : undefined) ??
        (!locationId ? 'seller' : !sample && input.pickup?.has(locationId) ? 'pickup' : 'platform');
      // S3: samples are delivered free, whoever carries them; a pickup has no freight (E4). A
      // seller's own delivery carries freight only when the buyer chose it at its rate (TD-30 T8).
      const freight = deliveryMode !== 'pickup' && !sample ? input.freight.get(key) : undefined;
      const freightPaise = freight?.freightPaise ?? 0n;
      const freightGstPaise = freight?.gstPaise ?? 0n;
      return {
        key,
        sellerOrgId,
        locationId,
        deliveryMode,
        sample,
        interstate,
        priced,
        freightPaise,
        freightGstRateBps: freight?.gstRateBps ?? 0,
        freightGstPaise,
        holdPaise: priced.amountPaise + freightPaise + freightGstPaise,
      };
    });
  const sum = (pick: (o: PricedConsignment) => bigint) =>
    orders.reduce((acc, o) => acc + pick(o), 0n);
  const levied = orders.some((o) => o.priced.levyPaise !== undefined);
  return {
    orders,
    totals: {
      taxablePaise: sum((o) => o.priced.taxablePaise),
      gstPaise: sum((o) => o.priced.gstPaise),
      goodsPaise: sum((o) => o.priced.amountPaise),
      freightPaise: sum((o) => o.freightPaise),
      freightGstPaise: sum((o) => o.freightGstPaise),
      totalPaise: sum((o) => o.holdPaise),
      ...(levied ? { levyPaise: sum((o) => o.priced.levyPaise ?? 0n) } : {}),
    },
  };
}

/**
 * E4, §4: each location the buyer chose to collect from is the origin of a consignment of goods in
 * the cart (a located offer's); any other answers 422 `PICKUP_NOT_OFFERED`.
 */
export function assertPickupOffered(
  chosen: readonly string[],
  lines: readonly { locationId: string | null; sample?: boolean | undefined }[],
): void {
  const offered = new Set(lines.flatMap((l) => (l.locationId && !l.sample ? [l.locationId] : [])));
  const refusedIds = chosen.filter((id) => !offered.has(id));
  if (refusedIds.length > 0) {
    throw new AppError(
      'PICKUP_NOT_OFFERED',
      422,
      'Collect only from a store your items ship from.',
      {
        locationIds: refusedIds,
      },
    );
  }
}

/** Whether these lines and quantities are the whole order: nothing would be kept. */
export function keepsNothing(lines: readonly OrderLine[], taken: readonly ClaimLine[]): boolean {
  return lines.every(
    (line) => taken.find((t) => t.lineNo === line.lineNo)?.quantity === line.quantity,
  );
}

/**
 * M8, Q6: a return's (or an accepted claim's) refund: the lines as the order priced them, plus the
 * freight with its GST when nothing is kept (a release always pays the seller something). With a
 * promotion (promotions.md P5), the lines' shares go back to {Brand} (`contributionPaise`) and
 * the customer gets the rest (`refundPaise`); freight carries no discount.
 */
export function returnRefund(
  order: {
    lines: readonly OrderLine[];
    interstate: boolean;
    freightPaise: bigint;
    freightGstPaise: bigint;
  },
  returned: readonly ClaimLine[],
): {
  lines: RefundLine[];
  goodsPaise: bigint;
  freightPaise: bigint;
  refundPaise: bigint;
  contributionPaise: bigint;
  keepsNothing: boolean;
} {
  const lines = refundLines(order.lines, returned, order.interstate);
  const goodsPaise = lines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
  const nothingKept = keepsNothing(order.lines, returned);
  const freightPaise = nothingKept ? order.freightPaise + order.freightGstPaise : 0n;
  const contributionPaise = contributionOf(lines);
  return {
    lines,
    goodsPaise,
    freightPaise,
    refundPaise: goodsPaise + freightPaise - contributionPaise,
    contributionPaise,
    keepsNothing: nothingKept,
  };
}

/** Q8, D14: returns are asked for until the release (7 days after delivery); none before it. */
export function returnDeadline(order: {
  deliveredAt: Date | null;
  releaseAt: Date | null;
}): Date | null {
  if (!order.deliveredAt) return null;
  return order.releaseAt ?? new Date(order.deliveredAt.getTime() + RELEASE_AFTER_MS);
}

/** M4: when an order paid at `paidAt` is cancelled if its seller has not accepted it. */
export const acceptDeadline = (paidAt: Date, withinMs = ACCEPT_WITHIN_MS): Date =>
  new Date(paidAt.getTime() + withinMs);

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** M9, Q11: the IST date by which a refund asked for at `at` is expected at its source. */
export function refundExpectedBy(at: Date, workingDays = REFUND_WORKING_DAYS): string {
  const today = new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  let day = new Date(`${today}T00:00:00.000Z`);
  let left = workingDays;
  while (left > 0) {
    day = new Date(day.getTime() + DAY_MS);
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return day.toISOString().slice(0, 10);
}

/** The seller's goods invoice as an e-way bill quotes it (logistics.md L3), amounts in paise. */
export interface EwayInvoice {
  number: string;
  date: string;
  supplierGstin: string;
  recipientGstin: string | null;
  lines: {
    hsn: string;
    description: string;
    quantity: number;
    unit: string;
    taxablePaise: bigint;
    gstRateBps: number;
  }[];
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
}

/**
 * M5, Q14: the invoice Logistics generates a consignment's e-way bill from: the invoice's number
 * and date with the lines carried (all of them, or a return's), its value their taxable value
 * plus GST, so it equals the shipment's declared value.
 */
export function ewayInvoice(input: {
  number: string;
  date: string;
  supplierGstin: string;
  interstate: boolean;
  lines: readonly Pick<
    OrderLine,
    'hsn' | 'description' | 'quantity' | 'unit' | 'taxablePaise' | 'gstPaise' | 'gstRateBps'
  >[];
}): EwayInvoice {
  const splits = input.lines.map((l) => splitGst(BigInt(l.gstPaise), input.interstate));
  const total = (pick: (s: (typeof splits)[number]) => bigint) =>
    splits.reduce((acc, s) => acc + pick(s), 0n);
  return {
    number: input.number,
    date: input.date,
    supplierGstin: input.supplierGstin,
    recipientGstin: null,
    lines: input.lines.map((l) => ({
      hsn: l.hsn,
      description: l.description,
      quantity: l.quantity,
      unit: l.unit,
      taxablePaise: BigInt(l.taxablePaise),
      gstRateBps: l.gstRateBps,
    })),
    cgstPaise: total((s) => s.cgstPaise),
    sgstPaise: total((s) => s.sgstPaise),
    igstPaise: total((s) => s.igstPaise),
  };
}
