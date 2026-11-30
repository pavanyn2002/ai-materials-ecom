// Sellers' category approvals (docs/design/seller-hub.md §2, S2, S3): one row per seller and
// category it asked to sell in. No personal data. The key is natural (seller, category), so the
// audit aggregate is `org_…:cat_…` and no new id prefix is needed.
import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import type { CategoryApprovalStatus } from './category-rules';
import { networkParties } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const networkSellerCategories = pgTable(
  'network_seller_categories',
  {
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    /** Catalogue's `cat_…`; checked through the port, not a foreign key across modules. */
    categoryId: text('category_id').notNull(),
    status: text('status').$type<CategoryApprovalStatus>().notNull(),
    /** The seller's words with the request. */
    note: text('note'),
    /** Ops' note on the last decision. */
    decisionNote: text('decision_note'),
    requestedBy: text('requested_by').notNull(),
    requestedAt: ts('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'network_seller_categories_pk', columns: [t.orgId, t.categoryId] }),
    index('network_seller_categories_queue_idx').on(t.status, t.requestedAt),
    check(
      'network_seller_categories_ck',
      sql`${t.status} in ('requested', 'approved', 'rejected', 'withdrawn', 'revoked') and (${t.note} is null or char_length(${t.note}) <= 500) and (${t.decisionNote} is null or char_length(${t.decisionNote}) <= 1000)`,
    ),
  ],
);
