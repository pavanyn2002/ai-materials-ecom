// The seller's offers from a file (offers.md §4; offers-marketing-screens.md): the sync file's
// columns in core-api's order, the seller's located offers written as that file to change and
// send back, each row's outcome in words and a sync summed up. Pure: unit-tested.
import { rupeesField } from './format';
import type { OfferView } from './types';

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

type CsvOffer = Pick<
  OfferView,
  | 'sku'
  | 'locationCode'
  | 'pricePaise'
  | 'mrpPaise'
  | 'unit'
  | 'leadDays'
  | 'minQuantity'
  | 'maxQuantity'
  | 'stock'
  | 'lowStockThreshold'
  | 'status'
>;

/** A cell as CSV writes it: quoted when it holds a comma, a quote or a line break. */
const cell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/**
 * The located offers as a sync file. City-wide offers (no pickup address) have no location code
 * and are left out: the file cannot name them.
 */
export function offersCsv(offers: readonly CsvOffer[]): string {
  const rows = offers
    .filter((o) => o.locationCode !== null)
    .map((o) =>
      [
        o.sku,
        o.locationCode ?? '',
        rupeesField(o.pricePaise),
        rupeesField(o.mrpPaise),
        o.stock.tracked ? String(o.stock.onHand) : '',
        String(o.leadDays),
        String(o.minQuantity),
        o.maxQuantity === null ? '' : String(o.maxQuantity),
        o.unit,
        o.lowStockThreshold === null ? '' : String(o.lowStockThreshold),
        o.status,
      ]
        .map(cell)
        .join(','),
    );
  return `${[SYNC_COLUMNS.join(','), ...rows].join('\n')}\n`;
}

/** Each outcome of a sync row in words, in the order a summary lists them. */
export const SYNC_OUTCOMES = {
  create: { label: 'Will be added', summary: 'to add', tone: 'waiting' },
  update: { label: 'Will change', summary: 'to change', tone: 'waiting' },
  created: { label: 'Added', summary: 'added', tone: 'done' },
  updated: { label: 'Changed', summary: 'changed', tone: 'done' },
  unchanged: { label: 'Same already', summary: 'the same already', tone: 'muted' },
  failed: { label: 'Not applied', summary: 'with problems', tone: 'problem' },
} as const;
export type SyncOutcome = keyof typeof SYNC_OUTCOMES;

/** "Checked 3 rows: 2 to add, 1 with problems. Nothing was saved." */
export function syncSummary(results: readonly { outcome: SyncOutcome }[], dryRun: boolean) {
  const counts = (Object.keys(SYNC_OUTCOMES) as SyncOutcome[])
    .map((outcome) => ({ outcome, n: results.filter((r) => r.outcome === outcome).length }))
    .filter(({ n }) => n > 0)
    .map(({ outcome, n }) => `${n} ${SYNC_OUTCOMES[outcome].summary}`);
  const rows = `${results.length} ${results.length === 1 ? 'row' : 'rows'}`;
  const failed = results.some((r) => r.outcome === 'failed');
  return dryRun
    ? `Checked ${rows}: ${counts.join(', ')}. Nothing was saved.`
    : `Applied ${rows}: ${counts.join(', ')}${failed ? ' (those not applied)' : ''}.`;
}

export interface SyncRowResult {
  line: number;
  sku: string;
  locationCode: string;
  outcome: SyncOutcome;
  problems: { field: string; code: string; message: string }[];
}

export interface SyncState {
  ok: boolean;
  dryRun: boolean;
  message: string;
  results: SyncRowResult[];
}
