// The product page's offers (docs/design/storefront.md SF1, SF2; offers.md §1, §4): Commerce's buy
// box for the variant at the visitor's place and quantity, read live, with the price with GST as
// Commerce answers it (R2-73: the shop never works GST out), per unit and for the quantity asked.
// With a PIN code, each offer's landed price: the price per unit with its share of freight
// (storefront-gaps.md G4), shown as the price delivered there. A reference ("was") price is
// struck only as Commerce answers it (consumer-protection-2026.md CP6): the lowest earlier price
// in the window, or the MRP when that is the basis in force; the MRP itself is shown plainly.
// Stock is shown as Commerce judges the seller's count now (offers.md §3.1, plan TD-08b):
// counted on a date, last counted on a date that is too long ago, or not counted; never the count
// (Q11), and never as a promise: the seller confirms it when accepting the order.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopBuyBox } from '../../i18n/messages/lib-shop-buy-box';
import { calendarDay, rupees } from '../account/format';
import { quantityText } from '../account/materials';
import type { Fetch } from './catalogue';
import type { Place } from './place';

/** As Commerce takes it (offers.md §4). */
export const MAX_QUANTITY = 100_000;
/** Commerce's reading of a seller's stock count (offers.md §3.1). */
export const STOCK_FRESHNESS = ['untracked', 'unconfirmed', 'confirmed', 'stale'] as const;
export const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;

export const Offer = z.object({
  offerId: z.string(),
  sellerOrgId: z.string(),
  pricePaise: z.string(),
  mrpPaise: z.string().nullable(),
  unit: z.string(),
  gstRateBps: z.number().nullable(),
  minQuantity: z.number(),
  maxQuantity: z.number().nullable(),
  deliveryDays: z.number(),
  // With a PIN code (G4); null when no freight was quoted, absent from an older Commerce.
  /** Freight for the asked quantity, before GST. */
  freightPaise: z.string().regex(/^\d+$/).nullable().optional(),
  /** The price per unit before GST with the freight spread over the asked quantity. */
  landedPricePaise: z.string().regex(/^\d+$/).nullable().optional(),
  // As checkout prices the goods; null without a GST rate (SF1: no price is shown then).
  /** One unit with GST. */
  unitWithGstPaise: z.string().regex(/^\d+$/).nullable(),
  /** The GST in the asked quantity's line, and the line's total with GST. */
  lineGstPaise: z.string().regex(/^\d+$/).nullable(),
  lineTotalPaise: z.string().regex(/^\d+$/).nullable(),
  // CP6: the reference price's basis and window, and with `lowest_in_window` the lowest earlier
  // price in it with GST (null when none is above today's); absent from an older Commerce, and
  // then no reference price is struck.
  referenceBasis: z.enum(['lowest_in_window', 'mrp', 'none']).optional(),
  referenceWindowDays: z.number().int().positive().optional(),
  referenceWithGstPaise: z.string().regex(/^\d+$/).nullable().optional(),
  // offers.md §3.1 (TD-08b): how far the seller's count can be trusted now, judged by Commerce
  // under the limits in force, and the IST date it was counted (never the time: a seller's sync
  // cadence is its own); absent from an older Commerce, and then nothing is said of stock.
  stockFreshness: z.enum(STOCK_FRESHNESS).optional(),
  stockCountedOn: z.iso.date().nullable().optional(),
});
export type Offer = z.infer<typeof Offer>;

const Seller = z.object({
  orgId: z.string(),
  legalName: z.string(),
  gstin: z.string(),
  address: z.string().nullable(),
  // Absent from an older Commerce (consumer-protection-2026.md CP1, CP3).
  /** Its Udyam number, shown when it has no GSTIN. */
  udyamNumber: z.string().nullable().optional(),
  /** Its own customer care, shown beside our support desk. */
  carePhone: z.string().nullable().optional(),
  careEmail: z.string().nullable().optional(),
  rating: z.object({ average: z.number().nullable(), count: z.number() }),
});
export type Seller = z.infer<typeof Seller>;

/** A seller the product's brand authorised (supply-chain.md S8). */
const Authorised = z.object({
  sellerOrgId: z.string(),
  role: z.enum(['distributor', 'dealer']),
  brand: z.string(),
});
export type Authorised = z.infer<typeof Authorised>;

const BuyBox = z.object({
  variantId: z.string(),
  city: z.string(),
  quantity: z.number(),
  winner: Offer.nullable(),
  others: z.array(Offer),
  sellers: z.array(Seller),
  // Absent from an older Commerce: no badges then.
  authorised: z.array(Authorised).optional(),
});
export type BuyBox = z.infer<typeof BuyBox>;

// Where the visitor buys (place.ts), which the buy box is priced for.
export type { Place };

/** The buy box now (never cached: offers.md §7), or null when Commerce cannot answer. */
export async function buyBox(
  coreApiUrl: string,
  variantId: string,
  place: Place,
  quantity: number,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<BuyBox | null> {
  if (!VARIANT_ID.test(variantId)) return null;
  const url = new URL(`/v1/commerce/variants/${variantId}/buy-box`, coreApiUrl);
  url.searchParams.set('city', place.city);
  if (place.pincode) url.searchParams.set('pincode', place.pincode);
  url.searchParams.set('quantity', String(quantity));
  try {
    const res = await fetchImpl(url.toString(), {
      cache: 'no-store',
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return null;
    const parsed = BuyBox.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The quantity asked for in the URL, within what Commerce takes; 1 otherwise. */
export function quantityFrom(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= MAX_QUANTITY ? n : 1;
}

export interface OfferView {
  offerId: string;
  sellerOrgId: string;
  seller: Seller | null;
  /** Per unit, with GST; null without a GST rate (SF1: no price is shown then). */
  unitWithGstPaise: bigint | null;
  unitPaise: bigint;
  gstRateBps: number | null;
  /** The declared MRP (the offer's, else the catalogue's), shown as the statutory declaration. */
  mrpPaise: bigint | null;
  /**
   * CP6: the price to strike, with GST, and what it is: the lowest earlier price in the window,
   * or the MRP when that is the basis; only when above the price with GST, else null.
   */
  reference: Reference | null;
  /** The line for the quantity asked: the total with GST and the GST in it. */
  line: { totalPaise: bigint; gstPaise: bigint } | null;
  unit: string;
  minQuantity: number;
  maxQuantity: number | null;
  deliveryDays: number;
  /**
   * Per unit delivered to the PIN code: the price with GST plus the unit's share of freight;
   * null without a PIN code or a freight quote.
   */
  deliveredUnitPaise: bigint | null;
  /** The brand's authorisation of this seller, shown as a badge (supply-chain.md S8). */
  authorised: Pick<Authorised, 'role' | 'brand'> | null;
  /** What the page says of its stock (TD-08b); null when Commerce said nothing of it. */
  availability: Availability | null;
}

/**
 * Stock as the buyer reads it (offers.md §3.1, TD-08b): `confirmed` (counted within its limit,
 * with the date), `stale` (counted, but too long ago) or `not_counted` (the seller does not count
 * it online, or never has). None of them reserves anything: checkout holds what it can, and the
 * seller confirms the order when it accepts it.
 */
export type Availability =
  { state: 'confirmed' | 'stale'; countedOn: string } | { state: 'not_counted'; countedOn: null };

/** Commerce's freshness as the page shows it; null from an older Commerce. */
export function availabilityOf(
  offer: Pick<Offer, 'stockFreshness' | 'stockCountedOn'>,
): Availability | null {
  if (offer.stockFreshness === undefined) return null;
  const counted = offer.stockCountedOn ?? null;
  if ((offer.stockFreshness === 'confirmed' || offer.stockFreshness === 'stale') && counted) {
    return { state: offer.stockFreshness, countedOn: counted };
  }
  return { state: 'not_counted', countedOn: null };
}

/** "Stock counted by the seller on 5 Nov 2026", and when it is not to be relied on, why. */
export function availabilityText(availability: Availability | null, locale: Locale): string | null {
  if (availability === null) return null;
  const t = translator(locale, libShopBuyBox);
  if (availability.state === 'not_counted') return t('stockNotCounted');
  const date = calendarDay(availability.countedOn);
  return availability.state === 'confirmed'
    ? t('stockConfirmed', { date })
    : t('stockStale', { date });
}

/** CP6: a struck reference price, per unit with GST. */
export type Reference =
  | { basis: 'lowest_in_window'; paise: bigint; windowDays: number }
  | { basis: 'mrp'; paise: bigint };

/** CP6: the reference Commerce's basis gives, struck only above today's price with GST. */
export function referenceOf(
  offer: Pick<Offer, 'referenceBasis' | 'referenceWindowDays' | 'referenceWithGstPaise'>,
  mrp: bigint | null,
  unitWithGst: bigint | null,
): Reference | null {
  if (unitWithGst === null) return null;
  if (offer.referenceBasis === 'mrp') {
    return mrp !== null && mrp > unitWithGst ? { basis: 'mrp', paise: mrp } : null;
  }
  if (offer.referenceBasis !== 'lowest_in_window' || !offer.referenceWithGstPaise) return null;
  const lowest = BigInt(offer.referenceWithGstPaise);
  return lowest > unitWithGst && offer.referenceWindowDays !== undefined
    ? { basis: 'lowest_in_window', paise: lowest, windowDays: offer.referenceWindowDays }
    : null;
}

/** "Authorised distributor of Kajaria". */
export const authorisedText = (a: Pick<Authorised, 'role' | 'brand'>, locale: Locale) =>
  translator(locale, libShopBuyBox)('authorised', { role: a.role, brand: a.brand });

/** G4: the price with GST plus the freight per unit the landed price carries over the price. */
export function deliveredUnit(
  offer: Pick<Offer, 'pricePaise' | 'landedPricePaise'>,
  unitWithGstPaise: bigint | null,
): bigint | null {
  if (unitWithGstPaise === null || !offer.landedPricePaise) return null;
  const freightPerUnit = BigInt(offer.landedPricePaise) - BigInt(offer.pricePaise);
  return freightPerUnit < 0n ? null : unitWithGstPaise + freightPerUnit;
}

/**
 * One offer as the page shows it, with who sells it (SF2) and the variant's MRP as a fallback; its
 * line is for the quantity the buy box was asked for.
 */
export function offerView(
  offer: Offer,
  sellers: readonly Seller[],
  variantMrpPaise: string | null = null,
  authorised: readonly Authorised[] = [],
): OfferView {
  const badge = authorised.find((a) => a.sellerOrgId === offer.sellerOrgId);
  const unitWithGst = offer.unitWithGstPaise === null ? null : BigInt(offer.unitWithGstPaise);
  const declared = offer.mrpPaise ?? variantMrpPaise;
  const mrp = declared === null ? null : BigInt(declared);
  return {
    offerId: offer.offerId,
    sellerOrgId: offer.sellerOrgId,
    seller: sellers.find((s) => s.orgId === offer.sellerOrgId) ?? null,
    unitWithGstPaise: unitWithGst,
    unitPaise: BigInt(offer.pricePaise),
    gstRateBps: offer.gstRateBps,
    mrpPaise: mrp,
    reference: referenceOf(offer, mrp, unitWithGst),
    line:
      offer.lineTotalPaise === null || offer.lineGstPaise === null
        ? null
        : { totalPaise: BigInt(offer.lineTotalPaise), gstPaise: BigInt(offer.lineGstPaise) },
    unit: offer.unit,
    minQuantity: offer.minQuantity,
    maxQuantity: offer.maxQuantity,
    deliveryDays: offer.deliveryDays,
    deliveredUnitPaise: deliveredUnit(offer, unitWithGst),
    authorised: badge ? { role: badge.role, brand: badge.brand } : null,
    availability: availabilityOf(offer),
  };
}

/** The winner first, then the others in the buy box's order. */
export function offerViews(box: BuyBox, variantMrpPaise: string | null = null): OfferView[] {
  return [box.winner, ...box.others]
    .filter((o): o is Offer => o !== null)
    .map((o) => offerView(o, box.sellers, variantMrpPaise, box.authorised ?? []));
}

/** "₹1,180 a box", per unit with GST. */
export function unitPriceText(
  view: Pick<OfferView, 'unitWithGstPaise' | 'unit'>,
  locale: Locale,
): string | null {
  if (view.unitWithGstPaise === null) return null;
  return translator(locale, libShopBuyBox)('unitPrice', {
    price: rupees(view.unitWithGstPaise),
    unit: quantityText(1, view.unit, locale).replace(/^1 /, ''),
  });
}

/** "₹1,230 per box delivered to 560038", or null without a landed price or a PIN code. */
export function deliveredText(
  view: Pick<OfferView, 'deliveredUnitPaise' | 'unit'>,
  pincode: string | null,
  locale: Locale,
): string | null {
  if (view.deliveredUnitPaise === null || !pincode) return null;
  const unit = quantityText(1, view.unit, locale).replace(/^1 /, '');
  return translator(locale, libShopBuyBox)('delivered', {
    price: rupees(view.deliveredUnitPaise),
    unit,
    pincode,
  });
}

/** "18% GST", in words for the price's note. */
export const gstRateText = (bps: number, locale: Locale) =>
  translator(locale, libShopBuyBox)('gstRate', { rate: (bps / 100).toLocaleString('en-IN') });

/**
 * How much the struck reference is above the price (CP6): "₹120 below MRP" with the MRP as the
 * basis, "₹120 below it" against the lowest earlier price; null when nothing is struck.
 */
export function belowReferenceText(
  view: Pick<OfferView, 'reference' | 'unitWithGstPaise'>,
  locale: Locale,
): string | null {
  if (view.reference === null || view.unitWithGstPaise === null) return null;
  const amount = rupees(view.reference.paise - view.unitWithGstPaise);
  return translator(locale, libShopBuyBox)(
    view.reference.basis === 'mrp' ? 'belowMrp' : 'belowPrior',
    { amount },
  );
}

/** The order limits of an offer in words, or null when it has none beyond one. */
export function limitsText(
  view: Pick<OfferView, 'minQuantity' | 'maxQuantity' | 'unit'>,
  locale: Locale,
) {
  const t = translator(locale, libShopBuyBox);
  const min = view.minQuantity > 1 ? quantityText(view.minQuantity, view.unit, locale) : null;
  const max = view.maxQuantity !== null ? quantityText(view.maxQuantity, view.unit, locale) : null;
  if (min !== null && max !== null) return t('soldBetween', { min, max });
  if (min !== null) return t('soldAtLeast', { min });
  return max !== null ? t('soldAtMost', { max }) : null;
}

/** "Delivered in about 3 days" from the buy box's lead and transit days. */
export const deliveryDaysText = (days: number, locale: Locale) =>
  days <= 0
    ? translator(locale, libShopBuyBox)('deliveredSameDay')
    : translator(locale, libShopBuyBox)('deliveredInDays', { days });
