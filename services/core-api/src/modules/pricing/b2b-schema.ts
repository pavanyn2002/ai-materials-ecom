// B2B price lists (docs/design/supply-chain.md §2): a distributor's discounts for a brand's dealers
// of one tier. Append-only like the rest of Pricing (pricing.md I4): each save is a new version of
// the list from its `effective_from`; the latest version at or before an instant is the list.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const pricingB2bPriceLists = pgTable(
  'pricing_b2b_price_lists',
  {
    id: text('id').primaryKey(),
    /** The distributor: the seller of record of the upstream order. */
    sellerOrgId: text('seller_org_id').notNull(),
    /** Network's `brn_…`; checked through the port, not a foreign key across modules. */
    brandId: text('brand_id').notNull(),
    tier: text('tier').notNull(),
    /** Off every product of the brand the list does not name; null: those are at list price. */
    brandDiscountBps: integer('brand_discount_bps'),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    // Two saves in one instant are ordered by their ids (ULIDs), the later one in force.
    index('pricing_b2b_price_lists_key_idx').on(t.sellerOrgId, t.brandId, t.tier, t.effectiveFrom),
    check(
      'pricing_b2b_price_lists_ck',
      sql`${t.brandDiscountBps} is null or ${t.brandDiscountBps} between 0 and 10000`,
    ),
  ],
);

export const pricingB2bPriceListItems = pgTable(
  'pricing_b2b_price_list_items',
  {
    listId: text('list_id')
      .notNull()
      .references(() => pricingB2bPriceLists.id),
    /** Catalogue's `prd_…`, a product of the list's brand. */
    productId: text('product_id').notNull(),
    discountBps: integer('discount_bps').notNull(),
  },
  (t) => [
    primaryKey({ name: 'pricing_b2b_price_list_items_pk', columns: [t.listId, t.productId] }),
    check('pricing_b2b_price_list_items_ck', sql`${t.discountBps} between 0 and 10000`),
  ],
);

export type B2bPriceListRow = typeof pricingB2bPriceLists.$inferSelect;
