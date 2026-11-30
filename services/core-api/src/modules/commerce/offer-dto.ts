// How offers, locations, stock movements and the buy box look on the wire (docs/design/offers.md
// §4). Paise are strings; stock counts are for the seller and Ops only (Q11).
import type { Clock } from '@platform/kernel';
import { IsoDate, Paise } from '@platform/http';
import { z } from 'zod';
import { Id, When } from './dto';
import type { BuyBoxOffer } from './buy-box';
import type { Locations } from './locations';
import { isLow, type ShownStock, type StaleTerm } from './offers';
import {
  EXCLUSION_REASONS,
  LOCATION_STATUSES,
  LEAD_DAYS_CEILING,
  MAX_STOCK,
  MOVEMENT_KINDS,
  MOVEMENT_SOURCES,
  OFFER_STATUSES,
  withGst,
  type BuyBox,
  type OfferTerms,
  type Ranked,
} from './offer-rules';
import { PRIOR_PRICE_BASES, type PriorPrice } from './prior-price-rules';
import { stockFreshnessLimits } from './settings';
import {
  ADJUSTMENT_KINDS,
  CONNECTORS,
  REASON_MAX,
  REASON_MIN,
  STOCK_FRESHNESS,
  STOCK_SOURCES,
  stockFreshness,
} from './stock-rules';
import type { ConnectorSync } from './stock-syncs';
import type { LevyCharge } from '../pricing';
import type { SettingsReader } from '../settings';
import type { CommercePorts } from './ports';
import { istDate, LINE_QUANTITY_CEILING, PRICE_UNITS } from './rules';
import type { Location, Movement, Offer } from './schema';

const PositivePaise = z.string().regex(/^[1-9]\d{0,12}$/, 'a positive whole number of paise');

export const ProblemDto = z.object({ field: z.string(), code: z.string(), message: z.string() });

export const LocationDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  code: z.string(),
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  /** Its service area until Logistics (Q2). */
  city: z.string(),
  stateCode: z.string(),
  pincode: z.string(),
  /** Who the carrier asks for at a pickup (marketplace-orders.md Q13); null until given. */
  pickupContact: z.object({ name: z.string(), phone: z.string() }).nullable(),
  status: z.enum(LOCATION_STATUSES),
  updatedAt: When,
});

export const locationOut = (l: Location): z.infer<typeof LocationDto> => ({
  id: l.id,
  sellerOrgId: l.sellerOrgId,
  code: l.code,
  name: l.name,
  line1: l.line1,
  line2: l.line2,
  city: l.city,
  stateCode: l.stateCode,
  pincode: l.pincode,
  pickupContact:
    l.contactName && l.contactPhone ? { name: l.contactName, phone: l.contactPhone } : null,
  status: l.status,
  updatedAt: l.updatedAt.toISOString(),
});

const Text = (max: number) => z.string().trim().min(1).max(max);
const Pincode = z.string().regex(/^[1-9]\d{5}$/, 'six digits');
/** A pickup contact: a name and a ten-digit mobile number; null takes it off. */
const PickupContact = z
  .object({
    name: Text(100),
    phone: z.string().regex(/^[6-9]\d{9}$/, 'a 10-digit mobile number'),
  })
  .nullable();

export const NewLocationBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/, 'letters, digits and hyphens'),
  name: Text(100),
  line1: Text(200),
  line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(2).max(100),
  stateCode: z.string().regex(/^[A-Z]{2}$/, 'two capital letters'),
  pincode: Pincode,
  pickupContact: PickupContact.optional(),
});

export const LocationChangeBody = z
  .object({
    name: Text(100).optional(),
    line1: Text(200).optional(),
    line2: z.string().trim().max(200).nullable().optional(),
    pincode: Pincode.optional(),
    pickupContact: PickupContact.optional(),
    status: z.enum(LOCATION_STATUSES).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Change something.');

export const OfferDto = z.object({
  id: z.string(),
  sellerOrgId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  /** Null for a city-wide offer (R1-11's price list). */
  locationId: z.string().nullable(),
  locationCode: z.string().nullable(),
  city: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise.nullable(),
  unit: z.enum(PRICE_UNITS),
  leadDays: z.number().int(),
  minQuantity: z.number().int(),
  maxQuantity: z.number().int().nullable(),
  stock: z.object({
    tracked: z.boolean(),
    onHand: z.number().int(),
    reserved: z.number().int(),
    /** On hand less reserved; null when not tracked (always available). */
    available: z.number().int().nullable(),
  }),
  /**
   * §3.1 (TD-08a): when on hand was last counted, by which source, and when that count reached
   * us; null until a count is recorded, and while untracked. Sales and edits do not change it.
   */
  stockCounted: z
    .object({ observedAt: When, source: z.enum(STOCK_SOURCES), syncedAt: When })
    .nullable(),
  /**
   * §3.1 (TD-08b): that count read now under the limits in force (`commerce.stock.fresh_hours.*`):
   * `confirmed`, `stale` (count it again), `unconfirmed` (tracked, never counted) or `untracked`;
   * buyers see the same.
   */
  stockFreshness: z.enum(STOCK_FRESHNESS),
  lowStockThreshold: z.number().int().nullable(),
  /** Tracked, at or below its threshold (O7). */
  lowStock: z.boolean(),
  status: z.enum(OFFER_STATUSES),
  /** Ops took it down (marketplace-operations.md M2): off sale until they restore it. */
  blocked: z.object({ at: When, reason: z.string() }).nullable(),
  /** One unit with GST as checkout prices it (R2-73); null while Pricing has no rate. */
  priceWithGstPaise: Paise.nullable(),
  /**
   * What the listing should fix (seller-hub.md S6): `above_mrp` when it declares no MRP and its
   * price with GST is above the catalogue's (O10 holds a declared one at save).
   */
  problems: z.array(z.enum(['above_mrp'])),
  updatedAt: When,
});
export type OfferView = z.infer<typeof OfferDto>;

/** An offer's whole state (§4): what is left out takes its default. */
export const OfferTermsBody = z.object({
  pricePaise: PositivePaise,
  mrpPaise: PositivePaise.nullable().optional(),
  unit: z.enum(PRICE_UNITS),
  leadDays: z.number().int().min(0).max(LEAD_DAYS_CEILING).optional(),
  minQuantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING).optional(),
  maxQuantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING).nullable().optional(),
  /** Units on hand; null or left out when not tracked. */
  stock: z.number().int().min(0).max(MAX_STOCK).nullable().optional(),
  lowStockThreshold: z.number().int().min(0).max(MAX_STOCK).nullable().optional(),
  status: z.enum(OFFER_STATUSES).optional(),
});
export const OfferBody = OfferTermsBody.extend({
  variantId: Id('var'),
  locationId: Id('slo'),
  /**
   * §3.1 (TD-08a): what Seller Hub's form showed: the on hand it displayed (null: untracked)
   * and when it was drawn. A `stock` equal to it keeps the offer's own on hand (a sale since is
   * never undone); a different one is a count as of `shownAt`.
   */
  stockShown: z.number().int().min(0).max(MAX_STOCK).nullable().optional(),
  shownAt: z.iso.datetime({ offset: true }).optional(),
});

/** §3.1: the form's echo of the offer as the save takes it; undefined when none was sent. */
export const shownOf = (body: {
  stockShown?: number | null | undefined;
  shownAt?: string | undefined;
}): ShownStock | undefined =>
  body.stockShown === undefined
    ? undefined
    : {
        stock: body.stockShown,
        at: body.shownAt === undefined ? undefined : new Date(body.shownAt),
      };

/** §3.1: a term a save kept out for being older than the offer's own. */
export const StaleTermDto = z.object({
  term: z.enum(['stock', 'price']),
  observedAt: When,
  newerAt: When,
});

export const staleOut = (stale: StaleTerm): z.infer<typeof StaleTermDto> => ({
  term: stale.term,
  observedAt: stale.observedAt.toISOString(),
  newerAt: stale.newerAt.toISOString(),
});

export const termsOf = (body: z.infer<typeof OfferTermsBody>): OfferTerms => ({
  pricePaise: BigInt(body.pricePaise),
  mrpPaise: body.mrpPaise ? BigInt(body.mrpPaise) : null,
  unit: body.unit,
  leadDays: body.leadDays ?? 1,
  minQuantity: body.minQuantity ?? 1,
  maxQuantity: body.maxQuantity ?? null,
  stock: body.stock ?? null,
  lowStockThreshold: body.lowStockThreshold ?? null,
  status: body.status ?? 'active',
});

/** When a source saw its count (§3.1): ISO 8601 with an offset; never later than now counts. */
export const ObservedAt = z.iso.datetime({ offset: true });

export const SyncBody = z.object({
  /** The file's text: a header row, then up to 500 rows (§4). */
  csv: z.string().min(1).max(262_144),
  dryRun: z.boolean().default(false),
  /** §3.1: when the file's counts were taken; when it is received, if left out. */
  observedAt: ObservedAt.optional(),
});

export const SyncDto = z.object({
  results: z.array(
    z.object({
      line: z.number().int(),
      sku: z.string(),
      locationCode: z.string(),
      outcome: z.enum(['create', 'update', 'unchanged', 'created', 'updated', 'failed']),
      offerId: z.string().nullable(),
      problems: z.array(ProblemDto),
    }),
  ),
});

export const MovementDto = z.object({
  id: z.string(),
  kind: z.enum(MOVEMENT_KINDS),
  source: z.enum(MOVEMENT_SOURCES),
  onHandDelta: z.number().int(),
  reservedDelta: z.number().int(),
  /** On hand before and after it (§3.1: an adjustment records both). */
  onHandBefore: z.number().int(),
  onHandAfter: z.number().int(),
  reservedAfter: z.number().int(),
  reservationId: z.string().nullable(),
  /** §3.1: a reasoned adjustment's reason. */
  reason: z.string().nullable(),
  /** §3.1: when its source saw a count, or the counter billed a sale. */
  observedAt: When.nullable(),
  /**
   * §3.1: a count older than what the offer knew, recorded and not applied: the count it
   * carried and the newer time it lost to; null for a movement that applied.
   */
  superseded: z.object({ proposedOnHand: z.number().int(), newerAt: When }).nullable(),
  createdAt: When,
});

export const movementOut = (m: Movement): z.infer<typeof MovementDto> => ({
  id: m.id,
  kind: m.kind,
  source: m.source,
  onHandDelta: m.onHandDelta,
  reservedDelta: m.reservedDelta,
  onHandBefore: m.onHandAfter - m.onHandDelta,
  onHandAfter: m.onHandAfter,
  reservedAfter: m.reservedAfter,
  reservationId: m.reservationId,
  reason: m.reason,
  observedAt: m.observedAt?.toISOString() ?? null,
  superseded:
    m.supersededAt && m.proposedOnHand !== null
      ? { proposedOnHand: m.proposedOnHand, newerAt: m.supersededAt.toISOString() }
      : null,
  createdAt: m.createdAt.toISOString(),
});

/**
 * §3.1: a reasoned adjustment from Seller Hub: units `received` or `damaged` (1 or more), or the
 * `counted` on hand (0 or more) with when it was counted; each with its reason.
 */
export const AdjustmentBody = z.object({
  kind: z.enum(ADJUSTMENT_KINDS),
  quantity: z.number().int().min(0).max(MAX_STOCK),
  reason: z.string().trim().min(REASON_MIN).max(REASON_MAX),
  /** A count only: when it was taken; now when left out. */
  observedAt: ObservedAt.optional(),
});

/** A connector's last runs (§3.1), as Seller Hub's integrations pages show them. */
export const StockSyncDto = z.object({
  connector: z.enum(CONNECTORS),
  lastSuccessAt: When.nullable(),
  lastFailureAt: When.nullable(),
  /** The first refused item's code, or the whole run's. */
  lastFailureCode: z.string().nullable(),
  /** Runs that failed since the last clean one. */
  failures: z.number().int(),
});

export const stockSyncOut = (s: ConnectorSync): z.infer<typeof StockSyncDto> => ({
  connector: s.connector,
  lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
  lastFailureAt: s.lastFailureAt?.toISOString() ?? null,
  lastFailureCode: s.lastFailureCode,
  failures: s.failures,
});

/**
 * What an offer's view reads: its variant's facts, its location, the GST and levies now, and the
 * stock freshness limits in force (§3.1).
 */
export interface OfferViewDeps {
  ports: Pick<CommercePorts, 'variants' | 'gstRateBps' | 'levyCharges'>;
  locations: Pick<Locations, 'byIds'>;
  clock: Clock;
  settings: SettingsReader;
}

/**
 * How offers look (§4), with their facts read once: the views of `rows`, and of their rows
 * after a change of stock (an adjustment answers its offer without reading in its transaction).
 */
export async function offerViews(
  rows: readonly Offer[],
  deps: OfferViewDeps,
): Promise<(offer: Offer) => OfferView> {
  const [variants, places] = await Promise.all([
    deps.ports.variants([...new Set(rows.map((r) => r.variantId))]),
    deps.locations.byIds(rows.flatMap((r) => (r.locationId ? [r.locationId] : []))),
  ]);
  const byId = new Map(variants.map((v) => [v.id, v]));
  const now = deps.clock.now();
  const limits = stockFreshnessLimits(deps.settings);
  const rates = new Map<string, number | null>();
  for (const hsn of new Set(variants.map((v) => v.hsn))) {
    rates.set(hsn, (await deps.ports.gstRateBps(hsn, now)) ?? null);
  }
  // R3-16: the levies on each HSN in each unit offered; the price shown includes them.
  const levies = new Map<string, readonly LevyCharge[] | null>();
  if (deps.ports.levyCharges) {
    for (const o of rows) {
      const variant = byId.get(o.variantId);
      const key = variant ? `${variant.hsn}|${o.unit}` : undefined;
      if (variant && key && !levies.has(key)) {
        levies.set(key, (await deps.ports.levyCharges(variant.hsn, o.unit, now)) ?? null);
      }
    }
  }
  return (o: Offer): OfferView => {
    const variant = byId.get(o.variantId);
    const withTax = withGst(
      o.pricePaise,
      variant ? (rates.get(variant.hsn) ?? null) : null,
      1,
      variant ? levies.get(`${variant.hsn}|${o.unit}`) : undefined,
      o.unit,
    );
    const catalogueMrp = variant?.mrpPaise ?? null;
    const aboveMrp =
      o.mrpPaise === null && catalogueMrp !== null && withTax !== null
        ? withTax.totalPaise > catalogueMrp
        : false;
    return {
      id: o.id,
      sellerOrgId: o.sellerOrgId,
      variantId: o.variantId,
      sku: variant?.sku ?? '',
      title: variant?.title ?? '',
      locationId: o.locationId,
      locationCode: o.locationId ? (places.get(o.locationId)?.code ?? null) : null,
      city: o.city,
      pricePaise: String(o.pricePaise),
      mrpPaise: o.mrpPaise === null ? null : String(o.mrpPaise),
      unit: o.unit,
      leadDays: o.leadDays,
      minQuantity: o.minQuantity,
      maxQuantity: o.maxQuantity,
      stock: {
        tracked: o.stockTracked,
        onHand: o.stockOnHand,
        reserved: o.stockReserved,
        available: o.stockTracked ? o.stockOnHand - o.stockReserved : null,
      },
      stockCounted:
        o.stockTracked && o.stockObservedAt && o.stockSource && o.stockSyncedAt
          ? {
              observedAt: o.stockObservedAt.toISOString(),
              source: o.stockSource,
              syncedAt: o.stockSyncedAt.toISOString(),
            }
          : null,
      stockFreshness: stockFreshness(o, limits, now),
      lowStockThreshold: o.lowStockThreshold,
      lowStock: isLow(o),
      status: o.status,
      blocked:
        o.blockedAt && o.blockReason
          ? { at: o.blockedAt.toISOString(), reason: o.blockReason }
          : null,
      priceWithGstPaise: withTax ? String(withTax.totalPaise) : null,
      problems: aboveMrp ? ['above_mrp' as const] : [],
      updatedAt: o.updatedAt.toISOString(),
    };
  };
}

/** Offers with their variant's SKU and title, their location's code and the price with GST. */
export async function offersOut(rows: readonly Offer[], deps: OfferViewDeps): Promise<OfferView[]> {
  const view = await offerViews(rows, deps);
  return rows.map(view);
}

/** What the storefront sees of an offer in the buy box: no stock counts (Q11). */
export const PublicOfferDto = z.object({
  offerId: z.string(),
  sellerOrgId: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise.nullable(),
  unit: z.enum(PRICE_UNITS),
  gstRateBps: z.number().int().nullable(),
  minQuantity: z.number().int(),
  maxQuantity: z.number().int().nullable(),
  /** Lead days plus transit. */
  deliveryDays: z.number().int(),
  /**
   * With a PIN code (storefront-gaps.md G4): the freight (excluding GST) for the asked quantity
   * and the price per unit with it; null when no freight was quoted.
   */
  freightPaise: Paise.nullable(),
  landedPricePaise: Paise.nullable(),
  /**
   * As checkout prices the goods (pricing.md §4, R2-73): one unit with GST, and the asked
   * quantity's line, its GST and its total with GST; null without a GST rate. The unit and the
   * total include any levies besides GST (R3-16), which `lineLevyPaise` gives, absent without.
   */
  unitWithGstPaise: Paise.nullable(),
  lineGstPaise: Paise.nullable(),
  lineLevyPaise: Paise.optional(),
  lineTotalPaise: Paise.nullable(),
  /**
   * The product page's reference ("was") price (consumer-protection-2026.md CP6), present on the
   * buy box's offers: the basis in force (`mrp` strikes the declared MRP as before; `none` shows
   * no reference), the window in days, and with `lowest_in_window` the lowest earlier price in
   * the window per unit, excluding GST and with GST as `unitWithGstPaise` is, null when none is
   * above today's.
   */
  referenceBasis: z.enum(PRIOR_PRICE_BASES).optional(),
  referenceWindowDays: z.number().int().optional(),
  referencePricePaise: Paise.nullable().optional(),
  referenceWithGstPaise: Paise.nullable().optional(),
  /**
   * §3.1 (plan TD-08b): how far the seller's stock count can be trusted now: `confirmed`
   * (counted within its source's limit), `stale` (counted longer ago), `unconfirmed` (counted
   * never) or `untracked` (the seller does not count it), and the IST date it was counted (null
   * for the last two). Only the date: the time would tell a competitor when each seller's system
   * syncs; the seller's and Ops' views keep it. The count itself stays private (Q11). The seller
   * confirms availability when it accepts the order; neither a count nor its freshness reserves
   * anything (O2).
   */
  stockFreshness: z.enum(STOCK_FRESHNESS),
  stockCountedOn: IsoDate.nullable(),
});

const paiseOrNull = (paise: bigint | undefined) => (paise === undefined ? null : String(paise));

/** CP6: the reference price's fields, priced with GST as the offer's own unit price is. */
const priorOut = (o: Ranked<BuyBoxOffer>, prior: PriorPrice | undefined) => {
  if (!prior) return {};
  const withTax =
    prior.pricePaise === null ? null : withGst(prior.pricePaise, o.gstRateBps, 1, o.levies, o.unit);
  return {
    referenceBasis: prior.basis,
    referenceWindowDays: prior.windowDays,
    referencePricePaise: prior.pricePaise === null ? null : String(prior.pricePaise),
    referenceWithGstPaise: withTax ? String(withTax.totalPaise) : null,
  };
};

export const publicOfferOut = (
  o: Ranked<BuyBoxOffer>,
  quantity: number,
  prior?: PriorPrice,
): z.infer<typeof PublicOfferDto> => {
  const unit = withGst(o.pricePaise, o.gstRateBps, 1, o.levies, o.unit);
  const line = withGst(o.pricePaise, o.gstRateBps, quantity, o.levies, o.unit);
  return {
    offerId: o.offerId,
    sellerOrgId: o.sellerOrgId,
    pricePaise: String(o.pricePaise),
    mrpPaise: o.mrpPaise === null ? null : String(o.mrpPaise),
    unit: o.unit,
    gstRateBps: o.gstRateBps,
    minQuantity: o.minQuantity,
    maxQuantity: o.maxQuantity,
    deliveryDays: o.deliveryDays,
    freightPaise:
      o.freightPaise === null || o.freightPaise === undefined ? null : String(o.freightPaise),
    landedPricePaise:
      o.freightPaise === null || o.freightPaise === undefined ? null : String(o.landedPaise),
    unitWithGstPaise: paiseOrNull(unit?.totalPaise),
    lineGstPaise: paiseOrNull(line?.gstPaise),
    ...(line?.levyPaise === undefined ? {} : { lineLevyPaise: String(line.levyPaise) }),
    lineTotalPaise: paiseOrNull(line?.totalPaise),
    ...priorOut(o, prior),
    stockFreshness: o.stockFreshness,
    stockCountedOn: o.stockCountedAt ? istDate(o.stockCountedAt) : null,
  };
};

/**
 * Ops' view adds where it ships from, the rating and stock that ranked it, and when the count was
 * taken to the moment (§3.1, TD-08b).
 */
export const OpsBuyBoxOfferDto = PublicOfferDto.extend({
  locationId: z.string().nullable(),
  city: z.string(),
  leadDays: z.number().int(),
  ratingTenths: z.number().int(),
  available: z.number().int().nullable(),
  stockCountedAt: When.nullable(),
});

export const opsOfferOut = (
  o: Ranked<BuyBoxOffer>,
  quantity: number,
): z.infer<typeof OpsBuyBoxOfferDto> => ({
  ...publicOfferOut(o, quantity),
  locationId: o.locationId,
  city: o.city,
  leadDays: o.leadDays,
  ratingTenths: o.ratingTenths,
  available: o.stockTracked ? o.available : null,
  stockCountedAt: o.stockCountedAt?.toISOString() ?? null,
});

export const OpsBuyBoxDto = z.object({
  variantId: z.string(),
  city: z.string(),
  quantity: z.number().int(),
  winner: OpsBuyBoxOfferDto.nullable(),
  others: z.array(OpsBuyBoxOfferDto),
  excluded: z.array(
    z.object({
      offerId: z.string(),
      sellerOrgId: z.string(),
      locationId: z.string().nullable(),
      pricePaise: Paise,
      reasons: z.array(z.enum(EXCLUSION_REASONS)),
    }),
  ),
});

export const opsBuyBoxOut = (
  box: BuyBox<BuyBoxOffer>,
  query: { variantId: string; city: string; quantity: number },
): z.infer<typeof OpsBuyBoxDto> => ({
  ...query,
  winner: box.winner ? opsOfferOut(box.winner, query.quantity) : null,
  others: box.others.map((o) => opsOfferOut(o, query.quantity)),
  excluded: box.excluded.map(({ offer, reasons }) => ({
    offerId: offer.offerId,
    sellerOrgId: offer.sellerOrgId,
    locationId: offer.locationId,
    pricePaise: String(offer.pricePaise),
    reasons,
  })),
});
