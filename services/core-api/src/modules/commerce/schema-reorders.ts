// Scheduled reorders' table (docs/design/trade-extras.md §2, E3): a saved list of materials that
// comes back on its IST day, priced again at its place. Its name is the buyer's own words, never
// logged (audit rows carry ids and counts); nothing is ever paid from it.
import { sql } from 'drizzle-orm';
import { check, date, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { ReorderCadence, ReorderLine, ReorderStatus } from './reorder-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceReorders = pgTable(
  'commerce_reorders',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    /** The business it is bought for (trade-accounts.md T1); null for the customer themselves. */
    buyerOrgId: text('buyer_org_id'),
    name: text('name').notNull(),
    lines: jsonb('lines').$type<ReorderLine[]>().notNull(),
    cadence: text('cadence').$type<ReorderCadence>().notNull(),
    everyWeeks: integer('every_weeks'),
    dayOfMonth: integer('day_of_month'),
    /** Its place: where the buy box picks offers when it is priced again. */
    city: text('city').notNull(),
    pincode: text('pincode'),
    /** The IST day it is next offered. */
    nextOn: date('next_on').notNull(),
    lastOfferedOn: date('last_offered_on'),
    /** When the daily sweep last took it up, offered or not: the batch's order (§7). */
    lastAttemptedAt: ts('last_attempted_at'),
    status: text('status').$type<ReorderStatus>().notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_reorders_due_idx').on(t.status, t.nextOn),
    index('commerce_reorders_customer_idx').on(t.customerId, t.createdAt),
    check(
      'commerce_reorders_ck',
      sql`${t.status} in ('active', 'paused', 'ended') and char_length(${t.name}) between 1 and 60 and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and ((${t.cadence} = 'weeks' and ${t.everyWeeks} between 1 and 52 and ${t.dayOfMonth} is null) or (${t.cadence} = 'monthly' and ${t.dayOfMonth} between 1 and 28 and ${t.everyWeeks} is null)) and (${t.pincode} is null or ${t.pincode} ~ '^[1-9][0-9]{5}$')`,
    ),
  ],
);

export type Reorder = typeof commerceReorders.$inferSelect;
