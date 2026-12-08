// Offers and stock as the seller works them (offers.md §2, §4): each offer's stock in words, how
// far its count can be trusted now (§3.1, TD-08b), the list's filters, an offer our team took
// down (marketplace-operations.md M2), and the edit form read into R1-12's offer body, the
// offer's whole state. Pure: unit-tested.
import { day, paiseFromRupees } from './format';
import type { OfferView, PriceUnit } from './types';

/** R1-12's units (commerce rules.ts), each in words. */
export const UNIT_WORDS = {
  NOS: 'number',
  PCS: 'piece',
  BOX: 'box',
  BAG: 'bag',
  ROL: 'roll',
  SET: 'set',
  LTR: 'litre',
  KGS: 'kg',
  SQF: 'sq ft',
  SQM: 'sq m',
  MTR: 'metre',
} as const satisfies Record<PriceUnit, string>;
export const PRICE_UNITS = Object.keys(UNIT_WORDS) as PriceUnit[];

export type StockTone = 'safe' | 'you' | 'problem' | 'done';

/** Q3: untracked means always available; tracked stock is out, low, or in. */
export function stockState(offer: Pick<OfferView, 'stock' | 'lowStock'>): {
  tone: StockTone;
  label: string;
} {
  if (!offer.stock.tracked) return { tone: 'done', label: 'Not tracked' };
  if ((offer.stock.available ?? 0) <= 0) return { tone: 'problem', label: 'Out of stock' };
  if (offer.lowStock) return { tone: 'you', label: 'Running low' };
  return { tone: 'safe', label: 'In stock' };
}

/**
 * §3.1 (TD-08b): the count as buyers see it, judged by core-api under the limits in force:
 * counted on a date, to count again (stale, or never counted), or nothing for untracked stock.
 */
export function freshnessState(
  offer: Pick<OfferView, 'stockFreshness' | 'stockCounted'>,
): { tone: StockTone; label: string } | null {
  const counted = offer.stockCounted ? day(offer.stockCounted.observedAt) : null;
  switch (offer.stockFreshness) {
    case 'confirmed':
      return { tone: 'safe', label: counted ? `Counted ${counted}` : 'Counted' };
    case 'stale':
      return { tone: 'you', label: counted ? `Count again: last ${counted}` : 'Count again' };
    case 'unconfirmed':
      return { tone: 'you', label: 'Not counted yet' };
    default:
      return null;
  }
}

/** A count to take again: stale or never taken, so buyers are told it is not confirmed. */
export const needsCount = (offer: { stockFreshness?: OfferView['stockFreshness'] | undefined }) =>
  offer.stockFreshness === 'stale' || offer.stockFreshness === 'unconfirmed';

export type TakeDown = NonNullable<OfferView['blocked']>;

/** M2: on sale only while the seller keeps it active and our team has not taken it down. */
export const onSale = (offer: Pick<OfferView, 'status' | 'blocked'>) =>
  offer.status === 'active' && offer.blocked === null;

/**
 * M2: why an offer is off sale whatever the seller sets. Setting it active does not bring it back;
 * only our team restores it, so the words never suggest otherwise.
 */
export function takenDownText(blocked: TakeDown): string {
  const reason = blocked.reason.trim().replace(/[.\s]+$/, '');
  return `Taken down by our team on ${day(blocked.at)}: ${reason}. It is off sale until we restore it; write to us.`;
}

type CountFacts = Pick<OfferView, 'status' | 'blocked' | 'locationId'> & {
  stockFreshness?: OfferView['stockFreshness'] | undefined;
};

/**
 * TD-08b: an offer whose count to take again is one buyers meet: on sale, at an open pickup
 * address, its count stale or never taken. The same set as core-api's readiness item
 * `stock_unconfirmed` (seller-hub.md §3.1), so its link, the figure and the filter agree.
 */
export const toCountAgain = (offer: CountFacts, openLocations: ReadonlySet<string>): boolean =>
  onSale(offer) &&
  needsCount(offer) &&
  offer.locationId !== null &&
  openLocations.has(offer.locationId);

export interface OfferFilter {
  locationId?: string | undefined;
  low?: boolean | undefined;
  /** Only offers to count again (`toCountAgain`) at these open pickup addresses (TD-08b). */
  countAt?: ReadonlySet<string> | undefined;
  /** Part of the SKU or the product's title. */
  q?: string | undefined;
}

export function filterOffers<O extends Pick<OfferView, 'lowStock' | 'sku' | 'title'> & CountFacts>(
  offers: readonly O[],
  filter: OfferFilter,
): O[] {
  const q = filter.q?.trim().toLowerCase();
  return offers.filter(
    (o) =>
      (!filter.locationId || o.locationId === filter.locationId) &&
      (!filter.low || o.lowStock) &&
      (!filter.countAt || toCountAgain(o, filter.countAt)) &&
      (!q || o.sku.toLowerCase().includes(q) || o.title.toLowerCase().includes(q)),
  );
}

/** R1-12's offer body (PUT …/offers): the offer's whole state; what is left out takes its default. */
export interface OfferBody {
  variantId: string;
  locationId: string;
  pricePaise: string;
  mrpPaise: string | null;
  unit: PriceUnit;
  leadDays: number;
  minQuantity: number;
  maxQuantity: number | null;
  stock: number | null;
  lowStockThreshold: number | null;
  status: 'active' | 'withdrawn';
}

/** A whole number cell: its value, null when blank, or undefined when it is not one. */
export function whole(raw: string, max: number): number | null | undefined {
  const text = raw.trim().replace(/,/g, '');
  if (text === '') return null;
  if (!/^\d{1,9}$/.test(text)) return undefined;
  const n = Number(text);
  return n <= max ? n : undefined;
}

/** The most units on hand an offer may have (commerce offer-rules.ts). */
export const MAX_STOCK = 10_000_000;
const MAX_QUANTITY = 100_000;
const MAX_LEAD_DAYS = 60;

/**
 * The edit form read into the offer body, or the field that is wrong. Blank stock means not
 * tracked; blank lead days means 1; blank minimum means 1.
 */
/**
 * offers.md §3.1 (TD-08a): the on hand the form showed (empty: untracked) and when it was drawn,
 * so core-api keeps the offer's own count when the seller saved the shown one back (a sale since
 * is never undone); nothing when the form did not send them.
 */
function shownOf(fields: Record<string, string>): { stockShown?: number | null; shownAt?: string } {
  const shownAt = (fields['shownAt'] ?? '').trim();
  const stockShown = whole(fields['stockShown'] ?? '', MAX_STOCK);
  if (!shownAt || Number.isNaN(Date.parse(shownAt)) || stockShown === undefined) return {};
  return { stockShown, shownAt };
}

export function offerBody(
  offer: { variantId: string; locationId: string },
  fields: Record<string, string>,
): { body: OfferBody } | { error: string } {
  const pricePaise = paiseFromRupees(fields['price'] ?? '');
  if (!pricePaise) return { error: 'price' };
  const mrpRaw = (fields['mrp'] ?? '').trim();
  const mrpPaise = mrpRaw === '' ? null : paiseFromRupees(mrpRaw);
  if (mrpRaw !== '' && !mrpPaise) return { error: 'mrp' };
  const unit = fields['unit'] as PriceUnit;
  if (!PRICE_UNITS.includes(unit)) return { error: 'unit' };
  const stock = whole(fields['stock'] ?? '', MAX_STOCK);
  const leadDays = whole(fields['leadDays'] ?? '', MAX_LEAD_DAYS);
  const minQuantity = whole(fields['minQuantity'] ?? '', MAX_QUANTITY);
  const maxQuantity = whole(fields['maxQuantity'] ?? '', MAX_QUANTITY);
  const lowStockThreshold = whole(fields['lowStockAt'] ?? '', MAX_STOCK);
  if (stock === undefined) return { error: 'stock' };
  if (leadDays === undefined) return { error: 'leadDays' };
  if (minQuantity === undefined || minQuantity === 0) return { error: 'minQuantity' };
  if (maxQuantity === undefined || maxQuantity === 0) return { error: 'maxQuantity' };
  if (lowStockThreshold === undefined) return { error: 'lowStockAt' };
  if (maxQuantity !== null && maxQuantity < (minQuantity ?? 1)) return { error: 'maxQuantity' };
  // A low-stock level only means something on tracked stock (offers.md O7).
  if (stock === null && lowStockThreshold !== null) return { error: 'lowStockAt' };
  const status = fields['status'] === 'withdrawn' ? 'withdrawn' : 'active';
  return {
    body: {
      ...shownOf(fields),
      variantId: offer.variantId,
      locationId: offer.locationId,
      pricePaise,
      mrpPaise,
      unit,
      leadDays: leadDays ?? 1,
      minQuantity: minQuantity ?? 1,
      maxQuantity,
      stock,
      lowStockThreshold,
      status,
    },
  };
}

/** The most pages one list reads: a list this long is a fault, not a catalogue. */
const PAGES_MAX = 100;

/**
 * Every row of a list the API answers by pages: follows each page's `nextCursor` until none, so
 * a seller with more offers than one page holds sees them all. A cursor that repeats ends it.
 */
export async function everyPage<T>(
  read: (cursor: string | undefined) => Promise<{ rows: readonly T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < PAGES_MAX; page += 1) {
    const { rows, nextCursor } = await read(cursor);
    all.push(...rows);
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }
  return all;
}
