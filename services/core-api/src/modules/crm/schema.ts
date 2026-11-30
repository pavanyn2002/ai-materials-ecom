// CRM tables (docs/design/crm.md §2). Leads hold personal data: the phone is sealed with a keyed
// hash for lookups (L2), names, emails and messages are never logged.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BudgetBand,
  LeadSource,
  LeadStatus,
  PropertyType,
  Qualification,
  SnippetKind,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type ActivityKind =
  | 'form'
  | 'inbound_message'
  | 'reply'
  | 'call'
  | 'note'
  | 'status'
  | 'assignment'
  | 'follow_up'
  | 'qualification'
  | 'booking'
  | 'sla_breach'
  /** A project started from the lead, or requested by its customer (§12, TP-14). */
  | 'project';

export const crmLeads = pgTable(
  'crm_leads',
  {
    id: text('id').primaryKey(),
    status: text('status').$type<LeadStatus>().notNull(),
    phoneHash: text('phone_hash').notNull(),
    phoneEnc: text('phone_enc').notNull(),
    name: text('name'),
    emailEnc: text('email_enc'),
    source: text('source').$type<LeadSource>().notNull(),
    channels: text('channels').array().$type<LeadSource[]>().notNull(),
    serviceCode: text('service_code'),
    city: text('city'),
    pincode: text('pincode'),
    /** What a WhatsApp enquiry said (whatsapp-onboarding.md §2.3); qualification stays its own. */
    propertyType: text('property_type').$type<PropertyType>(),
    budgetBand: text('budget_band').$type<BudgetBand>(),
    /** @platform/attribution's first and last touch, as the form sent them. */
    attribution: jsonb('attribution').$type<Record<string, unknown>>(),
    /**
     * When the visitor first agreed on the web form to be called about this enquiry, and the
     * privacy notice they were shown (compliance.md K5); null for leads from calls, WhatsApp or
     * Meta forms. Every consent, the first and later ones, is also in the audit log.
     */
    contactConsentAt: ts('contact_consent_at'),
    contactNoticeVersion: text('contact_notice_version'),
    assignedTo: text('assigned_to'),
    firstResponseDueAt: ts('first_response_due_at').notNull(),
    firstRespondedAt: ts('first_responded_at'),
    slaBreachedAt: ts('sla_breached_at'),
    nextFollowUpAt: ts('next_follow_up_at'),
    lostReason: text('lost_reason'),
    qualification: jsonb('qualification').$type<Qualification>(),
    /** The customer's account, once an agent books for them (§11). */
    userId: text('user_id'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * Custom fields' values by field name (adaptability.md §6.1, D-ADAPT-9): read and written only
     * through the customise module, which strips what a caller may not read.
     */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    // §6.1: filters by containment; each filterable field also gets an expression index from
    // the activation job (`cfx_…`, not in this schema).
    index('crm_leads_custom_gin').using('gin', t.custom),
    check(
      'crm_leads_custom_ck',
      sql`jsonb_typeof(${t.custom}) = 'object' and octet_length(${t.custom}::text) <= 131072`,
    ),
    // L1: one open lead per number, whatever path creates it.
    uniqueIndex('crm_leads_open_phone_uq')
      .on(t.phoneHash)
      .where(
        sql`${t.status} in ('new', 'contacted', 'qualified', 'consult_booked', 'inspection_booked', 'quoted')`,
      ),
    index('crm_leads_inbox_idx').on(t.status, t.firstResponseDueAt),
    index('crm_leads_agent_idx').on(t.assignedTo, t.status),
    index('crm_leads_follow_up_idx').on(t.nextFollowUpAt),
  ],
);

export const crmActivities = pgTable(
  'crm_activities',
  {
    id: text('id').primaryKey(),
    leadId: text('lead_id')
      .notNull()
      .references(() => crmLeads.id),
    kind: text('kind').$type<ActivityKind>().notNull(),
    channel: text('channel').$type<LeadSource>(),
    /** May hold personal data (a customer's message); never logged. */
    summary: text('summary'),
    /** The Comms thread an inbound message or reply belongs to. */
    conversationId: text('conversation_id'),
    /** A provider or message id, unique: an event or webhook replayed adds nothing (§6). */
    ref: text('ref'),
    actor: text('actor').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [
    index('crm_activities_lead_idx').on(t.leadId, t.at),
    index('crm_activities_conversation_idx').on(t.conversationId),
    // A provider or message id names one contact, whichever lead it joined (§6, §11).
    uniqueIndex('crm_activities_ref_uq').on(t.ref),
  ],
);

export const crmAgents = pgTable('crm_agents', {
  userId: text('user_id').primaryKey(),
  name: text('name').notNull(),
  active: boolean('active').notNull(),
  /** Empty: every city. */
  cities: text('cities').array().notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** Scripts and quick replies for agents (§11). Free text; not provider templates. */
export const crmSnippets = pgTable('crm_snippets', {
  id: text('id').primaryKey(),
  kind: text('kind').$type<SnippetKind>().notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  serviceCode: text('service_code'),
  active: boolean('active').notNull(),
  updatedAt: ts('updated_at').notNull(),
});
