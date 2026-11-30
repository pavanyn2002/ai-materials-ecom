// Aftersales events (core-api aftersales module, docs/design/warranties.md §6). Ids and dates; the
// title is the product's or service's catalogue name, never personal data.
import { z } from 'zod';
import { defineEvent } from './define-event';

const WarrantyId = z.string().startsWith('wty_');
const UserId = z.string().startsWith('usr_');
const Kind = z.enum(['product', 'service']);
const IsoDate = z.iso.date();

/** A warranty landed in the customer's wallet (W1): from a delivery, a handover or a quick job. */
export const WarrantyRegisteredV1 = defineEvent(
  'aftersales.warranty.registered.v1',
  z.object({
    warrantyId: WarrantyId,
    customerId: UserId,
    kind: Kind,
    title: z.string().max(200),
    endsOn: IsoDate,
  }),
);

/** The reminder before a warranty ends (§9 Q8): once, the lead time a setting. */
export const WarrantyExpiringV1 = defineEvent(
  'aftersales.warranty.expiring.v1',
  z.object({
    warrantyId: WarrantyId,
    customerId: UserId,
    kind: Kind,
    title: z.string().max(200),
    endsOn: IsoDate,
  }),
);

// AMC plans (docs/design/amc-plans.md §6): the plan's name is the catalogue plan's, never personal
// data; amounts are paise strings.
const SubscriptionId = z.string().startsWith('amc_');
const Paise = z.string().regex(/^\d+$/);

/** A visit's window opened (A3): the customer chooses its time. */
export const AmcVisitDueV1 = defineEvent(
  'aftersales.amc.visit_due.v1',
  z.object({
    subscriptionId: SubscriptionId,
    customerId: UserId,
    planName: z.string().max(80),
    visitNo: z.number().int().min(1).max(12),
    dueOn: IsoDate,
  }),
);

/**
 * The plan's payment made it active (§3), once: the AMC renewal KPI (kpis.md §1.1, R2-69).
 * `renewedFrom` names the plan a renewal follows; null for a first purchase.
 */
export const AmcActivatedV1 = defineEvent(
  'aftersales.amc.activated.v1',
  z.object({
    subscriptionId: SubscriptionId,
    customerId: UserId,
    planId: z.string().startsWith('amp_'),
    visits: z.number().int().min(1).max(12),
    paidPaise: Paise,
    startsOn: IsoDate,
    endsOn: IsoDate,
    renewedFrom: SubscriptionId.nullable(),
  }),
);

/** Q7: the plan ends soon; renewing buys the next year at the price then. */
export const AmcRenewalDueV1 = defineEvent(
  'aftersales.amc.renewal_due.v1',
  z.object({
    subscriptionId: SubscriptionId,
    customerId: UserId,
    planName: z.string().max(80),
    endsOn: IsoDate,
  }),
);

/** Q4: the plan ended; the visits never given a time went back to source. */
export const AmcEndedV1 = defineEvent(
  'aftersales.amc.ended.v1',
  z.object({
    subscriptionId: SubscriptionId,
    customerId: UserId,
    planName: z.string().max(80),
    visitsRefunded: z.number().int().min(1).max(12),
    refundPaise: Paise,
  }),
);

/** §3: the plan was cancelled; its unused visits go back to source (D28). */
export const AmcCancelledV1 = defineEvent(
  'aftersales.amc.cancelled.v1',
  z.object({
    subscriptionId: SubscriptionId,
    customerId: UserId,
    planName: z.string().max(80),
    by: z.enum(['customer', 'staff']),
    visitsRefunded: z.number().int().min(0).max(12),
    refundPaise: Paise,
  }),
);

// Service requests and claims (docs/design/warranties.md §6, R2-41): ids, the route and the
// warranty's catalogue title; the customer's description and photos stay in core-api.
const RequestId = z.string().startsWith('srq_');
const OrgId = z.string().startsWith('org_');

/** A claim was filed (W3): the vendor or seller who answers for it hears, with its deadline. */
export const RequestOpenedV1 = defineEvent(
  'aftersales.request.opened.v1',
  z.object({
    requestId: RequestId,
    warrantyId: WarrantyId,
    route: z.enum(['vendor', 'seller']),
    partyOrgId: OrgId,
    title: z.string().max(200),
    respondBy: z.iso.datetime(),
  }),
);

/** The vendor finished the revisit: the customer confirms the fix or says it is not fixed (Q7). */
export const RequestDoneV1 = defineEvent(
  'aftersales.request.done.v1',
  z.object({
    requestId: RequestId,
    customerId: UserId,
    title: z.string().max(200),
  }),
);

/** W4: a claim missed a deadline; recorded once, the level raised, Support alerted. */
export const RequestSlaBreachedV1 = defineEvent(
  'aftersales.request.sla_breached.v1',
  z.object({
    requestId: RequestId,
    route: z.enum(['vendor', 'seller']),
    deadline: z.enum(['respond', 'resolve']),
    dueAt: z.iso.datetime(),
    level: z.number().int(),
  }),
);
