// A supplier's own delivery (docs/design/own-delivery.md; FG-14): each delivery's code, never the
// code itself (who confirmed it, when, its issue and the wrong entries), and the delivery challan
// of each part, numbered per seller and financial year. Migration 0231.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** D1–D3: one row per delivery (the whole order, or one part), made when its code is first read. */
export const commerceDeliveryCodes = pgTable(
  'commerce_delivery_codes',
  {
    /** The order's id for a whole delivery, the part's (`odp_…`) for a part. */
    targetId: text('target_id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    dispatchId: text('dispatch_id'),
    issue: integer('issue').notNull(),
    attempts: integer('attempts').notNull(),
    confirmedAt: ts('confirmed_at'),
    confirmedBy: text('confirmed_by'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('commerce_delivery_codes_order_idx').on(t.orderId),
    check(
      'commerce_delivery_codes_ck',
      sql`${t.issue} between 1 and 5 and ${t.attempts} between 0 and 5 and (${t.confirmedAt} is null) = (${t.confirmedBy} is null) and (${t.dispatchId} is null) = (${t.targetId} = ${t.orderId}) and ${t.version} >= 1`,
    ),
  ],
);

/** C1–C4: a part's delivery challan, issued once, its number unique per seller and year. */
export const commerceDeliveryChallans = pgTable(
  'commerce_delivery_challans',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    dispatchId: text('dispatch_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    financialYear: text('financial_year').notNull(),
    serial: integer('serial').notNull(),
    number: text('number').notNull(),
    issuedAt: ts('issued_at').notNull(),
    issuedBy: text('issued_by').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_delivery_challans_dispatch_uq').on(t.dispatchId),
    uniqueIndex('commerce_delivery_challans_serial_uq').on(
      t.sellerOrgId,
      t.financialYear,
      t.serial,
    ),
    uniqueIndex('commerce_delivery_challans_number_uq').on(t.sellerOrgId, t.number),
    index('commerce_delivery_challans_order_idx').on(t.orderId),
    check(
      'commerce_delivery_challans_ck',
      sql`${t.serial} >= 1 and char_length(${t.number}) between 1 and 16 and ${t.financialYear} ~ '^[0-9]{4}$'`,
    ),
  ],
);

export type DeliveryCode = typeof commerceDeliveryCodes.$inferSelect;
export type DeliveryChallan = typeof commerceDeliveryChallans.$inferSelect;
