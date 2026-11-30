// A business's own suppliers, negotiated rate agreements and call-off orders (docs/design/
// rate-agreements.md §2; plan TD-27, migration 0181). A supplier link joins a business to a
// supplier's own organisation (invited by a one-time code the business hands over itself); an
// agreement between them keeps its versions, each one's terms written once; a call-off is one
// order against the version in force, priced at its rates, and the checkout that places it. An
// agreed price is the business's and the supplier's alone: nothing here is ever read by a public
// page, search or another buyer or seller.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  AgreementVersionStatus,
  CallOffLine,
  CallOffStatus,
  RateAgreementStatus,
  RateTerms,
  SupplierLinkStatus,
} from './rate-agreement-rules';
import { commerceProcurementContexts } from './schema-procurement';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Who ended a link or an agreement: the business or the supplier. */
export type EndedSide = 'buyer' | 'supplier';

export const commerceSupplierLinks = pgTable(
  'commerce_supplier_links',
  {
    id: text('id').primaryKey(),
    /** The business that buys from it (purchasing.md P1). */
    buyerOrgId: text('buyer_org_id').notNull(),
    /** The supplier's own organisation, once it joined; null while invited or withdrawn. */
    sellerOrgId: text('seller_org_id'),
    /** The one-time code the business hands the supplier; kept so it is never used again. */
    code: text('code').notNull(),
    /** The business's own name for the supplier. */
    label: text('label').notNull(),
    status: text('status').$type<SupplierLinkStatus>().notNull(),
    invitedBy: text('invited_by').notNull(),
    invitedAt: ts('invited_at').notNull(),
    acceptedBy: text('accepted_by'),
    acceptedAt: ts('accepted_at'),
    endedBy: text('ended_by'),
    endedAt: ts('ended_at'),
    endedSide: text('ended_side').$type<EndedSide>(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_supplier_links_code_uq').on(t.code),
    // A1: a supplier is joined to a business once at a time (no second identity, no duplicate).
    uniqueIndex('commerce_supplier_links_active_uq')
      .on(t.buyerOrgId, t.sellerOrgId)
      .where(sql`${t.status} = 'active'`),
    index('commerce_supplier_links_buyer_idx').on(t.buyerOrgId, t.status),
    index('commerce_supplier_links_seller_idx')
      .on(t.sellerOrgId, t.status)
      .where(sql`${t.sellerOrgId} is not null`),
    check(
      'commerce_supplier_links_ck',
      sql`${t.status} in ('invited', 'active', 'withdrawn', 'ended') and (${t.status} in ('active', 'ended')) = (${t.sellerOrgId} is not null) and (${t.sellerOrgId} is null or ${t.sellerOrgId} <> ${t.buyerOrgId}) and ${t.code} ~ '^[ABCDEFGHJKMNPQRSTVWXYZ2-9]{12}$' and char_length(${t.label}) between 1 and 80 and (${t.acceptedBy} is null) = (${t.acceptedAt} is null) and (${t.status} in ('active', 'ended')) = (${t.acceptedAt} is not null) and (${t.status} in ('withdrawn', 'ended')) = (${t.endedAt} is not null) and (${t.endedAt} is null) = (${t.endedSide} is null) and (${t.endedSide} is null or ${t.endedSide} in ('buyer', 'supplier')) and ${t.version} >= 1`,
    ),
  ],
);

export const commerceRateAgreements = pgTable(
  'commerce_rate_agreements',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    supplierLinkId: text('supplier_link_id')
      .notNull()
      .references(() => commerceSupplierLinks.id),
    name: text('name').notNull(),
    status: text('status').$type<RateAgreementStatus>().notNull(),
    /** The confirmed version whose terms apply; null until the supplier confirms one. */
    versionInForce: integer('version_in_force'),
    /** The newest version proposed (in force, waiting, rejected or withdrawn). */
    latestVersion: integer('latest_version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    endedBy: text('ended_by'),
    endedAt: ts('ended_at'),
    endedSide: text('ended_side').$type<EndedSide>(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_rate_agreements_buyer_idx').on(t.buyerOrgId, t.status),
    index('commerce_rate_agreements_seller_idx').on(t.sellerOrgId, t.status),
    index('commerce_rate_agreements_link_idx').on(t.supplierLinkId),
    check(
      'commerce_rate_agreements_ck',
      sql`${t.status} in ('proposed', 'active', 'ended') and (${t.status} <> 'active' or ${t.versionInForce} is not null) and (${t.status} <> 'proposed' or ${t.versionInForce} is null) and (${t.versionInForce} is null or ${t.versionInForce} between 1 and ${t.latestVersion}) and ${t.latestVersion} >= 1 and char_length(${t.name}) between 1 and 80 and ${t.sellerOrgId} <> ${t.buyerOrgId} and (${t.status} = 'ended') = (${t.endedAt} is not null) and (${t.endedAt} is null) = (${t.endedSide} is null) and (${t.endedSide} is null or ${t.endedSide} in ('buyer', 'supplier')) and ${t.version} >= 1`,
    ),
  ],
);

/** A3: one version of an agreement's terms, written once; only its status and decision move. */
export const commerceRateAgreementVersions = pgTable(
  'commerce_rate_agreement_versions',
  {
    agreementId: text('agreement_id')
      .notNull()
      .references(() => commerceRateAgreements.id),
    version: integer('version').notNull(),
    status: text('status').$type<AgreementVersionStatus>().notNull(),
    terms: jsonb('terms').$type<RateTerms>().notNull(),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    /** The supplier's member who confirmed or rejected it. */
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
  },
  (t) => [
    primaryKey({ columns: [t.agreementId, t.version] }),
    check(
      'commerce_rate_agreement_versions_ck',
      sql`${t.status} in ('proposed', 'confirmed', 'rejected', 'withdrawn', 'superseded') and ${t.version} >= 1 and jsonb_typeof(${t.terms}) = 'object' and octet_length(${t.terms}::text) <= 131072 and (${t.decidedBy} is null) = (${t.decidedAt} is null) and (${t.status} not in ('confirmed', 'rejected', 'superseded') or ${t.decidedBy} is not null) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 1 and 500)`,
    ),
  ],
);

export const commerceCallOffs = pgTable(
  'commerce_call_offs',
  {
    id: text('id').primaryKey(),
    agreementId: text('agreement_id')
      .notNull()
      .references(() => commerceRateAgreements.id),
    /** The version whose rates priced it; placing it needs that version still in force. */
    agreementVersion: integer('agreement_version').notNull(),
    buyerOrgId: text('buyer_org_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The business's site it is delivered to (purchasing.md P6). */
    procurementContextId: text('procurement_context_id').notNull(),
    status: text('status').$type<CallOffStatus>().notNull(),
    lines: jsonb('lines').$type<CallOffLine[]>().notNull(),
    /** Its goods at the agreed rates, before GST. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    wantedBy: date('wanted_by'),
    note: text('note'),
    /** The checkout placing it, open or paid; null while a draft. */
    checkoutId: text('checkout_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    placedBy: text('placed_by'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_call_offs_agreement_idx').on(t.agreementId, t.status),
    index('commerce_call_offs_buyer_idx').on(t.buyerOrgId, t.createdAt),
    uniqueIndex('commerce_call_offs_checkout_uq')
      .on(t.checkoutId)
      .where(sql`${t.checkoutId} is not null`),
    foreignKey({
      name: 'commerce_call_offs_context_fk',
      columns: [t.procurementContextId],
      foreignColumns: [commerceProcurementContexts.id],
    }),
    check(
      'commerce_call_offs_ck',
      sql`${t.status} in ('draft', 'placing', 'placed', 'cancelled') and (${t.status} in ('placing', 'placed')) = (${t.checkoutId} is not null) and jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 200 and ${t.amountPaise} > 0 and ${t.agreementVersion} >= 1 and (${t.note} is null or char_length(${t.note}) between 1 and 500) and ${t.version} >= 1`,
    ),
  ],
);

export type SupplierLink = typeof commerceSupplierLinks.$inferSelect;
export type RateAgreement = typeof commerceRateAgreements.$inferSelect;
export type RateAgreementVersion = typeof commerceRateAgreementVersions.$inferSelect;
export type CallOff = typeof commerceCallOffs.$inferSelect;
