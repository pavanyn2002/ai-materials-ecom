// Permits' tables (docs/design/permits.md §2; TX-02). Migration 0206. Money is bigint paise; dates
// are India's calendar dates. Personal data: an outside filer's name and registration number,
// notes, and the customer's files. The project is Projects': only its id is kept here.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { ItemRef } from '../customise';
import type { FilerKind, PermitStage, PermitStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });
const inDates = (column: unknown) => sql`${column} between '2000-01-01' and '2100-12-31'`;

/** PM3: one per project, made once from its city's template and kept as made. */
export const permitChecklists = pgTable(
  'permit_checklists',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    /** The project's vendor business (PM2). */
    orgId: text('org_id').notNull(),
    customerId: text('customer_id').notNull(),
    citySlug: text('city_slug').notNull(),
    projectType: text('project_type').notNull(),
    /** The template revision it was made from (adaptability.md A3). */
    templateRef: jsonb('template_ref').$type<ItemRef>().notNull(),
    source: text('source').notNull(),
    checkedOn: date('checked_on').notNull(),
    /** The planned start of work the due dates count from. */
    referenceDate: date('reference_date').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('permit_checklists_project_uq').on(t.projectId),
    index('permit_checklists_customer_idx').on(t.customerId),
    check(
      'permit_checklists_ck',
      sql`${t.version} >= 1 and ${inDates(t.referenceDate)} and char_length(${t.source}) between 3 and 500`,
    ),
  ],
);
export type PermitChecklist = typeof permitChecklists.$inferSelect;

/** One permit (§3). */
export const permitItems = pgTable(
  'permit_items',
  {
    id: text('id').primaryKey(),
    checklistId: text('checklist_id')
      .notNull()
      .references(() => permitChecklists.id),
    projectId: text('project_id').notNull(),
    orgId: text('org_id').notNull(),
    code: text('code').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    stage: text('stage').$type<PermitStage>().notNull(),
    authority: text('authority').notNull(),
    /** Who may file it (the template's; every kind for the business's own). */
    filerKinds: text('filer_kinds').array().$type<FilerKind[]>().notNull(),
    /** The codes of the permits it follows (PM4). */
    after: text('after').array().notNull(),
    guidance: text('guidance'),
    feeEstimatePaise: paise('fee_estimate_paise'),
    validityDays: integer('validity_days'),
    status: text('status').$type<PermitStatus>().notNull(),
    dueOn: date('due_on'),
    filerKind: text('filer_kind').$type<FilerKind>(),
    filerOrgId: text('filer_org_id'),
    filerName: text('filer_name'),
    filerRegistration: text('filer_registration'),
    filedOn: date('filed_on'),
    applicationRef: text('application_ref'),
    approvedOn: date('approved_on'),
    permitNo: text('permit_no'),
    validUntil: date('valid_until'),
    statusNote: text('status_note'),
    /** PM6: the last lead reminded of for the current due date; null: none yet. */
    remindedDays: integer('reminded_days'),
    expiryRemindedAt: ts('expiry_reminded_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('permit_items_code_uq').on(t.checklistId, t.code),
    index('permit_items_project_idx').on(t.projectId),
    // The reminder sweep: permits still owed, by their date.
    index('permit_items_due_idx')
      .on(t.dueOn)
      .where(sql`${t.status} not in ('approved', 'not_needed') and ${t.dueOn} is not null`),
    index('permit_items_expiry_idx')
      .on(t.validUntil)
      .where(sql`${t.status} = 'approved' and ${t.expiryRemindedAt} is null`),
    check(
      'permit_items_ck',
      sql`${t.status} in ('not_started', 'preparing', 'filed', 'query_raised', 'approved', 'rejected', 'not_needed')
        and ${t.stage} in ('sanction', 'commencement', 'construction', 'occupancy', 'utilities', 'other')
        and char_length(${t.code}) between 2 and 40 and char_length(${t.name}) between 3 and 120
        and char_length(${t.authority}) between 2 and 120 and cardinality(${t.filerKinds}) between 1 and 3
        and cardinality(${t.after}) <= 10 and ${t.position} >= 1 and ${t.version} >= 1
        and (${t.guidance} is null or char_length(${t.guidance}) <= 500)
        and (${t.feeEstimatePaise} is null or ${t.feeEstimatePaise} >= 0)
        and (${t.validityDays} is null or ${t.validityDays} between 1 and 3650)
        and (${t.filerKind} is null or ${t.filerKind} in ('owner', 'architect', 'liaison'))
        and (coalesce(${t.filerKind}, '') in ('architect', 'liaison') or (${t.filerOrgId} is null and ${t.filerName} is null and ${t.filerRegistration} is null))
        and (${t.filerOrgId} is null or ${t.filerName} is null)
        and (${t.filerOrgId} is null or ${t.filerRegistration} is null)
        and (${t.filerName} is null or char_length(${t.filerName}) between 1 and 80)
        and (${t.filerRegistration} is null or char_length(${t.filerRegistration}) <= 60)
        and (${t.dueOn} is null or ${inDates(t.dueOn)})
        and (${t.filedOn} is null or ${inDates(t.filedOn)})
        and (${t.approvedOn} is null or ${t.filedOn} is not null and ${t.approvedOn} >= ${t.filedOn})
        and (${t.validUntil} is null or ${t.approvedOn} is not null and ${t.validUntil} > ${t.approvedOn})
        and (${t.status} not in ('filed', 'query_raised', 'approved') or ${t.filedOn} is not null and ${t.filerKind} is not null)
        and (${t.status} <> 'approved' or ${t.approvedOn} is not null)
        and (${t.applicationRef} is null or char_length(${t.applicationRef}) <= 80)
        and (${t.permitNo} is null or char_length(${t.permitNo}) <= 80)
        and (${t.statusNote} is null or char_length(${t.statusNote}) <= 500)
        and (${t.remindedDays} is null or ${t.remindedDays} between 0 and 90)`,
    ),
  ],
);
export type PermitItem = typeof permitItems.$inferSelect;

/** The documents a permit needs. */
export const permitItemDocuments = pgTable(
  'permit_item_documents',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => permitItems.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    required: boolean('required').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [
    uniqueIndex('permit_item_documents_code_uq').on(t.itemId, t.code),
    check(
      'permit_item_documents_ck',
      sql`char_length(${t.name}) between 2 and 120 and ${t.position} >= 1`,
    ),
  ],
);
export type PermitItemDocument = typeof permitItemDocuments.$inferSelect;

/** PM5: a file proves one permit. */
export const permitFiles = pgTable(
  'permit_files',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => permitItems.id),
    documentId: text('document_id').references(() => permitItemDocuments.id),
    mediaId: text('media_id').notNull(),
    addedByKind: text('added_by_kind').$type<'business' | 'customer'>().notNull(),
    addedBy: text('added_by').notNull(),
    addedAt: ts('added_at').notNull(),
  },
  (t) => [
    uniqueIndex('permit_files_media_uq').on(t.mediaId),
    index('permit_files_item_idx').on(t.itemId),
    check('permit_files_ck', sql`${t.addedByKind} in ('business', 'customer')`),
  ],
);
export type PermitFile = typeof permitFiles.$inferSelect;

/** PM7: a fee recorded, voided with a reason, never edited. */
export const permitFees = pgTable(
  'permit_fees',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => permitItems.id),
    kind: text('kind').$type<'authority_fee' | 'professional_fee' | 'other'>().notNull(),
    amountPaise: paise('amount_paise').notNull(),
    paidOn: date('paid_on').notNull(),
    paidBy: text('paid_by').$type<'owner' | 'business' | 'professional'>().notNull(),
    receiptRef: text('receipt_ref'),
    receiptMediaId: text('receipt_media_id'),
    note: text('note'),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
  },
  (t) => [
    index('permit_fees_item_idx').on(t.itemId),
    uniqueIndex('permit_fees_receipt_uq').on(t.receiptMediaId),
    check(
      'permit_fees_ck',
      sql`${t.kind} in ('authority_fee', 'professional_fee', 'other')
        and ${t.paidBy} in ('owner', 'business', 'professional') and ${t.amountPaise} > 0
        and ${inDates(t.paidOn)}
        and (${t.receiptRef} is null or char_length(${t.receiptRef}) <= 80)
        and (${t.note} is null or char_length(${t.note}) <= 500)
        and ((${t.voidedAt} is null) = (${t.voidReason} is null) and (${t.voidedAt} is null) = (${t.voidedBy} is null))
        and (${t.voidReason} is null or char_length(${t.voidReason}) between 5 and 500)`,
    ),
  ],
);
export type PermitFee = typeof permitFees.$inferSelect;
