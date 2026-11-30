// Supplier price levels (docs/design/price-levels.md §3; TD-28): a seller's ladder of
// slabs for one of its products or one brand it sells, each slab a discount from a quantity and a
// buyer's spend with the seller. One ladder per seller and target; saved whole, versioned. No
// personal data. Migration 0209.
import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { LadderScope } from './price-level-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A slab as stored: the spend as a string of paise (jsonb has no bigint). */
export interface SlabRow {
  name: string;
  minQuantity: number;
  minSpendPaise: string;
  discountBps: number;
}

export const commercePriceLadders = pgTable(
  'commerce_price_ladders',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    scope: text('scope').$type<LadderScope>().notNull(),
    /** The product's id, or the brand's key (price-level-rules.ts `brandKey`). */
    target: text('target').notNull(),
    /** A brand ladder's brand as the catalogue names it; null for a product's. */
    brandName: text('brand_name'),
    slabs: jsonb('slabs').$type<SlabRow[]>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_price_ladders_target_uq').on(t.sellerOrgId, t.scope, t.target),
    check(
      'commerce_price_ladders_ck',
      sql`${t.version} >= 1 and jsonb_typeof(${t.slabs}) = 'array' and (
        (${t.scope} = 'product' and ${t.brandName} is null and ${t.target} like 'prd\\_%')
        or (${t.scope} = 'brand' and ${t.brandName} is not null and length(${t.target}) between 1 and 80)
      )`,
    ),
  ],
);
export type PriceLadder = typeof commercePriceLadders.$inferSelect;
