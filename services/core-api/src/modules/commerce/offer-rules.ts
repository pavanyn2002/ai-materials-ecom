// Offers and the buy box (docs/design/offers.md §1, §3): who may win a variant's buy box and the
// documented order the winner is picked in (O4, O5), the low-stock step (O7), an offer's own
// checks (O2, O10) and the states of locations and reservations. Pure, so tested without a
// database.
import { stateMachine } from '@platform/kernel';
import { priceGoodsLine, type LevyCharge } from '../pricing';
import { LINE_QUANTITY_CEILING, MAX_LINE_QUANTITY, type PriceUnit } from './rules';

export const MAX_STOCK = 10_000_000;
export const MAX_LEAD_DAYS = 60;
/**
 * The database's bound on an offer's lead days (adaptability.md §7, R3-31):
 * `commerce.offers.max_lead_days` moves within it (its default is the 60 above).
 */
export const LEAD_DAYS_CEILING = 365;
/** What a city-wide price-list row (R1-11) and a blank cell take: delivery the next day. */
export const DEFAULT_LEAD_DAYS = 1;
/** Q6: a seller's rating counts from this many published reviews; fewer is neutral. */
export const MIN_RATED_REVIEWS = 3;
/** Q6: the neutral rating in tenths of a star, the middle of 1 to 5. */
export const NEUTRAL_RATING_TENTHS = 30;
/** Q4: how long a checkout holds stock unless it asks for longer, and the most it may ask. */
export const DEFAULT_HOLD_MINUTES = 30;
export const MAX_HOLD_MINUTES = 120;
/** The buy box reads at most this many of a variant's active offers, cheapest first. */
export const MAX_BUY_BOX_CANDIDATES = 500;
/** A location's code: the seller's own, the file sync's key (O1). */
export const LOCATION_CODE = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
export const PINCODE = /^[1-9]\d{5}$/;

export const OFFER_STATUSES = ['active', 'withdrawn'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const LOCATION_STATUSES = ['active', 'closed'] as const;
export type LocationStatus = (typeof LOCATION_STATUSES)[number];
/** §3: a closed location's offers leave the buy box until it reopens. */
export const LOCATION = stateMachine<LocationStatus>('seller_location', {
  active: ['closed'],
  closed: ['active'],
});

export const RESERVATION_STATUSES = ['held', 'released', 'sold'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
/** §3, O6: held, then released or sold, never both. */
export const RESERVATION = stateMachine<ReservationStatus>('stock_reservation', {
  held: ['released', 'sold'],
  // TD-07: a lapsed hold whose payment arrived late is taken again under the offer's lock, when
  // the stock is still there (`stock.retakeIn`), and sold in the same transaction.
  released: ['held'],
  sold: [],
});

/**
 * `restocked`: sold units back on the shelf, a marketplace order cancelled before it left.
 * `received`, `damaged`, `counted`: the seller's reasoned adjustments (§3.1, TD-08a), each with
 * its reason and actor; `counted` sets on hand like `set` and confirms the count.
 * `transfer_out`, `transfer_in`, `transfer_cancelled`, `transfer_reversed`: a branch transfer's
 * units leaving the source, arriving at the destination, back at the source when it is cancelled,
 * and both sides undone by its reversal (branch-transfers.md B4 to B7, TD-21); `ref` names it.
 */
export const MOVEMENT_KINDS = [
  'set',
  'reserved',
  'released',
  'sold',
  'restocked',
  'received',
  'damaged',
  'counted',
  'transfer_out',
  'transfer_in',
  'transfer_cancelled',
  'transfer_reversed',
] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
/**
 * `pos` and `pos_return`: the seller's counter (seller-pos.md P4, P8). `sync` is the file sync,
 * `api` the seller API and `tally` a Tally import (§3.1, TD-08a); `edit` Seller Hub or Ops.
 * `transfer`: a branch transfer between the seller's own addresses (TD-21).
 */
export const MOVEMENT_SOURCES = [
  'sync',
  'edit',
  'checkout',
  'expiry',
  'cancellation',
  'pos',
  'pos_return',
  'api',
  'tally',
  'transfer',
] as const;
export type MovementSource = (typeof MOVEMENT_SOURCES)[number];

/** O4: every reason an offer cannot win, in this order. */
export const EXCLUSION_REASONS = [
  'offer_withdrawn',
  'location_closed',
  'seller_ineligible',
  'variant_unavailable',
  'not_serviceable',
  'below_minimum',
  'above_maximum',
  'out_of_stock',
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

/** An offer as the buy box weighs it, with the facts read from Network, Reviews and Logistics. */
export interface BuyBoxCandidate {
  offerId: string;
  sellerOrgId: string;
  /** Per unit, excluding GST. */
  pricePaise: bigint;
  minQuantity: number;
  maxQuantity: number | null;
  stockTracked: boolean;
  /** On hand less reserved; ignored when stock is not tracked. */
  available: number;
  leadDays: number;
  /** Days in transit to the buyer, or null when the offer does not deliver there. */
  transitDays: number | null;
  offerActive: boolean;
  /** Open, or a city-wide offer with no location. */
  locationActive: boolean;
  sellerEligible: boolean;
  variantSellable: boolean;
  rating: { average: number | null; count: number };
  /**
   * Freight (excluding GST) for the asked quantity to the customer's PIN code
   * (storefront-gaps.md G4): 0 for a seller's own delivery; absent or null when not quoted.
   */
  freightPaise?: bigint | null | undefined;
  /**
   * G4: for an offer left unquoted while others were quoted, the highest freight seen, so a
   * skipped quote is never an advantage; ranks it, never shown.
   */
  estimatedFreightPaise?: bigint | undefined;
}

export type Ranked<T extends BuyBoxCandidate> = T & {
  deliveryDays: number;
  ratingTenths: number;
  landedPaise: bigint;
};

/** The city a listing's facts are for until there is more than one (R3-01). */
export const LISTING_CITY = 'Bengaluru';
/** G4: freight is asked a batch at a time, cheapest first, up to the cap. */
export const FREIGHT_QUOTES = 5;
export const MAX_FREIGHT_QUOTES = 15;

export interface BuyBox<T extends BuyBoxCandidate = BuyBoxCandidate> {
  winner: Ranked<T> | null;
  others: Ranked<T>[];
  excluded: { offer: T; reasons: ExclusionReason[] }[];
}

/** Q6: when a rating counts, and what stands in before it does (settings; these by default). */
export interface RatingRule {
  minReviews: number;
  neutralTenths: number;
}
const SHIPPED_RATING: RatingRule = {
  minReviews: MIN_RATED_REVIEWS,
  neutralTenths: NEUTRAL_RATING_TENTHS,
};

/** Q6: the rating in tenths of a star once a seller has enough reviews; neutral before. */
export const ratingTenths = (
  rating: { average: number | null; count: number },
  rule: RatingRule = SHIPPED_RATING,
): number =>
  rating.count >= rule.minReviews && rating.average !== null
    ? Math.round(rating.average * 10)
    : rule.neutralTenths;

/** O4: why this offer cannot serve this quantity; empty when it can. */
export function exclusionReasons(offer: BuyBoxCandidate, quantity: number): ExclusionReason[] {
  const failed: Record<ExclusionReason, boolean> = {
    offer_withdrawn: !offer.offerActive,
    location_closed: !offer.locationActive,
    seller_ineligible: !offer.sellerEligible,
    variant_unavailable: !offer.variantSellable,
    not_serviceable: offer.transitDays === null,
    below_minimum: quantity < offer.minQuantity,
    // With no maximum of its own, an offer serves up to the database's bound; the line limit in
    // force (`commerce.line.max_quantity`) is checked where a quantity is taken.
    above_maximum: quantity > (offer.maxQuantity ?? LINE_QUANTITY_CEILING),
    out_of_stock: offer.stockTracked && offer.available < quantity,
  };
  return EXCLUSION_REASONS.filter((reason) => failed[reason]);
}

/** What the documented order compares. */
export interface Comparable {
  offerId: string;
  pricePaise: bigint;
  /**
   * The price per unit with its freight to the customer's PIN code (storefront-gaps.md G4);
   * the price alone when no freight is known.
   */
  landedPaise?: bigint;
  deliveryDays: number;
  ratingTenths: number;
  stockTracked: boolean;
  available: number;
}

/** Untracked stock says it is always available: deeper than any count. */
const depth = (offer: Pick<Comparable, 'stockTracked' | 'available'>) =>
  offer.stockTracked ? offer.available : Number.POSITIVE_INFINITY;

/**
 * O5, the documented order: the lower price, then the earlier delivery, the higher rating, the
 * deeper stock, and last the lower offer id, so no two offers ever tie.
 * `/policies/ranking` on the web states this order (compliance.md K4, TC-01 CP5): change both.
 */
export function compareOffers(a: Comparable, b: Comparable): number {
  const [la, lb] = [a.landedPaise ?? a.pricePaise, b.landedPaise ?? b.pricePaise];
  if (la !== lb) return la < lb ? -1 : 1;
  if (a.pricePaise !== b.pricePaise) return a.pricePaise < b.pricePaise ? -1 : 1;
  if (a.deliveryDays !== b.deliveryDays) return a.deliveryDays < b.deliveryDays ? -1 : 1;
  if (a.ratingTenths !== b.ratingTenths) return a.ratingTenths > b.ratingTenths ? -1 : 1;
  const [da, db] = [depth(a), depth(b)];
  if (da !== db) return da > db ? -1 : 1;
  return a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0;
}

/** G4: the price per unit with this quantity's freight spread over it (rounded up). */
export function landedPaise(
  offer: {
    pricePaise: bigint;
    freightPaise?: bigint | null | undefined;
    estimatedFreightPaise?: bigint | undefined;
  },
  quantity: number,
): bigint {
  const freight = offer.freightPaise ?? offer.estimatedFreightPaise;
  if (freight === undefined) return offer.pricePaise;
  const units = BigInt(Math.max(quantity, 1));
  return offer.pricePaise + (freight + units - 1n) / units;
}

/** Reasons that only say this quantity or this moment's stock does not fit (M4). */
const MOMENTARY = new Set<ExclusionReason>(['out_of_stock', 'below_minimum', 'above_maximum']);

/** Only this quantity or this moment's stock stand in the offer's way. */
export const onlyMomentary = (reasons: readonly ExclusionReason[]): boolean =>
  reasons.every((r) => MOMENTARY.has(r));

/** G2: an offer that could sell (only stock or the quantity stand in its way). */
export const couldSell = (offer: BuyBoxCandidate): boolean =>
  onlyMomentary(exclusionReasons(offer, offer.minQuantity));

/** O4, O5: the eligible offers in the documented order (the first wins) and the excluded. */
export function rankBuyBox<T extends BuyBoxCandidate>(
  candidates: readonly T[],
  quantity: number,
  rating: RatingRule = SHIPPED_RATING,
): BuyBox<T> {
  const excluded: BuyBox<T>['excluded'] = [];
  const eligible: Ranked<T>[] = [];
  for (const offer of candidates) {
    const reasons = exclusionReasons(offer, quantity);
    if (reasons.length > 0) {
      excluded.push({ offer, reasons });
      continue;
    }
    eligible.push({
      ...offer,
      deliveryDays: offer.leadDays + (offer.transitDays ?? 0),
      ratingTenths: ratingTenths(offer.rating, rating),
      landedPaise: landedPaise(offer, quantity),
    });
  }
  const [winner = null, ...others] = eligible.sort(compareOffers);
  excluded.sort((a, b) => (a.offer.offerId < b.offer.offerId ? -1 : 1));
  return { winner, others, excluded };
}

/** What the low-stock step reads of an offer. */
export interface StockLevel {
  stockTracked: boolean;
  stockOnHand: number;
  lowStockThreshold: number | null;
  lowStockAlertedAt: Date | null;
}

/**
 * O7: `alert` when on hand is at or below the threshold and no alert is out; `reset` once it is
 * above again (or there is no threshold any more); null when nothing changes.
 */
export function lowStockStep(level: StockLevel): 'alert' | 'reset' | null {
  const armed = level.stockTracked && level.lowStockThreshold !== null;
  const low = armed && level.stockOnHand <= level.lowStockThreshold!;
  if (low && !level.lowStockAlertedAt) return 'alert';
  if (!low && level.lowStockAlertedAt) return 'reset';
  return null;
}

/** An offer's whole state as a save or a file row gives it (offers.md §4). */
export interface OfferTerms {
  pricePaise: bigint;
  mrpPaise: bigint | null;
  unit: PriceUnit;
  leadDays: number;
  minQuantity: number;
  maxQuantity: number | null;
  /** Units on hand when tracked; null means untracked (always available). */
  stock: number | null;
  lowStockThreshold: number | null;
  status: OfferStatus;
}

export interface OfferProblem {
  field: string;
  code: string;
  message: string;
}

const whole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/**
 * A goods line with GST as Pricing prices it at checkout (pricing.md §4), for what the apps show
 * (R2-73: they never work GST out themselves); null without a GST rate. With the levies besides
 * GST its HSN bears in its unit (adaptability.md §4.2, R3-16) the total includes them, as the
 * cart's does; null when one cannot be priced in that unit, so no price is shown without it.
 */
export function withGst(
  unitPaise: bigint,
  gstRateBps: number | null,
  quantity = 1,
  levies?: readonly LevyCharge[] | null,
  uqc?: string,
): { gstPaise: bigint; totalPaise: bigint; levyPaise?: bigint } | null {
  if (gstRateBps === null || levies === null) return null;
  const { gstPaise, totalPaise, levyPaise } = priceGoodsLine({
    unitPaise,
    quantity,
    gstRateBps: BigInt(gstRateBps),
    interstate: false,
    ...(levies?.length ? { levies, uqc } : {}),
  });
  return levyPaise === undefined ? { gstPaise, totalPaise } : { gstPaise, totalPaise, levyPaise };
}

/**
 * O10 (Legal Metrology: an MRP includes every tax): one unit's price as checkout charges it, with
 * GST (the price alone without a rate) and, since R3-16, the levies besides GST its HSN bears in
 * its unit then. A levy that cannot be priced in the unit (`null`) adds nothing here: the offer is
 * not sold, and shows no price, until its rate exists; Ops' and sellers' lists flag it above the
 * MRP once it does (`offersOut`).
 */
export function mrpPrice(
  unitPaise: bigint,
  gstRateBps: number | null | undefined,
  levies: readonly LevyCharge[] | null | undefined,
  unit: string,
): { totalPaise: bigint; levied: boolean } {
  const priced = withGst(unitPaise, gstRateBps ?? 0, 1, levies ?? undefined, unit)!;
  return { totalPaise: priced.totalPaise, levied: priced.levyPaise !== undefined };
}

/** Pricing's levies on an HSN in a unit at a moment (`CommercePorts.levyCharges`). */
export type LevyChargesPort = (
  hsn: string,
  uqc: string,
  at: Date,
) => Promise<readonly LevyCharge[] | undefined>;

/**
 * The levies the MRP check (O10) adds, asked of Pricing once per HSN and unit however many offers,
 * file rows or bid lines ask (no query per row): [] when none falls on it (or without Pricing),
 * null when one cannot be priced in the unit. One lookup serves one request, at one moment.
 */
export function mrpLevies(
  port: LevyChargesPort | undefined,
  at: Date,
): (hsn: string, unit: string) => Promise<readonly LevyCharge[] | null> {
  const asked = new Map<string, Promise<readonly LevyCharge[] | null>>();
  return (hsn, unit) => {
    if (!port) return Promise.resolve([]);
    const key = `${hsn}|${unit}`;
    const known = asked.get(key);
    if (known) return known;
    const found = port(hsn, unit, at).then((charges) => charges ?? null);
    asked.set(key, found);
    return found;
  };
}

/**
 * O2, O10: every problem with an offer's terms. `gstRateBps` is the variant's rate and `levies`
 * the levies besides GST on its HSN in the offer's unit (R3-16; `mrpLevies`): the MRP is held
 * against the price with GST and levies (`mrpPrice`), or the price alone without a rate;
 * `reserved` is what checkouts hold now, below which stock may not go.
 */
export function offerProblems(
  terms: OfferTerms,
  context: {
    gstRateBps: number | undefined;
    /** The levies besides GST on the HSN in `terms.unit` (R3-16); absent or [] when none. */
    levies?: readonly LevyCharge[] | null | undefined;
    reserved: number;
    maxLeadDays?: number | undefined;
    /** The most units on a line (`commerce.line.max_quantity`); today's 100,000 by default. */
    maxQuantity?: number | undefined;
  },
): OfferProblem[] {
  const maxLeadDays = context.maxLeadDays ?? MAX_LEAD_DAYS;
  const maxQuantity = context.maxQuantity ?? MAX_LINE_QUANTITY;
  const problems: OfferProblem[] = [];
  const add = (field: string, code: string, message: string) =>
    problems.push({ field, code, message });
  if (terms.pricePaise <= 0n) add('price', 'price_invalid', 'The price is above zero.');
  if (terms.mrpPaise !== null && terms.mrpPaise <= 0n) {
    add('mrp', 'mrp_invalid', 'The MRP is above zero, or left out.');
  } else if (terms.mrpPaise !== null && terms.pricePaise > 0n) {
    const priced = mrpPrice(terms.pricePaise, context.gstRateBps, context.levies, terms.unit);
    if (priced.totalPaise > terms.mrpPaise) {
      const taxes = priced.levied ? 'GST and levies' : 'GST';
      add(
        'mrp',
        'above_mrp',
        `The price with ${taxes} (${priced.totalPaise} paise) is above the MRP.`,
      );
    }
  }
  if (!whole(terms.leadDays, 0, maxLeadDays)) {
    add('lead_days', 'lead_days_invalid', `Lead days are a whole number from 0 to ${maxLeadDays}.`);
  }
  const minimumOk = whole(terms.minQuantity, 1, maxQuantity);
  if (!minimumOk) {
    add(
      'min_quantity',
      'min_quantity_invalid',
      `The minimum is a whole number from 1 to ${maxQuantity}.`,
    );
  }
  if (terms.maxQuantity !== null) {
    if (!whole(terms.maxQuantity, 1, maxQuantity)) {
      add(
        'max_quantity',
        'max_quantity_invalid',
        `The maximum is a whole number from 1 to ${maxQuantity}, or left out.`,
      );
    } else if (minimumOk && terms.maxQuantity < terms.minQuantity) {
      add('max_quantity', 'max_below_min', 'The maximum is at least the minimum.');
    }
  }
  if (terms.stock !== null && !whole(terms.stock, 0, MAX_STOCK)) {
    add('stock', 'stock_invalid', `Stock is a whole number from 0 to ${MAX_STOCK}, or left out.`);
  } else if ((terms.stock ?? 0) < context.reserved) {
    add(
      'stock',
      'stock_below_reserved',
      `${context.reserved} units are held by checkouts; stock stays tracked and at least that until they finish.`,
    );
  }
  if (terms.lowStockThreshold !== null) {
    if (!whole(terms.lowStockThreshold, 0, MAX_STOCK)) {
      add(
        'low_stock_at',
        'low_stock_at_invalid',
        `The low-stock level is a whole number from 0 to ${MAX_STOCK}, or left out.`,
      );
    } else if (terms.stock === null) {
      add('low_stock_at', 'low_stock_untracked', 'A low-stock level needs stock to be tracked.');
    }
  }
  return problems;
}
