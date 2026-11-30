// Payments' part of a person's data rights (docs/design/data-rights.md §4.2, §6, the `payments`
// row). Export: the person's holds, payment intents, bank-transfer and bank-escrow credits,
// refunds, and the invoices issued to them with their lines; never another customer's rows, a
// checkout's secrets, an idempotency key or a request hash. Blocks erasure: a hold not yet
// released, refunded or void, and a refund in flight. Erasure, in one transaction: a recipient
// name on the person's invoices becomes "Erased customer" and its address is cleared (the one change the invoice guard allows,
// migration 0023); the aggregator's raw webhook bodies for their payments are erased. Holds,
// intents, refunds, invoices, their lines, journal entries and postings are held 8 years (I4):
// amounts never change. A repeat erases nothing more and reports the same holds.
import {
  ERASED_NAME,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type ErasureBlocker,
  type ErasureOutcome,
  type PersonalDataExport,
} from '@platform/contracts/data-rights';
import { writeAudit } from '@platform/db-kit';
import { formatInr, Money, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import {
  and,
  asc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import {
  bankTransferCredits,
  escrowCredits,
  holds,
  invoiceLines,
  invoices,
  paymentIntents,
  postings,
  providerEvents,
  refunds,
  type HoldPurpose,
  type HoldStatus,
  type RefundStatus,
} from './db/schema';
import { SYSTEM } from './holds/shared';

export const PERSONAL_DATA_PART = 'payments';

/** Holds still holding, awaiting or moving the person's money (payments-ledger.md §4). */
const OPEN_HOLDS: HoldStatus[] = ['requested', 'held', 'releasing', 'refunding'];
/** Refunds not yet completed, failed or rejected. */
const OPEN_REFUNDS: RefundStatus[] = ['awaiting_approval', 'requested', 'instructed'];

const PURPOSES: Record<HoldPurpose, string> = {
  order: 'an order',
  milestone: 'a project milestone',
  quick_job: 'a job',
  payment_link: 'a payment link',
  enquiry_booking: 'a booking',
  design_fee: 'a design fee',
  inspection: 'an inspection fee',
};

const inr = (paise: bigint) => formatInr(Money.ofPaise(paise));

/** Plain words for an open hold; amounts and the purpose only, never a name. */
function holdReason(hold: {
  purpose: HoldPurpose;
  status: HoldStatus;
  amountPaise: bigint;
  refundedPaise: bigint;
  disputed: boolean;
}): string {
  const purpose = PURPOSES[hold.purpose];
  const left = inr(hold.amountPaise - hold.refundedPaise);
  switch (hold.status) {
    case 'requested':
      return `A payment of ${inr(hold.amountPaise)} for ${purpose} is still awaited`;
    case 'releasing':
      return `A payment of ${left} for ${purpose} is being released`;
    case 'refunding':
      return `A payment of ${inr(hold.amountPaise)} for ${purpose} is being refunded`;
    default:
      return hold.disputed
        ? `A payment of ${left} is still held for ${purpose}, under a dispute`
        : `A payment of ${left} is still held for ${purpose}`;
  }
}

/**
 * A key of the parsed event (src/providers/types.ts) that names one of the person's payments: the
 * order and the payment for checkouts, captures and failures, the virtual account (the intent's
 * order ref) for bank transfers, the refund for refunds. Payee events (transfers, sub-merchants)
 * name no customer.
 */
const eventField = (
  key: 'providerOrderRef' | 'providerPaymentRef' | 'providerVaRef' | 'providerRefundRef',
) => sql`${providerEvents.event} ->> ${sql.raw(`'${key}'`)}`;

// What the export leaves out: a checkout's client secrets, the callers' idempotency keys and
// request hashes, a hold's payee breakdown (the payee's figures), and internal error text.
const {
  scheduledBreakdown: _breakdown,
  autoReleaseError: _autoReleaseError,
  version: _version,
  ...holdColumns
} = getTableColumns(holds);
const {
  checkout: _checkout,
  idempotencyKey: _intentKey,
  requestHash: _intentHash,
  ...intentColumns
} = getTableColumns(paymentIntents);
const {
  idempotencyKey: _refundKey,
  requestHash: _refundHash,
  lastError: _lastError,
  ...refundColumns
} = getTableColumns(refunds);
const {
  requestKey: _invoiceKey,
  requestHash: _invoiceHash,
  ...invoiceColumns
} = getTableColumns(invoices);

export function createPersonalData({ db, clock }: { db: Db; clock: Clock }) {
  return {
    /** The person's rows by kind, selected by their id alone (I2). */
    async export(userId: string): Promise<PersonalDataExport> {
      const [held, intents, credits, escrowed, returned, issued, lines] = await Promise.all([
        db
          .select(holdColumns)
          .from(holds)
          .where(eq(holds.customerRef, userId))
          .orderBy(asc(holds.createdAt), asc(holds.id)),
        db
          .select(intentColumns)
          .from(paymentIntents)
          .where(eq(paymentIntents.customerRef, userId))
          .orderBy(asc(paymentIntents.createdAt), asc(paymentIntents.id)),
        // Credits to the person's own bank-transfer intents: the aggregator's payment ref and the
        // amounts. No payer account number is stored here, so none can be exported.
        db
          .select(getTableColumns(bankTransferCredits))
          .from(bankTransferCredits)
          .innerJoin(paymentIntents, eq(bankTransferCredits.intentId, paymentIntents.id))
          .where(eq(paymentIntents.customerRef, userId))
          .orderBy(asc(bankTransferCredits.receivedAt), asc(bankTransferCredits.id)),
        // Credits to the person's own deposits into bank escrow (bank-escrow.md): the bank's
        // credit ref and the amounts, likewise without the payer's account.
        db
          .select(getTableColumns(escrowCredits))
          .from(escrowCredits)
          .innerJoin(paymentIntents, eq(escrowCredits.intentId, paymentIntents.id))
          .where(eq(paymentIntents.customerRef, userId))
          .orderBy(asc(escrowCredits.receivedAt), asc(escrowCredits.id)),
        db
          .select(refundColumns)
          .from(refunds)
          .where(eq(refunds.customerRef, userId))
          .orderBy(asc(refunds.createdAt), asc(refunds.id)),
        db
          .select(invoiceColumns)
          .from(invoices)
          .where(eq(invoices.recipientRef, userId))
          .orderBy(asc(invoices.issuedAt), asc(invoices.id)),
        db
          .select(getTableColumns(invoiceLines))
          .from(invoiceLines)
          .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
          .where(eq(invoices.recipientRef, userId))
          .orderBy(asc(invoiceLines.invoiceId), asc(invoiceLines.lineNo)),
      ]);
      return {
        part: PERSONAL_DATA_PART,
        records: {
          holds: safeRows(held),
          paymentIntents: safeRows(intents),
          bankTransferCredits: safeRows(credits),
          escrowCredits: safeRows(escrowed),
          refunds: safeRows(returned),
          invoices: safeRows(issued),
          invoiceLines: safeRows(lines),
        },
      };
    },

    /** Money still held or on its way back to the person (I5). */
    async blockers(userId: string): Promise<ErasureBlocker[]> {
      const [open, inFlight] = await Promise.all([
        db
          .select({
            id: holds.id,
            purpose: holds.purpose,
            status: holds.status,
            amountPaise: holds.amountPaise,
            refundedPaise: holds.refundedPaise,
            disputed: holds.disputed,
          })
          .from(holds)
          .where(and(eq(holds.customerRef, userId), inArray(holds.status, OPEN_HOLDS)))
          .orderBy(asc(holds.createdAt), asc(holds.id)),
        db
          .select({ id: refunds.id, status: refunds.status, amountPaise: refunds.amountPaise })
          .from(refunds)
          .where(and(eq(refunds.customerRef, userId), inArray(refunds.status, OPEN_REFUNDS)))
          .orderBy(asc(refunds.createdAt), asc(refunds.id)),
      ]);
      return [
        ...open.map((hold) => ({ kind: 'hold', ref: hold.id, reason: holdReason(hold) })),
        ...inFlight.map((refund) => ({
          kind: 'refund',
          ref: refund.id,
          reason:
            refund.status === 'awaiting_approval'
              ? `A refund of ${inr(refund.amountPaise)} is waiting for approval`
              : `A refund of ${inr(refund.amountPaise)} is on its way`,
        })),
      ];
    },

    /** Detaches the person's name and webhook bodies and holds the rest; audited with counts. */
    erase(userId: string, { requestId }: { requestId: string }): Promise<ErasureOutcome> {
      return db.transaction(async (tx) => {
        const renamed = await tx
          .update(invoices)
          .set({ recipientName: ERASED_NAME, recipientAddress: null })
          .where(
            and(
              eq(invoices.recipientRef, userId),
              isNotNull(invoices.recipientName),
              or(ne(invoices.recipientName, ERASED_NAME), isNotNull(invoices.recipientAddress)),
              // Only where the person is the recipient: no GSTIN, or a GSTIN whose PAN is an
              // individual's (holder type P, a sole proprietor). A firm's or company's invoice
              // names the business an employee bought for and keeps its name (CGST Rule 46).
              or(
                isNull(invoices.recipientGstin),
                sql`substr(${invoices.recipientGstin}, 6, 1) = 'P'`,
              ),
            ),
          )
          .returning({ id: invoices.id });

        const issued = await tx
          .select({ issuedAt: invoices.issuedAt })
          .from(invoices)
          .where(eq(invoices.recipientRef, userId));
        const held = await tx
          .select({ createdAt: holds.createdAt })
          .from(holds)
          .where(eq(holds.customerRef, userId));
        const intents = await tx
          .select({
            orderRef: paymentIntents.providerOrderRef,
            paymentRef: paymentIntents.providerPaymentRef,
            createdAt: paymentIntents.createdAt,
          })
          .from(paymentIntents)
          .where(eq(paymentIntents.customerRef, userId));
        const credits = await tx
          .select({ paymentRef: bankTransferCredits.providerPaymentRef })
          .from(bankTransferCredits)
          .innerJoin(paymentIntents, eq(bankTransferCredits.intentId, paymentIntents.id))
          .where(eq(paymentIntents.customerRef, userId));
        const returned = await tx
          .select({
            paymentRef: refunds.providerPaymentRef,
            refundRef: refunds.providerRefundRef,
            createdAt: refunds.createdAt,
          })
          .from(refunds)
          .where(eq(refunds.customerRef, userId));
        const lines = await tx
          .select({ effectiveAt: postings.effectiveAt })
          .from(postings)
          .where(eq(postings.partyRef, userId));

        // The raw bodies carry the payer's contact, VPA, card or bank details; the parsed event,
        // which names refs and amounts only, stays with the books.
        const present = (refs: (string | null)[]) => refs.filter((ref): ref is string => !!ref);
        const orderRefs = present(intents.map((i) => i.orderRef));
        const paymentRefs = present([
          ...intents.map((i) => i.paymentRef),
          ...credits.map((c) => c.paymentRef),
          ...returned.map((r) => r.paymentRef),
        ]);
        const refundRefs = present(returned.map((r) => r.refundRef));
        const wiped = await tx
          .update(providerEvents)
          // SQL null, as the retention purge leaves it, not a JSON null.
          .set({ payload: sql`null` })
          .where(
            and(
              isNotNull(providerEvents.payload),
              or(
                inArray(eventField('providerOrderRef'), orderRefs),
                inArray(eventField('providerVaRef'), orderRefs),
                inArray(eventField('providerPaymentRef'), paymentRefs),
                inArray(eventField('providerRefundRef'), refundRefs),
              ),
            ),
          )
          .returning({ id: providerEvents.id });

        const outcome: ErasureOutcome = {
          part: PERSONAL_DATA_PART,
          deleted: {},
          detached: { invoices: renamed.length, webhookPayloads: wiped.length },
          held: [
            ...holdFor(
              'invoices',
              HOLD_REASONS.tax,
              issued.map((row) => row.issuedAt),
              statutoryUntil,
            ),
            ...holdFor(
              'holds and payments',
              HOLD_REASONS.tax,
              [...held.map((row) => row.createdAt), ...intents.map((row) => row.createdAt)],
              statutoryUntil,
            ),
            ...holdFor(
              'refunds',
              HOLD_REASONS.tax,
              returned.map((row) => row.createdAt),
              statutoryUntil,
            ),
            ...holdFor(
              'ledger postings',
              HOLD_REASONS.tax,
              lines.map((row) => row.effectiveAt),
              statutoryUntil,
            ),
          ],
        };
        await writeAudit(
          tx,
          {
            actor: { type: 'system', id: SYSTEM.ref },
            action: 'customer.personal_data.erased',
            aggregate: { type: 'customer', id: userId },
            after: {
              deleted: outcome.deleted,
              detached: outcome.detached,
              held: outcome.held.map(({ reason: _reason, ...hold }) => hold),
            },
            requestId,
          },
          clock,
        );
        return outcome;
      });
    },
  };
}

export type PersonalData = ReturnType<typeof createPersonalData>;
