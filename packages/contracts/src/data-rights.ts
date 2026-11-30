// Self-service data rights (docs/design/data-rights.md §4.2, §6): what every part of the platform
// returns for a person's export and erasure, the same in each service's internal routes and in
// core-api's module ports. Records are JSON-safe; blockers and holds carry ids and plain words only.
import { z } from 'zod';

/** A user id as the routes take it. */
export const PersonalDataUserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);

/** The person's rows, by kind (usually one kind per table), each a plain JSON object. */
export const PersonalRecords = z.record(z.string(), z.array(z.record(z.string(), z.unknown())));
export type PersonalRecords = z.infer<typeof PersonalRecords>;

export const PersonalDataExport = z.object({
  /** e.g. `identity`, `payments`, `core-api.commerce`. */
  part: z.string(),
  records: PersonalRecords,
});
export type PersonalDataExport = z.infer<typeof PersonalDataExport>;

/** Open business that must close before the person's data can be erased (I5). */
export const ErasureBlocker = z.object({
  /** What is open, e.g. `materials_order`, `hold`. */
  kind: z.string(),
  /** Its id. */
  ref: z.string(),
  /** Plain words the person and Ops read; never another person's data. */
  reason: z.string(),
});
export type ErasureBlocker = z.infer<typeof ErasureBlocker>;

export const ErasureBlockers = z.object({ blockers: z.array(ErasureBlocker) });

/** Data a law makes us keep, by class (I4). */
export const LegalHold = z.object({
  /** e.g. `invoices`, `ledger postings`. */
  dataClass: z.string(),
  count: z.number().int().min(0),
  /** The law or rule, in words. */
  reason: z.string(),
  /** The latest date any of them is kept to. */
  until: z.iso.datetime(),
});
export type LegalHold = z.infer<typeof LegalHold>;

export const ErasureOutcome = z.object({
  part: z.string(),
  /** Rows deleted, by data class. */
  deleted: z.record(z.string(), z.number().int().min(0)),
  /** Rows kept with their personal fields cleared or replaced, by data class. */
  detached: z.record(z.string(), z.number().int().min(0)),
  held: z.array(LegalHold),
});
export type ErasureOutcome = z.infer<typeof ErasureOutcome>;

export const EraseBody = z.object({ requestId: z.string().max(64) });

/** What replaces free text the person wrote in a record others keep. */
export const ERASED_TEXT = '[erased]';
/** What replaces the person's name on a record a law keeps (an invoice's recipient). */
export const ERASED_NAME = 'Erased customer';

/** Reasons the holds state (compliance note §5.7). */
export const HOLD_REASONS = {
  tax: 'Tax and accounting records: 8 years from the end of the financial year (Companies Act s.128, CGST Act s.36)',
  logs: 'Traffic data and processing logs: one year (DPDP Rules r.8(3))',
  consent: 'Proof of the consent given and withdrawn (DPDP Act s.6(10))',
  consumer:
    'Consumer complaints and grievances: 3 years (two years to complain under the Consumer Protection Act 2019 s.69, and time to answer one)',
} as const;

const DAY_MS = 86_400_000;

/** India Standard Time, UTC+05:30, with no daylight saving. */
const IST_OFFSET_MS = 330 * 60_000;

/**
 * The end of the Indian financial year (31 March) holding `at`, plus eight years (compliance note
 * §5.7): a record of 10 Oct 2026 (FY 2026-27, ends 31 Mar 2027) is kept until 31 Mar 2035.
 */
export function statutoryUntil(at: Date): Date {
  // The financial year turns on 1 April in India: read the month in IST, not UTC.
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() + 1 : ist.getUTCFullYear();
  return new Date(Date.UTC(year + 8, 2, 31, 23, 59, 59));
}

/** A consumer complaint kept three years from when it was raised. */
export function complaintsUntil(at: Date): Date {
  const until = new Date(at.getTime());
  until.setUTCFullYear(until.getUTCFullYear() + 3);
  return until;
}

/** A log kept a year (366 days, as the retention purges count it) from `at`. */
export const logsUntil = (at: Date): Date => new Date(at.getTime() + 366 * DAY_MS);

/**
 * One hold for `dates` (the records' own dates), or none when there are no records: the until
 * date is the latest of `until(date)`.
 */
export function holdFor(
  dataClass: string,
  reason: string,
  dates: readonly Date[],
  until: (at: Date) => Date,
): LegalHold[] {
  if (dates.length === 0) return [];
  const latest = Math.max(...dates.map((d) => until(d).getTime()));
  return [{ dataClass, count: dates.length, reason, until: new Date(latest).toISOString() }];
}

/** A row made JSON-safe for an export: dates as ISO strings, bigints as decimal strings. */
export function jsonSafe(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]));
  }
  return value;
}

/** Rows made JSON-safe, for `records`. */
export const safeRows = (rows: readonly object[]): Record<string, unknown>[] =>
  rows.map((row) => jsonSafe(row) as Record<string, unknown>);
