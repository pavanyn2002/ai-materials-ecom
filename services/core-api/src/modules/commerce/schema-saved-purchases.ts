// A business's saved purchases (docs/design/purchasing.md §7, P7; plan TD-04, the TD-01 audit
// §3 row TD-04): what a member who prepares the business's purchases saved from their cart, or
// from an earlier order for another site, and handed to one who places them. The head says whose
// it is, for which site and where it stands; each save is a revision, kept as written and never
// changed, so a placer sees what moved between two. A purchase holds no stock and no price to
// pay: its lines are priced again when it is read and when it is taken (P8). Its name and notes
// are members' own words, never logged (audit rows carry ids and counts).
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
} from 'drizzle-orm/pg-core';
import type { SavedLine, SavedPurchaseOrigin, SavedPurchaseStatus } from './saved-purchase-rules';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceSavedPurchases = pgTable(
  'commerce_saved_purchases',
  {
    id: text('id').primaryKey(),
    /** The business that owns it (P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    /** The business's site or job it is for (P2); null when it names none. */
    procurementContextId: text('procurement_context_id'),
    name: text('name').notNull(),
    /** Saved from its preparer's cart, or from a paid checkout of the business (a reorder, P8). */
    origin: text('origin').$type<SavedPurchaseOrigin>().notNull(),
    originCheckoutId: text('origin_checkout_id'),
    /** Where its lines are priced: the site's place when it has an address, else as given. */
    city: text('city').notNull(),
    pincode: text('pincode'),
    status: text('status').$type<SavedPurchaseStatus>().notNull(),
    /** Its latest revision; a handoff and a take name it, so neither acts on an older one. */
    revision: integer('revision').notNull(),
    /** The member who prepared it: only they revise it and hand it on. */
    preparedBy: text('prepared_by').notNull(),
    handedAt: ts('handed_at'),
    /** The member who took or returned it, and when. */
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** Why it was returned, in the placer's words. */
    returnNote: text('return_note'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_saved_purchases_org_idx').on(t.buyerOrgId, t.status, t.updatedAt),
    foreignKey({
      name: 'commerce_saved_purchases_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    check(
      'commerce_saved_purchases_ck',
      sql`${t.status} in ('saved', 'handed', 'returned', 'taken', 'withdrawn') and ${t.origin} in ('cart', 'reorder') and (${t.origin} = 'reorder') = (${t.originCheckoutId} is not null) and char_length(${t.name}) between 1 and 80 and ${t.revision} >= 1 and ${t.version} >= 1 and (${t.pincode} is null or ${t.pincode} ~ '^[1-9][0-9]{5}$') and (${t.status} <> 'handed' or ${t.handedAt} is not null) and (${t.status} not in ('taken', 'returned') or (${t.decidedBy} is not null and ${t.decidedAt} is not null)) and (${t.returnNote} is null or char_length(${t.returnNote}) between 1 and 300)`,
    ),
  ],
);

export type SavedPurchase = typeof commerceSavedPurchases.$inferSelect;

/** One save of a purchase: its lines as the preparer left them. Written once, never changed. */
export const commerceSavedPurchaseRevisions = pgTable(
  'commerce_saved_purchase_revisions',
  {
    purchaseId: text('purchase_id')
      .notNull()
      .references(() => commerceSavedPurchases.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    lines: jsonb('lines').$type<SavedLine[]>().notNull(),
    /** The preparer's note to whoever places it. */
    note: text('note'),
    savedBy: text('saved_by').notNull(),
    savedAt: ts('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.purchaseId, t.revision] }),
    check(
      'commerce_saved_purchase_revisions_ck',
      sql`${t.revision} >= 1 and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and (${t.note} is null or char_length(${t.note}) between 1 and 300)`,
    ),
  ],
);

export type SavedPurchaseRevision = typeof commerceSavedPurchaseRevisions.$inferSelect;
