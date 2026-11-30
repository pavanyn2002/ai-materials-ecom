// Draft purchases (docs/design/restock-suggestions.md §3; plan TD-22): the products and units
// a supplier means to order from its own supplier, started from restock suggestions, edited by a
// person, then marked placed, closed or discarded. A record only: nothing is bought, sent or
// moved in stock (RS2). Each line keeps the suggestion and the figures it came from (RS5). The
// supplier's name, a reference and a note are the business's words, never a person's details.
// Migration 0196.
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { DraftLine, RestockStatus } from './restock-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceRestockDrafts = pgTable(
  'commerce_restock_drafts',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    status: text('status').$type<RestockStatus>().notNull(),
    /** Whom the supplier orders from, in its own words. */
    supplierName: text('supplier_name'),
    /** The supplier's own reference: its purchase order number. */
    reference: text('reference'),
    note: text('note'),
    /** R8: one line per offer, 1 to 200. */
    lines: jsonb('lines').$type<DraftLine[]>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    /** R9: the person ordered it themselves. */
    placedBy: text('placed_by'),
    placedAt: ts('placed_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    discardedBy: text('discarded_by'),
    discardedAt: ts('discarded_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_restock_drafts_seller_idx').on(t.sellerOrgId, t.status, t.createdAt),
    check(
      'commerce_restock_drafts_ck',
      sql`${t.status} in ('draft', 'placed', 'closed', 'discarded') and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and (${t.supplierName} is null or char_length(${t.supplierName}) between 1 and 120) and (${t.reference} is null or char_length(${t.reference}) between 1 and 60) and (${t.note} is null or char_length(${t.note}) between 1 and 500) and ${t.version} >= 1`,
    ),
    // R9: each step says who and when; a closed draft was placed; a draft is none of them.
    check(
      'commerce_restock_drafts_steps_ck',
      sql`(${t.placedAt} is null) = (${t.placedBy} is null) and (${t.closedAt} is null) = (${t.closedBy} is null) and (${t.discardedAt} is null) = (${t.discardedBy} is null) and (${t.status} = 'closed') = (${t.closedAt} is not null) and (${t.status} = 'discarded') = (${t.discardedAt} is not null) and (${t.status} <> 'draft' or ${t.placedAt} is null) and (${t.status} not in ('placed', 'closed') or ${t.placedAt} is not null)`,
    ),
  ],
);

export type RestockDraft = typeof commerceRestockDrafts.$inferSelect;
