// Brand-authorisation letters (docs/design/buyer-extras.md §3; FG-13): a seller's upload of a
// brand's letter, which Ops verify. Business data only: a brand, GST states, days and a file.
import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { networkParties } from './schema';
import type { LetterStatus } from './brand-letter-rules';
import type { AuthorisationRole } from './supply-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const networkBrandLetters = pgTable(
  'network_brand_letters',
  {
    id: text('id').primaryKey(),
    /** The seller the letter authorises. */
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    brandName: text('brand_name').notNull(),
    /** Compared as supply-chain.md S2 compares brands: lower, trimmed, single-spaced. */
    brandKey: text('brand_key').notNull(),
    role: text('role').$type<AuthorisationRole>().notNull(),
    stateCodes: text('state_codes').array().notNull(),
    /** The seller's own `brand_letter` upload (Media). */
    fileId: text('file_id').notNull(),
    issuedOn: date('issued_on', { mode: 'string' }).notNull(),
    validUntil: date('valid_until', { mode: 'string' }).notNull(),
    status: text('status').$type<LetterStatus>().notNull(),
    /** Ops' note on the last decision, or the seller's on withdrawing. */
    statusNote: text('status_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // DL8: one live letter per seller and brand.
    uniqueIndex('network_brand_letters_live_uq')
      .on(t.orgId, t.brandKey)
      .where(sql`${t.status} in ('pending', 'verified')`),
    index('network_brand_letters_queue_idx').on(t.status, t.createdAt),
    index('network_brand_letters_brand_idx').on(t.brandKey, t.status),
    check(
      'network_brand_letters_ck',
      sql`${t.role} in ('distributor', 'dealer') and ${t.status} in ('pending', 'verified', 'rejected', 'revoked', 'withdrawn') and cardinality(${t.stateCodes}) between 1 and 38 and char_length(${t.brandName}) between 2 and 80 and ${t.brandKey} = lower(${t.brandName}) and ${t.issuedOn} <= ${t.validUntil} and (${t.statusNote} is null or char_length(${t.statusNote}) between 3 and 500)`,
    ),
  ],
);

export type BrandLetterRow = typeof networkBrandLetters.$inferSelect;
