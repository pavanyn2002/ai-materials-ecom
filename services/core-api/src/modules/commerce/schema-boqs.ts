// BOQ imports' tables (docs/design/boq.md §2): a buyer's bill of quantities, its rows kept in order
// with each row's match (B1) and, since TD-02, its source (B6); the buyer's corrections, kept as
// before/after pairs and never changed (B7); and each cart line's BOQ rows (B8), so rows merged
// into one line keep their ids into the order. The uploaded file itself is Media's (`boq_source`,
// B6). A BOQ's name, rows and corrections are the buyer's own words, never logged (audit rows
// carry ids and counts).
//
// Ownership (B11; purchasing.md P1, P2; the TD-01 audit §4.1, §4.2, owner's decision 2026-11-08):
// a personal BOQ is its customer's; a business's BOQ (`buyer_org_id`) is the business's, made by
// one of its members (`customer_id`, who made it) and perhaps for one of its procurement contexts.
// The two tables below reach a BOQ by its id, so ownership needs no change to them.
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BoqRow, BoqSource, BoqStatus } from './boq-rules';
import type { CorrectedFields } from './boq-source-rules';
import { commerceCartLines } from './schema-marketplace';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceBoqImports = pgTable(
  'commerce_boq_imports',
  {
    id: text('id').primaryKey(),
    /** The buyer: a personal BOQ's owner; for a business's BOQ, the member who made it (B11). */
    customerId: text('customer_id').notNull(),
    name: text('name').notNull(),
    source: text('source').$type<BoqSource>().notNull(),
    /** The template's key or the board's id; null for an upload. */
    sourceRef: text('source_ref'),
    status: text('status').$type<BoqStatus>().notNull(),
    rows: jsonb('rows').$type<BoqRow[]>().notNull(),
    cartedAt: ts('carted_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * The rows the upload said it has (§4, B6): its batches arrive until `rows` holds them all;
     * null when it came whole (a template, a board, one request).
     */
    expectedRows: integer('expected_rows'),
    /** The uploaded file, kept by Media as `boq_source` (B6); null when not kept. */
    sourceMediaId: text('source_media_id'),
    /** B11, P1: the business that owns it; null for a personal BOQ. */
    buyerOrgId: text('buyer_org_id'),
    /** B11, P2: the business's site or job it is for; only a business's BOQ has one. */
    procurementContextId: text('procurement_context_id'),
  },
  (t) => [
    index('commerce_boq_imports_customer_idx').on(t.customerId, t.createdAt),
    index('commerce_boq_imports_org_idx')
      .on(t.buyerOrgId, t.createdAt)
      .where(sql`${t.buyerOrgId} is not null`),
    index('commerce_boq_imports_context_idx')
      .on(t.procurementContextId)
      .where(sql`${t.procurementContextId} is not null`),
    // Named: drizzle's default name would pass Postgres' 63 characters.
    foreignKey({
      name: 'commerce_boq_imports_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    // B6: a kept file belongs to one BOQ.
    uniqueIndex('commerce_boq_imports_source_media_uq')
      .on(t.sourceMediaId)
      .where(sql`${t.sourceMediaId} is not null`),
    check(
      'commerce_boq_imports_ck',
      sql`${t.status} in ('review', 'carted', 'discarded') and ${t.source} in ('upload', 'template', 'board') and (${t.source} = 'upload') = (${t.sourceRef} is null) and char_length(${t.name}) between 1 and 80 and jsonb_typeof(${t.rows}) = 'array' and jsonb_array_length(${t.rows}) between 1 and 1000 and (${t.status} <> 'carted' or ${t.cartedAt} is not null) and (${t.expectedRows} is null or ${t.expectedRows} between 1 and 1000) and (${t.sourceMediaId} is null or ${t.source} = 'upload') and (${t.procurementContextId} is null or ${t.buyerOrgId} is not null)`,
    ),
  ],
);

export type BoqImport = typeof commerceBoqImports.$inferSelect;

/**
 * B7: one correction of one row's values by the buyer: the fields it changed, before and after.
 * Append-only (a trigger refuses a change, and a deletion while its BOQ is kept), so the history
 * survives the row's later corrections; it goes only with its BOQ (personal-data erasure).
 */
export const commerceBoqCorrections = pgTable(
  'commerce_boq_corrections',
  {
    id: text('id').primaryKey(),
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    /** Who corrected it: the buyer, or for a business's BOQ the member who did (B11). */
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id').notNull(),
    before: jsonb('before').$type<CorrectedFields>().notNull(),
    after: jsonb('after').$type<CorrectedFields>().notNull(),
    correctedAt: ts('corrected_at').notNull(),
  },
  (t) => [
    index('commerce_boq_corrections_row_idx').on(t.boqId, t.rowNo, t.correctedAt),
    check(
      'commerce_boq_corrections_ck',
      sql`${t.rowNo} between 1 and 1000 and jsonb_typeof(${t.before}) = 'object' and jsonb_typeof(${t.after}) = 'object'`,
    ),
  ],
);

export type BoqCorrectionRow = typeof commerceBoqCorrections.$inferSelect;

/**
 * B8: a BOQ row's part of a cart line. A row is on one line at most; one line may carry rows of
 * several rooms and BOQs (one variant). Goes with its line (checked out and paid, removed, erased)
 * and with its BOQ; the order line keeps them frozen as `sources` (rules.ts `OrderLine`).
 */
export const commerceCartSources = pgTable(
  'commerce_cart_sources',
  {
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    cartLineId: text('cart_line_id')
      .notNull()
      .references(() => commerceCartLines.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.boqId, t.rowNo] }),
    index('commerce_cart_sources_line_idx').on(t.cartLineId),
    check(
      'commerce_cart_sources_ck',
      sql`${t.rowNo} between 1 and 1000 and ${t.quantity} between 1 and 10000000`,
    ),
  ],
);

export type CartSource = typeof commerceCartSources.$inferSelect;
