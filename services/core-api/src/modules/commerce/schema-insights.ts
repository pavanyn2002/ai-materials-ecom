// Seller analytics (docs/design/seller-analytics.md §2): what the storefront showed, per product
// and per offer and IST day, and the shoppers refused for want of an offer's stock. Counters
// only, with no person in them (A3); orders and money are read from the orders themselves (A4).
import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

const count = (name: string) => integer(name).notNull().default(0);

/** Per product and day: shown on category and collection pages, in searches, and viewed. */
export const commerceProductSignalsDaily = pgTable(
  'commerce_product_signals_daily',
  {
    day: date('day').notNull(),
    productId: text('product_id').notNull(),
    listed: count('listed'),
    searched: count('searched'),
    viewed: count('viewed'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.productId] }),
    // A seller's products over a period.
    index('commerce_product_signals_product_idx').on(t.productId, t.day),
  ],
);

/** Per offer and day: the buy box's winner on a view, carts naming it, views it lacked stock for. */
export const commerceOfferSignalsDaily = pgTable(
  'commerce_offer_signals_daily',
  {
    day: date('day').notNull(),
    offerId: text('offer_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    productId: text('product_id').notNull(),
    variantId: text('variant_id').notNull(),
    shown: count('shown'),
    carted: count('carted'),
    cartedUnits: count('carted_units'),
    stockoutViews: count('stockout_views'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.offerId] }),
    index('commerce_offer_signals_seller_idx').on(t.sellerOrgId, t.day),
  ],
);

/** A5: one row per shopper refused at checkout for want of the offer's stock, per day. */
export const commerceStockoutMisses = pgTable(
  'commerce_stockout_misses',
  {
    day: date('day').notNull(),
    offerId: text('offer_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    /** The most units this shopper wanted from the offer that day. */
    units: integer('units').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.offerId, t.customerId] }),
    index('commerce_stockout_misses_seller_idx').on(t.sellerOrgId, t.day),
    check('commerce_stockout_misses_units_ck', sql`${t.units} > 0`),
  ],
);
