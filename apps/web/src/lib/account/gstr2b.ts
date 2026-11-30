// A business's GSTR-2B reconciliation on the web (docs/design/gstr2b-reconciliation.md §6; FG-29):
// the links that carry the business and period, what a role may do, each outcome's tone, the
// follow-up form read into core-api's body, which file the buyer chose, and a workbook's GSTR-2B
// sheets turned into CSV text in the browser (core-api reads them with one parser). Everything is
// checked again in core-api. Pure: unit-tested.
import type { Tone } from './format';

export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
export const OUTCOMES = ['matched', 'mismatch', 'in_2b_only', 'in_books_only'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const DIFFERENCES = ['taxable', 'tax', 'date'] as const;
export const FOLLOW_UP_STATUSES = ['followed_up', 'accepted'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];
export const FOLLOW_UP_FILTERS = ['open', 'followed_up', 'accepted'] as const;
export const DOC_TYPES = ['invoice', 'credit_note', 'debit_note'] as const;
export const BOOK_SOURCES = ['platform', 'outside', 'recorded'] as const;
/** core-api's warnings on an import (gstr2b-parse.ts). */
export const WARNING_CODES = [
  'UNKNOWN_VERSION',
  'SECTION_SKIPPED',
  'ENTRY_GSTIN_INVALID',
  'ENTRY_NUMBER_MISSING',
  'ENTRY_DATE_INVALID',
  'ENTRY_AMOUNT_INVALID',
  'VALUE_MISMATCH',
  'SUMMARY_MISMATCH',
  'DUPLICATE_ENTRY',
  'SHEET_UNKNOWN',
] as const;
/** Why core-api refused a file (422 `GSTR2B_INVALID`'s reason), and its other refusals. */
export const REFUSALS = [
  'NOT_JSON',
  'NOT_CSV',
  'NO_SECTIONS',
  'NO_ENTRIES',
  'MIXED_FORMATS',
  'GSTIN_MISMATCH',
  'PERIOD_MISMATCH',
  'PERIOD_INVALID',
  'TOO_MANY_ENTRIES',
  'GSTIN_UNKNOWN',
  'GSTR2B_OFF',
  'FILE_TOO_LARGE',
  'FILE_UNREADABLE',
  'NO_SHEETS',
] as const;
export type Refusal = (typeof REFUSALS)[number];
export const FOLLOW_UP_NOTE_MAX = 500;
/** core-api's largest file (routes-gstr2b.ts), less room for the request around it. */
export const MAX_FILE_BYTES = 15_000_000;
/** The sheets of the portal's Excel download that are reconciled (G-P4). */
export const GSTR2B_SHEETS = ['B2B', 'B2BA', 'B2B-CDNR', 'B2B-CDNRA'] as const;

export const OUTCOME_TONE: Record<Outcome, Tone> = {
  matched: 'safe',
  mismatch: 'waiting',
  in_2b_only: 'neutral',
  in_books_only: 'problem',
};

const forOrg = (orgId: string, extra: Record<string, string | undefined> = {}) => {
  const query = new URLSearchParams({ for: orgId });
  for (const [k, v] of Object.entries(extra)) if (v) query.set(k, v);
  return query.toString();
};
/** The business's imports, and one period's result (with its filters). */
export const gstr2bHref = (orgId: string) => `/account/purchases/gstr2b?${forOrg(orgId)}`;
export const gstr2bPeriodHref = (
  orgId: string,
  period: string,
  filters: Record<string, string | undefined> = {},
) => `/account/purchases/gstr2b/${encodeURIComponent(period)}?${forOrg(orgId, filters)}`;
export const gstr2bExportHref = (
  orgId: string,
  period: string,
  filters: Record<string, string | undefined> = {},
) => `/account/purchases/gstr2b/${encodeURIComponent(period)}/export?${forOrg(orgId, filters)}`;
/** Where the browser posts the files (a route handler: server actions are held at 1 MB). */
export const gstr2bUploadHref = (orgId: string) => `/api/uploads/gstr2b?${forOrg(orgId)}`;

/** Owners and accountants read money (`org:money:read`); owners import and follow up. */
export const mayRead = (role: string) => role === 'owner' || role === 'accountant';
export const mayManage = (role: string) => role === 'owner';

/** The filters a period's page takes from its address, the unknown ones dropped. */
export function filtersOf(search: Record<string, string | undefined>) {
  const pick = <T extends readonly string[]>(values: T, v: string | undefined) =>
    v && (values as readonly string[]).includes(v) ? (v as T[number]) : undefined;
  const supplier = /^[0-9]{2}[A-Z0-9]{13}$/.test(search['supplier'] ?? '')
    ? search['supplier']
    : undefined;
  return {
    outcome: pick(OUTCOMES, search['outcome']),
    supplierGstin: supplier,
    followUp: pick(FOLLOW_UP_FILTERS, search['followUp']),
  };
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** G-F1: the follow-up form: the item, a status, and a note of at most 500 characters. */
export function parseFollowUp(
  form: FormData,
): Parsed<{ itemKey: string; status: FollowUpStatus; note: string | null }> {
  const itemKey = String(form.get('itemKey') ?? '').trim();
  const status = String(form.get('status') ?? '');
  const note = String(form.get('note') ?? '').trim();
  if (itemKey === '' || itemKey.length > 200) return { ok: false, error: 'FOLLOW_UP_INVALID' };
  if (!(FOLLOW_UP_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, error: 'FOLLOW_UP_INVALID' };
  }
  if (note.length > FOLLOW_UP_NOTE_MAX) return { ok: false, error: 'NOTE_TOO_LONG' };
  return { ok: true, value: { itemKey, status: status as FollowUpStatus, note: note || null } };
}

/** Which kind of file the buyer chose, by its name. */
export function fileKindOf(name: string): 'json' | 'csv' | 'xlsx' | null {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.zip.json')) return 'json';
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) return 'csv';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  return null;
}

/** A workbook cell as `read-excel-file` gives it. */
export type Cell = string | number | boolean | Date | null;

/** A date cell as the portal writes dates: dd-mm-yyyy (the workbook's own day, in UTC). */
const cellText = (cell: Cell): string => {
  if (cell === null) return '';
  if (cell instanceof Date) {
    const d = String(cell.getUTCDate()).padStart(2, '0');
    const m = String(cell.getUTCMonth() + 1).padStart(2, '0');
    return `${d}-${m}-${cell.getUTCFullYear()}`;
  }
  return String(cell);
};
const quoted = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** A sheet's rows as CSV text, as the portal's own CSV would have them. */
export const sheetToCsv = (rows: readonly (readonly Cell[])[]): string =>
  rows.map((r) => r.map((c) => quoted(cellText(c))).join(',')).join('\n');

/** The workbook's GSTR-2B sheets (by name, any case) as CSV files for core-api. */
export function workbookFiles(
  sheets: readonly { sheet: string; data: readonly (readonly Cell[])[] }[],
): { name: string; format: 'csv'; content: string }[] {
  const wanted = new Set<string>(GSTR2B_SHEETS);
  return sheets
    .filter((s) => wanted.has(s.sheet.trim().toUpperCase()))
    .map((s) => ({
      name: s.sheet.trim().toUpperCase(),
      format: 'csv' as const,
      content: sheetToCsv(s.data),
    }));
}

/** A refusal's code from core-api's answer: its reason for an invalid file, else its code. */
export function refusalOf(body: unknown): string {
  const error = (body as { error?: { code?: string; details?: { reason?: string } } } | null)
    ?.error;
  if (error?.code === 'GSTR2B_INVALID' && error.details?.reason) return error.details.reason;
  return error?.code ?? 'GENERIC';
}
