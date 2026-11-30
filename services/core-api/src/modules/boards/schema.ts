// The moodboards tables (docs/design/storefront.md §2, client-boards.md §2). A board's name, an
// item's spec and a client's comment are people's own words: never logged, and audit rows carry
// ids and counts only. Items keep a snapshot of the product as Catalogue showed it when saved; the
// product page stays the authority.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const moodboards = pgTable(
  'moodboards',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    name: text('name').notNull(),
    /** SF7: the guest board this one was moved from, so a repeat returns this board. */
    clientRef: text('client_ref'),
    /** C2: the designer's margin on the trade price for the client. */
    marginBps: integer('margin_bps').notNull().default(0),
    /** C2: which price the client sees: `none`, `client` or `trade`. */
    showPrices: text('show_prices', { enum: ['none', 'client', 'trade'] })
      .notNull()
      .default('none'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('moodboards_client_ref_uq')
      .on(t.ownerId, t.clientRef)
      .where(sql`${t.clientRef} is not null`),
    index('moodboards_owner_idx').on(t.ownerId, t.updatedAt),
    check(
      'moodboards_ck',
      sql`char_length(${t.name}) between 1 and 60
        and (${t.clientRef} is null or char_length(${t.clientRef}) between 8 and 64)`,
    ),
    check(
      'moodboards_prices_ck',
      sql`${t.marginBps} between 0 and 10000 and ${t.showPrices} in ('none', 'client', 'trade')`,
    ),
  ],
);

export const moodboardItems = pgTable(
  'moodboard_items',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => moodboards.id, { onDelete: 'cascade' }),
    productId: text('product_id').notNull(),
    productSlug: text('product_slug').notNull(),
    /** The variant saved, or null for the product as a whole. */
    sku: text('sku'),
    title: text('title').notNull(),
    brand: text('brand').notNull(),
    categoryName: text('category_name').notNull(),
    imageUrl: text('image_url'),
    /** How many the client needs; null until the designer says. */
    quantity: integer('quantity'),
    /** The designer's words: finish, size, where it goes. */
    spec: text('spec'),
    addedAt: ts('added_at').notNull(),
  },
  (t) => [
    // Saving the same product (and variant) twice keeps one item.
    uniqueIndex('moodboard_items_uq').on(t.boardId, t.productId, sql`coalesce(${t.sku}, '')`),
    index('moodboard_items_board_idx').on(t.boardId, t.addedAt),
    check(
      'moodboard_items_ck',
      sql`(${t.quantity} is null or ${t.quantity} between 1 and 10000000)
        and (${t.spec} is null or char_length(${t.spec}) between 1 and 300)`,
    ),
  ],
);

/** C3: a board's link to the designer's client; the token and the contact are kept as hashes. */
export const moodboardShares = pgTable(
  'moodboard_shares',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => moodboards.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    contactKind: text('contact_kind', { enum: ['phone', 'email'] }).notNull(),
    contactHmac: text('contact_hmac').notNull(),
    /** A phone's last four digits, or an email's first character and domain. */
    contactHint: text('contact_hint').notNull(),
    city: text('city').notNull(),
    pincode: text('pincode'),
    /** The business the designer bought for when sharing; null for themselves (Q5). */
    buyerOrgId: text('buyer_org_id'),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    firstOpenedAt: ts('first_opened_at'),
    convertedAt: ts('converted_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('moodboard_shares_token_uq').on(t.tokenHash),
    // C3: one link per board that is not revoked.
    uniqueIndex('moodboard_shares_live_uq')
      .on(t.boardId)
      .where(sql`${t.revokedAt} is null`),
    check('moodboard_shares_ck', sql`${t.contactKind} in ('phone', 'email')`),
  ],
);

/** C4: the client's decision on an item, with the unit price they were shown. */
export const moodboardDecisions = pgTable(
  'moodboard_decisions',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => moodboardShares.id, { onDelete: 'cascade' }),
    itemId: text('item_id')
      .notNull()
      .references(() => moodboardItems.id, { onDelete: 'cascade' }),
    decision: text('decision', { enum: ['approved', 'rejected'] }).notNull(),
    comment: text('comment'),
    unitPricePaise: bigint('unit_price_paise', { mode: 'bigint' }),
    priceKind: text('price_kind', { enum: ['client', 'trade'] }),
    decidedBy: text('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.itemId] }),
    // Clearing an item's decisions when it changes (C4).
    index('moodboard_decisions_item_idx').on(t.itemId),
    check(
      'moodboard_decisions_ck',
      sql`${t.decision} in ('approved', 'rejected')
        and (${t.comment} is null or char_length(${t.comment}) between 1 and 500)
        and (${t.unitPricePaise} is null) = (${t.priceKind} is null)`,
    ),
  ],
);

export type Moodboard = typeof moodboards.$inferSelect;
export type MoodboardItem = typeof moodboardItems.$inferSelect;
export type MoodboardShare = typeof moodboardShares.$inferSelect;
export type MoodboardDecision = typeof moodboardDecisions.$inferSelect;
