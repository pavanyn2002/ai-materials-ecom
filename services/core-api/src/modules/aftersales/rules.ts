// Warranty rules (docs/design/warranties.md §3, §5): kinds, sources, the WARRANTY machine and the
// dates (W2). Dates are IST calendar dates as `YYYY-MM-DD`. Pure, so tested without a database.
import { istDate, stateMachine } from '@platform/kernel';

export const WARRANTY_KINDS = ['product', 'service'] as const;
export type WarrantyKind = (typeof WARRANTY_KINDS)[number];

export const SOURCE_KINDS = ['order_line', 'project', 'quick_job'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const WARRANTY_STATUSES = ['active', 'expired', 'void'] as const;
export type WarrantyStatus = (typeof WARRANTY_STATUSES)[number];

export const VOID_REASONS = ['returned', 'ops'] as const;
export type VoidReason = (typeof VOID_REASONS)[number];

/** §3: registered `active`; the sweep expires it the day after `ends_on`; a full return voids it. */
export const WARRANTY = stateMachine<WarrantyStatus>('warranty', {
  active: ['expired', 'void'],
  expired: [],
  void: [],
});

/**
 * Catalogue's bounds on a product's or service's terms (§2): months 1 to the database's ceiling
 * (adaptability.md §7; `catalogue.warranty.max_months` is the limit in force), text ≤ 2,000.
 */
export const MIN_MONTHS = 1;
export const MAX_MONTHS = 600;
export const MAX_TERMS = 2000;
export const MAX_TITLE = 200;
/**
 * The most documents a warranty can carry, the database's ceiling (adaptability.md §7): the
 * setting `aftersales.warranties.max_documents` is at most this (§2).
 */
export const DOCUMENTS_CEILING = 30;
export const SWEEP_BATCH = 100;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function parts(date: string): [number, number, number] {
  const m = DATE.exec(date);
  if (!m) throw new Error(`not a date: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** `date` moved by whole days (negative for earlier). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date);
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/**
 * W2: the last day of cover, `starts_on` + `months` calendar months − 1 day. The day before the
 * same day-of-month `months` later; when that month lacks the day (31 January + 1 month), cover
 * runs to the month's last day (28 or 29 February).
 */
export function warrantyEnd(startsOn: string, months: number): string {
  if (!Number.isInteger(months) || months < MIN_MONTHS || months > MAX_MONTHS) {
    throw new Error(`months out of range: ${months}`);
  }
  const [y, m, d] = parts(startsOn);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = daysIn(year, month);
  if (d > last) return `${pad(year, 4)}-${pad(month)}-${pad(last)}`;
  return addDays(`${pad(year, 4)}-${pad(month)}-${pad(d)}`, -1);
}

/** The IST date a delivery, handover or completion happened on (W2). */
export const startsOnOf = (at: Date): string => istDate(at);

/** In force on `today` (IST): active, and today is within its dates (W3 reads this). */
export const coveredOn = (
  w: { status: WarrantyStatus; startsOn: string; endsOn: string },
  today: string,
): boolean => w.status === 'active' && w.startsOn <= today && today <= w.endsOn;

/** Q8: the reminder is due from this date, `leadDays` before the cover ends. */
export const remindFrom = (endsOn: string, leadDays: number): string => addDays(endsOn, -leadDays);

/** §3: an active warranty is expired from the day after `ends_on`. */
export const expiredOn = (endsOn: string, today: string): boolean => today > endsOn;

/** W5: lines returned in full, by line number: the whole quantity came back. */
export function fullyReturned(
  ordered: readonly { lineNo: number; quantity: number }[],
  returned: readonly { lineNo: number; quantity: number }[],
): number[] {
  const back = new Map<number, number>();
  for (const r of returned) back.set(r.lineNo, (back.get(r.lineNo) ?? 0) + r.quantity);
  return ordered.filter((l) => (back.get(l.lineNo) ?? 0) >= l.quantity).map((l) => l.lineNo);
}

/** Catalogue's terms: both or neither (§2). */
export interface Terms {
  months: number;
  terms: string;
}

export const termsOf = (row: {
  warrantyMonths: number | null;
  warrantyTerms: string | null;
}): Terms | null =>
  row.warrantyMonths !== null && row.warrantyTerms !== null
    ? { months: row.warrantyMonths, terms: row.warrantyTerms }
    : null;
