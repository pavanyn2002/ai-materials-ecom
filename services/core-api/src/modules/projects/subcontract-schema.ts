// Subcontract work orders (docs/design/subcontracts.md §3, FG-22): a contractor's work order to a
// business on the platform or an outside party, its items, the measurements of the work (with
// man-days claimed from attendance), subcontract RA bills with their lines, back-charges and the
// payments the contractor records. No platform money: nothing here is a milestone or a hold.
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
  ItemUnit,
  MeasurementKind,
  MeasurementStatus,
  PaymentKind,
  PaymentMethod,
} from './running-bill-rules';
import { projectContractItems, projectRaBills } from './running-bill-schema';
import { projectMilestones, projects } from './schema';
import type {
  BackchargeKind,
  BackchargeStatus,
  Basis,
  MeasurementSource,
  PartyKind,
  Payee,
  SubTdsSection,
  WorkOrderStatus,
} from './subcontract-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });
const milli = (name: string) => bigint(name, { mode: 'bigint' });

/** S1: a work order from the project's vendor (the contractor) to its subcontractor. */
export const projectSubcontracts = pgTable(
  'project_subcontracts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    contractorOrgId: text('contractor_org_id').notNull(),
    party: text('party').$type<PartyKind>().notNull(),
    /** A platform party's organisation. */
    subOrgId: text('sub_org_id'),
    /** An outside party: the contractor's record of it (personal data of a third party). */
    outsideName: text('outside_name'),
    outsidePhone: text('outside_phone'),
    outsideGstin: text('outside_gstin'),
    /** D5: the PAN's fourth letter and last four characters only. */
    panKind: text('pan_kind'),
    panLast4: text('pan_last4'),
    /** A gang: the contractor's own crew members (Network's `ncr_…`). */
    gangCrewIds: text('gang_crew_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    title: text('title').notNull(),
    scope: text('scope').notNull(),
    basis: text('basis').$type<Basis>().notNull(),
    status: text('status').$type<WorkOrderStatus>().notNull(),
    /** Fixed at issue: whether the subcontractor charges GST, and its TDS payee type. */
    gstRegistered: boolean('gst_registered').notNull(),
    payee: text('payee').$type<Payee>().notNull(),
    retentionBps: integer('retention_bps').notNull(),
    advancePaise: paise('advance_paise').notNull(),
    advanceRecoveryBps: integer('advance_recovery_bps').notNull(),
    payDays: integer('pay_days').notNull(),
    issuedBy: text('issued_by').notNull(),
    issuedAt: ts('issued_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** The subcontractor's words: never audited or logged. */
    declineReason: text('decline_reason'),
    closedAt: ts('closed_at'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('project_subcontracts_project_idx').on(t.projectId, t.issuedAt),
    index('project_subcontracts_sub_idx').on(t.subOrgId, t.status),
    uniqueIndex('project_subcontracts_key_uq').on(t.contractorOrgId, t.requestKey),
    check(
      'project_subcontracts_ck',
      sql`${t.status} in ('issued', 'active', 'closed', 'declined', 'withdrawn') and ${t.basis} in ('item_rate', 'piece_rate', 'lump_sum', 'gang') and ${t.payee} in ('individual_huf', 'other', 'no_pan') and ${t.retentionBps} between 0 and 1000 and ${t.advancePaise} >= 0 and ${t.advanceRecoveryBps} between 100 and 10000 and ${t.payDays} between 0 and 90 and char_length(${t.title}) between 3 and 120 and char_length(${t.scope}) between 10 and 4000 and cardinality(${t.gangCrewIds}) <= 50`,
    ),
    check(
      'project_subcontracts_party_ck',
      sql`(${t.party} = 'platform' and ${t.subOrgId} is not null and ${t.subOrgId} <> ${t.contractorOrgId} and ${t.outsideName} is null and ${t.outsidePhone} is null and ${t.outsideGstin} is null and cardinality(${t.gangCrewIds}) = 0) or (${t.party} = 'outside' and ${t.subOrgId} is null and char_length(${t.outsideName}) between 2 and 120 and ${t.outsidePhone} ~ '^[6-9][0-9]{9}$' and (${t.panLast4} is null or char_length(${t.panLast4}) = 4))`,
    ),
    check(
      'project_subcontracts_closed_ck',
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null) and (${t.status} <> 'declined' or ${t.declineReason} is not null)`,
    ),
  ],
);

/** A work order's item; never changed. A piece rate has no quantity (no cap, S4). */
export const projectSubcontractItems = pgTable(
  'project_subcontract_items',
  {
    id: text('id').primaryKey(),
    subcontractId: text('subcontract_id')
      .notNull()
      .references(() => projectSubcontracts.id),
    position: integer('position').notNull(),
    code: text('code').notNull(),
    description: text('description').notNull(),
    unit: text('unit').$type<ItemUnit>().notNull(),
    qtyMilli: milli('qty_milli'),
    ratePaise: paise('rate_paise').notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    sacCode: text('sac_code').notNull(),
    /** §4.1: the main contract's item (FG-20) this work is part of; a link only. */
    mainItemId: text('main_item_id').references(() => projectContractItems.id),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_subcontract_items_position_uq').on(t.subcontractId, t.position),
    check(
      'project_subcontract_items_ck',
      sql`(${t.qtyMilli} is null or ${t.qtyMilli} > 0) and ${t.ratePaise} >= 0 and ${t.gstRateBps} in (0, 500, 1200, 1800, 2800) and char_length(${t.code}) <= 20 and char_length(${t.description}) between 1 and 500`,
    ),
  ],
);

/** S3: a measurement (or a correction) of an item; decided once by the contractor. */
export const projectSubcontractMeasurements = pgTable(
  'project_subcontract_measurements',
  {
    id: text('id').primaryKey(),
    subcontractId: text('subcontract_id')
      .notNull()
      .references(() => projectSubcontracts.id),
    itemId: text('item_id')
      .notNull()
      .references(() => projectSubcontractItems.id),
    kind: text('kind').$type<MeasurementKind>().notNull(),
    source: text('source').$type<MeasurementSource>().notNull(),
    correctsId: text('corrects_id').references(
      (): AnyPgColumn => projectSubcontractMeasurements.id,
    ),
    measuredOn: date('measured_on').notNull(),
    location: text('location').notNull(),
    nosMilli: milli('nos_milli'),
    lengthMilli: milli('length_milli'),
    breadthMilli: milli('breadth_milli'),
    depthMilli: milli('depth_milli'),
    quantityMilli: milli('quantity_milli').notNull(),
    /** An attendance measurement's period and the gang members it counted. */
    fromDate: date('from_date'),
    toDate: date('to_date'),
    crewIds: text('crew_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    note: text('note'),
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    measuredBy: text('measured_by').notNull(),
    measuredByOrg: text('measured_by_org').notNull(),
    status: text('status').$type<MeasurementStatus>().notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    /** The contractor's words: never audited or logged. */
    disputeReason: text('dispute_reason'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('project_subcontract_measurements_idx').on(t.subcontractId, t.status),
    uniqueIndex('project_subcontract_measurements_key_uq').on(t.subcontractId, t.requestKey),
    check(
      'project_subcontract_measurements_ck',
      sql`${t.kind} in ('measure', 'correction') and ${t.source} in ('site', 'attendance') and ${t.status} in ('submitted', 'approved', 'disputed', 'withdrawn') and ((${t.kind} = 'measure' and ${t.quantityMilli} > 0 and ${t.correctsId} is null) or (${t.kind} = 'correction' and ${t.quantityMilli} <> 0 and ${t.correctsId} is not null and ${t.source} = 'site')) and ((${t.source} = 'attendance') = (${t.fromDate} is not null and ${t.toDate} is not null and cardinality(${t.crewIds}) > 0)) and char_length(${t.location}) between 1 and 200 and cardinality(${t.photoIds}) <= 10 and (${t.status} <> 'disputed' or ${t.disputeReason} is not null)`,
    ),
  ],
);

/** S10: a crew member's day on the project, billed to one gang measurement only. */
export const projectSubcontractDays = pgTable(
  'project_subcontract_days',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    crewId: text('crew_id').notNull(),
    workDate: text('work_date').notNull(),
    measurementId: text('measurement_id')
      .notNull()
      .references(() => projectSubcontractMeasurements.id),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.crewId, t.workDate] }),
    index('project_subcontract_days_measurement_idx').on(t.measurementId),
  ],
);

/** S5–S9: a subcontract RA bill; its money adds up (a CHECK). */
export const projectSubcontractBills = pgTable(
  'project_subcontract_bills',
  {
    id: text('id').primaryKey(),
    subcontractId: text('subcontract_id')
      .notNull()
      .references(() => projectSubcontracts.id),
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
    backchargePaise: paise('backcharge_paise').notNull(),
    tdsPaise: paise('tds_paise').notNull(),
    tdsSection: text('tds_section').$type<SubTdsSection>(),
    netPaise: paise('net_paise').notNull(),
    /** §4.8: paid when the client pays the main RA bill or milestone named. */
    payWhenPaid: boolean('pay_when_paid').notNull().default(false),
    mainBillId: text('main_bill_id').references(() => projectRaBills.id),
    mainMilestoneId: text('main_milestone_id').references(() => projectMilestones.id),
    preparedBy: text('prepared_by').notNull(),
    preparedByOrg: text('prepared_by_org').notNull(),
    preparedAt: ts('prepared_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    /** The contractor's words: never audited or logged. */
    returnReason: text('return_reason'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_subcontract_bills_open_uq')
      .on(t.subcontractId)
      .where(sql`${t.status} = 'submitted'`),
    uniqueIndex('project_subcontract_bills_number_uq')
      .on(t.subcontractId, t.number)
      .where(sql`${t.status} <> 'returned'`),
    uniqueIndex('project_subcontract_bills_key_uq').on(t.subcontractId, t.requestKey),
    index('project_subcontract_bills_project_idx').on(t.projectId),
    check(
      'project_subcontract_bills_money_ck',
      sql`${t.grossPaise} > 0 and ${t.gstPaise} >= 0 and ${t.retentionPaise} >= 0 and ${t.advanceRecoveryPaise} >= 0 and ${t.backchargePaise} >= 0 and ${t.tdsPaise} >= 0 and ${t.grossPaise} - ${t.retentionPaise} - ${t.advanceRecoveryPaise} - ${t.backchargePaise} - ${t.tdsPaise} >= 0 and ${t.netPaise} = ${t.grossPaise} + ${t.gstPaise} - ${t.retentionPaise} - ${t.advanceRecoveryPaise} - ${t.backchargePaise} - ${t.tdsPaise}`,
    ),
    check(
      'project_subcontract_bills_ck',
      sql`${t.status} in ('submitted', 'approved', 'returned') and ${t.number} > 0 and (${t.tdsSection} is null or ${t.tdsSection} in ('194C', '393')) and (${t.tdsPaise} = 0 or ${t.tdsSection} is not null) and (${t.status} <> 'returned' or ${t.returnReason} is not null) and (${t.payWhenPaid} = ((${t.mainBillId} is not null) or (${t.mainMilestoneId} is not null))) and (${t.mainBillId} is null or ${t.mainMilestoneId} is null)`,
    ),
  ],
);

/** A bill's line per item: cumulative, previous and this bill (S4); kept with the bill. */
export const projectSubcontractBillLines = pgTable(
  'project_subcontract_bill_lines',
  {
    billId: text('bill_id')
      .notNull()
      .references(() => projectSubcontractBills.id),
    itemId: text('item_id')
      .notNull()
      .references(() => projectSubcontractItems.id),
    cumulativeQtyMilli: milli('cumulative_qty_milli').notNull(),
    previousQtyMilli: milli('previous_qty_milli').notNull(),
    thisQtyMilli: milli('this_qty_milli').notNull(),
    ratePaise: paise('rate_paise').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.billId, t.itemId] }),
    check(
      'project_subcontract_bill_lines_ck',
      sql`${t.thisQtyMilli} = ${t.cumulativeQtyMilli} - ${t.previousQtyMilli} and ${t.cumulativeQtyMilli} >= 0 and ${t.previousQtyMilli} >= 0`,
    ),
  ],
);

/** §4.3, S8: a back-charge, deducted whole by one bill. */
export const projectSubcontractBackcharges = pgTable(
  'project_subcontract_backcharges',
  {
    id: text('id').primaryKey(),
    subcontractId: text('subcontract_id')
      .notNull()
      .references(() => projectSubcontracts.id),
    kind: text('kind').$type<BackchargeKind>().notNull(),
    amountPaise: paise('amount_paise').notNull(),
    reason: text('reason').notNull(),
    photoIds: text('photo_ids')
      .array()
      .notNull()
      .default(sql`'{}'`),
    status: text('status').$type<BackchargeStatus>().notNull(),
    /** The bill it sits on: set while that bill is submitted, kept once it is approved. */
    billId: text('bill_id').references(() => projectSubcontractBills.id),
    raisedBy: text('raised_by').notNull(),
    raisedAt: ts('raised_at').notNull(),
    withdrawnAt: ts('withdrawn_at'),
    requestKey: text('request_key').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('project_subcontract_backcharges_key_uq').on(t.subcontractId, t.requestKey),
    index('project_subcontract_backcharges_idx').on(t.subcontractId, t.status),
    check(
      'project_subcontract_backcharges_ck',
      sql`${t.amountPaise} > 0 and ${t.kind} in ('material', 'damage', 'rework', 'other') and ${t.status} in ('open', 'deducted', 'withdrawn') and char_length(${t.reason}) between 10 and 1000 and cardinality(${t.photoIds}) <= 10 and (${t.status} <> 'deducted' or ${t.billId} is not null) and (${t.status} <> 'withdrawn' or ${t.billId} is null)`,
    ),
  ],
);

/** §4.7: what the contractor paid its subcontractor, as it records it. */
export const projectSubcontractPayments = pgTable(
  'project_subcontract_payments',
  {
    id: text('id').primaryKey(),
    subcontractId: text('subcontract_id')
      .notNull()
      .references(() => projectSubcontracts.id),
    kind: text('kind').$type<PaymentKind>().notNull(),
    billId: text('bill_id').references(() => projectSubcontractBills.id),
    amountPaise: paise('amount_paise').notNull(),
    method: text('method').$type<PaymentMethod>().notNull(),
    reference: text('reference'),
    paidOn: date('paid_on').notNull(),
    recordedBy: text('recorded_by').notNull(),
    requestKey: text('request_key').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('project_subcontract_payments_key_uq').on(t.subcontractId, t.requestKey),
    index('project_subcontract_payments_idx').on(t.subcontractId, t.createdAt),
    check(
      'project_subcontract_payments_ck',
      sql`${t.amountPaise} > 0 and ${t.kind} in ('advance', 'bill', 'retention') and ${t.method} in ('bank', 'upi', 'cheque', 'cash', 'other') and ((${t.kind} = 'bill') = (${t.billId} is not null)) and (${t.reference} is null or char_length(${t.reference}) <= 100)`,
    ),
  ],
);

export type WorkOrder = typeof projectSubcontracts.$inferSelect;
export type WorkOrderItem = typeof projectSubcontractItems.$inferSelect;
export type SubMeasurement = typeof projectSubcontractMeasurements.$inferSelect;
export type SubBill = typeof projectSubcontractBills.$inferSelect;
export type SubBillLine = typeof projectSubcontractBillLines.$inferSelect;
export type Backcharge = typeof projectSubcontractBackcharges.$inferSelect;
export type SubPayment = typeof projectSubcontractPayments.$inferSelect;
