// Materials order rules (docs/design/materials-orders.md §3, §4): the states, pricing an order's
// lines from a seller's price list, the e-way bill threshold, claims' refunds and the release
// breakdown. Pure, so tested without a database.
import { AppError, stateMachine } from '@platform/kernel';
import {
  levyColumnOf,
  levyLabelOf,
  levyLineWire,
  levyShare,
  pct,
  priceGoodsLine,
  PRICING_VERSION,
  releaseBreakdown,
  ruleScopes,
  sumLines,
  type PricedWithholding,
  type LevyCharge,
  type LevyLineWire,
  type ReleaseLevy,
  type TaxParams,
} from '../pricing';
import type { SettingRef } from '../settings';
import type { BoqLineSource } from './boq-source-rules';
import type { FrozenPriceBasis } from './price-level-rules';

// C4, Q5: the e-way bill rule lives in Pricing, shared with Logistics (R1-13); re-exported here
// for Commerce's callers. Its threshold is a setting (`needsEwayBill`).
export { EWAY_BILL_PATTERN, ewayBillRequired, needsEwayBill } from '../pricing';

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
  // A marketplace order's return (marketplace-orders.md §3); project orders never enter it.
  'returning',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** R1-11's project orders, and R1-13's marketplace seller orders on the same core (Q1). */
export const ORDER_KINDS = ['project', 'marketplace'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
/** R1-11's states: what project orders reach and their routes show (marketplace-orders.md Q1). */
export type ProjectOrderStatus = Exclude<OrderStatus, 'returning'>;
export const PROJECT_ORDER_STATUSES = ORDER_STATUSES.filter(
  (s): s is ProjectOrderStatus => s !== 'returning',
) as [ProjectOrderStatus, ...ProjectOrderStatus[]];

/** §3. `released` follows Payments' event; `refunded` too. */
export const ORDER = stateMachine<OrderStatus>('materials_order', {
  pending_payment: ['paid', 'cancelled'],
  paid: ['confirmed', 'refunding'],
  confirmed: ['dispatched', 'refunding'],
  dispatched: ['delivered', 'refunding'],
  delivered: ['claimed', 'released', 'returning'],
  claimed: ['delivered', 'refunded'],
  // A return: settled with goods kept (or withdrawn, or replaced), or refunded in full.
  returning: ['delivered', 'refunded'],
  released: [],
  refunding: ['refunded'],
  refunded: [],
  cancelled: [],
});

export const CLAIM_STATUSES = ['open', 'rejected', 'accepted', 'refunded', 'settled'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** GST unit quantity codes (UQC) a price list sells in. */
export const PRICE_UNITS = [
  'NOS',
  'PCS',
  'BOX',
  'BAG',
  'ROL',
  'SET',
  'LTR',
  'KGS',
  'SQF',
  'SQM',
  'MTR',
] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

/** D14: the seller is paid seven days after delivery (the return window). */
export const RELEASE_AFTER_MS = 7 * 86_400_000;
/** Q6: a damage claim within 48 hours of the customer confirming delivery (SVC-5). */
export const CLAIM_WINDOW_MS = 48 * 3_600_000;
export const MAX_ORDER_LINES = 100;
export const MAX_LINE_QUANTITY = 100_000;
/**
 * The database's bounds (adaptability.md §7, R3-31): the most lines a materials order and the
 * most units a line may ever hold. `commerce.orders.max_lines` and `commerce.line.max_quantity`
 * move within them (their defaults are the constants above); the routes take up to these.
 */
export const ORDER_LINES_CEILING = 500;
/** The database's bound on a shared cart's lines; `commerce.shared_carts.max_lines` moves within it. */
export const SHARED_CART_LINES_CEILING = 500;
export const LINE_QUANTITY_CEILING = 10_000_000;
export const MAX_PROOF_PHOTOS = 10;
/** How far ahead a seller may promise delivery. */
export const MAX_PROMISE_DAYS = 60;

/** Paid, and still with the seller to do something: the seller's queue. */
export const SELLER_OPEN: readonly OrderStatus[] = ['paid', 'confirmed', 'dispatched'];
/** The seller sees an order once it is paid (C3). */
export const SELLER_VISIBLE: readonly OrderStatus[] = [
  'paid',
  'confirmed',
  'dispatched',
  'delivered',
  'claimed',
  'released',
  'refunding',
  'refunded',
  'returning',
];

/**
 * Q6, R1-52 SVC-5: until when damage is claimed. The seller's word that it delivered starts no
 * clock: claims stay open until the release (D14) unless the customer confirms the goods arrived,
 * and then for the claim window the order was delivered under (48 hours before it was a setting),
 * never past the release. Null before delivery.
 */
export function claimDeadline(order: {
  deliveredAt: Date | null;
  releaseAt: Date | null;
  acknowledgedAt: Date | null;
  claimWindowHours?: number | null;
}): Date | null {
  if (!order.deliveredAt) return null;
  const release = order.releaseAt ?? new Date(order.deliveredAt.getTime() + RELEASE_AFTER_MS);
  if (!order.acknowledgedAt) return release;
  const window = order.claimWindowHours ? order.claimWindowHours * 3_600_000 : CLAIM_WINDOW_MS;
  return new Date(Math.min(order.acknowledgedAt.getTime() + window, release.getTime()));
}

/** One frozen line of an order (C2); amounts are paise strings, as JSON keeps them. */
export interface OrderLine {
  lineNo: number;
  listItemId: string | null;
  priceItemId: string;
  variantId: string;
  sku: string;
  description: string;
  categoryId: string;
  hsn: string;
  unit: PriceUnit;
  quantity: number;
  unitPricePaise: string;
  taxablePaise: string;
  gstRateBps: number;
  gstPaise: string;
  totalPaise: string;
  /** A trade tier's discount (R1-14), only when there is one; refunds price with it too. */
  tierDiscountBps?: number;
  /**
   * Why the line was discounted (price-levels.md L6): the seller's price level, the trade tier or
   * the B2B list, with its name and discount (`tierDiscountBps`); only when there was a discount.
   */
  priceBasis?: FrozenPriceBasis;
  /**
   * Sellers' own promotions' discount on this line before GST (seller-promotions.md S5), only
   * when there is one: `taxablePaise` is already net of it, and the seller's invoice records it.
   */
  sellerDiscountPaise?: string;
  /** That discount by seller promotion: they add up to `sellerDiscountPaise`. */
  sellerShares?: Record<string, string>;
  /**
   * {Brand}-funded promotions' share of this line (promotions.md §4), only when there is one: the
   * customer paid `totalPaise` less this; a refund returns it to {Brand} (P5).
   */
  discountPaise?: string;
  /** That share by promotion: they add up to `discountPaise`. */
  promotionShares?: Record<string, string>;
  /** A sample (samples.md S1), only when it is one: never returnable, its fee refundable. */
  sample?: true;
  /**
   * The levies besides GST on this line (adaptability.md §4.2; R3-15), each with its rate, the
   * rows it came from, its label and return column, and their sum, only when one applies:
   * `totalPaise` includes them. The seller's invoice carries them (R3-16), its credit notes and
   * refunds their share, and the release the rest.
   */
  levies?: LevyLineWire[];
  levyPaise?: string;
  /**
   * The BOQ rows the line buys (boq.md B8), only when it came from one: each row's id and its
   * quantity as carted, frozen at checkout, so rows merged into one line (one tile in two rooms)
   * keep their identities into the order.
   */
  sources?: BoqLineSource[];
}

export interface ClaimLine {
  lineNo: number;
  quantity: number;
}

/** An accepted claim's line, priced as the order priced it (C6). */
export interface RefundLine extends ClaimLine {
  taxablePaise: string;
  gstPaise: string;
  totalPaise: string;
  /** Its promotions' share, going back to {Brand} (promotions.md P5); only when there is one. */
  discountPaise?: string;
  /** That share by promotion, so each gets back its own part. */
  promotionShares?: Record<string, string>;
  /**
   * The quantity's share of each of the line's levies besides GST (R3-16), in `totalPaise`, and
   * their sum; only when the line bears one.
   */
  levies?: { code: string; amountPaise: string }[];
  levyPaise?: string;
}

/**
 * C6 (R3-16): a part of a line's levies, each in proportion to its quantity and counted on the
 * quantity refunded so far, so parts refunded one after another add up to the line's exactly.
 * Nothing when the line bears none (unchanged).
 */
function refundedLevies(
  line: OrderLine,
  quantity: number,
  before: number,
): Pick<RefundLine, 'levies' | 'levyPaise'> {
  if (!line.levies?.length) return {};
  const levies = line.levies.map((l) => ({
    code: l.code,
    amountPaise: String(levyShare(BigInt(l.amountPaise), line.quantity, before, quantity)),
  }));
  return {
    levies,
    levyPaise: String(levies.reduce((acc, l) => acc + BigInt(l.amountPaise), 0n)),
  };
}

/** A line's shares by promotion; a line from before shares were kept counts as one share. */
const sharesOfLine = (line: OrderLine): [string, bigint][] => {
  const total = BigInt(line.discountPaise ?? '0');
  if (total <= 0n) return [];
  const kept = Object.entries(line.promotionShares ?? {}).map(
    ([id, v]) => [id, BigInt(v)] as [string, bigint],
  );
  return kept.length > 0 ? kept.sort(([a], [b]) => a.localeCompare(b)) : [['', total]];
};

/**
 * P5: a refunded quantity's share of each of its line's promotions: the whole of each for the
 * whole line, else in proportion to the quantity (rounded down), the customer keeping a paisa.
 */
export function refundedShares(
  line: OrderLine,
  quantity: number,
  totalPaise: bigint,
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const shares = sharesOfLine(line);
  if (quantity === line.quantity) {
    for (const [id, s] of shares) out.set(id, s);
    return out;
  }
  let room = totalPaise > 0n ? totalPaise - 1n : 0n;
  for (const [id, s] of shares) {
    const part = (s * BigInt(quantity)) / BigInt(line.quantity);
    const take = part < room ? part : room;
    room -= take;
    if (take > 0n) out.set(id, take);
  }
  return out;
}

/** The sum of a refunded quantity's shares (see `refundedShares`). */
export const refundedShare = (line: OrderLine, quantity: number, totalPaise: bigint): bigint =>
  [...refundedShares(line, quantity, totalPaise).values()].reduce((a, b) => a + b, 0n);

/**
 * What a refund's lines give back to each promotion; `''` collects shares kept before shares
 * were recorded by promotion.
 */
export function sharesByPromotion(
  lines: readonly { promotionShares?: Record<string, string>; discountPaise?: string }[],
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const l of lines) {
    const kept = Object.entries(l.promotionShares ?? {});
    if (kept.length === 0 && BigInt(l.discountPaise ?? '0') > 0n) {
      out.set('', (out.get('') ?? 0n) + BigInt(l.discountPaise!));
    }
    for (const [id, v] of kept) out.set(id, (out.get(id) ?? 0n) + BigInt(v));
  }
  return out;
}

/** What of a refund goes back to {Brand}: its lines' promotion shares. */
export const contributionOf = (lines: readonly RefundLine[] | null | undefined): bigint =>
  (lines ?? []).reduce((acc, l) => acc + BigInt(l.discountPaise ?? '0'), 0n);

const withShare = (refund: RefundLine, line: OrderLine): RefundLine => {
  const shares = refundedShares(line, refund.quantity, BigInt(refund.totalPaise));
  const total = [...shares.values()].reduce((a, b) => a + b, 0n);
  if (total <= 0n) return refund;
  const byPromotion = [...shares].filter(([id]) => id !== '');
  return {
    ...refund,
    discountPaise: String(total),
    ...(byPromotion.length > 0
      ? { promotionShares: Object.fromEntries(byPromotion.map(([id, v]) => [id, String(v)])) }
      : {}),
  };
};

/**
 * S5: a part of a line's seller discount, in proportion to the quantity: the discount of the
 * quantity refunded so far with this part, rounded down, less that of the quantity refunded
 * before it; never so much that the part keeps no taxable value.
 */
export function sellerDiscountOf(line: OrderLine, quantity: number, before = 0): bigint {
  const whole = BigInt(line.sellerDiscountPaise ?? '0');
  if (whole <= 0n || (before === 0 && quantity === line.quantity)) return whole;
  // On the cumulative quantity, so refunds of a line in parts take exactly its discount in all.
  const upTo = (n: number) => (whole * BigInt(n)) / BigInt(line.quantity);
  const part = upTo(before + quantity) - upTo(before);
  const gross = BigInt(line.unitPricePaise) * BigInt(quantity);
  const room = gross - pct(gross, BigInt(line.tierDiscountBps ?? 0)) - 1n;
  return part < room ? part : room > 0n ? room : 0n;
}

/** What a line is priced from: the price list item and the variant's catalogue facts. */
export interface LineInput {
  listItemId: string | null;
  priceItemId: string;
  variantId: string;
  sku: string;
  description: string;
  categoryId: string;
  hsn: string;
  unit: PriceUnit;
  quantity: number;
  unitPricePaise: bigint;
  gstRateBps: number;
  /** A trade tier's discount (R1-14's port; 0 until then). */
  tierDiscountBps?: number;
  /** Why it was discounted (price-levels.md L6), frozen into the order line as it is. */
  priceBasis?: FrozenPriceBasis;
  /** The seller's own promotions' discount before GST, and by promotion (S5). */
  sellerDiscountPaise?: bigint;
  sellerShares?: Record<string, string>;
  /** A seller's sample of the variant (samples.md S1): one, at its sample price, never returned. */
  sample?: boolean;
  /** The levies besides GST on its HSN at the pricing instant (R3-15); none as shipped. */
  levies?: readonly LevyCharge[];
  /** The BOQ rows it buys (boq.md B8), carried into the order line as they are. */
  sources?: readonly BoqLineSource[];
}

export interface PricedOrder {
  lines: OrderLine[];
  taxablePaise: bigint;
  gstPaise: bigint;
  /** Taxable value, GST and any levies (R3-15). */
  amountPaise: bigint;
  pricingVersion: number;
  /** The levies' sum, only when a line bears one (R3-15). */
  levyPaise?: bigint;
}

/**
 * Why a line cannot be taxed, when its GST rate or a levy's rate is missing: no GST rate for its
 * HSN is Ops' to add (`TAX_RATE_MISSING`); a levy besides GST that falls on it with no rate in the
 * unit it is sold in is Finance's (`LEVY_RATE_MISSING`; R3-15).
 */
export function lineTaxRefusal(
  sku: string,
  unit: string,
  gstRateBps: number | undefined,
): AppError {
  return gstRateBps === undefined
    ? new AppError('TAX_RATE_MISSING', 422, `No GST rate for ${sku}'s HSN; ask Ops.`)
    : new AppError(
        'LEVY_RATE_MISSING',
        422,
        `A levy on ${sku}'s HSN has no rate per ${unit}; ask Finance.`,
      );
}

/** C2: Pricing's goods line per item, summed; CGST/SGST or IGST by place of supply. */
export function priceOrder(
  items: readonly LineInput[],
  interstate: boolean,
  maxLines = MAX_ORDER_LINES,
): PricedOrder {
  if (items.length === 0 || items.length > maxLines) {
    throw new AppError('ORDER_LINES_INVALID', 422, `An order has 1 to ${maxLines} lines.`);
  }
  const priced = items.map((item) =>
    priceGoodsLine({
      unitPaise: item.unitPricePaise,
      quantity: item.quantity,
      gstRateBps: BigInt(item.gstRateBps),
      tierDiscountBps: BigInt(item.tierDiscountBps ?? 0),
      sellerDiscountPaise: item.sellerDiscountPaise ?? 0n,
      interstate,
      ...(item.levies?.length ? { levies: item.levies, uqc: item.unit } : {}),
    }),
  );
  const totals = sumLines(priced);
  const lines = items.map((item, i): OrderLine => {
    const p = priced[i]!;
    return {
      lineNo: i + 1,
      listItemId: item.listItemId,
      priceItemId: item.priceItemId,
      variantId: item.variantId,
      sku: item.sku,
      description: item.description,
      categoryId: item.categoryId,
      hsn: item.hsn,
      unit: item.unit,
      quantity: item.quantity,
      unitPricePaise: String(item.unitPricePaise),
      taxablePaise: String(p.taxablePaise),
      gstRateBps: item.gstRateBps,
      gstPaise: String(p.gstPaise),
      totalPaise: String(p.totalPaise),
      ...(item.tierDiscountBps ? { tierDiscountBps: item.tierDiscountBps } : {}),
      ...(item.priceBasis ? { priceBasis: { ...item.priceBasis } } : {}),
      ...(item.sellerDiscountPaise && item.sellerDiscountPaise > 0n
        ? {
            sellerDiscountPaise: String(item.sellerDiscountPaise),
            ...(item.sellerShares ? { sellerShares: item.sellerShares } : {}),
          }
        : {}),
      ...(item.sample ? { sample: true as const } : {}),
      ...(p.levies
        ? { levies: p.levies.map(levyLineWire), levyPaise: String(p.levyPaise ?? 0n) }
        : {}),
      ...(item.sources?.length ? { sources: item.sources.map((s) => ({ ...s })) } : {}),
    };
  });
  return {
    lines,
    taxablePaise: totals.taxablePaise,
    gstPaise: totals.gstPaise,
    amountPaise: totals.totalPaise,
    pricingVersion: PRICING_VERSION,
    ...(totals.levyPaise === undefined ? {} : { levyPaise: totals.levyPaise }),
  };
}

/**
 * Q6, C6: the refund for the accepted quantities, each priced by the same goods-line formula
 * at the line's unit price; a whole line refunds exactly what it cost.
 */
export function refundLines(
  lines: readonly OrderLine[],
  accepted: readonly ClaimLine[],
  interstate: boolean,
  /** What of each line was refunded before (S5): its seller discount is taken cumulatively. */
  before: readonly ClaimLine[] = [],
): RefundLine[] {
  const seen = new Set<number>();
  return accepted.map((claim) => {
    const line = lines.find((l) => l.lineNo === claim.lineNo);
    if (!line || seen.has(claim.lineNo)) {
      throw new AppError('CLAIM_LINES_INVALID', 422, `No line ${claim.lineNo} to refund.`);
    }
    seen.add(claim.lineNo);
    const earlier = before
      .filter((b) => b.lineNo === claim.lineNo)
      .reduce((acc, b) => acc + b.quantity, 0);
    const left = line.quantity - earlier;
    if (!Number.isInteger(claim.quantity) || claim.quantity < 1 || claim.quantity > left) {
      throw new AppError(
        'CLAIM_LINES_INVALID',
        422,
        `Line ${claim.lineNo} has ${left}; claim 1 to ${left}.`,
      );
    }
    if (claim.quantity === line.quantity) {
      return withShare(
        {
          ...claim,
          taxablePaise: line.taxablePaise,
          gstPaise: line.gstPaise,
          totalPaise: line.totalPaise,
          ...refundedLevies(line, claim.quantity, 0),
        },
        line,
      );
    }
    // A part is priced by the goods-line formula as the line was, and takes its share of the
    // line's levies (R3-16), so its total is its taxable value, GST and levies.
    const p = priceGoodsLine({
      unitPaise: BigInt(line.unitPricePaise),
      quantity: claim.quantity,
      gstRateBps: BigInt(line.gstRateBps),
      tierDiscountBps: BigInt(line.tierDiscountBps ?? 0),
      sellerDiscountPaise: sellerDiscountOf(line, claim.quantity, earlier),
      interstate,
    });
    const levied = refundedLevies(line, claim.quantity, earlier);
    return withShare(
      {
        ...claim,
        taxablePaise: String(p.taxablePaise),
        gstPaise: String(p.gstPaise),
        totalPaise: String(p.totalPaise + BigInt(levied.levyPaise ?? '0')),
        ...levied,
      },
      line,
    );
  });
}

/**
 * Each line's taxable value, GST and levies (R3-16) after what a settled claim refunded (C6). A
 * line without levies has none.
 */
export function netLines(
  lines: readonly OrderLine[],
  refunded: readonly RefundLine[] = [],
  /** FG-05: what issued debit notes added to each line (gst-documents.md D2); none by default. */
  debited: readonly { lineNo: number; taxablePaise: bigint; gstPaise: bigint }[] = [],
): {
  lineNo: number;
  categoryId: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  levies: ReleaseLevy[];
}[] {
  return lines.map((line) => {
    const back = refunded.find((r) => r.lineNo === line.lineNo);
    const more = debited.find((d) => d.lineNo === line.lineNo);
    return {
      lineNo: line.lineNo,
      categoryId: line.categoryId,
      taxablePaise:
        BigInt(line.taxablePaise) - BigInt(back?.taxablePaise ?? '0') + (more?.taxablePaise ?? 0n),
      gstPaise: BigInt(line.gstPaise) - BigInt(back?.gstPaise ?? '0') + (more?.gstPaise ?? 0n),
      levies: (line.levies ?? []).map((l) => ({
        code: l.code,
        label: levyLabelOf(l),
        returnColumn: levyColumnOf(l),
        amountPaise:
          BigInt(l.amountPaise) -
          BigInt(back?.levies?.find((b) => b.code === l.code)?.amountPaise ?? '0'),
      })),
    };
  });
}

/** Q9: the commission summed per line at each line's rate. */
export function commissionOf(lines: readonly { taxablePaise: bigint; bps: bigint }[]): bigint {
  return lines.reduce((acc, line) => acc + pct(line.taxablePaise, line.bps), 0n);
}

/** What a seller's release depends on (Network and Payments). */
export interface SellerTaxFacts {
  orgId: string;
  legalName: string;
  gstin: string;
  gstStateCode: string;
  registeredAddress: string | null;
  individualOrHuf: boolean;
  hasPan: boolean;
}

export interface OrderBreakdown {
  payeeRef: string;
  payeeKind: 'vendor' | 'seller';
  gstClassification: 'registered' | 'unregistered';
  supplyPaise: bigint;
  supplyTaxablePaise: bigint;
  gst95Paise: bigint;
  platformFeePaise: bigint;
  platformFeeGstPaise: bigint;
  commissionPaise: bigint;
  commissionGstPaise: bigint;
  tdsPaise: bigint;
  tdsExemptReason?: 'below_5_lakh_individual';
  tcsCgstPaise: bigint;
  tcsSgstPaise: bigint;
  tcsIgstPaise: bigint;
  /** The settings rows its rates came from (configuration.md C3). */
  settingRefs?: readonly SettingRef[];
  /** Each withholding head (adaptability.md §4.3); the TDS and TCS fields are two of them. */
  withholdings?: readonly PricedWithholding[];
  /** The supply's levies besides GST by code (adaptability.md §4.2, R3-16); none without one. */
  levies?: readonly ReleaseLevy[];
  customerStateCode?: string;
  payeeStateCode?: string;
  /**
   * The platform's fee on this release, when it is not the platform fee: a marketplace order's
   * freight (marketplace-orders.md Q6), invoiced under its own SAC and description.
   */
  platformFeeSacCode?: string;
  platformFeeDescription?: string;
}

/** A marketplace order's freight, the platform's supply, released to it with the seller's share. */
export interface ReleaseFee {
  feePaise: bigint;
  feeGstPaise: bigint;
  sacCode: string;
  description: string;
}

/**
 * §4, C6: Pricing's release breakdown for what the hold still holds: the order's lines net of a
 * settled claim, TCS and TDS on that net taxable value, the commission per line, and a marketplace
 * order's freight as the platform's fee. The goods invoice was issued at dispatch, so no supplier
 * fields go with it (Payments checks the supply against the invoice less its credit notes, C7).
 */
export function priceOrderRelease(input: {
  lines: readonly OrderLine[];
  refunded: readonly RefundLine[];
  /** FG-05: issued debit notes' additions by line; the hold was topped up by as much. */
  debited?: readonly { lineNo: number; taxablePaise: bigint; gstPaise: bigint }[] | undefined;
  commissionBps: ReadonlyMap<number, bigint>;
  seller: SellerTaxFacts;
  grossThisYearPaise: bigint;
  siteStateCode: string;
  heldPaise: bigint;
  fee?: ReleaseFee | undefined;
  /** The statutory rates at the release's instant (Pricing's settings). */
  tax: TaxParams;
}): OrderBreakdown {
  const net = netLines(input.lines, input.refunded, input.debited);
  const taxable = net.reduce((acc, l) => acc + l.taxablePaise, 0n);
  const gst = net.reduce((acc, l) => acc + l.gstPaise, 0n);
  // R3-16: the lines' levies by code, net of what was refunded; the seller's, in its supply.
  const levies = levyTotals(net.flatMap((l) => l.levies));
  const commission = commissionOf(
    net.map((l) => ({
      taxablePaise: l.taxablePaise,
      bps: input.commissionBps.get(l.lineNo) ?? 0n,
    })),
  );
  const priced = releaseBreakdown({
    payeeRef: input.seller.orgId,
    payeeKind: 'seller',
    gstClassification: 'registered',
    taxablePaise: taxable,
    supplyGstPaise: gst,
    ...(levies.length ? { supplyLevies: levies } : {}),
    commissionBps: 0n,
    commissionPaise: commission,
    ...(input.fee
      ? { fee: { feePaise: input.fee.feePaise, feeGstPaise: input.fee.feeGstPaise } }
      : {}),
    interstate: input.seller.gstStateCode !== input.siteStateCode,
    tax: input.tax,
    payee: {
      hasPan: input.seller.hasPan,
      individualOrHuf: input.seller.individualOrHuf,
      grossThisYearPaise: input.grossThisYearPaise,
    },
  });
  // C6: exactly what the hold still holds, or nothing is released.
  if (priced.releasablePaise !== input.heldPaise) {
    throw new AppError(
      'RELEASE_MISMATCH',
      500,
      `The release (${priced.releasablePaise}) does not match the hold (${input.heldPaise}).`,
    );
  }
  return {
    ...priced.breakdown,
    customerStateCode: input.siteStateCode,
    payeeStateCode: input.seller.gstStateCode,
    ...(input.fee && input.fee.feePaise > 0n
      ? { platformFeeSacCode: input.fee.sacCode, platformFeeDescription: input.fee.description }
      : {}),
  };
}

/** Levies summed by code, in the order first seen, leaving out those refunded in full. */
function levyTotals(levies: readonly ReleaseLevy[]): ReleaseLevy[] {
  const out = new Map<string, ReleaseLevy>();
  for (const l of levies) {
    const seen = out.get(l.code);
    out.set(l.code, seen ? { ...seen, amountPaise: seen.amountPaise + l.amountPaise } : l);
  }
  return [...out.values()].filter((l) => l.amountPaise !== 0n);
}

/**
 * The scopes for a line's commission (Q9) and its trade tier's discount (trade-accounts.md T4):
 * the seller, then its category upwards, then default.
 */
export const commissionScopes = (sellerOrgId: string, categoryPath: readonly string[]) =>
  ruleScopes({ partyOrgId: sellerOrgId, categoryPath });

/** The IST date of a moment, `YYYY-MM-DD`. */
export const istDate = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
