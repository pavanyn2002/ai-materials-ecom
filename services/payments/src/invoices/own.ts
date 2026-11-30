// A vendor's own tax invoices for its off-platform clients (docs/design/toolkit.md K3, K4, §4):
// issued on the vendor's behalf in its own series, outside any hold, as supply invoices with lines.
// The number is taken from `TK:<gstin>:<prefix>` in the invoice's own transaction (Rule 46, gap
// free); the document's subject (the toolkit's invoice, `tki_…`) stands in the hold column, so the
// existing unique index keeps it once per subject. Cancellation is a credit note for the whole
// invoice (Rule 53), once.
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq, sql } from 'drizzle-orm';
import { invoiceLines, invoices, invoiceSeries, subMerchants } from '../db/schema';
import { audit, hashOf, isUniqueViolation, type Actor } from '../holds/shared';
import { financialYearOf } from '../releases/breakdown';
import { openSubMerchant } from '../releases/submerchants';
import type { SettingsReader } from '../settings';
import { linesOf, MAX_NUMBER_LENGTH, splitGst, type Invoice, type InvoiceLine } from './invoices';

/** K3: 1–3 capitals or digits, starting with a letter. */
export const OWN_PREFIX = /^[A-Z][A-Z0-9]{0,2}$/;
const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;
/** Marks a vendor's own documents; their PDFs belong to the vendor's organisation. */
export const OWN_KEY_PREFIX = 'own:';
const OWN_CANCEL_PREFIX = 'own-cancel:';

export interface OwnLineInput {
  description: string;
  /** The SAC (or HSN) of the line. */
  code: string;
  quantity: string;
  /** A GST unit quantity code (UQC). */
  unit: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
}

export interface OwnInvoiceInput {
  /** The vendor's document this invoice is (`tki_…`); one invoice per subject. */
  subjectRef: string;
  supplier: { gstin: string; name: string; address: string };
  buyer: { name: string; gstin: string | null; address: string | null };
  /** The vendor's own reference for the buyer (its client, `tkc_…`). */
  recipientRef: string;
  placeOfSupply: string;
  prefix: string;
  description: string;
  lines: OwnLineInput[];
}

export interface IssuedOwn {
  invoice: Invoice;
  lines: InvoiceLine[];
  replayed: boolean;
}

const invalid = (field: string, message: string) =>
  new AppError('INVOICE_INVALID', 422, message, { field });

const fyDigits = (fy: string) => `${fy.slice(2, 4)}${fy.slice(5, 7)}`;

/**
 * `INV-2627-T-00001`, and a credit note `INV-2627-C-00001` (K3), at most 16 characters (Rule 46).
 * Three hyphens: the platform's layouts (`invoice.series.pattern`) allow at most two separators,
 * so an own number can never be one of the platform's under the same GSTIN, whatever Ops set.
 */
export function ownNumber(prefix: string, fy: string, seq: number, credit = false): string {
  if (!OWN_PREFIX.test(prefix)) throw invalid('prefix', 'A prefix is 1–3 capitals or digits.');
  if (seq < 1 || seq > 99_999) {
    throw new AppError('SERIES_FULL', 409, 'This series has used every number this year.');
  }
  const number = `${prefix}-${fyDigits(fy)}-${credit ? 'C' : 'T'}-${String(seq).padStart(5, '0')}`;
  if (number.length > MAX_NUMBER_LENGTH) {
    throw new AppError('INVOICE_NUMBER_INVALID', 500, `Invoice number layout gives ${number}.`);
  }
  return number;
}

/** Whether a number has the own layout, which no platform layout can produce. */
export const OWN_NUMBER = /^[A-Z][A-Z0-9]{0,2}-\d{4}-[TC]-\d{5}$/;

/** The prefix an own number was issued under (`INV-2627-T-00001` → `INV`). */
export const prefixOf = (number: string) => number.split('-')[0] ?? '';

/** The next number of a series, taken in the caller's transaction (I1). */
async function take(tx: Tx, series: string, fy: string): Promise<number> {
  const [row] = await tx
    .insert(invoiceSeries)
    .values({ prefix: series, financialYear: fy, nextNumber: 2 })
    .onConflictDoUpdate({
      target: [invoiceSeries.prefix, invoiceSeries.financialYear],
      set: { nextNumber: sql`${invoiceSeries.nextNumber} + 1` },
    })
    .returning();
  return (row?.nextNumber ?? 2) - 1;
}

const taxAt = (taxablePaise: bigint, rateBps: number) =>
  Money.percentage(Money.ofPaise(taxablePaise), BigInt(rateBps)).amountPaise;

function checkLines(lines: readonly OwnLineInput[]) {
  if (lines.length === 0) throw invalid('lines', 'An invoice has at least one line.');
  for (const [i, line] of lines.entries()) {
    const at = `lines.${i}`;
    if (!QUANTITY.test(line.quantity) || /^0+(\.0+)?$/.test(line.quantity)) {
      throw invalid(at, 'Each line has a quantity.');
    }
    if (line.taxablePaise <= 0n) throw invalid(at, 'Each line has a taxable value.');
    if (line.gstRateBps < 0 || line.gstRateBps > 10_000) throw invalid(at, 'A rate is 0–100%.');
    if (line.gstPaise !== taxAt(line.taxablePaise, line.gstRateBps)) {
      throw invalid(at, 'A line’s GST is its taxable value at its rate, rounded to the paisa.');
    }
  }
}

export function createOwnInvoices({
  db,
  clock,
  settings,
}: {
  db: Db;
  clock: Clock;
  settings: Pick<SettingsReader, 'issuer'>;
}) {
  async function load(
    id: string,
    exec: Db | Tx = db,
  ): Promise<{ invoice: Invoice; lines: InvoiceLine[] }> {
    const [invoice] = await exec.select().from(invoices).where(eq(invoices.id, id));
    if (!invoice) throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
    return { invoice, lines: (await linesOf(exec, [invoice.id])).get(invoice.id) ?? [] };
  }

  async function byKey(key: string) {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.requestKey, key));
    return invoice ? load(invoice.id) : undefined;
  }

  /** Inserts the head and lines; CGST and SGST halves when the place is the supplier's state. */
  async function insert(
    tx: Tx,
    head: Omit<
      typeof invoices.$inferInsert,
      'id' | 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'totalPaise'
    >,
    lines: readonly (OwnLineInput & { originalLineNo?: number })[],
  ) {
    const intra = head.placeOfSupply === head.issuerGstin.slice(0, 2);
    const id = newId('inv');
    const rows = lines.map((line, index) => ({
      invoiceId: id,
      lineNo: index + 1,
      originalLineNo: line.originalLineNo ?? null,
      description: line.description,
      hsnCode: line.code,
      quantity: line.quantity,
      unit: line.unit,
      taxablePaise: line.taxablePaise,
      gstRateBps: line.gstRateBps,
      ...splitGst(line.gstPaise, intra),
      totalPaise: line.taxablePaise + line.gstPaise,
    }));
    const sum = (f: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'totalPaise') =>
      rows.reduce((acc, row) => acc + row[f], 0n);
    const [invoice] = await tx
      .insert(invoices)
      .values({
        ...head,
        id,
        taxablePaise: sum('taxablePaise'),
        cgstPaise: sum('cgstPaise'),
        sgstPaise: sum('sgstPaise'),
        igstPaise: sum('igstPaise'),
        totalPaise: sum('totalPaise'),
      })
      .returning();
    const inserted = await tx.insert(invoiceLines).values(rows).returning();
    return { invoice: invoice as Invoice, lines: inserted };
  }

  /** The supplier GSTIN must be the party's own where Payments knows the party (K7). */
  async function assertSupplier(tx: Tx, partyRef: string, gstin: string) {
    const [account] = await tx.select().from(subMerchants).where(openSubMerchant(partyRef));
    if (account?.gstClassification === 'unregistered') {
      throw invalid('supplier.gstin', 'The party is not registered for GST.');
    }
    if (account?.gstin && account.gstin !== gstin) {
      throw invalid('supplier.gstin', 'The GSTIN is not the party’s.');
    }
  }

  return {
    get: load,

    /** K3: the vendor's own tax invoice; once per subject, replayed when repeated. */
    async issue(partyRef: string, input: OwnInvoiceInput, actor: Actor): Promise<IssuedOwn> {
      if (!OWN_PREFIX.test(input.prefix)) throw invalid('prefix', 'A prefix is 1–3 capitals.');
      checkLines(input.lines);
      const key = `${OWN_KEY_PREFIX}${partyRef}:${input.subjectRef}`;
      const hash = hashOf([partyRef, input]);
      const conflict = () =>
        new AppError('INVOICE_EXISTS', 409, 'This document was invoiced with other content.');
      const replay = async () => {
        const earlier = await byKey(key);
        if (earlier && earlier.invoice.requestHash !== hash) throw conflict();
        return earlier && { ...earlier, replayed: true };
      };
      const earlier = await replay();
      if (earlier) return earlier;
      const issuedAt = clock.now();
      const issuer = await settings.issuer(issuedAt);
      try {
        const issued = await db.transaction(async (tx) => {
          await assertSupplier(tx, partyRef, input.supplier.gstin);
          const fy = financialYearOf(issuedAt);
          const seq = await take(tx, `TK:${input.supplier.gstin}:${input.prefix}`, fy);
          const result = await insert(
            tx,
            {
              number: ownNumber(input.prefix, fy, seq),
              kind: 'supply',
              issuerGstin: input.supplier.gstin,
              issuerName: input.supplier.name,
              issuerAddress: input.supplier.address,
              issuerRef: partyRef,
              platformIssuer: issuer,
              recipientKind: 'customer',
              recipientRef: input.recipientRef,
              recipientGstin: input.buyer.gstin,
              recipientName: input.buyer.name,
              recipientAddress: input.buyer.address,
              placeOfSupply: input.placeOfSupply,
              sacCode: input.lines[0]!.code,
              description: input.description,
              holdId: input.subjectRef,
              entryId: null,
              originalInvoiceId: null,
              requestKey: key,
              requestHash: hash,
              issuedAt,
            },
            input.lines,
          );
          await audit(
            tx,
            actor,
            'invoice.own_issued',
            { type: 'invoice', id: result.invoice.id },
            { partyRef, subjectRef: input.subjectRef, number: result.invoice.number },
            clock,
          );
          return result;
        });
        return { ...issued, replayed: false };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A concurrent identical request won, or the subject has another invoice.
        const winner = await replay();
        if (!winner) throw conflict();
        return winner;
      }
    },

    /** K4: the vendor's credit note for the whole invoice, once; a repeat answers it. */
    async cancel(partyRef: string, invoiceId: string, reason: string, actor: Actor) {
      const key = `${OWN_CANCEL_PREFIX}${invoiceId}`;
      const earlier = await byKey(key);
      if (earlier) {
        if (earlier.invoice.issuerRef !== partyRef)
          throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
        return { ...earlier, replayed: true };
      }
      const { invoice: original, lines } = await load(invoiceId);
      if (
        original.issuerRef !== partyRef ||
        original.kind !== 'supply' ||
        !original.requestKey?.startsWith(OWN_KEY_PREFIX)
      ) {
        throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
      }
      const issuedAt = clock.now();
      const issuer = await settings.issuer(issuedAt);
      try {
        const issued = await db.transaction(async (tx) => {
          const fy = financialYearOf(issuedAt);
          const prefix = prefixOf(original.number);
          const seq = await take(tx, `TK:${original.issuerGstin}:${prefix}:C`, fy);
          const result = await insert(
            tx,
            {
              number: ownNumber(prefix, fy, seq, true),
              kind: 'credit_note',
              issuerGstin: original.issuerGstin,
              issuerName: original.issuerName,
              issuerAddress: original.issuerAddress,
              issuerRef: original.issuerRef,
              platformIssuer: issuer,
              recipientKind: original.recipientKind,
              recipientRef: original.recipientRef,
              recipientGstin: original.recipientGstin,
              recipientName: original.recipientName,
              recipientAddress: original.recipientAddress,
              placeOfSupply: original.placeOfSupply,
              sacCode: original.sacCode,
              description: `Credit note against ${original.number}: ${reason}`.slice(0, 300),
              holdId: original.holdId,
              entryId: null,
              originalInvoiceId: original.id,
              requestKey: key,
              requestHash: hashOf([invoiceId]),
              issuedAt,
            },
            lines.map((l) => ({
              originalLineNo: l.lineNo,
              description: l.description,
              code: l.hsnCode,
              quantity: l.quantity,
              unit: l.unit,
              taxablePaise: l.taxablePaise,
              gstRateBps: l.gstRateBps,
              gstPaise: l.cgstPaise + l.sgstPaise + l.igstPaise,
            })),
          );
          await audit(
            tx,
            actor,
            'invoice.own_cancelled',
            { type: 'invoice', id: result.invoice.id },
            { originalInvoiceId: original.id, number: result.invoice.number },
            clock,
          );
          return result;
        });
        return { ...issued, replayed: false };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await byKey(key);
        if (!winner) throw error;
        return { ...winner, replayed: true };
      }
    },
  };
}

export type OwnInvoices = ReturnType<typeof createOwnInvoices>;
