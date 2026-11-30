// Sellers' ad invoices (docs/design/sponsored-placement.md §6, A9): core-api's monthly statement
// becomes {Brand}'s tax invoice to the seller (a `platform_fee` invoice in its series, SAC 998365,
// D-R3-05-6), a receivable posted in the same transaction, and is recovered from the seller's
// next releases, oldest first, each recovery a posting from what the seller is owed.
import { AppError, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { adInvoices, adRecoveries, invoices, subMerchants } from '../db/schema';
import { einvoiceStatusFor } from '../einvoice/applicability';
import { partyFromText } from '../einvoice/document';
import { EInvoiceDataError } from '../einvoice/payload';
import { audit, isUniqueViolation, type Actor } from '../holds/shared';
import { nextNumber, splitGst, type Invoice, type InvoiceService } from '../invoices/invoices';
import { postEntry, type EntryLine } from '../ledger/journal';
import { openSubMerchant } from '../releases/submerchants';

/** SAC 998365: sale of internet advertising space or time. */
export const AD_SAC = '998365';
/** 18% GST on advertising services. */
export const AD_GST_BPS = 1800n;

export type AdInvoice = typeof adInvoices.$inferSelect;
export type AdRecovery = typeof adRecoveries.$inferSelect;

export interface AdInvoiceInput {
  /** core-api's statement (`adi_…`). */
  statementRef: string;
  /** The seller's organisation. */
  payeeRef: string;
  month: string;
  clicks: number;
  taxablePaise: bigint;
  gstPaise: bigint;
  description: string;
  /** The seller as its registration has it (R3-18): its B2B invoice's recipient details. */
  buyer?: { legalName: string; gstin: string; address: string } | undefined;
}

export interface IssuedAdInvoice {
  adInvoice: AdInvoice;
  invoice: Invoice;
  replayed: boolean;
}

/**
 * R3-18: an ad invoice that needs an IRN is issued only with the seller's legal name and a
 * registered address the IRP takes (its PIN code). Without them nothing is issued (no number, no
 * receivable): core-api's statement waits and is sent again once Network has them, rather than an
 * invoice that could never be registered nor corrected (it is immutable).
 */
function checkBuyer(buyer: AdInvoiceInput['buyer'], gstin: string): void {
  if (!buyer) {
    throw new AppError(
      'EINVOICE_BUYER_DETAILS_MISSING',
      422,
      "The seller's legal name and registered address are missing; e-invoicing needs them.",
      { field: 'BuyerDtls.LglNm' },
    );
  }
  try {
    partyFromText({ gstin, legalName: buyer.legalName, address: buyer.address }, 'BuyerDtls');
  } catch (error) {
    if (!(error instanceof EInvoiceDataError)) throw error;
    throw new AppError(error.code, 422, error.message, { field: error.field ?? null });
  }
}

const invalid = (message: string, field: string) =>
  new AppError('AD_INVOICE_INVALID', 422, message, { field });
const exists = () =>
  new AppError('AD_INVOICE_EXISTS', 409, 'This statement was invoiced with other amounts.');

const credit = (account: string, paise: bigint, role: string, partyRef?: string): EntryLine => ({
  account,
  amount: Money.ofPaise(-paise),
  role,
  ...(partyRef ? { partyRef } : {}),
});
const debit = (account: string, paise: bigint, role: string, partyRef?: string): EntryLine => ({
  account,
  amount: Money.ofPaise(paise),
  role,
  ...(partyRef ? { partyRef } : {}),
});

const sameAmounts = (row: AdInvoice, input: AdInvoiceInput) =>
  row.payeeRef === input.payeeRef &&
  row.month === input.month &&
  row.clicks === input.clicks &&
  row.taxablePaise === input.taxablePaise &&
  row.gstPaise === input.gstPaise;

export function createAdInvoices(deps: { db: Db; clock: Clock; invoices: InvoiceService }) {
  const { db, clock } = deps;

  async function existing(statementRef: string): Promise<AdInvoice | undefined> {
    const [row] = await db
      .select()
      .from(adInvoices)
      .where(eq(adInvoices.statementRef, statementRef));
    return row;
  }

  async function replay(row: AdInvoice, input: AdInvoiceInput): Promise<IssuedAdInvoice> {
    if (!sameAmounts(row, input)) throw exists();
    const [invoice] = await db.select().from(invoices).where(eq(invoices.id, row.invoiceId));
    return { adInvoice: row, invoice: invoice!, replayed: true };
  }

  function check(input: AdInvoiceInput) {
    if (input.taxablePaise <= 0n) throw invalid('An ad invoice has a taxable value.', 'taxable');
    const gst = Money.percentage(Money.ofPaise(input.taxablePaise), AD_GST_BPS).amountPaise;
    if (input.gstPaise !== gst) {
      throw invalid('GST on advertising is 18% of the taxable value, half up.', 'gstPaise');
    }
  }

  return {
    /** §6: issues the invoice and posts the receivable, once per statement. */
    async issue(input: AdInvoiceInput, actor: Actor): Promise<IssuedAdInvoice> {
      check(input);
      const earlier = await existing(input.statementRef);
      if (earlier) return replay(earlier, input);
      const [payee] = await db
        .select({ gstin: subMerchants.gstin })
        .from(subMerchants)
        .where(openSubMerchant(input.payeeRef));
      const gstin = payee?.gstin ?? null;
      // R3-18: the seller's name and address, only under the GSTIN Payments has for it (else an
      // invoice that needs an IRN is not issued yet, EINVOICE_BUYER_DETAILS_MISSING).
      const buyer = gstin && input.buyer?.gstin === gstin ? input.buyer : undefined;
      // A business's place of supply is where it is registered (IGST Act s.12(2)(a)).
      const settings = await deps.invoices.settingsAt(clock.now(), gstin?.slice(0, 2));
      const { issuer, headOffice } = settings;
      const place = gstin?.slice(0, 2) ?? issuer.gstin.slice(0, 2);
      // A registered seller's ad invoice is B2B: it waits for its IRN (§4.4, R3-18).
      const einvoice = einvoiceStatusFor(settings.einvoice, {
        kind: 'platform_fee',
        issuerRef: null,
        recipientGstin: gstin,
        issuedAt: settings.at,
      });
      if (einvoice.einvoiceStatus && gstin) checkBuyer(buyer, gstin);
      const total = input.taxablePaise + input.gstPaise;
      const id = newId('adv');
      try {
        return await db.transaction(async (tx) => {
          const entry = await postEntry(
            tx,
            {
              idempotencyKey: `ad-invoice:${input.statementRef}`,
              kind: 'ad_invoice',
              source: { type: 'ad_invoice', id },
              description: input.description,
              lines: [
                debit('ads_receivable', total, 'ad_invoice', input.payeeRef),
                credit('advertising_revenue', input.taxablePaise, 'advertising'),
                ...(input.gstPaise > 0n
                  ? [credit('gst_output_fees_payable', input.gstPaise, 'advertising_gst')]
                  : []),
              ],
              createdBy: actor.ref,
              requestId: actor.requestId,
            },
            clock,
          );
          const number = await nextNumber(
            tx,
            'platform_fee',
            settings.at,
            null,
            settings.series,
            headOffice ? null : issuer.gstin,
          );
          const [invoice] = await tx
            .insert(invoices)
            .values({
              id: newId('inv'),
              number,
              kind: 'platform_fee',
              issuerGstin: issuer.gstin,
              platformIssuer: issuer,
              recipientKind: 'seller',
              recipientRef: input.payeeRef,
              recipientGstin: gstin,
              ...(buyer ? { recipientName: buyer.legalName, recipientAddress: buyer.address } : {}),
              placeOfSupply: place,
              sacCode: AD_SAC,
              description: input.description,
              taxablePaise: input.taxablePaise,
              ...splitGst(input.gstPaise, place === issuer.gstin.slice(0, 2)),
              totalPaise: total,
              // The statement stands in the hold column: one invoice of the kind per statement.
              holdId: input.statementRef,
              entryId: entry.id,
              requestKey: `ad:${input.statementRef}`,
              issuedAt: settings.at,
              ...einvoice,
            })
            .returning();
          const now = clock.now();
          const [row] = await tx
            .insert(adInvoices)
            .values({
              id,
              statementRef: input.statementRef,
              payeeRef: input.payeeRef,
              month: input.month,
              clicks: input.clicks,
              taxablePaise: input.taxablePaise,
              gstPaise: input.gstPaise,
              totalPaise: total,
              invoiceId: invoice!.id,
              entryId: entry.id,
              status: 'open',
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(
            tx,
            actor,
            'ad_invoice.issued',
            { type: 'ad_invoice', id },
            { statementRef: input.statementRef, payeeRef: input.payeeRef, number },
            clock,
          );
          return { adInvoice: row!, invoice: invoice!, replayed: false };
        });
      } catch (error) {
        // The same statement sent twice at once: the second answers what the first issued.
        if (!isUniqueViolation(error)) throw error;
        const winner = await existing(input.statementRef);
        if (!winner) throw error;
        return replay(winner, input);
      }
    },

    /**
     * A9: inside a release of the payee's hold, its open ad invoices, oldest first, each take what
     * is left of the payout up to what it still owes. Answers the total taken from the payout.
     */
    async recover(
      tx: Tx,
      release: { holdId: string; payeeRef: string; availablePaise: bigint; actor: Actor },
    ): Promise<bigint> {
      const open = await tx
        .select()
        .from(adInvoices)
        .where(and(eq(adInvoices.payeeRef, release.payeeRef), eq(adInvoices.status, 'open')))
        .orderBy(asc(adInvoices.createdAt), asc(adInvoices.id))
        .for('update');
      let left = release.availablePaise;
      let taken = 0n;
      for (const owed of open) {
        if (left <= 0n) break;
        const outstanding = owed.totalPaise - owed.recoveredPaise;
        const amount = outstanding < left ? outstanding : left;
        if (amount <= 0n) continue;
        const id = newId('adx');
        const entry = await postEntry(
          tx,
          {
            idempotencyKey: `ad-recovery:${owed.id}:${release.holdId}`,
            kind: 'ad_recovery',
            source: { type: 'ad_invoice', id: owed.id },
            description: `Ad invoice ${owed.month} recovered from the payout`,
            lines: [
              debit('vendor_payable', amount, 'ad_recovery', release.payeeRef),
              credit('ads_receivable', amount, 'ad_recovery', release.payeeRef),
            ],
            createdBy: release.actor.ref,
            requestId: release.actor.requestId,
          },
          clock,
        );
        await tx.insert(adRecoveries).values({
          id,
          adInvoiceId: owed.id,
          holdId: release.holdId,
          amountPaise: amount,
          entryId: entry.id,
          createdAt: clock.now(),
        });
        const recovered = owed.recoveredPaise + amount;
        await tx
          .update(adInvoices)
          .set({
            recoveredPaise: sql`${adInvoices.recoveredPaise} + ${amount}`,
            status: recovered === owed.totalPaise ? 'recovered' : 'open',
            updatedAt: clock.now(),
          })
          .where(eq(adInvoices.id, owed.id));
        await audit(
          tx,
          release.actor,
          'ad_invoice.recovered',
          { type: 'ad_invoice', id: owed.id },
          { holdId: release.holdId, amountPaise: amount.toString() },
          clock,
        );
        left -= amount;
        taken += amount;
      }
      return taken;
    },

    /** A payee's ad invoices, or these statements', newest first, each with its recoveries. */
    async list(filter: {
      payeeRef?: string | undefined;
      statementRefs?: readonly string[] | undefined;
    }) {
      const rows = await db
        .select({ adInvoice: adInvoices, number: invoices.number })
        .from(adInvoices)
        .innerJoin(invoices, eq(invoices.id, adInvoices.invoiceId))
        .where(
          and(
            filter.payeeRef ? eq(adInvoices.payeeRef, filter.payeeRef) : undefined,
            filter.statementRefs
              ? inArray(adInvoices.statementRef, [...filter.statementRefs])
              : undefined,
          ),
        )
        .orderBy(desc(adInvoices.createdAt), desc(adInvoices.id))
        .limit(100);
      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.adInvoice.id);
      const recoveries = await db
        .select()
        .from(adRecoveries)
        .where(inArray(adRecoveries.adInvoiceId, ids))
        .orderBy(asc(adRecoveries.createdAt), asc(adRecoveries.id));
      return rows.map((r) => ({
        ...r,
        recoveries: recoveries.filter((x) => x.adInvoiceId === r.adInvoice.id),
      }));
    },
  };
}

export type AdInvoices = ReturnType<typeof createAdInvoices>;
