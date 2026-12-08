// The platform's GSTR-1 input for an IST month (docs/design/gst-documents.md §5; CGST Act s.37,
// Rule 59): its own outward supplies (commission, fees, inspections, subscriptions) in the
// return's B2B, B2CL, B2CS, credit/debit note, HSN and document tables per registration, and the
// e-commerce operator's Table 14 (supplies made through it, by supplier GSTIN) and Table 15
// (s.9(5) supplies it pays tax on). Read only, every figure as issued; field mappings are the
// CA's to confirm. A document waiting for its IRN, or refused, is in no table (it was not issued
// to anyone yet); one whose IRN was cancelled counts only as cancelled in Table 13.
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, gte, inArray, lt } from 'drizzle-orm';
import { invoices } from '../db/schema';
import {
  b2bRows,
  b2clRows,
  b2csRows,
  docSeriesRows,
  hsnRows,
  noteRows,
  sumAmounts,
  table14Rows,
  table15Rows,
  type Gstr1Doc,
} from './gstr1-rules';
import { isOwnDocument, type Invoice } from './invoices';
import { istMonth } from './reports';

/** The B2CL threshold (r.59 format; ₹1,00,000 from 1 Aug 2024, notification 12/2024). */
export const B2CL_THRESHOLD_KEY = 'tax.gstr1.b2cl_threshold_paise';

/** The platform's own supplies in its own tables; s.9(5) supplies go in Table 15 only. */
export const OWN_KINDS = [
  'commission',
  'platform_fee',
  'platform_service',
  'subscription',
] as const;
const NOTE_KINDS = ['credit_note', 'debit_note'];
/** Documents issued on a supplier's behalf (Table 14). */
const SUPPLIER_KINDS = ['supply', 'credit_note', 'debit_note'];

const docOf = (row: Invoice, originals: ReadonlyMap<string, Invoice>): Gstr1Doc => {
  const original = row.originalInvoiceId ? originals.get(row.originalInvoiceId) : undefined;
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    issuerGstin: row.issuerGstin,
    recipientGstin: row.recipientGstin,
    placeOfSupply: row.placeOfSupply,
    sacCode: row.sacCode,
    issuedAt: row.issuedAt,
    taxablePaise: row.taxablePaise,
    cgstPaise: row.cgstPaise,
    sgstPaise: row.sgstPaise,
    igstPaise: row.igstPaise,
    levyPaise: row.levyPaise,
    totalPaise: row.totalPaise,
    original: original
      ? { number: original.number, issuedAt: original.issuedAt, totalPaise: original.totalPaise }
      : null,
    cancelled: row.einvoiceStatus === 'cancelled',
  };
};

/** One of the platform's registrations' own tables for the month. */
export function registrationTables(gstin: string, docs: readonly Gstr1Doc[], threshold: bigint) {
  const live = docs.filter((d) => !d.cancelled);
  const notes = noteRows(live, threshold);
  return {
    gstin,
    stateCode: gstin.slice(0, 2),
    b2b: b2bRows(live),
    b2cl: b2clRows(live, threshold),
    b2cs: b2csRows(live, threshold),
    cdnr: notes.cdnr,
    cdnur: notes.cdnur,
    hsn: hsnRows(live),
    docs: docSeriesRows(docs),
    totals: { documents: live.length, ...sumAmounts(live) },
  };
}

export type Gstr1Registration = ReturnType<typeof registrationTables>;

/**
 * Whether a document is the report's for `gstin` (none: every registration's): a platform document
 * of that registration, or a supplier's in its state, as Table 14 reads them.
 */
export const inReportOf =
  (gstin: string | undefined) => (r: Pick<Invoice, 'issuerRef' | 'issuerGstin'>) =>
    !gstin ||
    (r.issuerRef === null
      ? r.issuerGstin === gstin
      : r.issuerGstin.slice(0, 2) === gstin.slice(0, 2));

export function createGstr1(deps: {
  db: Db;
  clock: Clock;
  /** Reads a paise setting at an instant (core-api's register); fails closed when it cannot. */
  settings: { paise(key: string, at: Date): Promise<bigint> };
}) {
  const { db, clock, settings } = deps;
  return {
    /** The month's input; with `gstin`, that registration's (and its state's suppliers) only. */
    async report(month: string, gstin?: string) {
      const { from, to } = istMonth(month);
      // The value in force on the month's last day, or now for a month still running.
      const at = new Date(Math.min(to.getTime() - 1, clock.now().getTime()));
      const threshold = await settings.paise(B2CL_THRESHOLD_KEY, at);
      const rows = await db
        .select()
        .from(invoices)
        .where(and(gte(invoices.issuedAt, from), lt(invoices.issuedAt, to)));
      const originalIds = [
        ...new Set(rows.flatMap((r) => (r.originalInvoiceId ? [r.originalInvoiceId] : []))),
      ];
      const originals = new Map(
        (originalIds.length
          ? await db.select().from(invoices).where(inArray(invoices.id, originalIds))
          : []
        ).map((o) => [o.id, o]),
      );
      const waiting = (r: Invoice) =>
        r.einvoiceStatus === 'pending' || r.einvoiceStatus === 'failed';
      const platform = rows.filter((r) => r.issuerRef === null);
      // FG-06: a supplier's document waiting for its IRN is left out of Table 14 and counted too;
      // with `gstin`, only the documents this registration's report would hold.
      const awaitingIrn = rows.filter((r) => waiting(r) && inReportOf(gstin)(r)).length;
      const issued = platform.filter((r) => !waiting(r));
      const mine = (r: Invoice) => !gstin || r.issuerGstin === gstin;

      const own = issued.filter(
        (r) =>
          mine(r) &&
          ((OWN_KINDS as readonly string[]).includes(r.kind) || NOTE_KINDS.includes(r.kind)),
      );
      const byGstin = new Map<string, Gstr1Doc[]>();
      for (const r of own) {
        byGstin.set(r.issuerGstin, [...(byGstin.get(r.issuerGstin) ?? []), docOf(r, originals)]);
      }
      const registrations = [...byGstin.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([g, docs]) => registrationTables(g, docs, threshold));

      const table15 = table15Rows(
        issued
          .filter((r) => mine(r) && r.kind === 'service_9_5' && r.einvoiceStatus !== 'cancelled')
          .map((r) => docOf(r, originals)),
      );
      const table14 = table14Rows(
        rows
          .filter(
            (r) =>
              r.issuerRef !== null &&
              !waiting(r) &&
              SUPPLIER_KINDS.includes(r.kind) &&
              !isOwnDocument(r) &&
              (!gstin || r.issuerGstin.slice(0, 2) === gstin.slice(0, 2)),
          )
          .map((r) => docOf(r, originals)),
      );
      return {
        month,
        gstin: gstin ?? null,
        b2clThresholdPaise: threshold,
        registrations,
        table14,
        table15,
        awaitingIrn,
      };
    },
  };
}

export type Gstr1 = ReturnType<typeof createGstr1>;
export type Gstr1Report = Awaited<ReturnType<Gstr1['report']>>;
