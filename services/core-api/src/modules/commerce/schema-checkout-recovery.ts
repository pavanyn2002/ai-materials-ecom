// Checkout recovery (docs/design/marketplace-orders.md §11; plan TD-07): the durable record of
// a paid seller order Commerce could not fulfil as paid. One row per order and kind, written in
// the transaction that applied Payments' event, so a crash after it loses nothing: the sweep
// cancels and refunds a short order, and Ops see what the system could not recover.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { RecoveryDetail, RecoveryKind, RecoveryStatus } from './checkout-recovery-rules';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceCheckoutRecoveries = pgTable(
  'commerce_checkout_recoveries',
  {
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    kind: text('kind').$type<RecoveryKind>().notNull(),
    checkoutId: text('checkout_id').notNull(),
    status: text('status').$type<RecoveryStatus>().notNull(),
    /** Ids and counts only: the short lines, or the unmatched hold. */
    detail: jsonb('detail').$type<RecoveryDetail>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** The last failed try's error code (never its text). */
    lastError: text('last_error'),
    triedAt: ts('tried_at'),
    resolvedAt: ts('resolved_at'),
    /** The Ops member who closed it; null when the system recovered it. */
    resolvedBy: text('resolved_by'),
    note: text('note'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'commerce_checkout_recoveries_pk', columns: [t.orderId, t.kind] }),
    index('commerce_checkout_recoveries_due_idx').on(t.status, t.triedAt),
    check(
      'commerce_checkout_recoveries_ck',
      sql`${t.kind} in ('stock_short', 'payment_unmatched') and ${t.status} in ('open', 'recovered', 'review', 'closed') and ${t.attempts} >= 0 and (${t.status} <> 'closed' or (${t.resolvedBy} is not null and ${t.note} is not null)) and (${t.note} is null or char_length(${t.note}) between 3 and 500)`,
    ),
  ],
);

export type CheckoutRecovery = typeof commerceCheckoutRecoveries.$inferSelect;
