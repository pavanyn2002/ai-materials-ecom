// Approvals' routes (docs/design/adaptability.md §6.2): the processes and their policies in force,
// the caller's queue of steps, an approval with its steps, deciding a step, withdrawing one's own
// request, and one's delegations. Deciding and the queue are about the caller: any staff session,
// with who may decide checked in the service against the step (scripts/authz-coverage.mjs lists
// them as self-service). R3-27 adds one's own requests and the 30-day replay of a draft policy
// for Ops' screens.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { APPROVAL_CONSTRAINTS, ApprovalPolicyBody, ON_BREACH } from './approval-policy';
import { PROCESS_PATTERN } from './approval-process';
import { INSTANCE_STATUSES, STEP_STATUSES } from './approval-rules';
import type { ApprovalDelegation } from './approval-schema';
import type { ApprovalActor, Approvals, ApprovalView } from './approvals';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
const STAFF = { auth: { authenticated: true, kinds: ['staff'] } } as const;
const tags = ['approvals'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const iso = (d: Date | null) => d?.toISOString() ?? null;

const ApproverDto = z.union([
  z.object({ permission: z.string(), inRecordCity: z.boolean() }),
  z.object({ staff: z.array(z.string()) }),
]);
const DecisionDto = z.object({
  by: z.string(),
  /** Decided by delegation: "by for for". */
  for: z.string().nullable(),
  at: z.iso.datetime(),
  note: z.string().nullable(),
});
const StepDto = z.object({
  id: z.string(),
  stage: z.number().int(),
  label: z.string().nullable(),
  status: z.enum(STEP_STATUSES),
  need: z.number().int(),
  approvers: z.array(ApproverDto),
  constraints: z.array(z.enum(APPROVAL_CONSTRAINTS)),
  /** The policy named nobody who may decide; admins do. */
  fallback: z.boolean(),
  slaHours: z.number().int(),
  onBreach: z.enum(ON_BREACH),
  escalateTo: ApproverDto.nullable(),
  openedAt: z.iso.datetime().nullable(),
  dueAt: z.iso.datetime().nullable(),
  breachedAt: z.iso.datetime().nullable(),
  escalatedAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  approvals: z.array(DecisionDto),
});
const ApprovalDto = z.object({
  id: z.string(),
  process: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  status: z.enum(INSTANCE_STATUSES),
  /** What was asked, as the transition needs it again. */
  payload: z.record(z.string(), z.unknown()),
  amountPaise: z.string().nullable(),
  city: z.string().nullable(),
  policyItemId: z.string().nullable(),
  policyRevision: z.number().int().nullable(),
  ruleLabel: z.string().nullable(),
  stages: z.number().int(),
  currentStage: z.number().int(),
  requestedBy: z.string(),
  requestedAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  closedReason: z.string().nullable(),
  steps: z.array(StepDto),
});
/** An approval in the caller's queue (R3-27). */
const QueuedDto = ApprovalDto.extend({
  /** Whom the caller decides its open step for, as it would be recorded; null: themselves. */
  decidesFor: z.string().nullable(),
});
const DelegationDto = z.object({
  id: z.string(),
  delegatorId: z.string(),
  delegateId: z.string(),
  process: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  note: z.string().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});
const ProcessDto = z.object({
  process: z.string(),
  label: z.string(),
  help: z.string(),
  subjectType: z.string(),
  transition: z.string(),
  /** Who decides first, always (A4): the coded approver's permission. */
  codedApprover: z.string(),
  floors: z.array(z.string()),
  facts: z.array(z.string()),
  /** The policy revision in force; null: none, the coded approver alone. */
  policyItemId: z.string().nullable(),
  policyRevision: z.number().int().nullable(),
});

const ReplayDto = z.object({
  process: z.string(),
  since: z.iso.datetime(),
  until: z.iso.datetime(),
  /** Approvals recorded in the window (at most 2000, newest first; `truncated` past that). */
  total: z.number().int(),
  truncated: z.boolean(),
  /** The draft would let these through on the coded approver alone. */
  autoApproved: z.number().int(),
  asked: z.number().int(),
  /** A rule that reads a fact the approval did not keep (service, trades, custom fields). */
  undetermined: z.number().int(),
  changed: z.number().int(),
  rules: z.array(
    z.object({
      index: z.number().int(),
      label: z.string().nullable(),
      stages: z.number().int(),
      requests: z.number().int(),
    }),
  ),
  /** Up to 20, the changed first; for staff scoped to cities, those in their cities only. */
  samples: z.array(
    z.object({
      approvalId: z.string(),
      requestedAt: z.iso.datetime(),
      amountPaise: z.string().nullable(),
      city: z.string().nullable(),
      status: z.enum(INSTANCE_STATUSES),
      then: z.object({ ruleLabel: z.string().nullable(), stages: z.number().int() }),
      now: z.object({
        outcome: z.enum(['auto', 'asked', 'unknown']),
        rule: z.number().int().nullable(),
        stages: z.number().int(),
      }),
      changed: z.boolean(),
    }),
  ),
  /** What the draft names that the process does not give, in words. */
  problems: z.array(z.string()),
});

const out = ({ instance: i, steps }: ApprovalView): z.infer<typeof ApprovalDto> => ({
  id: i.id,
  process: i.process,
  subjectType: i.subjectType,
  subjectId: i.subjectId,
  status: i.status,
  payload: i.payload,
  amountPaise: i.amountPaise === null ? null : i.amountPaise.toString(),
  city: i.city,
  policyItemId: i.policyItemId,
  policyRevision: i.policyRevision,
  ruleLabel: i.ruleLabel,
  stages: i.stages,
  currentStage: i.currentStage,
  requestedBy: i.requestedBy,
  requestedAt: i.requestedAt.toISOString(),
  closedAt: iso(i.closedAt),
  closedReason: i.closedReason,
  steps: steps.map((s) => ({
    id: s.id,
    stage: s.stage,
    label: s.label,
    status: s.status,
    need: s.need,
    approvers: s.approvers,
    constraints: s.constraints,
    fallback: s.fallback,
    slaHours: s.slaHours,
    onBreach: s.onBreach,
    escalateTo: s.escalateTo,
    openedAt: iso(s.openedAt),
    dueAt: iso(s.dueAt),
    breachedAt: iso(s.breachedAt),
    escalatedAt: iso(s.escalatedAt),
    decidedAt: iso(s.decidedAt),
    approvals: s.approvals,
  })),
});

const delegationOut = (d: ApprovalDelegation): z.infer<typeof DelegationDto> => ({
  id: d.id,
  delegatorId: d.delegatorId,
  delegateId: d.delegateId,
  process: d.process,
  startsAt: d.startsAt.toISOString(),
  endsAt: d.endsAt.toISOString(),
  note: d.note,
  revokedAt: iso(d.revokedAt),
});

/** The staff member calling, with what they may decide: permissions and city slugs. */
export const approvalActorOf = (request: FastifyRequest): ApprovalActor => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return {
    id: principal.userId,
    permissions: principal.permissions,
    cities: principal.cities ?? null,
    requestId: request.id,
  };
};

export function registerApprovalRoutes(app: ZodApp, approvals: Approvals): void {
  app.get(
    '/admin/approvals/processes',
    {
      config: READ,
      schema: {
        operationId: 'listApprovalProcesses',
        tags,
        response: { 200: z.object({ processes: z.array(ProcessDto) }) },
      },
    },
    async () => ({
      processes: approvals.processes().map((p) => {
        const policy = approvals.policyOf(p.process);
        return {
          process: p.process,
          label: p.label,
          help: p.help,
          subjectType: p.subjectType,
          transition: p.transition,
          codedApprover: p.codedApprover,
          floors: [...p.floors],
          facts: [...p.facts],
          policyItemId: policy.itemId,
          policyRevision: policy.revision,
        };
      }),
    }),
  );

  app.get(
    '/admin/approvals/steps/mine',
    {
      config: STAFF,
      schema: {
        operationId: 'listMyApprovalSteps',
        tags,
        response: { 200: z.object({ approvals: z.array(QueuedDto) }) },
      },
    },
    async (request) => ({
      approvals: (await approvals.mine(approvalActorOf(request))).map((v) => ({
        ...out(v),
        decidesFor: v.decidesFor,
      })),
    }),
  );

  app.get(
    '/admin/approvals/requests/mine',
    {
      config: STAFF,
      schema: {
        operationId: 'listMyApprovalRequests',
        tags,
        response: { 200: z.object({ approvals: z.array(ApprovalDto) }) },
      },
    },
    async (request) => ({
      approvals: (await approvals.requested(approvalActorOf(request).id)).map(out),
    }),
  );

  app.post(
    '/admin/approvals/replay',
    {
      config: READ,
      schema: {
        operationId: 'replayApprovalPolicy',
        tags,
        body: z.object({
          process: z.string().regex(PROCESS_PATTERN),
          /** A policy body as drafted (the `approval_policy` kind's). */
          body: z.unknown(),
        }),
        response: { 200: ReplayDto },
      },
    },
    async (request) => {
      const parsed = ApprovalPolicyBody.safeParse(request.body.body);
      if (!parsed.success) {
        throw new AppError('ITEM_INVALID', 422, 'That definition does not fit its kind.', {
          problems: parsed.error.issues.map((issue) =>
            issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
          ),
        });
      }
      const r = await approvals.replay(request.body.process, parsed.data, approvalActorOf(request));
      return {
        ...r,
        since: r.since.toISOString(),
        until: r.until.toISOString(),
        samples: r.samples.map((s) => ({
          ...s,
          requestedAt: s.requestedAt.toISOString(),
          amountPaise: s.amountPaise === null ? null : s.amountPaise.toString(),
        })),
      };
    },
  );

  app.get(
    '/admin/approvals/:id',
    {
      config: STAFF,
      schema: {
        operationId: 'getApproval',
        tags,
        params: z.object({ id: Id('apr') }),
        response: { 200: ApprovalDto },
      },
    },
    async (request) => {
      const found = await approvals.view(request.params.id);
      if (!(await approvals.visibleTo(found, approvalActorOf(request)))) {
        throw new AppError('NOT_FOUND', 404, 'No such approval.');
      }
      return out(found);
    },
  );

  app.post(
    '/admin/approvals/steps/:stepId/decide',
    {
      config: STAFF,
      schema: {
        operationId: 'decideApprovalStep',
        tags,
        params: z.object({ stepId: Id('aps') }),
        body: z.object({
          decision: z.enum(['approve', 'reject']),
          /** Required to reject: the reason the one who asked is given. */
          note: z.string().trim().max(500).optional(),
        }),
        response: { 200: ApprovalDto },
      },
    },
    async (request) =>
      out(await approvals.decide(request.params.stepId, request.body, approvalActorOf(request))),
  );

  app.post(
    '/admin/approvals/:id/withdraw',
    {
      config: STAFF,
      schema: {
        operationId: 'withdrawApproval',
        tags,
        params: z.object({ id: Id('apr') }),
        response: { 200: ApprovalDto },
      },
    },
    async (request) => out(await approvals.withdraw(request.params.id, approvalActorOf(request))),
  );

  app.get(
    '/admin/approvals/delegations',
    {
      config: STAFF,
      schema: {
        operationId: 'listMyApprovalDelegations',
        tags,
        response: { 200: z.object({ delegations: z.array(DelegationDto) }) },
      },
    },
    async (request) => ({
      delegations: (await approvals.delegations.mine(approvalActorOf(request).id)).map(
        delegationOut,
      ),
    }),
  );

  app.post(
    '/admin/approvals/delegations',
    {
      config: STAFF,
      schema: {
        operationId: 'createApprovalDelegation',
        tags,
        body: z.object({
          delegateId: Id('usr'),
          /** One process, or null for every process. */
          process: z.string().regex(PROCESS_PATTERN).nullable(),
          startsAt: z.iso.datetime().optional(),
          endsAt: z.iso.datetime(),
          note: z.string().trim().max(500).optional(),
        }),
        response: { 201: DelegationDto },
      },
    },
    async (request, reply) => {
      const { startsAt, endsAt, ...rest } = request.body;
      const created = await approvals.delegations.create(
        {
          ...rest,
          startsAt: startsAt === undefined ? undefined : new Date(startsAt),
          endsAt: new Date(endsAt),
        },
        approvalActorOf(request),
      );
      return reply.code(201).send(delegationOut(created));
    },
  );

  app.post(
    '/admin/approvals/delegations/:id/revoke',
    {
      config: STAFF,
      schema: {
        operationId: 'revokeApprovalDelegation',
        tags,
        params: z.object({ id: Id('apd') }),
        response: { 200: DelegationDto },
      },
    },
    async (request) =>
      delegationOut(
        await approvals.delegations.revoke(request.params.id, approvalActorOf(request)),
      ),
  );
}
