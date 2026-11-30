// Supply-chain tables (docs/design/supply-chain.md §2): a seller organisation's claim to a brand,
// verified by Ops, with the brand's restricted lines; and the brand's authorisations of
// distributors and dealers per region. No personal data: businesses, GST state codes and tiers.
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { networkParties } from './schema';
import type { AuthorisationRole, AuthorisationStatus, BrandStatus } from './supply-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const networkBrands = pgTable(
  'network_brands',
  {
    id: text('id').primaryKey(),
    /** The brand's owner: a verified seller organisation (S1). */
    orgId: text('org_id')
      .notNull()
      .references(() => networkParties.orgId),
    /** As the catalogue's products name it; compared by `name_key` (S2). */
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    /** The trade mark's registration number, which Ops check at the registry. */
    trademarkNumber: text('trademark_number').notNull(),
    status: text('status').$type<BrandStatus>().notNull(),
    /** Catalogue's `prd_…` the brand sells only through its authorised channel (S5). */
    restrictedProductIds: text('restricted_product_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Ops' note on the last decision. */
    statusNote: text('status_note'),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // S2: one brand name is claimed by one organisation at a time.
    uniqueIndex('network_brands_name_uq')
      .on(t.nameKey)
      .where(sql`${t.status} in ('pending', 'verified')`),
    index('network_brands_org_idx').on(t.orgId),
    index('network_brands_queue_idx').on(t.status, t.createdAt),
    check(
      'network_brands_ck',
      sql`${t.status} in ('pending', 'verified', 'rejected', 'revoked') and char_length(${t.name}) between 2 and 80 and ${t.nameKey} = lower(${t.name}) and cardinality(${t.restrictedProductIds}) <= 500`,
    ),
  ],
);

export const networkBrandAuthorisations = pgTable(
  'network_brand_authorisations',
  {
    id: text('id').primaryKey(),
    brandId: text('brand_id')
      .notNull()
      .references(() => networkBrands.id),
    /** The distributor or dealer: a verified Network party (S4). */
    partnerOrgId: text('partner_org_id')
      .notNull()
      .references(() => networkParties.orgId),
    role: text('role').$type<AuthorisationRole>().notNull(),
    /** The region: GST state codes, sorted, at least one. */
    stateCodes: text('state_codes').array().notNull(),
    /** Dealers only: the tier the distributors' B2B price lists price it at (S6). */
    tier: text('tier'),
    status: text('status').$type<AuthorisationStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    revokedBy: text('revoked_by'),
    revokedAt: ts('revoked_at'),
    revokeNote: text('revoke_note'),
  },
  (t) => [
    // S3: one active authorisation per brand, partner and role.
    uniqueIndex('network_brand_authorisations_active_uq')
      .on(t.brandId, t.partnerOrgId, t.role)
      .where(sql`${t.status} = 'active'`),
    index('network_brand_authorisations_partner_idx').on(t.partnerOrgId, t.status),
    // At least one state; which codes exist is `tax.gst.states`, checked by the service (§4.1).
    check(
      'network_brand_authorisations_ck',
      sql`${t.role} in ('distributor', 'dealer') and ${t.status} in ('active', 'revoked') and cardinality(${t.stateCodes}) >= 1 and (${t.role} = 'dealer' or ${t.tier} is null) and ((${t.status} = 'revoked') = (${t.revokedAt} is not null))`,
    ),
  ],
);

export type BrandRow = typeof networkBrands.$inferSelect;
export type AuthorisationRow = typeof networkBrandAuthorisations.$inferSelect;
