// The listings module's tables (docs/design/listing-extraction.md §2): the jargon dictionary Ops
// edit, and what the listing checks found. No personal data in either.
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** A seller's word for a standard value, for every category (`categoryId` null) or one and below. */
export const listingJargon = pgTable(
  'listing_jargon',
  {
    id: text('id').primaryKey(),
    /** Null: every category. No foreign key across modules; checked through the port. */
    categoryId: text('category_id'),
    attributeKey: text('attribute_key').notNull(),
    /** As Ops entered it, e.g. `GL` or `2x2 ft`. */
    term: text('term').notNull(),
    /** `term` normalised (lower case, letters, digits and dots): what a value is matched on. */
    termKey: text('term_key').notNull(),
    /** The standard value: an option, yes or no, or a text such as `600x600`. */
    value: text('value').notNull(),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('listing_jargon_term_uq').on(
      sql`coalesce(${t.categoryId}, '')`,
      t.attributeKey,
      t.termKey,
    ),
  ],
);

export const FLAG_CHECKS = [
  'price_far_above',
  'price_far_below',
  'photo_low_resolution',
  'photo_odd_shape',
  'photo_blurry',
] as const;
export type FlagCheck = (typeof FLAG_CHECKS)[number];
export const FLAG_STATUSES = ['open', 'dismissed', 'cleared'] as const;
export type FlagStatus = (typeof FLAG_STATUSES)[number];
export type FlagSubject = 'offer' | 'proposal';

/** What a check found, kept with the flag (§2): a price against its median, or a photo's size. */
export type FlagDetail =
  | {
      label: string;
      pricePaise: string;
      medianPaise: string;
      sellers: number;
      ratio: number;
      unit: string;
    }
  | { label: string; width: number; height: number; sharpness: number };

/** A finding of the listing checks on one offer or proposal (L1–L3). */
export const listingFlags = pgTable(
  'listing_flags',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').$type<FlagSubject>().notNull(),
    subjectId: text('subject_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The offer's product, for Ops' product page; null for a proposal. */
    productId: text('product_id'),
    check: text('check').$type<FlagCheck>().notNull(),
    /** The photo, for the photo checks. */
    mediaId: text('media_id'),
    /** What was found (the price in paise, or the photo): a dismissal holds for it (L3). */
    fingerprint: text('fingerprint').notNull(),
    detail: jsonb('detail').$type<FlagDetail>().notNull(),
    status: text('status').$type<FlagStatus>().notNull(),
    openedAt: ts('opened_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    note: text('note'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // L1: one open flag per subject, check and photo.
    uniqueIndex('listing_flags_open_uq')
      .on(t.subjectKind, t.subjectId, t.check, sql`coalesce(${t.mediaId}, '')`)
      .where(sql`${t.status} = 'open'`),
    index('listing_flags_queue_idx').on(t.status, t.openedAt),
    index('listing_flags_subject_idx').on(t.subjectId),
    check(
      'listing_flags_ck',
      sql`${t.subjectKind} in ('offer', 'proposal') and ${t.status} in ('open', 'dismissed', 'cleared') and (${t.status} <> 'dismissed' or (${t.note} is not null and ${t.decidedAt} is not null))`,
    ),
  ],
);

export type ListingFlag = typeof listingFlags.$inferSelect;
export type JargonRow = typeof listingJargon.$inferSelect;
