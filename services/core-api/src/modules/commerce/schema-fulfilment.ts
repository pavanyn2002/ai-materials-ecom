// Supplier fulfilment (docs/design/supplier-fulfilment.md; plan TD-09): a site's own
// logistics facts, kept with its address; each seller order's freight as it was explained and
// frozen, its packing and any delay the supplier reported; extras asked for later, owed only once
// the buyer approves them; and the order exceptions Ops own, each with its history kept as
// written. Migration 0179.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { VehicleClass } from '../logistics';
import type {
  EscalationReason,
  ExceptionAction,
  ExceptionSource,
  ExtraKind,
  ExtraStatus,
  FrozenFreight,
  NextStep,
  OrderExceptionKind,
  Resolution,
  SiteFacts,
  SiteLift,
  UnloadingBy,
} from './fulfilment-rules';
import { materialsOrders } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** F1: a site's facts, by its address in Identity: a person's own or a business's. */
export const commerceSiteFacts = pgTable(
  'commerce_site_facts',
  {
    addressId: text('address_id').primaryKey(),
    ownerKind: text('owner_kind').$type<'user' | 'org'>().notNull(),
    ownerId: text('owner_id').notNull(),
    unloadingBy: text('unloading_by').$type<UnloadingBy>().notNull(),
    floor: integer('floor').notNull(),
    lift: text('lift').$type<SiteLift>().notNull(),
    largestVehicle: text('largest_vehicle').$type<VehicleClass>().notNull(),
    hoursFrom: text('hours_from'),
    hoursTo: text('hours_to'),
    instructions: text('instructions'),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_site_facts_owner_idx').on(t.ownerKind, t.ownerId),
    check(
      'commerce_site_facts_ck',
      sql`${t.ownerKind} in ('user', 'org') and ${t.unloadingBy} in ('buyer', 'supplier') and ${t.lift} in ('none', 'passenger', 'goods') and ${t.largestVehicle} in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck') and ${t.floor} between -5 and 100 and (${t.hoursFrom} is null) = (${t.hoursTo} is null) and (${t.hoursFrom} is null or (${t.hoursFrom} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.hoursTo} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.hoursFrom} < ${t.hoursTo})) and (${t.instructions} is null or char_length(${t.instructions}) between 1 and 500) and ${t.version} >= 1`,
    ),
  ],
);
export type SiteFactsRow = typeof commerceSiteFacts.$inferSelect;

/** F3, F5: one seller order's fulfilment: what was agreed at placement, and its progress. */
export const commerceOrderFulfilment = pgTable(
  'commerce_order_fulfilment',
  {
    orderId: text('order_id')
      .primaryKey()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The freight as explained to the buyer before paying: never changed afterwards. */
    freight: jsonb('freight').$type<FrozenFreight>().notNull(),
    /** The site's facts it was quoted for; null when the site had none. */
    site: jsonb('site').$type<SiteFacts>(),
    packedAt: ts('packed_at'),
    packedBy: text('packed_by'),
    /** The date the supplier now expects, after a delay; the promise itself is never moved. */
    expectedDate: date('expected_date'),
    delayReason: text('delay_reason'),
    delayedAt: ts('delayed_at'),
    delayedBy: text('delayed_by'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_order_fulfilment_seller_idx').on(t.sellerOrgId),
    check(
      'commerce_order_fulfilment_ck',
      sql`jsonb_typeof(${t.freight}) = 'object' and (${t.site} is null or jsonb_typeof(${t.site}) = 'object') and (${t.packedAt} is null) = (${t.packedBy} is null) and (${t.expectedDate} is null) = (${t.delayedAt} is null) and (${t.expectedDate} is null) = (${t.delayReason} is null) and (${t.delayReason} is null or char_length(${t.delayReason}) between 3 and 500)`,
    ),
  ],
);
export type OrderFulfilment = typeof commerceOrderFulfilment.$inferSelect;

/** F6: a charge asked for after placement; `approved` by the buyer, or never owed. */
export const commerceOrderExtras = pgTable(
  'commerce_order_extras',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    customerId: text('customer_id').notNull(),
    kind: text('kind').$type<ExtraKind>().notNull(),
    /** Before GST. */
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    reason: text('reason').notNull(),
    status: text('status').$type<ExtraStatus>().notNull(),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
    decisionNote: text('decision_note'),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('commerce_order_extras_order_idx').on(t.orderId, t.proposedAt),
    check(
      'commerce_order_extras_ck',
      sql`${t.kind} in ('unloading', 'waiting', 'redelivery', 'access', 'other') and ${t.status} in ('proposed', 'approved', 'declined', 'withdrawn') and ${t.amountPaise} between 1 and 100000000 and char_length(${t.reason}) between 3 and 500 and (${t.status} = 'proposed') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null) and (${t.decisionNote} is null or char_length(${t.decisionNote}) between 1 and 500)`,
    ),
  ],
);
export type OrderExtra = typeof commerceOrderExtras.$inferSelect;

/** F7 to F9: an order's trouble with its accountable owner, next step and deadlines. */
export const commerceOrderExceptions = pgTable(
  'commerce_order_exceptions',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => materialsOrders.id),
    sellerOrgId: text('seller_org_id').notNull(),
    kind: text('kind').$type<OrderExceptionKind>().notNull(),
    /** 1 for the first time the order had this kind, 2 the next, and so on. */
    occurrence: integer('occurrence').notNull(),
    source: text('source').$type<ExceptionSource>().notNull(),
    status: text('status').$type<'open' | 'resolved'>().notNull(),
    /** When the trouble began. */
    since: ts('since').notNull(),
    shipmentId: text('shipment_id'),
    /** The carrier's or the supplier's words about it; no person's name or number. */
    note: text('note'),
    /** The staff member accountable; null until someone takes or is given it. */
    ownerId: text('owner_id'),
    assignedAt: ts('assigned_at'),
    nextStep: text('next_step').$type<NextStep>().notNull(),
    nextStepNote: text('next_step_note'),
    nextStepDue: ts('next_step_due'),
    /** When its owner first answered. */
    respondedAt: ts('responded_at'),
    respondBy: ts('respond_by').notNull(),
    resolveBy: ts('resolve_by').notNull(),
    escalationLevel: integer('escalation_level').notNull(),
    escalatedAt: ts('escalated_at'),
    escalationReason: text('escalation_reason').$type<EscalationReason>(),
    /** The buyer's notice: its event, and when Communications reported it undelivered. */
    noticeEventId: text('notice_event_id'),
    noticeFailedAt: ts('notice_failed_at'),
    resolution: text('resolution').$type<Resolution>(),
    evidence: text('evidence'),
    resolvedBy: text('resolved_by'),
    resolvedAt: ts('resolved_at'),
    openedAt: ts('opened_at').notNull(),
    version: integer('version').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('commerce_order_exceptions_occurrence_uq').on(t.orderId, t.kind, t.occurrence),
    // One open exception of a kind per order: a sweep run twice, or on two servers, opens one.
    uniqueIndex('commerce_order_exceptions_open_uq')
      .on(t.orderId, t.kind)
      .where(sql`${t.status} = 'open'`),
    index('commerce_order_exceptions_board_idx').on(t.status, t.escalationLevel, t.respondBy),
    index('commerce_order_exceptions_owner_idx').on(t.ownerId, t.status),
    index('commerce_order_exceptions_seller_idx').on(t.sellerOrgId, t.openedAt),
    uniqueIndex('commerce_order_exceptions_notice_uq')
      .on(t.noticeEventId)
      .where(sql`${t.noticeEventId} is not null`),
    check(
      'commerce_order_exceptions_ck',
      sql`${t.kind} in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold', 'return_response', 'refund_failed', 'handover_disputed', 'payment_mismatch', 'invoice_mismatch', 'balance_overdue') and ${t.source} in ('derived', 'reported') and ${t.status} in ('open', 'resolved') and ${t.occurrence} >= 1 and ${t.escalationLevel} between 0 and 2 and (${t.escalationLevel} = 0) = (${t.escalatedAt} is null) and (${t.escalationLevel} = 0) = (${t.escalationReason} is null) and (${t.ownerId} is null) = (${t.assignedAt} is null) and (${t.status} = 'resolved') = (${t.resolvedAt} is not null) and (${t.status} = 'resolved') = (${t.resolution} is not null) and (${t.evidence} is null or char_length(${t.evidence}) between 1 and 1000) and (${t.note} is null or char_length(${t.note}) <= 500) and (${t.nextStepNote} is null or char_length(${t.nextStepNote}) between 1 and 500) and ${t.resolveBy} >= ${t.respondBy} and ${t.version} >= 1`,
    ),
  ],
);
export type OrderExceptionRow = typeof commerceOrderExceptions.$inferSelect;

/** F9: everything done to an exception, in order, kept as written (a trigger refuses changes). */
export const commerceOrderExceptionActions = pgTable(
  'commerce_order_exception_actions',
  {
    exceptionId: text('exception_id')
      .notNull()
      .references(() => commerceOrderExceptions.id),
    seq: integer('seq').notNull(),
    action: text('action').$type<ExceptionAction>().notNull(),
    actorType: text('actor_type').$type<'user' | 'staff' | 'service' | 'system'>().notNull(),
    actorId: text('actor_id'),
    /** What changed: the owner, the step, the reason, the resolution; never a person's contact. */
    detail: jsonb('detail').$type<Record<string, string | number | null>>().notNull(),
    at: ts('at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'commerce_order_exception_actions_pk', columns: [t.exceptionId, t.seq] }),
    check(
      'commerce_order_exception_actions_ck',
      sql`${t.action} in ('opened', 'assigned', 'reassigned', 'responded', 'escalated', 'buyer_notified', 'notice_failed', 'retried', 'resolved') and ${t.actorType} in ('user', 'staff', 'service', 'system') and (${t.actorType} = 'system') = (${t.actorId} is null) and ${t.seq} >= 1 and jsonb_typeof(${t.detail}) = 'object'`,
    ),
  ],
);
export type OrderExceptionActionRow = typeof commerceOrderExceptionActions.$inferSelect;
