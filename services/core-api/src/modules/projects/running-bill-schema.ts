// The measurement book and running-account bills (docs/design/running-bills.md §3, FG-20): a
// project's item-rate contract (its schedule of items and terms), the measurements of the work,
// variations to the schedule, RA bills with their lines, and payments recorded without escrow.
// With escrow, an approved bill's money is a milestone (`project_milestones.ra_part`).
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type {
  BillStatus,
  ItemContractStatus,
  ItemSource,
  ItemUnit,
  MeasurementKind,
  MeasurementStatus,
  PaymentKind,
  PaymentMethod,
  TdsSection,
  VariationStatus,
} from './running-bill-rules';
import { projectContracts, projectMilestones, projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** R1: a project's item-rate basis, proposed by its vendor and accepted by its customer. */
export const projectItemContracts = pgTable(
  'project_item_contracts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    /** The signed contract version the basis was proposed on. */
    contractId: text('contract_id')
      .notNull()
      .references(() => projectContracts.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    status: text('status').$type<ItemContractStatus>().notNull(),
    source: text('source').$type<ItemSource>().notNull(),
    /** The project's escrow when proposed: with it, bills are milestones (R10). */
    escrow: boolean('escrow').notNull(),
    retentionBps: integer('retention_bps').notNull(),
    advancePaise: paise('advance_paise').notNull(),
    advanceRecoveryBps: integer('advance_recovery_bps').notNull(),
    /** §4.5: the labour cess on bills without escrow; 0 when off. */
    cessBps: integer('cess_bps').notNull(),
    /** R10: with escrow, the advance's and the retention release's milestones. */
    advanceMilestoneId: text('advance_milestone_id').references(() => projectMilestones.id),
    retentionMilestoneId: text('retention_milestone_id').references(() => projectMilestones.id),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    closedAt: ts('closed_at'),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_item_contracts_live_uq')
      .on(t.projectId)
      .where(sql`${t.status} in ('proposed', 'active', 'closed')`),
    index('project_item_contracts_vendor_idx').on(t.vendorOrgId, t.status),
    check(
      'project_item_contracts_ck',
      sql`${t.status} in ('proposed', 'active', 'closed', 'declined', 'withdrawn') and ${t.source} in ('quote', 'boq', 'manual') and ${t.retentionBps} between 0 and 1000 and ${t.advancePaise} >= 0 and ${t.advanceRecoveryBps} between 0 and 10000 and ${t.cessBps} between 0 and 200 and (${t.escrow} = false or ${t.cessBps} = 0)`,
    ),
    check(
      'project_item_contracts_closed_ck',
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`,
    ),
  ],
);

/** An item of the schedule: never changed (a trigger); a variation adds quantity or an item. */
export const projectContractItems = pgTable(
  'project_contract_items',
  {
    id: text('id').primaryKey(),
    itemContractId: text('item_contract_id')
      .notNull()
      .references(() => projectItemContracts.id),
    position: integer('position').notNull(),
    code: text('code').notNull(),
    description: text('description').notNull(),
    unit: text('unit').$type<ItemUnit>().notNull(),
    contractQtyMilli: bigint('contract_qty_milli', { mode: 'bigint' }).notNull(),
    ratePaise: paise('rate_paise').notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    sacCode: text('sac_code').notNull(),
    /** The accepted variation that added this item; null for the schedule's own. */
    variationId: text('variation_id').references((): AnyPgColumn => projectVariations.id),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_contract_items_position_uq').on(t.itemContractId, t.position),
    check(
      'project_contract_items_ck',
      sql`${t.contractQtyMilli} > 0 and ${t.ratePaise} >= 0 and ${t.gstRateBps} in (0, 500, 1200, 1800, 2800) and char_length(${t.code}) <= 20 and char_length(${t.description}) between 1 and 500`,
    ),
  ],
);

/**
 * R2, R3: a measurement (or a correction of an approved one) of an item, entered by the vendor and
 * approved or disputed by the customer. The dispute's reason is the customer's words: never
 * audited, logged or published.
 */
export const projectMeasurements = pgTable(
  'project_measurements',
  {
    id: text('id').primaryKey(),
    itemContractId: text('item_contract_id')
      .notNull()
      .references(() => projectItemContracts.id),
    itemId: text('item_id')
      .notNull()
      .references(() => projectContractItems.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    kind: text('kind').$type<MeasurementKind>().notNull(),
    correctsId: text('corrects_id').references((): AnyPgColumn => projectMeasurements.id),
    measuredOn: date('measured_on').notNull(),
    location: text('location').notNull(),
    nosMilli: bigint('nos_milli', { mode: 'bigint' }),
    lengthMilli: bigint('length_milli', { mode: 'bigint' }),
    breadthMilli: bigint('breadth_milli', { mode: 'bigint' }),
    depthMilli: bigint('depth_milli', { mode: 'bigint' }),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    note: text('note'),
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    measuredBy: text('measured_by').notNull(),
    status: text('status').$type<MeasurementStatus>().notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    disputeReason: text('dispute_reason'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('project_measurements_item_idx').on(t.itemId, t.createdAt),
    index('project_measurements_contract_idx').on(t.itemContractId, t.status),
    uniqueIndex('project_measurements_key_uq').on(t.itemContractId, t.requestKey),
    check(
      'project_measurements_ck',
      sql`${t.kind} in ('measure', 'correction') and ${t.status} in ('submitted', 'approved', 'disputed', 'withdrawn') and ((${t.kind} = 'measure' and ${t.quantityMilli} > 0 and ${t.correctsId} is null) or (${t.kind} = 'correction' and ${t.quantityMilli} <> 0 and ${t.correctsId} is not null)) and char_length(${t.location}) between 1 and 200 and cardinality(${t.photoIds}) <= 10 and (${t.status} <> 'disputed' or ${t.disputeReason} is not null)`,
    ),
  ],
);

/** §4.3: the item-rate change order: extra quantity of an item, or a new item at its rate. */
export const projectVariations = pgTable(
  'project_variations',
  {
    id: text('id').primaryKey(),
    itemContractId: text('item_contract_id')
      .notNull()
      .references((): AnyPgColumn => projectItemContracts.id),
    itemId: text('item_id').references((): AnyPgColumn => projectContractItems.id),
    /** A new item's terms (all set when `item_id` is null). */
    code: text('code'),
    description: text('description'),
    unit: text('unit').$type<ItemUnit>(),
    ratePaise: paise('rate_paise'),
    gstRateBps: integer('gst_rate_bps'),
    sacCode: text('sac_code'),
    extraQtyMilli: bigint('extra_qty_milli', { mode: 'bigint' }).notNull(),
    reason: text('reason').notNull(),
    status: text('status').$type<VariationStatus>().notNull(),
    proposedBy: text('proposed_by').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_variations_open_uq')
      .on(t.itemContractId)
      .where(sql`${t.status} = 'proposed'`),
    check(
      'project_variations_ck',
      sql`${t.status} in ('proposed', 'accepted', 'rejected', 'withdrawn') and ${t.extraQtyMilli} > 0 and char_length(${t.reason}) between 10 and 1000 and (${t.itemId} is not null or (${t.description} is not null and ${t.unit} is not null and ${t.ratePaise} is not null and ${t.ratePaise} >= 0 and ${t.gstRateBps} is not null and ${t.sacCode} is not null))`,
    ),
  ],
);

/** R6–R9: a running-account bill; its money adds up (a CHECK), its lines are kept with it. */
export const projectRaBills = pgTable(
  'project_ra_bills',
  {
    id: text('id').primaryKey(),
    itemContractId: text('item_contract_id')
      .notNull()
      .references(() => projectItemContracts.id),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    number: integer('number').notNull(),
    final: boolean('final').notNull(),
    status: text('status').$type<BillStatus>().notNull(),
    grossPaise: paise('gross_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    retentionPaise: paise('retention_paise').notNull(),
    advanceRecoveryPaise: paise('advance_recovery_paise').notNull(),
    tdsPaise: paise('tds_paise').notNull(),
    tdsSection: text('tds_section').$type<TdsSection>(),
    cessPaise: paise('cess_paise').notNull(),
    netPaise: paise('net_paise').notNull(),
    /** R10: with escrow, the milestone the approved bill became. */
    milestoneId: text('milestone_id').references(() => projectMilestones.id),
    /** §4.7: the vendor's toolkit tax invoice for it. */
    invoiceId: text('invoice_id'),
    invoiceNumber: text('invoice_number'),
    preparedBy: text('prepared_by').notNull(),
    preparedAt: ts('prepared_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** The customer's words: never audited, logged or published. */
    returnReason: text('return_reason'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_ra_bills_open_uq')
      .on(t.itemContractId)
      .where(sql`${t.status} = 'submitted'`),
    uniqueIndex('project_ra_bills_number_uq')
      .on(t.itemContractId, t.number)
      .where(sql`${t.status} <> 'returned'`),
    uniqueIndex('project_ra_bills_key_uq').on(t.itemContractId, t.requestKey),
    index('project_ra_bills_project_idx').on(t.projectId, t.number),
    check(
      'project_ra_bills_money_ck',
      sql`${t.grossPaise} > 0 and ${t.gstPaise} >= 0 and ${t.retentionPaise} >= 0 and ${t.advanceRecoveryPaise} >= 0 and ${t.tdsPaise} >= 0 and ${t.cessPaise} >= 0 and ${t.grossPaise} - ${t.retentionPaise} - ${t.advanceRecoveryPaise} - ${t.tdsPaise} - ${t.cessPaise} >= 0 and ${t.netPaise} = ${t.grossPaise} + ${t.gstPaise} - ${t.retentionPaise} - ${t.advanceRecoveryPaise} - ${t.tdsPaise} - ${t.cessPaise}`,
    ),
    check(
      'project_ra_bills_ck',
      sql`${t.status} in ('submitted', 'approved', 'returned') and ${t.number} > 0 and (${t.tdsSection} is null or ${t.tdsSection} in ('194C', '393')) and (${t.tdsPaise} = 0 or ${t.tdsSection} is not null) and (${t.status} <> 'returned' or ${t.returnReason} is not null)`,
    ),
  ],
);

/** A bill's line per item: cumulative, previous and this bill (R4); kept with the bill. */
export const projectRaBillLines = pgTable(
  'project_ra_bill_lines',
  {
    billId: text('bill_id')
      .notNull()
      .references(() => projectRaBills.id),
    itemId: text('item_id')
      .notNull()
      .references(() => projectContractItems.id),
    cumulativeQtyMilli: bigint('cumulative_qty_milli', { mode: 'bigint' }).notNull(),
    previousQtyMilli: bigint('previous_qty_milli', { mode: 'bigint' }).notNull(),
    thisQtyMilli: bigint('this_qty_milli', { mode: 'bigint' }).notNull(),
    ratePaise: paise('rate_paise').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.billId, t.itemId] }),
    check(
      'project_ra_bill_lines_ck',
      sql`${t.thisQtyMilli} = ${t.cumulativeQtyMilli} - ${t.previousQtyMilli} and ${t.cumulativeQtyMilli} >= 0 and ${t.previousQtyMilli} >= 0`,
    ),
  ],
);

/** §4.6: what the client paid the vendor directly (without escrow), as the vendor records it. */
export const projectRaPayments = pgTable(
  'project_ra_payments',
  {
    id: text('id').primaryKey(),
    itemContractId: text('item_contract_id')
      .notNull()
      .references(() => projectItemContracts.id),
    kind: text('kind').$type<PaymentKind>().notNull(),
    billId: text('bill_id').references(() => projectRaBills.id),
    amountPaise: paise('amount_paise').notNull(),
    method: text('method').$type<PaymentMethod>().notNull(),
    reference: text('reference'),
    receivedOn: date('received_on').notNull(),
    recordedBy: text('recorded_by').notNull(),
    requestKey: text('request_key').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_ra_payments_key_uq').on(t.itemContractId, t.requestKey),
    index('project_ra_payments_contract_idx').on(t.itemContractId, t.createdAt),
    check(
      'project_ra_payments_ck',
      sql`${t.amountPaise} > 0 and ${t.kind} in ('advance', 'bill', 'retention') and ${t.method} in ('bank', 'upi', 'cheque', 'cash', 'other') and ((${t.kind} = 'bill') = (${t.billId} is not null)) and (${t.reference} is null or char_length(${t.reference}) <= 100)`,
    ),
  ],
);

export type ItemContract = typeof projectItemContracts.$inferSelect;
export type ContractItem = typeof projectContractItems.$inferSelect;
export type Measurement = typeof projectMeasurements.$inferSelect;
export type Variation = typeof projectVariations.$inferSelect;
export type RaBill = typeof projectRaBills.$inferSelect;
export type RaBillLine = typeof projectRaBillLines.$inferSelect;
export type RaPayment = typeof projectRaPayments.$inferSelect;
