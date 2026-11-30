// A price that went up after a seller order was invoiced (docs/design/gst-documents.md §3; FG-05):
// the seller's proposed increase, the buyer's payment of it into the order's hold, and the debit
// note Payments issued for it (CGST Act s.34(3)). Migration 0230.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { DebitNoteStatus, StoredDebitLine } from './debit-note-rules';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceOrderDebitNotes = pgTable(
  'commerce_order_debit_notes',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The order's goods invoice at Payments, which the note is against. */
    originalInvoiceId: text('original_invoice_id').notNull(),
    /** Each debited line: the order's line, any further quantity, taxable value and GST. */
    lines: jsonb('lines').$type<StoredDebitLine[]>().notNull(),
    reason: text('reason').notNull(),
    /** What the buyer pays into the hold: the lines' taxable value and GST. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    status: text('status').$type<DebitNoteStatus>().notNull(),
    /** The top-up of the order's hold that pays it (partial-payments.md D4), its attempt. */
    intentId: text('intent_id'),
    intentExpiresAt: ts('intent_expires_at'),
    attempt: integer('attempt').notNull(),
    /** Payments' debit note, once issued. */
    invoiceId: text('invoice_id'),
    number: text('number'),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    /** Who declined, withdrew or let it lapse, and when; or when it was paid and issued. */
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    paidAt: ts('paid_at'),
    issuedAt: ts('issued_at'),
    sweptAt: ts('swept_at'),
    /**
     * FG-12 (money-edges.md M5): Ops cleared a note stuck `paid`, issuing or voiding it, and why.
     * A voided note's money went back to the buyer by this refund at Payments.
     */
    clearedBy: text('cleared_by'),
    clearedAt: ts('cleared_at'),
    clearReason: text('clear_reason'),
    voidRefundId: text('void_refund_id'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One increase at a time per order: proposed, being paid or paid and not yet issued.
    uniqueIndex('commerce_order_debit_notes_open_uq')
      .on(t.orderId)
      .where(sql`${t.status} in ('proposed', 'accepted', 'paid')`),
    index('commerce_order_debit_notes_order_idx').on(t.orderId, t.proposedAt),
    index('commerce_order_debit_notes_due_idx')
      .on(t.status, t.sweptAt)
      .where(sql`${t.status} in ('proposed', 'accepted', 'paid')`),
    uniqueIndex('commerce_order_debit_notes_invoice_uq').on(t.invoiceId),
    // One note per payment: an event names exactly one (review 6).
    uniqueIndex('commerce_order_debit_notes_intent_uq').on(t.intentId),
    check(
      'commerce_order_debit_notes_ck',
      sql`${t.status} in ('proposed', 'accepted', 'paid', 'issued', 'declined', 'withdrawn', 'lapsed', 'voided')
        and (${t.status} <> 'voided' or (${t.clearedAt} is not null and ${t.voidRefundId} is not null))
        and (${t.clearedAt} is null) = (${t.clearReason} is null)
        and (${t.clearReason} is null or char_length(${t.clearReason}) between 3 and 500)
        and ${t.amountPaise} > 0 and jsonb_typeof(${t.lines}) = 'array'
        and char_length(${t.reason}) between 3 and 200 and ${t.attempt} >= 0 and ${t.version} >= 1
        and (${t.status} = 'issued') = (${t.invoiceId} is not null)
        and (${t.invoiceId} is null) = (${t.number} is null)
        and (${t.status} not in ('paid', 'issued') or ${t.paidAt} is not null)
        and (${t.status} <> 'accepted' or ${t.intentId} is not null)`,
    ),
  ],
);
export type OrderDebitNote = typeof commerceOrderDebitNotes.$inferSelect;
