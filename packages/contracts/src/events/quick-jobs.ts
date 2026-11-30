// Quick jobs events (core-api projects module, docs/design/quick-jobs.md §6). Ids and times only.
import { z } from 'zod';
import { defineEvent } from './define-event';

const JobId = z.string().startsWith('qjb_');
const UserId = z.string().startsWith('usr_');
const OrgId = z.string().startsWith('org_');

/** The full price reached its hold (D19): the customer hears the booking stands. */
export const QuickJobBookedV1 = defineEvent(
  'projects.quick_job.booked.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    serviceCode: z.string(),
    startsAt: z.iso.datetime(),
  }),
);

/** Ops confirmed the vendor (D3): the vendor accepts or declines. */
export const QuickJobAssignedV1 = defineEvent(
  'projects.quick_job.assigned.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    vendorOrgId: OrgId,
    startsAt: z.iso.datetime(),
  }),
);

/** The vendor accepted: the customer hears who is coming. */
export const QuickJobAcceptedV1 = defineEvent(
  'projects.quick_job.accepted.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    vendorOrgId: OrgId,
    startsAt: z.iso.datetime(),
  }),
);

/** The vendor declined; Ops assigns another. */
export const QuickJobDeclinedV1 = defineEvent(
  'projects.quick_job.declined.v1',
  z.object({ jobId: JobId, vendorOrgId: OrgId }),
);

/** Ops took a confirmed job off the vendor (reassigned it): the vendor hears it is off. */
export const QuickJobUnassignedV1 = defineEvent(
  'projects.quick_job.unassigned.v1',
  z.object({ jobId: JobId, vendorOrgId: OrgId, startsAt: z.iso.datetime() }),
);

/** The vendor completed with proof: the customer approves or raises an issue before the time. */
export const QuickJobCompletedV1 = defineEvent(
  'projects.quick_job.completed.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    vendorOrgId: OrgId,
    autoReleaseAt: z.iso.datetime(),
  }),
);

/** The customer raised an issue; the hold is disputed until Ops decides. */
export const QuickJobIssueRaisedV1 = defineEvent(
  'projects.quick_job.issue_raised.v1',
  z.object({ jobId: JobId, customerId: UserId, vendorOrgId: OrgId }),
);

/** The money reached the vendor (approval, auto-release or Ops): the customer is asked to review. */
export const QuickJobReleasedV1 = defineEvent(
  'projects.quick_job.released.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    vendorOrgId: OrgId,
    payoutIds: z.array(z.string()),
  }),
);

/** The job was cancelled: the payment lapsed, or the customer or Ops cancelled (refunded). */
export const QuickJobCancelledV1 = defineEvent(
  'projects.quick_job.cancelled.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    /** The vendor Ops had confirmed, who hears of it; null before confirmation. */
    vendorOrgId: OrgId.nullable(),
    by: z.enum(['customer', 'staff', 'system']),
    /** Null for an installation cancelled before a time was chosen (installation.md §5). */
    startsAt: z.iso.datetime().nullable(),
    /**
     * An AMC plan's visit (amc-plans.md §6): the plan's own message tells the customer once, so
     * Comms does not tell them of each visit.
     */
    amcSubscriptionId: z.string().startsWith('amc_').optional(),
  }),
);

/** An installation's goods were delivered: the customer chooses a time (installation.md §5). */
export const QuickJobSchedulableV1 = defineEvent(
  'projects.quick_job.schedulable.v1',
  z.object({
    jobId: JobId,
    customerId: UserId,
    orderId: z.string().startsWith('mto_'),
  }),
);
