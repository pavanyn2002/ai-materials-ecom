// The installation add-on's cart table (docs/design/installation.md §2): the cart lines a
// signed-in customer ticked installation for. The installation itself is a quick job (U11).
import { pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

/** A cart line with installation ticked; ignored while the line is not offered it (N1). */
export const commerceCartInstallations = pgTable(
  'commerce_cart_installations',
  {
    customerId: text('customer_id').notNull(),
    variantId: text('variant_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.variantId] })],
);
