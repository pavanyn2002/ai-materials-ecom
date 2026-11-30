// Applications started on WhatsApp, kept as drafts until their person saves them on the web
// (docs/design/whatsapp-onboarding.md §2.2). The PAN is sealed with core-api's data key; the number
// is kept only as its keyed hash; the link's token only as its SHA-256.
import { sql } from 'drizzle-orm';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { BusinessType, GstClassification, PartyKind, Profession } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type DraftStatus = 'open' | 'claimed' | 'applied' | 'discarded' | 'expired';

/** A document photo or PDF sent on WhatsApp, as Media keeps it (W6). */
export interface DraftDocument {
  mediaId: string;
  /** The provider's media id: a retried upload lands once. */
  sourceRef: string;
  contentType: string;
  at: string;
}

export const networkOnboardingDrafts = pgTable(
  'network_onboarding_drafts',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<PartyKind>().notNull(),
    status: text('status').$type<DraftStatus>().notNull(),
    /** The WhatsApp number's keyed hash; the number is not kept. */
    phoneHash: text('phone_hash').notNull(),
    conversationRef: text('conversation_ref').notNull(),
    /** Comms' flow (`wfl_…`): the same flow saved again keeps its documents and link. */
    flowRef: text('flow_ref'),
    /** Null once the draft ends (applied, discarded, expired): it keeps no personal data (W4). */
    displayName: text('display_name'),
    legalName: text('legal_name'),
    businessType: text('business_type').$type<BusinessType>().notNull(),
    gstClassification: text('gst_classification').$type<GstClassification>().notNull(),
    /** PII, sealed (W4); null once the draft ends. */
    panEnc: text('pan_enc'),
    gstin: text('gstin'),
    trades: text('trades').array().notNull(),
    servicePincodes: text('service_pincodes').array().notNull(),
    profession: text('profession').$type<Profession>(),
    documents: jsonb('documents').$type<DraftDocument[]>().notNull(),
    /** W3: the one-time link's SHA-256 and its end. */
    tokenHash: text('token_hash'),
    tokenExpiresAt: ts('token_expires_at'),
    claimedBy: text('claimed_by'),
    claimedAt: ts('claimed_at'),
    appliedOrgId: text('applied_org_id'),
    appliedAt: ts('applied_at'),
    /** When its documents became the business's (W6); the job retries until then. */
    documentsAssignedAt: ts('documents_assigned_at'),
    expiresAt: ts('expires_at').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One open draft per number and kind: a new flow replaces it.
    uniqueIndex('network_onboarding_drafts_open_uq')
      .on(t.kind, t.phoneHash)
      .where(sql`${t.status} = 'open'`),
    uniqueIndex('network_onboarding_drafts_token_uq')
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} is not null`),
    index('network_onboarding_drafts_org_idx').on(t.appliedOrgId),
    index('network_onboarding_drafts_expiry_idx').on(t.status, t.expiresAt),
  ],
);
