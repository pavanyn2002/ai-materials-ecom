// Sellers' offers, locations and file sync as Ops work them (docs/design/offers.md §4): a location
// checked before core-api sees it, stock and limits in words, located offers as a file to change
// and send back, and a sync's report summed up. Pure: unit-tested.
import { rupeesInput } from './money';

/** The file sync's columns, in core-api's order (offers.md §4). */
export const SYNC_COLUMNS = [
  'sku',
  'location_code',
  'price',
  'mrp',
  'stock',
  'lead_days',
  'min_quantity',
  'max_quantity',
  'unit',
  'low_stock_at',
  'status',
] as const;

/** What one sync takes (offers.md Q10). */
export const MAX_SYNC_ROWS = 500;
export const MAX_SYNC_BYTES = 256 * 1024;

const LOCATION_CODE = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
const PINCODE = /^[1-9]\d{5}$/;
const STATE = /^[A-Z]{2}$/;

export interface LocationFields {
  code: string;
  name: string;
  line1: string;
  line2?: string | undefined;
  city: string;
  stateCode: string;
  pincode: string;
}

export interface LocationInput {
  code: string;
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  stateCode: string;
  pincode: string;
}

export type ParsedLocation =
  { ok: true; location: LocationInput } | { ok: false; problems: string[] };

/** A new location from the form; every problem named. */
export function parseLocation(fields: LocationFields): ParsedLocation {
  const location: LocationInput = {
    code: fields.code.trim().toUpperCase(),
    name: fields.name.trim(),
    line1: fields.line1.trim(),
    line2: fields.line2?.trim() || null,
    city: fields.city.trim(),
    stateCode: fields.stateCode.trim().toUpperCase(),
    pincode: fields.pincode.trim(),
  };
  const problems = [
    LOCATION_CODE.test(location.code)
      ? null
      : 'The code is 1 to 20 letters, digits or hyphens, like BLR-1.',
    location.name ? null : 'Give the location a name.',
    location.line1 ? null : 'Give the first line of the address.',
    location.city.length >= 2 ? null : 'Give the city: it is where the location delivers.',
    STATE.test(location.stateCode) ? null : 'The state is its two-letter code, like KA.',
    PINCODE.test(location.pincode) ? null : 'The PIN code is 6 digits.',
  ].filter((p): p is string => p !== null);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, location };
}

export interface StockView {
  tracked: boolean;
  onHand: number;
  reserved: number;
  available: number | null;
}

/** "37 available (40 on hand, 3 held)", or "Not tracked" (always available). */
export function stockText(stock: StockView): string {
  if (!stock.tracked) return 'Not tracked';
  const available = `${stock.available ?? stock.onHand - stock.reserved} available`;
  return stock.reserved > 0
    ? `${available} (${stock.onHand} on hand, ${stock.reserved} held)`
    : available;
}

export const quantityText = (min: number, max: number | null): string =>
  max === null ? `${min} or more` : `${min} to ${max}`;

export interface OfferForCsv {
  sku: string;
  locationCode: string | null;
  pricePaise: string;
  mrpPaise: string | null;
  unit: string;
  leadDays: number;
  minQuantity: number;
  maxQuantity: number | null;
  stock: StockView;
  lowStockThreshold: number | null;
  status: string;
}

/**
 * The located offers as a sync file, to copy, change and send back. City-wide offers (the price
 * list) have no location code and are changed on the price-list page.
 */
export function offersCsv(offers: readonly OfferForCsv[]): string {
  const rows = offers
    .filter((o) => o.locationCode !== null)
    .map((o) =>
      [
        o.sku,
        o.locationCode,
        rupeesInput(o.pricePaise),
        o.mrpPaise === null ? '' : rupeesInput(o.mrpPaise),
        o.stock.tracked ? String(o.stock.onHand) : '',
        String(o.leadDays),
        String(o.minQuantity),
        o.maxQuantity === null ? '' : String(o.maxQuantity),
        o.unit,
        o.lowStockThreshold === null ? '' : String(o.lowStockThreshold),
        o.status,
      ].join(','),
    );
  return `${[SYNC_COLUMNS.join(','), ...rows].join('\n')}\n`;
}

/** Each outcome of a sync row in words, in the order a summary lists them. */
export const OUTCOMES = {
  create: { label: 'To create', summary: 'to create', tone: 'info' },
  update: { label: 'To update', summary: 'to update', tone: 'info' },
  created: { label: 'Created', summary: 'created', tone: 'success' },
  updated: { label: 'Updated', summary: 'updated', tone: 'success' },
  unchanged: { label: 'Unchanged', summary: 'unchanged', tone: 'neutral' },
  failed: { label: 'Not applied', summary: 'with problems', tone: 'danger' },
} as const;
export type SyncOutcome = keyof typeof OUTCOMES;

/** "Applied 3 rows: 2 created, 1 with problems (not applied)." */
export function syncSummary(results: readonly { outcome: SyncOutcome }[], dryRun: boolean) {
  const counts = (Object.keys(OUTCOMES) as SyncOutcome[])
    .map((outcome) => ({ outcome, n: results.filter((r) => r.outcome === outcome).length }))
    .filter(({ n }) => n > 0)
    .map(({ outcome, n }) => `${n} ${OUTCOMES[outcome].summary}`);
  const rows = `${results.length} ${results.length === 1 ? 'row' : 'rows'}`;
  const failed = results.some((r) => r.outcome === 'failed');
  return dryRun
    ? `Checked ${rows}: ${counts.join(', ')}. Nothing was saved.`
    : `Applied ${rows}: ${counts.join(', ')}${failed ? ' (not applied)' : ''}.`;
}

/** An offer's stock movement in words (offers.md §3.1, branch-transfers.md B4 to B7). */
export const MOVEMENT_WORDS: Record<string, string> = {
  set: 'Set',
  reserved: 'Held for a checkout',
  released: 'Hold released',
  sold: 'Sold',
  restocked: 'Back in stock',
  received: 'Received',
  damaged: 'Damaged',
  counted: 'Counted',
  transfer_out: 'Sent to another address',
  transfer_in: 'Received from another address',
  transfer_cancelled: 'Transfer cancelled',
  transfer_reversed: 'Transfer reversed',
};

/** Where a movement came from. */
export const MOVEMENT_SOURCES: Record<string, string> = {
  sync: 'file sync',
  edit: 'edit',
  checkout: 'checkout',
  expiry: 'hold expired',
  cancellation: 'order cancelled',
  pos: 'counter sale',
  pos_return: 'counter return',
  api: 'seller API',
  tally: 'Tally import',
  transfer: 'branch transfer',
};

/** Why an offer cannot win the buy box (offers.md O4), in the order core-api gives them. */
export const EXCLUSION_WORDS: Record<string, string> = {
  offer_withdrawn: 'Withdrawn by the seller',
  location_closed: 'Its location is closed',
  seller_ineligible: 'The seller cannot sell now',
  variant_unavailable: 'The product is not on sale',
  not_serviceable: 'Does not deliver there',
  below_minimum: 'The quantity is below its least order',
  above_maximum: 'The quantity is above its most per order',
  out_of_stock: 'Not enough stock',
};

/** A movement's change: "+5", "−3", "0". */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** A word for a code, or the code itself when we have none. */
export const wordFor = (words: Record<string, string>, code: string) => words[code] ?? code;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The buy box's question from a link: the offer's city and one unit unless asked otherwise. */
export function buyBoxQuery(
  query: Record<string, string | string[] | undefined>,
  city: string,
): { city: string; pincode?: string; quantity: number } {
  const asked = first(query.city)?.trim() ?? '';
  const pincode = first(query.pincode)?.trim() ?? '';
  const quantity = Number(first(query.quantity) ?? '1');
  return {
    city: asked.length >= 2 && asked.length <= 100 ? asked : city,
    ...(PINCODE.test(pincode) ? { pincode } : {}),
    quantity: Number.isInteger(quantity) && quantity >= 1 && quantity <= 100_000 ? quantity : 1,
  };
}
