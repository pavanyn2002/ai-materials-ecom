// Goods tax invoices, credit notes and debit notes (docs/design/materials-orders.md Q4, C7;
// gst-documents.md §3). A seller's goods invoice is issued when the goods leave (CGST Act
// s.31(1)(a)), before any release, on the seller's behalf in its own series; refunds after it are
// matched by the seller's credit notes, and a price that goes up after it by its debit notes
// (s.34(3), FG-05), each covered by money already in the order's hold.
// The ledger checks arithmetic (each line's tax at its stated rate), never the rates themselves.
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, ne, sql } from 'drizzle-orm';
import { invoiceLines, invoices, setOffs, subMerchants } from '../db/schema';
import { NOTHING_SUPPLIED, type SuppliedSoFar } from '../releases/part-rules';
import { openSubMerchant } from '../releases/submerchants';
import {
  audit,
  hashOf,
  idempotencyMismatch,
  isUniqueViolation,
  lockHold,
  scopedKey,
  type Actor,
  type Hold,
} from '../holds/shared';
import { supplierEinvoiceStatusFor } from '../einvoice/applicability';
import { SETTING_KEYS, textOf, type SettingsReader } from '../settings';
import { linesOf, nextNumber, splitGst, type Invoice, type InvoiceLine } from './invoices';
import {
  byCode,
  checkCodesOnce,
  checkLineLevies,
  levyAmountJson,
  levyAmountOf,
  levyTotal,
  lineLevyJson,
  lineLevyOf,
  type LineLevy,
} from './levies';

export interface GoodsLineInput {
  description: string;
  hsnCode: string;
  /** Up to three decimal places. */
  quantity: string;
  unit: string;
  taxablePaise: bigint;
  gstRateBps: number;
  gstPaise: bigint;
  /**
   * The seller's own promotion's discount before GST (seller-promotions.md S5): recorded on the
   * line; `taxablePaise` is already net of it.
   */
  discountPaise?: bigint | undefined;
  /**
   * Its levies besides GST (adaptability.md §4.2, R3-16), each checked at its stated rate on its
   * stated base; absent without one, so the request and its hash are as before.
   */
  levies?: LineLevy[] | undefined;
}

export interface GoodsInvoiceInput {
  /** The seller the hold will be released to; the supplier GSTIN must be its own. */
  payeeRef: string;
  supplier: { gstin: string; name: string; address: string };
  /** Two-digit GST state code of the delivery site. */
  placeOfSupply: string;
  lines: GoodsLineInput[];
  /** A business buyer (trade-accounts.md T3): invoiced to its name, address and GSTIN. */
  buyer?: { name: string; gstin: string | null; address: string | null } | undefined;
  /** FG-06: the seller's documents need an IRN (seller-invoicing.md §3.3); not hashed. */
  supplierEinvoicing?: boolean | undefined;
}

export interface CreditLineInput {
  lineNo: number;
  quantity: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  /**
   * The credited part of each of the line's levies (R3-16), by code: core-api's share of the
   * line's levy for the quantity, never more in all than the line's.
   */
  levies?: { code: string; amountPaise: bigint }[] | undefined;
}

export interface CreditNoteInput {
  reason: string;
  lines: CreditLineInput[];
}

/**
 * A debit note's line (FG-05): the further taxable value and its GST at the invoiced line's rate,
 * and any further quantity ("0" when only the price went up). A line bearing a levy besides GST is
 * not debited (gst-documents.md D4).
 */
export interface DebitLineInput {
  lineNo: number;
  quantity: string;
  taxablePaise: bigint;
  gstPaise: bigint;
}

export interface DebitNoteInput {
  reason: string;
  lines: DebitLineInput[];
}

export interface IssuedInvoice {
  invoice: Invoice;
  lines: InvoiceLine[];
}

/** What a goods invoice still stands for: its totals less its credit notes, plus its debit notes. */
export interface GoodsStanding {
  invoice: Invoice;
  netTaxablePaise: bigint;
  netTotalPaise: bigint;
  /** Each levy besides GST by code, less what credit notes credited (R3-16); empty without. */
  netLevies: ReadonlyMap<string, bigint>;
  /** What its credit notes credited and its debit notes added, in all (FG-05). */
  creditedPaise: bigint;
  debitedPaise: bigint;
}

const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;

/** The notes against an invoice, which may add to what a line can still be credited. */
type NoteKind = 'credit_note' | 'debit_note';

const invalid = (field: string, message: string) =>
  new AppError('INVOICE_INVALID', 422, message, { field });

/** A quantity in thousandths, so quantities compare exactly. */
function thousandths(quantity: string): bigint {
  if (!QUANTITY.test(quantity)) throw invalid('quantity', `${quantity} is not a quantity.`);
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

const taxAt = (taxablePaise: bigint, rateBps: number) =>
  Money.percentage(Money.ofPaise(taxablePaise), BigInt(rateBps)).amountPaise;

function checkLine(line: { taxablePaise: bigint; gstPaise: bigint }, rateBps: number, at: string) {
  if (line.taxablePaise <= 0n) throw invalid(at, 'Each line has a taxable value.');
  if (rateBps < 0 || rateBps > 10_000) throw invalid(at, 'A GST rate is 0 to 100%.');
  if (line.gstPaise !== taxAt(line.taxablePaise, rateBps)) {
    throw invalid(at, 'A line’s GST is its taxable value at its rate, rounded to the paisa.');
  }
}

/** What a line of a goods invoice has been credited so far. */
interface Credited {
  qty: bigint;
  taxable: bigint;
  gst: bigint;
  /** By levy code (R3-16). */
  levies: ReadonlyMap<string, bigint>;
}
const NOTHING_CREDITED: Credited = { qty: 0n, taxable: 0n, gst: 0n, levies: new Map() };

const addLevies = (
  seen: ReadonlyMap<string, bigint>,
  more: readonly { code: string; amountPaise: bigint }[],
): Map<string, bigint> => {
  const out = new Map(seen);
  for (const l of more) out.set(l.code, (out.get(l.code) ?? 0n) + l.amountPaise);
  return out;
};

/**
 * A credit note line's levies (R3-16): each a levy of the line it credits, once, not negative,
 * printed with that line's label, column, computation and rate (a share has no base of its own,
 * so none is kept). A zero part is left out; a line without levies credits none.
 */
function creditedLevies(source: InvoiceLine, line: CreditLineInput, at: string): LineLevy[] {
  const wanted = (line.levies ?? []).filter((l) => l.amountPaise !== 0n);
  checkCodesOnce(wanted, at);
  return wanted.map((l, i) => {
    const own = source.levies.find((s) => s.code === l.code);
    if (!own) throw invalid(`${at}.levies.${i}`, `Line ${line.lineNo} bears no ${l.code}.`);
    if (l.amountPaise < 0n) throw invalid(`${at}.levies.${i}`, 'A levy is not negative.');
    return { ...lineLevyOf(own), basePaise: null, amountPaise: l.amountPaise };
  });
}

export function createGoodsInvoices({
  db,
  clock,
  settings,
}: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
}) {
  /** Inserts an invoice and its lines, taxed CGST/SGST when the place is the supplier's state. */
  async function insert(
    tx: Tx,
    head: Omit<
      typeof invoices.$inferInsert,
      'id' | 'number' | 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'totalPaise'
    >,
    lines: (GoodsLineInput & { originalLineNo?: number })[],
  ): Promise<IssuedInvoice> {
    const intra = head.placeOfSupply === head.issuerGstin.slice(0, 2);
    const id = newId('inv');
    const rows = lines.map((line, index) => {
      const tax = splitGst(line.gstPaise, intra);
      const levyPaise = levyTotal(line.levies);
      return {
        invoiceId: id,
        lineNo: index + 1,
        originalLineNo: line.originalLineNo ?? null,
        description: line.description,
        hsnCode: line.hsnCode,
        quantity: line.quantity,
        unit: line.unit,
        taxablePaise: line.taxablePaise,
        discountPaise: line.discountPaise ?? 0n,
        gstRateBps: line.gstRateBps,
        ...tax,
        // R3-16: `[]` and 0 without a levy, as every line before.
        levies: (line.levies ?? []).map(lineLevyJson),
        levyPaise,
        totalPaise: line.taxablePaise + line.gstPaise + levyPaise,
      };
    });
    const sum = (
      field: 'taxablePaise' | 'cgstPaise' | 'sgstPaise' | 'igstPaise' | 'levyPaise' | 'totalPaise',
    ) => rows.reduce((acc, row) => acc + row[field], 0n);
    const [invoice] = await tx
      .insert(invoices)
      .values({
        ...head,
        id,
        number: await nextNumber(tx, head.kind, head.issuedAt, head.issuerGstin, settings),
        taxablePaise: sum('taxablePaise'),
        cgstPaise: sum('cgstPaise'),
        sgstPaise: sum('sgstPaise'),
        igstPaise: sum('igstPaise'),
        // The lines' levies by code (§4.2); `[]` and 0 without one.
        levies: byCode(lines.flatMap((l) => l.levies ?? [])).map(levyAmountJson),
        levyPaise: sum('levyPaise'),
        totalPaise: sum('totalPaise'),
      })
      .returning();
    const inserted = await tx.insert(invoiceLines).values(rows).returning();
    return { invoice: invoice as Invoice, lines: inserted };
  }

  async function byKey(key: string): Promise<IssuedInvoice | undefined> {
    const [invoice] = await db.select().from(invoices).where(eq(invoices.requestKey, key));
    if (!invoice) return undefined;
    return { invoice, lines: (await linesOf(db, [invoice.id])).get(invoice.id) ?? [] };
  }

  /** Replays an earlier request with the same content; refuses one with other content. */
  async function replay(key: string, hash: string, conflict: () => AppError) {
    const earlier = await byKey(key);
    if (earlier && earlier.invoice.requestHash !== hash) throw conflict();
    return earlier;
  }

  /** The seller being invoiced for is the hold's future payee, under its own GSTIN. */
  async function assertSupplier(tx: Tx, input: GoodsInvoiceInput) {
    const [payee] = await tx.select().from(subMerchants).where(openSubMerchant(input.payeeRef));
    if (!payee || payee.partyKind !== 'seller' || payee.gstClassification !== 'registered') {
      throw invalid('payeeRef', 'Goods are invoiced for a registered seller with an account.');
    }
    if (payee.gstin !== input.supplier.gstin) {
      throw invalid('supplier.gstin', 'The GSTIN is not the payee’s.');
    }
  }

  function assertInvoiceable(hold: Hold, input: GoodsInvoiceInput) {
    if (hold.purpose !== 'order' || hold.status !== 'held') {
      throw new AppError('HOLD_INVALID_TRANSITION', 409, `A ${hold.status} hold is not invoiced.`);
    }
    for (const [i, line] of input.lines.entries()) {
      checkLine(line, line.gstRateBps, `lines.${i}`);
      if (thousandths(line.quantity) === 0n) throw invalid(`lines.${i}`, 'A line has a quantity.');
      if ((line.discountPaise ?? 0n) < 0n)
        throw invalid(`lines.${i}`, 'A discount is not negative.');
      if (line.levies?.length) {
        checkLineLevies(
          { ...line, quantityThousandths: thousandths(line.quantity) },
          line.levies,
          `lines.${i}`,
        );
      }
    }
    const total = input.lines.reduce(
      (acc, l) => acc + l.taxablePaise + l.gstPaise + levyTotal(l.levies),
      0n,
    );
    if (total > hold.amountPaise - hold.refundedPaise) {
      throw invalid('lines', 'The invoice is for more than the hold holds.');
    }
  }

  async function standing(exec: Db | Tx, holdId: string): Promise<GoodsStanding | null> {
    const rows = await exec.select().from(invoices).where(eq(invoices.holdId, holdId));
    const goods = rows.find((r) => r.kind === 'supply' && r.entryId === null);
    if (!goods) return null;
    const credits = rows.filter(
      (r) => r.kind === 'credit_note' && r.originalInvoiceId === goods.id,
    );
    // FG-05: debit notes add what a price rise added to the invoice.
    const debits = rows.filter((r) => r.kind === 'debit_note' && r.originalInvoiceId === goods.id);
    const credited = (field: 'taxablePaise' | 'totalPaise') =>
      credits.reduce((acc, r) => acc + r[field], 0n);
    const debited = (field: 'taxablePaise' | 'totalPaise') =>
      debits.reduce((acc, r) => acc + r[field], 0n);
    // R3-16: each levy by code, the invoice's less its credit notes'.
    const netLevies = new Map<string, bigint>();
    const addLevy = (json: Invoice['levies'][number], sign: bigint) => {
      const l = levyAmountOf(json);
      netLevies.set(l.code, (netLevies.get(l.code) ?? 0n) + sign * l.amountPaise);
    };
    for (const l of goods.levies) addLevy(l, 1n);
    for (const l of credits.flatMap((c) => c.levies)) addLevy(l, -1n);
    return {
      invoice: goods,
      netTaxablePaise: goods.taxablePaise - credited('taxablePaise') + debited('taxablePaise'),
      netTotalPaise: goods.totalPaise - credited('totalPaise') + debited('totalPaise'),
      netLevies,
      creditedPaise: credited('totalPaise'),
      debitedPaise: debited('totalPaise'),
    };
  }

  /**
   * Credited (or, FG-05, debited) so far per line of the original: quantity (thousandths),
   * taxable, GST and each levy by code.
   */
  async function notedPerLine(tx: Tx, original: Invoice, kind: NoteKind = 'credit_note') {
    const credits = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.kind, kind), eq(invoices.originalInvoiceId, original.id)));
    const lines = await linesOf(
      tx,
      credits.map((c) => c.id),
    );
    const per = new Map<number, Credited>();
    for (const line of [...lines.values()].flat()) {
      const no = line.originalLineNo ?? 0;
      const seen = per.get(no) ?? NOTHING_CREDITED;
      per.set(no, {
        qty: seen.qty + thousandths(line.quantity),
        taxable: seen.taxable + line.taxablePaise,
        gst: seen.gst + line.cgstPaise + line.sgstPaise + line.igstPaise,
        levies: addLevies(seen.levies, line.levies.map(lineLevyOf)),
      });
    }
    return per;
  }

  /**
   * {Brand}'s legal entity and the goods line text at `at` (R2-75), read before the transaction
   * opens: the entity that issues on the seller's behalf, as it was on the document's date, by
   * its registration in the place of supply's state where it has one (cities.md C5).
   */
  async function documentSettings(at: Date, placeOfSupply: string) {
    const [rows, registration] = await Promise.all([
      settings.rows([SETTING_KEYS.text('goods')], at),
      settings.issuerIn(at, placeOfSupply),
    ]);
    return { issuer: registration.issuer, goodsText: textOf(rows, SETTING_KEYS.text('goods')) };
  }

  return {
    standing: (holdId: string, exec: Db | Tx = db) => standing(exec, holdId),

    /** Q4: the seller's goods invoice for a held order; once per hold, replayed when repeated. */
    async issueGoods(holdId: string, input: GoodsInvoiceInput, actor: Actor) {
      const key = `goods:${holdId}`;
      // The order's terms, not the supplier's name or address as Network has them today: a retry
      // after Ops correct the address gets the invoice as issued (it is a legal document).
      // FG-06: whether it needs an IRN is not part of what was asked for (a replay after the
      // seller's band changed returns the invoice as first issued).
      const { supplierEinvoicing, ...asked } = input;
      const hash = hashOf({ ...asked, supplier: { gstin: input.supplier.gstin } });
      const conflict = () =>
        new AppError('INVOICE_EXISTS', 409, 'This order was invoiced with other lines.');
      const earlier = await replay(key, hash, conflict);
      if (earlier) return { ...earlier, replayed: true };
      const issuedAt = clock.now();
      const { issuer, goodsText } = await documentSettings(issuedAt, input.placeOfSupply);
      try {
        const issued = await db.transaction(async (tx) => {
          const hold = await lockHold(tx, holdId);
          assertInvoiceable(hold, input);
          await assertSupplier(tx, input);
          const result = await insert(
            tx,
            {
              kind: 'supply',
              issuerGstin: input.supplier.gstin,
              issuerName: input.supplier.name,
              issuerAddress: input.supplier.address,
              issuerRef: input.payeeRef,
              platformIssuer: issuer,
              recipientKind: 'customer',
              recipientRef: hold.customerRef,
              recipientGstin: input.buyer?.gstin ?? null,
              recipientName: input.buyer?.name ?? null,
              recipientAddress: input.buyer?.address ?? null,
              // FG-06: a B2B invoice of a supplier over the threshold waits for its IRN.
              ...supplierEinvoiceStatusFor(supplierEinvoicing === true, input.buyer?.gstin ?? null),
              placeOfSupply: input.placeOfSupply,
              sacCode: input.lines[0]!.hsnCode,
              description: goodsText,
              holdId,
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
            'invoice.goods_issued',
            { type: 'invoice', id: result.invoice.id },
            { holdId, number: result.invoice.number, lines: input.lines.length },
            clock,
          );
          return result;
        });
        return { ...issued, replayed: false };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // A concurrent identical request won, or the hold has another supply invoice.
        const winner = await replay(key, hash, conflict);
        if (!winner) throw conflict();
        return { ...winner, replayed: true };
      }
    },

    /**
     * C7: the seller's credit note against its goods invoice, for lines (and quantities) whose
     * money was refunded. Never more per line than invoiced, and never more in all than the
     * hold has refunded.
     */
    async creditNote(invoiceId: string, input: CreditNoteInput, key: string, actor: Actor) {
      const scoped = `credit:${scopedKey(actor, key)}`;
      const hash = hashOf([invoiceId, input]);
      const earlier = await replay(scoped, hash, idempotencyMismatch);
      if (earlier) return { ...earlier, replayed: true };
      const [original] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
      if (!original) throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
      if (original.kind !== 'supply' || original.entryId !== null) {
        throw invalid('invoiceId', 'Only a goods invoice is credited here.');
      }
      const issuedAt = clock.now();
      // A credit note names the entity its invoice named (M4): a registration that started since
      // does not change who issued on the seller's behalf. Invoices from before R2-75 kept none.
      const issuer =
        original.platformIssuer ??
        (await documentSettings(issuedAt, original.placeOfSupply)).issuer;
      try {
        const issued = await db.transaction(async (tx) => {
          // The hold's lock serialises credit notes for one invoice.
          const hold = await lockHold(tx, original.holdId);
          const originalLines = (await linesOf(tx, [original.id])).get(original.id) ?? [];
          const credited = await notedPerLine(tx, original);
          // FG-05: what a debit note added to a line may be credited too.
          const debited = await notedPerLine(tx, original, 'debit_note');
          const lines = input.lines.map((line, i) => {
            const at = `lines.${i}`;
            const source = originalLines.find((l) => l.lineNo === line.lineNo);
            if (!source) throw invalid(at, `The invoice has no line ${line.lineNo}.`);
            checkLine(line, source.gstRateBps, at);
            const seen = credited.get(line.lineNo) ?? NOTHING_CREDITED;
            const added = debited.get(line.lineNo) ?? NOTHING_CREDITED;
            const gstOf = source.cgstPaise + source.sgstPaise + source.igstPaise + added.gst;
            const levies = creditedLevies(source, line, at);
            const levied = addLevies(seen.levies, levies);
            if (
              seen.qty + thousandths(line.quantity) > thousandths(source.quantity) + added.qty ||
              seen.taxable + line.taxablePaise > source.taxablePaise + added.taxable ||
              seen.gst + line.gstPaise > gstOf ||
              source.levies.some((l) => (levied.get(l.code) ?? 0n) > BigInt(l.amountPaise))
            ) {
              throw invalid(at, `Line ${line.lineNo} would be credited beyond what was invoiced.`);
            }
            credited.set(line.lineNo, {
              qty: seen.qty + thousandths(line.quantity),
              taxable: seen.taxable + line.taxablePaise,
              gst: seen.gst + line.gstPaise,
              levies: levied,
            });
            return {
              originalLineNo: line.lineNo,
              description: source.description,
              hsnCode: source.hsnCode,
              quantity: line.quantity,
              unit: source.unit,
              taxablePaise: line.taxablePaise,
              gstRateBps: source.gstRateBps,
              gstPaise: line.gstPaise,
              ...(levies.length ? { levies } : {}),
            };
          });
          // What earlier credit notes credited (a debit note does not make room for more refunds).
          const creditedSoFar = (await standing(tx, original.holdId))?.creditedPaise ?? 0n;
          const thisNote = lines.reduce(
            (acc, l) => acc + l.taxablePaise + l.gstPaise + levyTotal(l.levies),
            0n,
          );
          // FG-12 (money-edges.md M2): a refund {Brand} made after the payout, which the payee
          // owes back by its set-off, is refunded money for the credit note as the hold's own is.
          const [setOff] = await tx
            .select({ total: sql<string>`coalesce(sum(${setOffs.amountPaise}), 0)` })
            .from(setOffs)
            .where(and(eq(setOffs.holdId, original.holdId), ne(setOffs.status, 'cancelled')));
          if (creditedSoFar + thisNote > hold.refundedPaise + BigInt(setOff?.total ?? '0')) {
            throw new AppError(
              'CREDIT_EXCEEDS_REFUND',
              422,
              'A credit note is for money already refunded; refund first.',
            );
          }
          const result = await insert(
            tx,
            {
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
              // FG-06: a note of an e-invoiced invoice is e-invoiced too (once over, always over).
              ...supplierEinvoiceStatusFor(
                original.einvoiceStatus !== null,
                original.recipientGstin,
              ),
              placeOfSupply: original.placeOfSupply,
              sacCode: original.sacCode,
              description: `Credit note against ${original.number}: ${input.reason}`.slice(0, 300),
              holdId: original.holdId,
              entryId: null,
              originalInvoiceId: original.id,
              requestKey: scoped,
              requestHash: hash,
              issuedAt,
            },
            lines,
          );
          await audit(
            tx,
            actor,
            'invoice.credit_note_issued',
            { type: 'invoice', id: result.invoice.id },
            { originalInvoiceId: original.id, number: result.invoice.number },
            clock,
          );
          return result;
        });
        return { ...issued, replayed: false };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await replay(scoped, hash, idempotencyMismatch);
        if (!winner) throw error;
        return { ...winner, replayed: true };
      }
    },

    /**
     * FG-05 (gst-documents.md §3): the seller's debit note against its goods invoice, for a price
     * that went up after it was issued (s.34(3)), in its own series. Only while the order's hold
     * is held, and only for money already in it (D1): the invoice less its credit notes plus every
     * debit note never exceeds what the hold holds, so the release pays exactly the documents.
     */
    async debitNote(invoiceId: string, input: DebitNoteInput, key: string, actor: Actor) {
      const scoped = `debit:${scopedKey(actor, key)}`;
      const hash = hashOf([invoiceId, input]);
      const earlier = await replay(scoped, hash, idempotencyMismatch);
      if (earlier) return { ...earlier, replayed: true };
      const [original] = await db.select().from(invoices).where(eq(invoices.id, invoiceId));
      if (!original) throw new AppError('NOT_FOUND', 404, 'Invoice not found.');
      if (original.kind !== 'supply' || original.entryId !== null) {
        throw invalid('invoiceId', 'Only a goods invoice is debited here.');
      }
      const seenLines = new Set<number>();
      for (const [i, line] of input.lines.entries()) {
        if (seenLines.has(line.lineNo)) throw invalid(`lines.${i}`, 'Each line once.');
        seenLines.add(line.lineNo);
      }
      const issuedAt = clock.now();
      const issuer =
        original.platformIssuer ??
        (await documentSettings(issuedAt, original.placeOfSupply)).issuer;
      try {
        const issued = await db.transaction(async (tx) => {
          // The hold's lock serialises notes for one invoice and its release.
          const hold = await lockHold(tx, original.holdId);
          if (hold.purpose !== 'order' || hold.status !== 'held') {
            throw new AppError(
              'HOLD_INVALID_TRANSITION',
              409,
              `A debit note is issued while the order's hold is held, not ${hold.status}.`,
            );
          }
          const originalLines = (await linesOf(tx, [original.id])).get(original.id) ?? [];
          const lines = input.lines.map((line, i) => {
            const at = `lines.${i}`;
            const source = originalLines.find((l) => l.lineNo === line.lineNo);
            if (!source) throw invalid(at, `The invoice has no line ${line.lineNo}.`);
            if (source.levies.length > 0) {
              throw invalid(at, `Line ${line.lineNo} bears a levy besides GST; it is not debited.`);
            }
            thousandths(line.quantity);
            checkLine(line, source.gstRateBps, at);
            return {
              originalLineNo: line.lineNo,
              description: source.description,
              hsnCode: source.hsnCode,
              quantity: line.quantity,
              unit: source.unit,
              taxablePaise: line.taxablePaise,
              gstRateBps: source.gstRateBps,
              gstPaise: line.gstPaise,
            };
          });
          const before =
            (await standing(tx, original.holdId))?.netTotalPaise ?? original.totalPaise;
          const thisNote = lines.reduce((acc, l) => acc + l.taxablePaise + l.gstPaise, 0n);
          if (before + thisNote > hold.amountPaise - hold.refundedPaise) {
            throw new AppError(
              'DEBIT_EXCEEDS_HOLD',
              422,
              'A debit note is for money already in the order’s hold; collect it first.',
            );
          }
          const result = await insert(
            tx,
            {
              kind: 'debit_note',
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
              // FG-06: a note of an e-invoiced invoice is e-invoiced too (once over, always over).
              ...supplierEinvoiceStatusFor(
                original.einvoiceStatus !== null,
                original.recipientGstin,
              ),
              placeOfSupply: original.placeOfSupply,
              sacCode: original.sacCode,
              description: `Debit note against ${original.number}: ${input.reason}`.slice(0, 300),
              holdId: original.holdId,
              entryId: null,
              originalInvoiceId: original.id,
              requestKey: scoped,
              requestHash: hash,
              issuedAt,
            },
            lines,
          );
          await audit(
            tx,
            actor,
            'invoice.debit_note_issued',
            { type: 'invoice', id: result.invoice.id },
            { originalInvoiceId: original.id, number: result.invoice.number },
            clock,
          );
          return result;
        });
        return { ...issued, replayed: false };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const winner = await replay(scoped, hash, idempotencyMismatch);
        if (!winner) throw error;
        return { ...winner, replayed: true };
      }
    },
  };
}

export type GoodsInvoices = ReturnType<typeof createGoodsInvoices>;

/**
 * C7, at release: a hold invoiced as goods releases exactly what its invoice still stands for
 * (less its credit notes, plus its debit notes, FG-05),
 * to the seller who issued it, and (R3-16) each levy besides GST by code as the invoice less its
 * credit notes bears it, so the statement, GSTR-1 and GSTR-8 inputs read the invoice's split.
 * FG-12 (money-edges.md M1): less what earlier part releases supplied; a part release itself
 * (`atMost`) supplies no more than that, each figure.
 */
export function checkAgainstGoods(
  b: {
    supplyPaise: bigint;
    supplyTaxablePaise: bigint;
    levies?: readonly { code: string; amountPaise: bigint }[] | undefined;
  },
  goods: GoodsStanding | null,
  payeeGstin: string | null | undefined,
  earlier: SuppliedSoFar = NOTHING_SUPPLIED,
  mode: 'exact' | 'atMost' = 'exact',
): void {
  if (!goods) return;
  const line = (name: string, message: string) =>
    new AppError('BREAKDOWN_INVALID_LINE', 422, message, { line: name });
  if (goods.invoice.issuerGstin !== payeeGstin) {
    throw line('payeeRef', 'This hold was invoiced by another supplier.');
  }
  const total = goods.netTotalPaise - earlier.supplyPaise;
  const taxable = goods.netTaxablePaise - earlier.supplyTaxablePaise;
  const fits = (sent: bigint, room: bigint) => (mode === 'exact' ? sent === room : sent <= room);
  if (!fits(b.supplyPaise, total) || !fits(b.supplyTaxablePaise, taxable)) {
    throw line(
      'supplyPaise',
      mode === 'exact'
        ? `The supply must equal the goods invoice less its credit notes and with its debit notes, less earlier part releases (${total} paise).`
        : `A part release supplies at most what the goods invoice still stands for (${total} paise).`,
    );
  }
  const released = new Map((b.levies ?? []).map((l) => [l.code, l.amountPaise]));
  for (const code of new Set([...released.keys(), ...goods.netLevies.keys()])) {
    const invoiced = (goods.netLevies.get(code) ?? 0n) - (earlier.levies.get(code) ?? 0n);
    if (!fits(released.get(code) ?? 0n, invoiced)) {
      throw line(
        'levies',
        `The supply's ${code} must ${mode === 'exact' ? 'equal' : 'be at most'} the goods invoice's less its credit notes and earlier parts (${invoiced} paise).`,
      );
    }
  }
}
