// A seller's GST month (docs/design/invoices-and-tax.md §4; seller-hub.md §9 Q9): the goods
// invoices, credit notes and debit notes (FG-05) issued on its behalf in an IST month, with their lines and an HSN
// summary (its GSTR-1 inputs), the TCS the platform collected from its releases in the month
// (GSTR-8, on the same basis as the platform's report), and the commission invoices issued to it
// (its input credit). Read only; every figure is as issued or as released. The buyer's identity is
// never shown: a B2B supply names the buyer's GSTIN only.
//
// Documents are the party's own by `issuer_ref`, never by GSTIN: two parties may hold one GSTIN,
// and a GSTIN given up may be another party's later. A vendor's service invoice issued at release
// (no lines, `entry_id` set) is not a goods supply and is left out.
import type { Db } from '@platform/outbox';
import { and, asc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { invoiceLines, invoices, subMerchants } from '../db/schema';
import { breakdownFromWire } from '../releases/breakdown';
import { byCode, byColumn, columnList, levyAmountOf, type LevyAmount } from './levies';
import { istMonth } from './reports';

/** A decimal quantity (up to three places) in thousandths, so sums stay exact. */
const thousandths = (quantity: string) => {
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0').slice(0, 3));
};
const fromThousandths = (value: bigint) => {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const fraction = (abs % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${abs / 1000n}${fraction ? `.${fraction}` : ''}`;
};

export function createPayeeGst(db: Db) {
  return {
    async report(partyRef: string, month: string) {
      const { from, to } = istMonth(month);
      // Every GSTIN the party has had an account under, to say which ones the report covers.
      const accounts = await db
        .select({ gstin: subMerchants.gstin })
        .from(subMerchants)
        .where(eq(subMerchants.partyRef, partyRef));
      const gstins = [...new Set(accounts.flatMap((a) => (a.gstin ? [a.gstin] : [])))];
      const issued = await db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.issuerRef, partyRef),
            inArray(invoices.kind, ['supply', 'credit_note', 'debit_note']),
            isNull(invoices.entryId),
            gte(invoices.issuedAt, from),
            lt(invoices.issuedAt, to),
          ),
        )
        // A credit or debit note after the invoice it is against, even issued in the same instant.
        .orderBy(
          asc(invoices.issuedAt),
          sql`case ${invoices.kind} when 'supply' then 0 else 1 end`,
          asc(invoices.number),
        );
      const ids = issued.map((i) => i.id);
      const lines = ids.length
        ? await db
            .select()
            .from(invoiceLines)
            .where(inArray(invoiceLines.invoiceId, ids))
            .orderBy(asc(invoiceLines.invoiceId), asc(invoiceLines.lineNo))
        : [];
      const originalIds = [
        ...new Set(issued.flatMap((i) => (i.originalInvoiceId ? [i.originalInvoiceId] : []))),
      ];
      const originals = new Map(
        (originalIds.length
          ? await db
              .select({ id: invoices.id, number: invoices.number })
              .from(invoices)
              .where(inArray(invoices.id, originalIds))
          : []
        ).map((o) => [o.id, o.number]),
      );

      const linesOf = new Map<string, (typeof lines)[number][]>();
      for (const line of lines) {
        linesOf.set(line.invoiceId, [...(linesOf.get(line.invoiceId) ?? []), line]);
      }
      const documents = issued.map((i) => ({
        id: i.id,
        number: i.number,
        kind: i.kind as 'supply' | 'credit_note' | 'debit_note',
        issuedAt: i.issuedAt,
        issuerGstin: i.issuerGstin,
        recipientGstin: i.recipientGstin,
        placeOfSupply: i.placeOfSupply,
        creditsNumber: i.originalInvoiceId ? (originals.get(i.originalInvoiceId) ?? null) : null,
        taxablePaise: i.taxablePaise,
        cgstPaise: i.cgstPaise,
        sgstPaise: i.sgstPaise,
        igstPaise: i.igstPaise,
        totalPaise: i.totalPaise,
        // Its levies besides GST by code, each in its return column (R3-16); [] without one.
        levies: i.levies.map(levyAmountOf),
        lines: (linesOf.get(i.id) ?? []).map((l) => ({
          lineNo: l.lineNo,
          description: l.description,
          hsnCode: l.hsnCode,
          quantity: l.quantity,
          unit: l.unit,
          taxablePaise: l.taxablePaise,
          gstRateBps: l.gstRateBps,
          cgstPaise: l.cgstPaise,
          sgstPaise: l.sgstPaise,
          igstPaise: l.igstPaise,
          totalPaise: l.totalPaise,
          levies: l.levies.map(levyAmountOf),
        })),
      }));

      // GSTR-1's HSN summary, net of credit notes: a credited line takes its quantity and value off.
      const hsn = new Map<
        string,
        {
          hsnCode: string;
          unit: string;
          gstRateBps: number;
          quantity: bigint;
          taxable: bigint;
          cgst: bigint;
          sgst: bigint;
          igst: bigint;
          /** By return column (R3-16). */
          levies: Map<string, bigint>;
        }
      >();
      for (const doc of documents) {
        const sign = doc.kind === 'credit_note' ? -1n : 1n;
        for (const l of doc.lines) {
          const key = `${l.hsnCode}|${l.unit}|${l.gstRateBps}`;
          const row = hsn.get(key) ?? {
            hsnCode: l.hsnCode,
            unit: l.unit,
            gstRateBps: l.gstRateBps,
            quantity: 0n,
            taxable: 0n,
            cgst: 0n,
            sgst: 0n,
            igst: 0n,
            levies: new Map<string, bigint>(),
          };
          const levies = new Map(row.levies);
          for (const [column, amount] of byColumn(l.levies)) {
            levies.set(column, (levies.get(column) ?? 0n) + sign * amount);
          }
          hsn.set(key, {
            ...row,
            quantity: row.quantity + sign * thousandths(l.quantity),
            taxable: row.taxable + sign * l.taxablePaise,
            cgst: row.cgst + sign * l.cgstPaise,
            sgst: row.sgst + sign * l.sgstPaise,
            igst: row.igst + sign * l.igstPaise,
            levies,
          });
        }
      }

      // TCS collected (s.52), per release in the month, as the platform's GSTR-8 counts it.
      const tcsRows = await db.execute<{
        hold_id: string;
        gstin: string;
        released_at: Date;
        taxable: string;
        cgst: string;
        sgst: string;
        igst: string;
        lines: Record<string, string>;
      }>(sql`
        select rb.hold_id, sm.gstin, je.effective_at as released_at,
          coalesce((rb.lines->>'supplyTaxablePaise')::bigint, 0)::text as taxable,
          coalesce((rb.lines->>'tcsCgstPaise')::bigint, 0)::text as cgst,
          coalesce((rb.lines->>'tcsSgstPaise')::bigint, 0)::text as sgst,
          coalesce((rb.lines->>'tcsIgstPaise')::bigint, 0)::text as igst,
          rb.lines
        from release_breakdowns rb
        join journal_entries je on je.id = rb.entry_id
        join sub_merchants sm on sm.id = rb.sub_merchant_id
        where je.effective_at >= ${from} and je.effective_at < ${to}
          and rb.payee_ref = ${partyRef}
          and rb.lines->>'gstClassification' = 'registered'
        order by je.effective_at, rb.hold_id`);
      const tcs = tcsRows.rows.map((r) => ({
        holdId: r.hold_id,
        gstin: r.gstin,
        releasedAt: new Date(r.released_at),
        taxablePaise: BigInt(r.taxable),
        tcsCgstPaise: BigInt(r.cgst),
        tcsSgstPaise: BigInt(r.sgst),
        tcsIgstPaise: BigInt(r.igst),
        // The supply's levies besides GST (R3-16), as released; [] without one.
        levies: breakdownFromWire(r.lines).levies ?? [],
      }));

      // The commission invoices issued to it: GST it may take as input credit.
      const commission = await db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.recipientRef, partyRef),
            eq(invoices.kind, 'commission'),
            // adaptability.md §4.4 (R3-18): one that needs an IRN is its input credit only once
            // registered; waiting, refused or its IRN cancelled, it is no invoice to the party.
            or(isNull(invoices.einvoiceStatus), eq(invoices.einvoiceStatus, 'registered')),
            gte(invoices.issuedAt, from),
            lt(invoices.issuedAt, to),
          ),
        )
        .orderBy(asc(invoices.issuedAt), asc(invoices.number));

      const sum = <T>(rows: readonly T[], pick: (row: T) => bigint) =>
        rows.reduce((total, row) => total + pick(row), 0n);
      const signed = (d: (typeof documents)[number], value: bigint) =>
        d.kind === 'credit_note' ? -value : value;
      // The month's levies by return column, net of credit notes (R3-16).
      const levied: LevyAmount[] = documents.flatMap((d) =>
        byCode(d.levies).map((l) => ({ ...l, amountPaise: signed(d, l.amountPaise) })),
      );
      return {
        partyRef,
        month,
        gstins,
        documents,
        hsnSummary: [...hsn.values()]
          .sort((a, b) => a.hsnCode.localeCompare(b.hsnCode) || a.gstRateBps - b.gstRateBps)
          .map((r) => ({
            hsnCode: r.hsnCode,
            unit: r.unit,
            gstRateBps: r.gstRateBps,
            quantity: fromThousandths(r.quantity),
            taxablePaise: r.taxable,
            cgstPaise: r.cgst,
            sgstPaise: r.sgst,
            igstPaise: r.igst,
            levies: columnList(r.levies),
          })),
        tcs,
        commissionInvoices: commission.map((i) => ({
          id: i.id,
          number: i.number,
          issuedAt: i.issuedAt,
          taxablePaise: i.taxablePaise,
          cgstPaise: i.cgstPaise,
          sgstPaise: i.sgstPaise,
          igstPaise: i.igstPaise,
          totalPaise: i.totalPaise,
        })),
        totals: {
          /** Net of credit notes. */
          taxablePaise: sum(documents, (d) => signed(d, d.taxablePaise)),
          taxPaise: sum(documents, (d) => signed(d, d.cgstPaise + d.sgstPaise + d.igstPaise)),
          tcsPaise: sum(tcs, (t) => t.tcsCgstPaise + t.tcsSgstPaise + t.tcsIgstPaise),
          commissionGstPaise: sum(commission, (i) => i.cgstPaise + i.sgstPaise + i.igstPaise),
          /** Levies besides GST by return column, net of credit notes (R3-16). */
          levies: columnList(byColumn(levied)),
        },
      };
    },
  };
}

export type PayeeGst = ReturnType<typeof createPayeeGst>;
