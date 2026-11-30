// A buying organisation's procurement contexts (docs/design/purchasing.md P2; plan TD-02, the
// TD-01 audit §4.2, owner's decision 2026-11-08): the sites and jobs a business buys for, owned by
// the business, with or without a construction contract on the platform. A context may name the
// business's contracted project; it is never a project itself, so it enters no matching, milestone
// money, escrow, reviews or KPIs. BOQs (schema-boqs.ts), RFQs (TD-03), saved purchases
// (schema-saved-purchases.ts) and checkouts (TD-04) reference one. Its site is one of the
// business's own addresses in Identity (P6): where a checkout for it delivers.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const PROCUREMENT_CONTEXT_KINDS = ['standalone', 'project'] as const;
export type ProcurementContextKind = (typeof PROCUREMENT_CONTEXT_KINDS)[number];
export const PROCUREMENT_CONTEXT_STATUSES = ['open', 'closed'] as const;
export type ProcurementContextStatus = (typeof PROCUREMENT_CONTEXT_STATUSES)[number];

export const commerceProcurementContexts = pgTable(
  'commerce_procurement_contexts',
  {
    id: text('id').primaryKey(),
    /** The business that buys: it owns the context and what is bought for it (P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    /** The business's own name for the site or job, e.g. "Whitefield villa, block C". */
    name: text('name').notNull(),
    kind: text('kind').$type<ProcurementContextKind>().notNull(),
    /** The business's contracted project it buys for; null for a standalone site. */
    projectId: text('project_id'),
    status: text('status').$type<ProcurementContextStatus>().notNull(),
    /**
     * P6: the site, one of the business's addresses in Identity; null until one is chosen. Checked
     * to be the business's when set and again whenever it is used.
     */
    siteAddressId: text('site_address_id'),
    /** The member who opened it. */
    createdBy: text('created_by').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_procurement_contexts_org_idx').on(t.buyerOrgId, t.status, t.createdAt),
    // P2: one open context per name in a business, so two members do not open the same site twice.
    uniqueIndex('commerce_procurement_contexts_name_uq')
      .on(t.buyerOrgId, sql`lower(${t.name})`)
      .where(sql`${t.status} = 'open'`),
    check(
      'commerce_procurement_contexts_ck',
      sql`${t.kind} in ('standalone', 'project') and ${t.status} in ('open', 'closed') and (${t.kind} = 'project') = (${t.projectId} is not null) and char_length(${t.name}) between 1 and 80 and ${t.version} >= 1`,
    ),
  ],
);

export type ProcurementContext = typeof commerceProcurementContexts.$inferSelect;
