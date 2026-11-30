import { z } from 'zod';
import { defineEvent } from './define-event';

/** Why a step is announced: it opened, its SLA passed and it was escalated, or it passed only. */
export const APPROVAL_STEP_CAUSES = ['opened', 'escalated', 'breached'] as const;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';

/**
 * A step of an approval opened, was escalated or passed its SLA (docs/design/adaptability.md §6.2,
 * D-ADAPT-10): Ops' approvals queue and automations act on it. An approval stands before an
 * existing transition (a quote reaching the customer, a promotion going live, …) that a policy
 * asked more people to approve; the record waits where it was until the last step approves. Who
 * may decide is said by permission and staff ids only; never a note, a record's contents or
 * anyone's contact details.
 */
export const ApprovalStepOpenedV1 = defineEvent(
  'approvals.step.opened.v1',
  z.object({
    approvalId: z.string().regex(new RegExp(`^apr_${ULID}$`)),
    stepId: z.string().regex(new RegExp(`^aps_${ULID}$`)),
    /** The process (`projects.quote.review`, `pricing.promotion.activate`, …). */
    process: z.string().regex(/^[a-z]+(\.[a-z_]+){2,}$/),
    /** What waits: its kind (`project_quote`, `pricing_promotion`, …) and id. */
    subjectType: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    subjectId: z.string().min(1).max(64),
    /** This step's place in the chain, from 1, and how many steps the chain has (at most 6). */
    stage: z.number().int().min(1).max(6),
    stages: z.number().int().min(1).max(6),
    /** How many different people approve this step. */
    need: z.number().int().min(1).max(5),
    /** Who may: holders of these permissions, or these staff members (and their delegates). */
    permissions: z.array(z.string().min(3).max(80)).max(20),
    staffIds: z.array(z.string().startsWith('usr_')).max(40),
    /** True when the policy named nobody who may decide, so admins do (flagged in the queue). */
    fallback: z.boolean(),
    /** The amount the policy's bands read, in paise; null when the process has none. */
    amountPaise: z.string().regex(/^\d+$/).nullable(),
    /** When the step's SLA passes. */
    dueAt: z.iso.datetime(),
    cause: z.enum(APPROVAL_STEP_CAUSES),
  }),
);
