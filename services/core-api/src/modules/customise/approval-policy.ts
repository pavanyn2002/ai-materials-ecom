// The `approval_policy` kind (docs/design/adaptability.md §6.2, D-ADAPT-3, D-ADAPT-10): one item
// per process, keyed by its name. Ordered rules, the first whose conditions hold decides; its
// stages (at most six) are approvals added after the coded approver's own decision, which a
// policy never removes. No rule matching, or a rule without stages, is today's flow: the coded
// approver alone. Always two people: a policy decides who approves money and access (CD-7). Pure.
import { PERMISSIONS } from '@platform/authz';
import { z } from 'zod';
import { PROCESS_PATTERN, type ApprovalFact, type ApprovalProcess } from './approval-process';
import { defineItemKind, type ItemContext, type ItemDependency, type ItemKind } from './kinds';
import { namesStaff } from './package-scan';

const UserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/, 'a staff member’s user id');
const Code = z.string().regex(/^[a-z][a-z0-9_-]{1,59}$/, 'a code');
/** Amounts as JSON numbers of paise, exact up to 2^53 (₹90 trillion). */
const Paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Who may decide: holders of a permission (in the record's city, for city-scoped staff), or named staff. */
export const Approver = z.union([
  z.strictObject({
    permission: z.enum(PERMISSIONS),
    /**
     * Staff scoped to cities decide only for records in their cities (cities.md C7: work elsewhere
     * reads as absent), unless the policy says `false`.
     */
    inRecordCity: z.boolean().default(true),
  }),
  z.strictObject({ staff: z.array(UserId).min(1).max(20) }),
]);
export type Approver = z.output<typeof Approver>;

/** `anyOf: n` different people, each one of `of`, approve the stage. */
const AnyOf = z.strictObject({
  anyOf: z.number().int().min(1).max(5),
  of: z.array(Approver).min(1).max(10),
});

export const APPROVAL_CONSTRAINTS = ['not_requester', 'not_previous_approver'] as const;
export type ApprovalConstraint = (typeof APPROVAL_CONSTRAINTS)[number];
export const ON_BREACH = ['notify', 'escalate_to'] as const;
/** Staff a stage may name (its event's `staffIds` holds at most 40). */
export const MAX_STAGE_STAFF = 40;
export type OnBreach = (typeof ON_BREACH)[number];

export const ApprovalStage = z
  .strictObject({
    label: z.string().trim().min(1).max(80).optional(),
    approvers: z.union([Approver, AnyOf]),
    /**
     * Both by default: never the one who asked, never someone who decided an earlier step. The
     * first holds whatever is listed here (a floor, approval-rules.ts `barred`).
     */
    constraints: z
      .array(z.enum(APPROVAL_CONSTRAINTS))
      .max(2)
      .default(['not_requester', 'not_previous_approver']),
    /** Hours from the step's opening to its SLA (calendar hours). */
    slaHours: z.number().int().min(1).max(720),
    /** At the SLA: announce it, or also let `escalateTo` decide. */
    onBreach: z.enum(ON_BREACH).default('notify'),
    escalateTo: Approver.optional(),
  })
  .superRefine((stage, ctx) => {
    if ((stage.onBreach === 'escalate_to') !== (stage.escalateTo !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['escalateTo'],
        message: 'escalateTo is given exactly when onBreach is escalate_to',
      });
    }
    if (new Set(stage.constraints).size !== stage.constraints.length) {
      ctx.addIssue({ code: 'custom', path: ['constraints'], message: 'a constraint twice' });
    }
    // approvals.step.opened.v1 names who may decide by staff id, at most 40 of them.
    const named = [
      ...('anyOf' in stage.approvers ? stage.approvers.of : [stage.approvers]),
      ...(stage.escalateTo ? [stage.escalateTo] : []),
    ].flatMap((a) => ('staff' in a ? a.staff : []));
    if (new Set(named).size > MAX_STAGE_STAFF) {
      ctx.addIssue({
        code: 'custom',
        path: ['approvers'],
        message: `at most ${MAX_STAGE_STAFF} staff named in a stage, its escalation included`,
      });
    }
  });
export type ApprovalStage = z.output<typeof ApprovalStage>;

/** A rule's conditions; every one given must hold (amounts: at least, and below). */
export const ApprovalCondition = z
  .strictObject({
    amountAtLeastPaise: Paise.optional(),
    amountBelowPaise: Paise.optional(),
    serviceCodes: z.array(Code).min(1).max(50).optional(),
    /** City names as records hold them (case and spacing ignored). */
    cities: z.array(z.string().trim().min(2).max(60)).min(1).max(50).optional(),
    trades: z.array(Code).min(1).max(50).optional(),
    /** Custom field values on the record (§6.1): the field's name and the value it must have. */
    custom: z
      .array(
        z.strictObject({
          field: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
          equals: z.union([z.string().max(200), z.number(), z.boolean()]),
        }),
      )
      .min(1)
      .max(10)
      .optional(),
  })
  .refine(
    (c) =>
      c.amountAtLeastPaise === undefined ||
      c.amountBelowPaise === undefined ||
      c.amountAtLeastPaise < c.amountBelowPaise,
    { message: 'amountAtLeastPaise is below amountBelowPaise', path: ['amountBelowPaise'] },
  );
export type ApprovalCondition = z.output<typeof ApprovalCondition>;

export const ApprovalRule = z.strictObject({
  label: z.string().trim().min(1).max(80).optional(),
  when: ApprovalCondition.default({}),
  /** Approvals after the coded approver's; none: the coded approver alone (a band auto-approved). */
  stages: z.array(ApprovalStage).max(6),
});
export type ApprovalRule = z.output<typeof ApprovalRule>;

export const ApprovalPolicyBody = z.strictObject({
  /** In order; the first whose conditions hold decides. */
  rules: z.array(ApprovalRule).max(20),
});
export type ApprovalPolicyBody = z.output<typeof ApprovalPolicyBody>;

/** Today's flow for every process (the seed, and what applies with no policy in force). */
export const SHIPPED_POLICY: ApprovalPolicyBody = { rules: [] };

/** The facts each condition reads. */
const FACT_OF: Record<keyof ApprovalCondition, ApprovalFact> = {
  amountAtLeastPaise: 'amount',
  amountBelowPaise: 'amount',
  serviceCodes: 'service',
  cities: 'city',
  trades: 'trade',
  custom: 'custom',
};

/** The kind's name, for the kinds that check what a policy reads (a custom field, ADAPT-2). */
export const APPROVAL_POLICY_KIND = 'approval_policy';

/**
 * Whether a custom field's customer or vendor writes it (§6.1's audiences), from its body in
 * force as stored.
 */
export const partyWrites = (field: unknown): boolean => {
  const audiences = (field as { audiences?: { customer?: unknown; vendor?: unknown } } | null)
    ?.audiences;
  return audiences?.customer === 'write' || audiences?.vendor === 'write';
};

/** The custom fields a policy's conditions read, as `<recordType>.<field>` keys. */
export function policyFieldKeys(
  body: ApprovalPolicyBody,
  process: Pick<ApprovalProcess, 'customRecordType'> | undefined,
): string[] {
  const recordType = process?.customRecordType;
  if (!recordType) return [];
  const fields = body.rules.flatMap((r) => (r.when.custom ?? []).map((c) => c.field));
  return [...new Set(fields)].map((field) => `${recordType}.${field}`);
}

/**
 * What a body names that its process does not offer, or a custom field not in force, in words;
 * and a custom field the record's customer or vendor writes (R3-11 ADAPT-2: a party would choose
 * the rule that decides who approves its own request). `customFieldOf` answers a field's body in
 * force, or null.
 */
export function policyProblems(
  body: ApprovalPolicyBody,
  process: ApprovalProcess,
  customFieldOf: (key: string) => unknown,
): string[] {
  return body.rules.flatMap((rule, i) =>
    Object.entries(rule.when).flatMap(([name, value]) => {
      if (value === undefined) return [];
      const fact = FACT_OF[name as keyof ApprovalCondition];
      if (!process.facts.includes(fact)) {
        return [`rules.${i}.when.${name}: ${process.process} has no ${fact} to read`];
      }
      if (name !== 'custom') return [];
      return (value as { field: string }[]).flatMap(({ field }) => {
        const key = `${process.customRecordType}.${field}`;
        const def = customFieldOf(key);
        if (def === null || def === undefined) {
          return [`rules.${i}.when.custom: no custom field ${key}`];
        }
        return partyWrites(def)
          ? [
              `rules.${i}.when.custom: ${key} is written by the customer or vendor; a rule never reads what a party sets`,
            ]
          : [];
      });
    }),
  );
}

/** The kind over the processes this release declares (app.ts's APPROVAL_PROCESSES). */
export function approvalPolicyKind(
  processes: readonly ApprovalProcess[],
): ItemKind<typeof ApprovalPolicyBody> {
  const byName = new Map(processes.map((p) => [p.process, p]));
  return defineItemKind({
    kind: APPROVAL_POLICY_KIND,
    label: 'Approval policy',
    help: 'Who approves a process after its coded approver, by amount, service, city or field.',
    schema: ApprovalPolicyBody,
    permission: 'approvals:policies:manage',
    keyPattern: PROCESS_PATTERN,
    // CD-7, D-ADAPT-3: a policy decides who approves money and access (retiring it too, ADAPT-1).
    twoPerson: () => true,
    validate: (body, ctx: ItemContext) => {
      const process = byName.get(ctx.key);
      // A5: a process the release removed disables its policy; the coded approver stays.
      if (!process) return [`${ctx.key} is not an approval process in this release`];
      return policyProblems(body, process, (key) => ctx.inForce('custom_field', key));
    },
    // §10.1: a policy naming staff by id is this deployment's own.
    packaging: { environmentSpecific: (body) => namesStaff(body.rules) },
    // A6 (§10.2): every revision is an approval change; its preview is the 30-day replay.
    previewed: 'approval',
    // The fields its conditions read: a field it names is not retired from under it (ADAPT-1),
    // nor given to the customer or vendor to write (ADAPT-2).
    dependsOn: (body, key): ItemDependency[] =>
      policyFieldKeys(body, key === undefined ? undefined : byName.get(key)).map((k) => ({
        kind: 'custom_field',
        key: k,
      })),
  });
}
