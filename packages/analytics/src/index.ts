// @platform/analytics (plan R0-10): one envelope for every analytics event, whether it comes from
// a domain event or an app. Browser-safe. PII never enters: props are scalars, sensitive keys are
// refused, and values that look like a phone number or email address are refused (§5.10).
import type { KnownEvent } from '@platform/contracts';
import { SENSITIVE_KEYS } from '@platform/kernel';
import { z } from 'zod';

const Scalar = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);

export const AnalyticsEvent = z
  .object({
    /** Unique per occurrence; the source event id when there is one, so duplicates collapse. */
    id: z.string().min(1).max(64),
    /** snake_case past tense, e.g. `staff_signed_in`. */
    event: z.string().regex(/^[a-z][a-z0-9_]{2,63}$/),
    actor: z.object({
      type: z.enum(['user', 'staff', 'service', 'system']),
      /** An id (usr_…, svc_…), never a contact value. */
      id: z.string().max(64).nullable(),
    }),
    org: z.string().max(64).nullable(),
    props: z.record(z.string().max(64), Scalar),
    at: z.iso.datetime(),
    requestId: z.string().max(64).nullable(),
  })
  .strict();

export type AnalyticsEvent = z.infer<typeof AnalyticsEvent>;

const SENSITIVE = new Set<string>(SENSITIVE_KEYS.map((key) => key.toLowerCase()));
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
/** Indian mobiles with or without +91, and any long run of digits that could be a phone. */
const PHONE = /(\+?91[\s-]?)?[6-9]\d{9}\b|\+\d{8,15}/;

export class PiiRejected extends Error {
  constructor(readonly field: string) {
    super(`Analytics props must not carry personal data (${field}).`);
    this.name = 'PiiRejected';
  }
}

/** Throws PiiRejected when a prop is named like personal data or its value looks like some. */
export function assertNoPii(props: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(props)) {
    if (SENSITIVE.has(key.toLowerCase())) throw new PiiRejected(key);
    if (typeof value === 'string' && (EMAIL.test(value) || PHONE.test(value))) {
      throw new PiiRejected(key);
    }
  }
}

/** Builds and checks an event; the one way code should create one. */
export function track(input: {
  id: string;
  event: string;
  actor: AnalyticsEvent['actor'];
  org?: string | null;
  props?: Record<string, string | number | boolean | null>;
  at: Date;
  requestId?: string | null;
}): AnalyticsEvent {
  const props = input.props ?? {};
  assertNoPii(props);
  return AnalyticsEvent.parse({
    id: input.id,
    event: input.event,
    actor: input.actor,
    org: input.org ?? null,
    props,
    at: input.at.toISOString(),
    requestId: input.requestId ?? null,
  });
}

const paise = (value: string) => Number(value);

/**
 * Every name `fromDomainEvent` can produce. They are reserved: the KPIs count them, so apps may
 * not send them through `POST /v1/events` (SVC-11). `fromDomainEvent` can only build these names,
 * so a new mapping must add its name here or it does not compile.
 */
export const DOMAIN_EVENT_NAMES = [
  'user_signed_up',
  'staff_signed_in',
  'user_signed_in',
  'org_created',
  'member_invited',
  'member_joined',
  'member_declined',
  'member_role_changed',
  'member_removed',
  'payment_captured',
  'hold_released',
  'hold_refunded',
  'payout_settled',
  'payout_failed',
  'reconciliation_break_found',
  'notification_delivery_failed',
  'lead_created',
  'project_requested',
  'inspection_completed',
  'contract_signed',
  'milestone_completed',
  'quick_job_assigned',
  'quick_job_accepted',
  'quick_job_completed',
  'materials_order_paid',
  'materials_order_delivered',
  // Marketplace (seller-analytics.md §4): conversion and the fulfilment SLA.
  'marketplace_checkout_paid',
  'seller_order_paid',
  'seller_order_accepted',
  'seller_order_delivered',
  'seller_order_cancelled',
  'support_ticket_opened',
  // The platform score (two-way-feedback.md F5): each side's rating at a final release.
  'platform_rated',
  // Samples (samples.md §5): a sample delivered, and its product ordered and delivered.
  'sample_delivered',
  'sample_converted',
  // The R2 KPIs (kpis.md §1.1): Pro activity, AMC renewals and POS adoption.
  'quote_sent',
  'amc_activated',
  'amc_cancelled',
  'pos_bill_recorded',
] as const;

export type DomainEventName = (typeof DOMAIN_EVENT_NAMES)[number];

const RESERVED = new Set<string>(DOMAIN_EVENT_NAMES);

/** Whether a name is one only domain events produce. */
export const isDomainEventName = (name: string): name is DomainEventName => RESERVED.has(name);

/** `track` for domain events: the name must be one of DOMAIN_EVENT_NAMES. */
const domain = (input: Parameters<typeof track>[0] & { event: DomainEventName }) => track(input);

const SELLER_ORDER = {
  'commerce.seller_order.paid.v1': 'seller_order_paid',
  'commerce.seller_order.accepted.v1': 'seller_order_accepted',
  'commerce.seller_order.delivered.v1': 'seller_order_delivered',
  'commerce.seller_order.cancelled.v1': 'seller_order_cancelled',
} as const;

const QUICK_JOB = {
  'projects.quick_job.assigned.v1': 'quick_job_assigned',
  'projects.quick_job.accepted.v1': 'quick_job_accepted',
  'projects.quick_job.completed.v1': 'quick_job_completed',
} as const;

/**
 * Domain events worth counting, as analytics events. Only ids, kinds and amounts cross over;
 * anything else in the domain event stays behind. Unlisted events return null.
 */
export function fromDomainEvent(event: KnownEvent): AnalyticsEvent | null {
  const base = { id: event.id, at: new Date(event.occurredAt), requestId: event.requestId ?? null };
  const system = { type: 'system' as const, id: null };
  switch (event.type) {
    case 'identity.user.created.v1':
      return domain({
        ...base,
        event: 'user_signed_up',
        actor: { type: 'user', id: event.data.userId },
        props: { method: event.data.signupMethod },
      });
    case 'identity.session.created.v1':
      return domain({
        ...base,
        event: event.data.kind === 'staff' ? 'staff_signed_in' : 'user_signed_in',
        actor: { type: event.data.kind, id: event.data.userId },
      });
    case 'identity.org.created.v1':
      return domain({
        ...base,
        event: 'org_created',
        actor: { type: 'user', id: event.data.createdBy },
        org: event.data.orgId,
        props: { kind: event.data.kind },
      });
    case 'identity.membership.changed.v1':
      return domain({
        ...base,
        event: `member_${event.data.change}`,
        actor: { type: 'user', id: event.data.userId },
        org: event.data.orgId,
        props: { role: event.data.role },
      });
    case 'payments.payment.captured.v1':
      return domain({
        ...base,
        event: 'payment_captured',
        actor: { type: 'user', id: event.data.customerRef },
        props: { purpose: event.data.purpose, amount_paise: paise(event.data.amountPaise) },
      });
    case 'payments.hold.released.v1':
      return domain({
        ...base,
        event: 'hold_released',
        actor: system,
        org: event.data.payeeRef,
        props: {
          purpose: event.data.purpose,
          amount_paise: paise(event.data.releasedPaise),
          hold_id: event.data.holdId,
        },
      });
    case 'payments.hold.refunded.v1':
      return domain({
        ...base,
        event: 'hold_refunded',
        actor: system,
        props: {
          purpose: event.data.purpose,
          amount_paise: paise(event.data.amountPaise),
          // {Brand}'s contribution given back (promotions.md P5): the promotion cost's credit.
          contribution_paise: paise(event.data.contributionPaise ?? '0'),
        },
      });
    case 'payments.payout.settled.v1':
      return domain({
        ...base,
        event: 'payout_settled',
        actor: system,
        org: event.data.payeeRef,
        // The hold joins a payout to its release: payout time (docs/design/kpis.md).
        props: { amount_paise: paise(event.data.amountPaise), hold_id: event.data.holdId },
      });
    case 'payments.payout.failed.v1':
      return domain({
        ...base,
        event: 'payout_failed',
        actor: system,
        org: event.data.payeeRef,
        props: {
          amount_paise: paise(event.data.amountPaise),
          failure_code: event.data.failureCode,
        },
      });
    case 'payments.reconciliation.break_found.v1':
      return domain({
        ...base,
        event: 'reconciliation_break_found',
        actor: system,
        props: { kind: event.data.kind, amount_paise: paise(event.data.amountPaise) },
      });
    case 'comms.delivery.failed.v1':
      return domain({
        ...base,
        event: 'notification_delivery_failed',
        actor: system,
        props: { template: event.data.templateKey, channel: event.data.channel },
      });
    // R1-46's KPIs (docs/design/kpis.md): the funnel, on-time milestones, dispatch, attach rate
    // and tickets.
    case 'crm.lead.created.v1':
      return domain({
        ...base,
        event: 'lead_created',
        actor: system,
        props: { source: event.data.source },
      });
    case 'projects.project.requested.v1':
    case 'projects.project.requested.v2':
      return domain({
        ...base,
        event: 'project_requested',
        actor: system,
        props: {
          project_id: event.data.projectId,
          service: event.data.serviceCode,
          path: event.data.path,
        },
      });
    case 'projects.inspection.completed.v1':
      return domain({
        ...base,
        event: 'inspection_completed',
        actor: system,
        props: { project_id: event.data.projectId },
      });
    case 'projects.contract.signed.v1':
      return domain({
        ...base,
        event: 'contract_signed',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.vendorOrgId,
        props: { project_id: event.data.projectId },
      });
    case 'projects.milestone.completed.v1':
    case 'projects.milestone.completed.v2':
      return domain({
        ...base,
        event: 'milestone_completed',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.vendorOrgId,
        props: {
          project_id: event.data.projectId,
          milestone_id: event.data.milestoneId,
          // v1 has no due date: such a completion is not counted on time or late.
          due_on: 'dueOn' in event.data ? event.data.dueOn : null,
        },
      });
    case 'projects.quick_job.assigned.v1':
    case 'projects.quick_job.accepted.v1':
    case 'projects.quick_job.completed.v1':
      return domain({
        ...base,
        event: QUICK_JOB[event.type],
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.vendorOrgId,
        props: { job_id: event.data.jobId },
      });
    case 'commerce.materials_order.paid.v1':
    case 'commerce.materials_order.paid.v2':
      return domain({
        ...base,
        event: 'materials_order_paid',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.sellerOrgId,
        // v1 has no project: such an order is not attached to one.
        props: {
          order_id: event.data.orderId,
          project_id: 'projectId' in event.data ? event.data.projectId : null,
        },
      });
    case 'commerce.materials_order.delivered.v1':
      return domain({
        ...base,
        event: 'materials_order_delivered',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.sellerOrgId,
        props: { order_id: event.data.orderId },
      });
    case 'commerce.checkout.paid.v1':
    case 'commerce.checkout.paid.v2': {
      const { data } = event;
      return domain({
        ...base,
        event: 'marketplace_checkout_paid',
        actor: { type: 'user', id: data.customerId },
        props: {
          checkout_id: data.checkoutId,
          total_paise: paise(data.totalPaise),
          pay_paise: data.payPaise === undefined ? null : paise(data.payPaise),
          // v1 has no discount: such a checkout is left out of the promotion KPIs.
          discount_paise: 'discountPaise' in data ? paise(data.discountPaise) : null,
        },
      });
    }
    case 'commerce.seller_order.paid.v1':
    case 'commerce.seller_order.accepted.v1':
    case 'commerce.seller_order.delivered.v1':
    case 'commerce.seller_order.cancelled.v1': {
      const { data } = event;
      // The SLA's dates: the acceptance deadline, then the date promised at acceptance.
      const props: Record<string, string | null> = { order_id: data.orderId };
      if ('acceptBy' in data) props['accept_by'] = data.acceptBy;
      if ('promisedDate' in data) props['promised_date'] = data.promisedDate;
      if ('by' in data) props['by'] = data.by;
      return domain({
        ...base,
        event: SELLER_ORDER[event.type],
        actor: { type: 'user', id: data.customerId },
        org: data.sellerOrgId,
        props,
      });
    }
    case 'support.ticket.opened.v1':
      return domain({
        ...base,
        event: 'support_ticket_opened',
        actor: { type: 'user', id: event.data.customerId },
        props: { kind: event.data.kind },
      });
    case 'projects.platform_rating.submitted.v1':
      return domain({
        ...base,
        event: 'platform_rated',
        actor: { type: 'user', id: event.data.ratedBy },
        org: event.data.orgId,
        // The rating and its side only: the comment never leaves core-api.
        props: {
          side: event.data.side,
          rating: event.data.rating,
          subject_kind: event.data.subjectKind,
          subject_id: event.data.subjectId,
        },
      });
    case 'commerce.sample.delivered.v1':
      return domain({
        ...base,
        event: 'sample_delivered',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.sellerOrgId,
        props: {
          sample_id: event.data.sampleRefundId,
          order_id: event.data.orderId,
          product_id: event.data.productId,
          amount_paise: paise(event.data.amountPaise),
        },
      });
    case 'commerce.sample.converted.v1':
      return domain({
        ...base,
        event: 'sample_converted',
        actor: { type: 'user', id: event.data.customerId },
        props: {
          sample_id: event.data.sampleRefundId,
          order_id: event.data.productOrderId,
          product_id: event.data.productId,
          amount_paise: paise(event.data.amountPaise),
        },
      });
    case 'projects.quote.sent.v1':
    case 'projects.quote.sent.v2':
      return domain({
        ...base,
        event: 'quote_sent',
        actor: { type: 'user', id: event.data.customerId },
        org: event.data.vendorOrgId,
        props: {
          project_id: event.data.projectId,
          quote_id: event.data.quoteId,
          version: event.data.version,
        },
      });
    case 'aftersales.amc.activated.v1':
      return domain({
        ...base,
        event: 'amc_activated',
        actor: { type: 'user', id: event.data.customerId },
        props: {
          subscription_id: event.data.subscriptionId,
          plan_id: event.data.planId,
          renewed_from: event.data.renewedFrom,
          starts_on: event.data.startsOn,
          ends_on: event.data.endsOn,
          visits: event.data.visits,
          amount_paise: paise(event.data.paidPaise),
        },
      });
    case 'aftersales.amc.cancelled.v1':
      return domain({
        ...base,
        event: 'amc_cancelled',
        actor: { type: 'user', id: event.data.customerId },
        props: { subscription_id: event.data.subscriptionId, by: event.data.by },
      });
    case 'pos.bill.recorded.v1':
      return domain({
        ...base,
        // The day it was billed, not synced: a tablet may sync bills a day later (seller-pos.md).
        at: new Date(event.data.billedAt),
        event: 'pos_bill_recorded',
        actor: system,
        org: event.data.sellerOrgId,
        props: {
          bill_id: event.data.billId,
          location_id: event.data.locationId,
          device_id: event.data.deviceId,
          total_paise: paise(event.data.totalPaise),
          lines: event.data.lines,
        },
      });
    default:
      return null;
  }
}

export { kpisOf, type Kpis } from './kpis';
export { addDays, weekStart, type KpiWindow, type R2Kpis } from './r2-kpis';
