// When an invoice must have an IRN (docs/design/adaptability.md §4.4): statutory, dated settings
// per {Brand} registration. `tax.einvoice.applicable_from` at `state:<code>` (`none`: not
// applicable, the shipped value until the owner and the CA give {Brand}'s date, D39) and
// `tax.einvoice.document_kinds` (which of {Brand}'s invoice kinds). Only documents to a recipient
// with a GSTIN: a consumer's (B2C) invoice is untouched. A seller's goods invoice and its notes,
// issued on its behalf, follow the supplier's own turnover (FG-06, `supplierEinvoiceStatusFor`).
// Pure.
import { AppError } from '@platform/kernel';
import type { InvoiceKind } from '../db/schema';
import type { SettingValue } from '../settings';

export const EINVOICE_KEYS = {
  applicableFrom: 'tax.einvoice.applicable_from',
  documentKinds: 'tax.einvoice.document_kinds',
  schemaVersion: 'tax.einvoice.schema_version',
  /** TC-08: the days after its date within which the IRP still takes a document; 0: no limit. */
  reportingWindowDays: 'tax.einvoice.reporting_window_days',
} as const;

/** `applicable_from`'s value while e-invoicing does not apply to a registration. */
export const NOT_APPLICABLE = 'none';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** {Brand}'s own invoice kinds an IRN may be required on (`tax.einvoice.document_kinds`). */
export const EINVOICE_DOCUMENT_KINDS = [
  'commission',
  'platform_fee',
  'service_9_5',
  'subscription',
  'credit_note',
  // FG-05: a debit note, `DBN` at the IRP (gst-documents.md §4).
  'debit_note',
] as const satisfies readonly InvoiceKind[];

export interface EInvoiceRules {
  /** The IST day from which a registration's documents need an IRN; null: never. */
  applicableFrom: string | null;
  documentKinds: readonly string[];
}

/** Rules under which nothing is e-invoiced. */
export const NO_EINVOICE: EInvoiceRules = { applicableFrom: null, documentKinds: [] };

const invalid = (key: string) =>
  new AppError('SETTINGS_UNAVAILABLE', 503, `The setting ${key} has an unexpected value.`, {
    key,
  });

/** The rules from rows already read; a value that does not fit is refused (fail closed). */
export function einvoiceRulesOf(rows: ReadonlyMap<string, SettingValue>): EInvoiceRules {
  const from = rows.get(EINVOICE_KEYS.applicableFrom)?.value;
  const kinds = rows.get(EINVOICE_KEYS.documentKinds)?.value;
  if (typeof from !== 'string' || (from !== NOT_APPLICABLE && !DAY.test(from))) {
    throw invalid(EINVOICE_KEYS.applicableFrom);
  }
  if (!Array.isArray(kinds) || kinds.some((k) => typeof k !== 'string')) {
    throw invalid(EINVOICE_KEYS.documentKinds);
  }
  return { applicableFrom: from === NOT_APPLICABLE ? null : from, documentKinds: kinds };
}

const IST_OFFSET_MS = 330 * 60_000;
const istDay = (at: Date) => new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** What applicability looks at on a document about to be issued. */
export interface EInvoiceSubject {
  kind: InvoiceKind;
  /** The supplier party where {Brand} issues on a seller's or vendor's behalf; null: {Brand}'s. */
  issuerRef: string | null;
  recipientGstin: string | null;
  issuedAt: Date;
}

/**
 * Whether the document is registered at the IRP before it is sent: {Brand}'s own, of a kind the
 * rules list, to a recipient with a GSTIN, dated on or after the registration's day.
 */
export function einvoiceApplies(rules: EInvoiceRules, doc: EInvoiceSubject): boolean {
  if (rules.applicableFrom === null) return false;
  if (doc.issuerRef !== null) return false;
  if (!doc.recipientGstin) return false;
  if (!rules.documentKinds.includes(doc.kind)) return false;
  return istDay(doc.issuedAt) >= rules.applicableFrom;
}

/** The status an invoice is issued with: `pending` when it waits for its IRN, else none. */
export const einvoiceStatusFor = (
  rules: EInvoiceRules,
  doc: EInvoiceSubject,
): { einvoiceStatus?: 'pending' | undefined } =>
  einvoiceApplies(rules, doc) ? { einvoiceStatus: 'pending' } : {};

/**
 * FG-06 (seller-invoicing.md §3.3): a supplier's document issued on its behalf waits for its IRN
 * when e-invoicing applies to the supplier (core-api's answer, or its invoice's for a note) and the
 * recipient has a GSTIN (B2B); a consumer's is untouched.
 */
export const supplierEinvoiceStatusFor = (
  supplierApplies: boolean,
  recipientGstin: string | null,
): { einvoiceStatus?: 'pending' | undefined } =>
  supplierApplies && recipientGstin ? { einvoiceStatus: 'pending' } : {};

/** The reporting window from rows already read (a whole number of days, 0: none); else refused. */
export function reportingWindowOf(rows: ReadonlyMap<string, SettingValue>): number {
  const days = rows.get(EINVOICE_KEYS.reportingWindowDays)?.value;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 0) {
    throw invalid(EINVOICE_KEYS.reportingWindowDays);
  }
  return days;
}

const DAY_MS = 86_400_000;

/**
 * TC-08: whether a document dated `issuedAt` is past the IRP's reporting window at `now`, both as
 * IST days (GSTN: an invoice older than the window is not taken). A window of 0 never passes.
 */
export function pastReportingWindow(windowDays: number, issuedAt: Date, now: Date): boolean {
  if (windowDays === 0) return false;
  const days = (Date.parse(istDay(now)) - Date.parse(istDay(issuedAt))) / DAY_MS;
  return days > windowDays;
}
