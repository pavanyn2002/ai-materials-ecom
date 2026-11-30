// The approvals engine (docs/design/adaptability.md §6.2, D-ADAPT-10): the gate an owning module
// calls where it would make a transition, the steps a policy opened, deciding them (the floors,
// constraints and delegations of approval-rules.ts), the SLA sweep, and carrying the transition
// out through the owning module once the last step approves. Each step is audited in its
// transaction; each step opened, escalated or past its SLA raises `approvals.step.opened.v1`.
import { ApprovalStepOpenedV1, type APPROVAL_STEP_CAUSES } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm';
import { createDelegations } from './approval-delegations';
import { policyProblems, SHIPPED_POLICY, type ApprovalPolicyBody } from './approval-policy';
import {
  approvalOpened,
  approvalPending,
  type ApprovalGate,
  type ApprovalProcess,
  type ApprovalRequest,
} from './approval-process';
import {
  APPROVAL,
  approvalInCities,
  decideAs,
  dueAfter,
  matchRule,
  planSteps,
  refusalError,
  STEP,
  type ApprovalPerson,
  type ApprovalToDecide,
  type StepToDecide,
} from './approval-rules';
import { REPLAY_DAYS, REPLAY_LIMIT, replayPolicy } from './approval-replay';
import {
  approvalInstances,
  approvalSteps,
  type ApprovalInstance,
  type ApprovalStep,
} from './approval-schema';
import type { ItemKind } from './kinds';
import type { CustomiseReader } from './service';

type Cause = (typeof APPROVAL_STEP_CAUSES)[number];

/** A staff member acting on approvals, from the route. */
export interface ApprovalActor extends ApprovalPerson {
  requestId?: string | undefined;
}

/** Carries out an approved request through the owning module, as the last approver. */
export type ApprovalCarryOut = (
  instance: ApprovalInstance,
  actor: { id: string; requestId?: string | undefined },
) => Promise<unknown>;

/** An approval with its steps, in order. */
export interface ApprovalView {
  instance: ApprovalInstance;
  steps: ApprovalStep[];
}

/** Steps the SLA sweep takes at a time. */
const SWEEP_BATCH = 100;
/** Open steps a person's queue holds at most. */
const QUEUE_LIMIT = 500;
/** The queue reads open steps a page at a time, at most this many pages (R3-27). */
const QUEUE_PAGE = 500;
const QUEUE_PAGES = 20;
/** A person's own requests listed at most (R3-27). */
const REQUESTS_LIMIT = 100;
/** How long the replay's read may run (R3-27). */
const REPLAY_TIMEOUT = '5s';
const DAY_MS = 86_400_000;

/** Someone whose steps a person's queue holds: the person, or one who delegated to them. */
interface Seeker {
  id: string;
  permissions: readonly string[];
  cities?: readonly string[] | null | undefined;
  /** A delegation's one process; null: every process. */
  process: string | null;
}

const textArray = (values: readonly string[]) =>
  values.length === 0
    ? sql`array[]::text[]`
    : sql`array[${sql.join(
        values.map((v) => sql`${v}`),
        sql`, `,
      )}]::text[]`;

/** A record's city as `citySlug` (approval-rules.ts) makes it, in SQL. */
const cityKeySql = sql`trim(both '-' from regexp_replace(lower(btrim(${approvalInstances.city})), '[^a-z0-9]+', '-', 'g'))`;

/** A step's approvers now: its own, and its escalation once escalated (as `decideAs`). */
const approversNow = sql`(${approvalSteps.approvers} || case when ${approvalSteps.escalatedAt} is not null and ${approvalSteps.escalateTo} is not null then jsonb_build_array(${approvalSteps.escalateTo}) else '[]'::jsonb end)`;

/**
 * The open steps one of these people is an approver of (`approverMatches` in SQL: named, or
 * holding the permission, in the record's city when the approver says so), for the queue to read
 * no more than it needs. Never narrower than `decideAs`, which still decides each row.
 */
function namingAny(people: readonly Seeker[]): SQL {
  const one = (p: Seeker) => {
    const inCity =
      p.cities === null || p.cities === undefined
        ? sql`true`
        : sql`((a.item->'inRecordCity') is distinct from 'true'::jsonb or ${approvalInstances.city} is null or ${cityKeySql} = any(${textArray(p.cities)}))`;
    const process =
      p.process === null ? sql`true` : sql`${approvalInstances.process} = ${p.process}`;
    return sql`(${process} and exists (select 1 from jsonb_array_elements(${approversNow}) as a(item) where (a.item->'staff') @> jsonb_build_array(${p.id}::text) or ((a.item->>'permission') = any(${textArray(p.permissions)}) and ${inCity})))`;
  };
  return or(...people.map(one)) ?? sql`false`;
}

/** Past this step in the queue's order (due time, then id). */
const afterStep = (after: { dueAt: Date; id: string }) =>
  or(
    gt(approvalSteps.dueAt, after.dueAt),
    and(eq(approvalSteps.dueAt, after.dueAt), gt(approvalSteps.id, after.id)),
  );

const notFound = () => new AppError('NOT_FOUND', 404, 'No such approval.');
const decided = () => new AppError('APPROVAL_DECIDED', 409, 'This step was decided already.');
const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';
const details = (i: ApprovalInstance) => ({
  approvalId: i.id,
  process: i.process,
  stage: i.currentStage,
  stages: i.stages,
});

export function createApprovals(deps: {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'at'>;
  kind: ItemKind<typeof ApprovalPolicyBody>;
  processes: readonly ApprovalProcess[];
  /** Wired by the app over the owning modules; unset (tools), approvals end at `approved`. */
  carryOut?: ApprovalCarryOut | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, logger } = deps;
  const byName = new Map(deps.processes.map((p) => [p.process, p]));
  const delegations = createDelegations({ db, clock, isProcess: (name) => byName.has(name) });

  const processOf = (name: string): ApprovalProcess => {
    const process = byName.get(name);
    // A wiring mistake: the module's process is not listed in app.ts.
    if (!process) throw new Error(`Approval process ${name} is not declared in this release.`);
    return process;
  };

  /** The process's policy revision in force; null when none is (or the register lacks the kind). */
  function inForce(process: ApprovalProcess) {
    try {
      return deps.reader.at(deps.kind, process.process);
    } catch (error) {
      // A register built without the kind (tools, some tests): nothing can be in force.
      if (error instanceof AppError && error.code === 'ITEM_INVALID') return null;
      throw error;
    }
  }

  /** The policy in force for a process, or the shipped one (the coded approver alone). */
  function policyOf(process: ApprovalProcess) {
    const item = inForce(process);
    return item
      ? { body: item.body, itemId: item.itemId, revision: item.revision }
      : { body: SHIPPED_POLICY, itemId: null, revision: null };
  }

  const audit = (
    tx: Tx,
    actorId: string,
    action: string,
    i: ApprovalInstance,
    after: object,
    requestId?: string,
  ) =>
    writeAudit(
      tx,
      {
        actor: actorId === 'system' ? { type: 'system' } : { type: 'staff', id: actorId },
        action: `approvals.${action}`,
        aggregate: { type: i.subjectType, id: i.subjectId },
        after: { approvalId: i.id, process: i.process, ...after },
        ...(requestId ? { requestId } : {}),
      },
      clock,
    );

  const announce = (tx: Tx, i: ApprovalInstance, step: ApprovalStep, cause: Cause) =>
    enqueueEvent(
      tx,
      ApprovalStepOpenedV1,
      {
        data: {
          approvalId: i.id,
          stepId: step.id,
          process: i.process,
          subjectType: i.subjectType,
          subjectId: i.subjectId,
          stage: step.stage,
          stages: i.stages,
          need: step.need,
          permissions: [
            ...new Set(
              [
                ...step.approvers,
                ...(cause === 'escalated' && step.escalateTo ? [step.escalateTo] : []),
              ].flatMap((a) => ('permission' in a ? [a.permission] : [])),
            ),
          ],
          staffIds: [
            ...new Set(
              [
                ...step.approvers,
                ...(cause === 'escalated' && step.escalateTo ? [step.escalateTo] : []),
              ].flatMap((a) => ('staff' in a ? a.staff : [])),
            ),
          ],
          fallback: step.fallback,
          amountPaise: i.amountPaise === null ? null : i.amountPaise.toString(),
          dueAt: step.dueAt!.toISOString(),
          cause,
        },
        producer: 'core-api',
      },
      clock,
    );

  /** Opens step `stage` of an approval, announced. */
  async function openStep(tx: Tx, i: ApprovalInstance, stage: number): Promise<ApprovalStep> {
    const [waiting] = await tx
      .select()
      .from(approvalSteps)
      .where(and(eq(approvalSteps.instanceId, i.id), eq(approvalSteps.stage, stage)));
    STEP.assert(waiting!.status, 'open');
    const now = clock.now();
    const [opened] = await tx
      .update(approvalSteps)
      .set({ status: 'open', openedAt: now, dueAt: dueAfter(now, waiting!.slaHours) })
      .where(eq(approvalSteps.id, waiting!.id))
      .returning();
    await announce(tx, i, opened!, 'opened');
    return opened!;
  }

  /** Ends approvals that no longer fit, and their steps not decided. */
  async function endIn(
    tx: Tx,
    ids: string[],
    status: 'stale' | 'withdrawn',
    by: string,
    reason: string,
  ) {
    if (ids.length === 0) return;
    await tx
      .update(approvalInstances)
      .set({ status, closedBy: by, closedAt: clock.now(), closedReason: reason })
      .where(
        and(
          inArray(approvalInstances.id, ids),
          inArray(approvalInstances.status, ['open', 'approved']),
        ),
      );
    await tx
      .update(approvalSteps)
      .set({ status: 'cancelled' })
      .where(
        and(
          inArray(approvalSteps.instanceId, ids),
          inArray(approvalSteps.status, ['waiting', 'open']),
        ),
      );
  }

  /**
   * Opens an approval in its own transaction: the module's transaction is refused (so nothing of
   * the transition is made) and the approval must outlive it. Earlier approvals of the subject
   * for another request become stale.
   */
  async function open(
    request: ApprovalRequest,
    policy: ReturnType<typeof policyOf>,
    matched: NonNullable<ReturnType<typeof matchRule>>,
    staleIds: string[],
  ): Promise<ApprovalInstance> {
    const excluded = [...new Set(request.excluded ?? [])];
    const plans = planSteps(matched.rule, { requestedBy: request.requestedBy, excluded });
    const now = clock.now();
    try {
      return await db.transaction(async (tx) => {
        await endIn(tx, staleIds, 'stale', 'system', 'The record or the request changed since.');
        const [instance] = await tx
          .insert(approvalInstances)
          .values({
            id: newId('apr'),
            process: request.process.process,
            subjectType: request.process.subjectType,
            subjectId: request.subjectId,
            stamp: request.stamp,
            payload: { ...(request.payload ?? {}) },
            amountPaise: request.facts.amountPaise ?? null,
            city: request.facts.city ?? null,
            pincode: request.facts.pincode ?? null,
            policyItemId: policy.itemId,
            policyRevision: policy.revision,
            ruleIndex: matched.index,
            ruleLabel: matched.rule.label ?? null,
            stages: plans.length,
            currentStage: 1,
            status: 'open',
            requestedBy: request.requestedBy,
            requestedAt: now,
            excluded,
          })
          .returning();
        await tx.insert(approvalSteps).values(
          plans.map((p) => ({
            id: newId('aps'),
            instanceId: instance!.id,
            stage: p.stage,
            status: 'waiting' as const,
            label: p.label,
            need: p.need,
            approvers: p.of,
            constraints: p.constraints,
            slaHours: p.slaHours,
            onBreach: p.onBreach,
            escalateTo: p.escalateTo,
            fallback: p.fallback,
            approvals: [],
          })),
        );
        await audit(
          tx,
          request.requestedBy,
          'opened',
          instance!,
          {
            stages: plans.length,
            rule: matched.index,
            policyRevision: policy.revision,
            fallback: plans.some((p) => p.fallback),
          },
          request.requestId,
        );
        await openStep(tx, instance!, 1);
        return instance!;
      });
    } catch (error) {
      // The same request made at the same moment opened it first.
      if (isUniqueViolation(error)) throw approvalPending({ process: request.process.process });
      throw error;
    }
  }

  const gate: ApprovalGate['gate'] = async (tx, request) => {
    processOf(request.process.process);
    const live = await tx
      .select()
      .from(approvalInstances)
      .where(
        and(
          eq(approvalInstances.process, request.process.process),
          eq(approvalInstances.subjectId, request.subjectId),
          inArray(approvalInstances.status, ['open', 'approved']),
        ),
      );
    const same = live.find((i) => i.stamp === request.stamp);
    if (same?.status === 'approved') {
      // Its approvers said yes to exactly this: used up with the transition, in its transaction.
      const [done] = await tx
        .update(approvalInstances)
        .set({ status: 'done', closedBy: request.requestedBy, closedAt: clock.now() })
        .where(and(eq(approvalInstances.id, same.id), eq(approvalInstances.status, 'approved')))
        .returning();
      if (!done) {
        // Used up (or ended) by a request at the same moment: never a second approval for it.
        throw new AppError('APPROVAL_DECIDED', 409, 'This was carried out meanwhile; reload.');
      }
      await audit(tx, request.requestedBy, 'carried_out', done, {}, request.requestId);
      return;
    }
    if (same?.status === 'open') throw approvalPending(details(same));
    const policy = policyOf(request.process);
    const matched = matchRule(policy.body, request.facts);
    // No rule, or a band with no stage: the coded approver alone, as before (C10).
    if (!matched || matched.rule.stages.length === 0) return;
    const opened = await open(
      request,
      policy,
      matched,
      live.filter((i) => i.id !== same?.id).map((i) => i.id),
    );
    throw approvalOpened(details(opened));
  };

  const held: ApprovalGate['held'] = (process: ApprovalProcess, subject: Column | SQL) =>
    sql`exists (select 1 from ${approvalInstances} where ${approvalInstances.process} = ${process.process} and ${approvalInstances.subjectId} = ${subject} and ${approvalInstances.status} in ('open', 'rejected'))`;

  const stages: ApprovalGate['stages'] = (process, facts) => {
    processOf(process.process);
    return matchRule(policyOf(process).body, facts)?.rule.stages.length ?? 0;
  };

  async function stepsOf(exec: Db | Tx, ids: readonly string[]): Promise<ApprovalStep[]> {
    if (ids.length === 0) return [];
    return exec
      .select()
      .from(approvalSteps)
      .where(inArray(approvalSteps.instanceId, [...ids]))
      .orderBy(asc(approvalSteps.instanceId), asc(approvalSteps.stage));
  }

  const toDecide = (step: ApprovalStep): StepToDecide => ({
    need: step.need,
    of: step.approvers,
    constraints: step.constraints,
    escalateTo: step.escalateTo,
    escalated: step.escalatedAt !== null,
    approvals: step.approvals,
  });
  const approvalToDecide = (
    i: ApprovalInstance,
    steps: readonly ApprovalStep[],
  ): ApprovalToDecide => ({
    requestedBy: i.requestedBy,
    excluded: i.excluded,
    earlier: steps
      .filter((s) => s.instanceId === i.id && s.stage < i.currentStage)
      .flatMap((s) => s.approvals.flatMap((d) => (d.for ? [d.by, d.for] : [d.by]))),
    city: i.city,
  });

  /** Carries an approved request out; a refusal ends it `failed`, an outage leaves it to retry. */
  async function carry(instance: ApprovalInstance, actor: ApprovalActor): Promise<void> {
    if (!deps.carryOut) return;
    try {
      await deps.carryOut(instance, { id: actor.id, requestId: actor.requestId });
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) {
        // Still `approved`: the requester's repeat of the request carries it out.
        if (logger)
          logger.error({ err: error, approvalId: instance.id }, 'approval carry-out failed');
        return;
      }
      // Narrowed once, so the transaction's callback reads it as an AppError.
      const refused: AppError = error;
      await db.transaction(async (tx) => {
        const [failed] = await tx
          .update(approvalInstances)
          .set({
            status: 'failed',
            closedBy: actor.id,
            closedAt: clock.now(),
            closedReason: `${refused.code}: ${refused.message}`.slice(0, 500),
          })
          .where(
            and(eq(approvalInstances.id, instance.id), eq(approvalInstances.status, 'approved')),
          )
          .returning();
        if (failed)
          await audit(tx, actor.id, 'failed', failed, { code: refused.code }, actor.requestId);
      });
    }
  }

  async function view(id: string): Promise<ApprovalView> {
    const [instance] = await db
      .select()
      .from(approvalInstances)
      .where(eq(approvalInstances.id, id));
    if (!instance) throw notFound();
    return { instance, steps: await stepsOf(db, [id]) };
  }

  /** One step decided, in its transaction; the last approval then carries the transition out. */
  async function decide(
    stepId: string,
    input: { decision: 'approve' | 'reject'; note?: string | undefined },
    actor: ApprovalActor,
  ): Promise<ApprovalView> {
    const note = input.note?.trim() || null;
    if (input.decision === 'reject' && !note) {
      throw new AppError('NOTE_REQUIRED', 422, 'Say why, for the one who asked.');
    }
    const outcome = await db.transaction(async (tx) => {
      const [found] = await tx.select().from(approvalSteps).where(eq(approvalSteps.id, stepId));
      if (!found) throw notFound();
      const [instance] = await tx
        .select()
        .from(approvalInstances)
        .where(eq(approvalInstances.id, found.instanceId))
        .for('update');
      const [step] = await tx
        .select()
        .from(approvalSteps)
        .where(eq(approvalSteps.id, stepId))
        .for('update');
      if (instance!.status !== 'open' || step!.status !== 'open') throw decided();
      const steps = await stepsOf(tx, [instance!.id]);
      const mine = (await delegations.activeTo(tx, actor.id)).filter(
        (d) => d.process === null || d.process === instance!.process,
      );
      const who = decideAs(actor, toDecide(step!), approvalToDecide(instance!, steps), mine);
      if ('refused' in who) throw refusalError(who.refused);
      const now = clock.now();
      const decision = { by: who.by, for: who.for, at: now.toISOString(), note };
      if (input.decision === 'reject') {
        await tx
          .update(approvalSteps)
          .set({
            status: 'rejected',
            decidedAt: now,
            decidedBy: actor.id,
            note,
            approvals: [...step!.approvals, decision],
          })
          .where(eq(approvalSteps.id, stepId));
        APPROVAL.assert(instance!.status, 'rejected');
        const [rejected] = await tx
          .update(approvalInstances)
          .set({ status: 'rejected', closedBy: actor.id, closedAt: now, closedReason: note })
          .where(eq(approvalInstances.id, instance!.id))
          .returning();
        await tx
          .update(approvalSteps)
          .set({ status: 'cancelled' })
          .where(
            and(eq(approvalSteps.instanceId, instance!.id), eq(approvalSteps.status, 'waiting')),
          );
        await audit(
          tx,
          actor.id,
          'rejected',
          rejected!,
          { stage: step!.stage, for: who.for },
          actor.requestId,
        );
        return { instance: rejected!, carry: false };
      }
      const approvals = [...step!.approvals, decision];
      const complete = approvals.length >= step!.need;
      await tx
        .update(approvalSteps)
        .set(
          complete
            ? { approvals, status: 'approved', decidedAt: now, decidedBy: actor.id, note }
            : { approvals },
        )
        .where(eq(approvalSteps.id, stepId));
      await audit(
        tx,
        actor.id,
        'step_approved',
        instance!,
        { stage: step!.stage, for: who.for },
        actor.requestId,
      );
      if (!complete) return { instance: instance!, carry: false };
      if (step!.stage < instance!.stages) {
        const [moved] = await tx
          .update(approvalInstances)
          .set({ currentStage: step!.stage + 1 })
          .where(eq(approvalInstances.id, instance!.id))
          .returning();
        await openStep(tx, moved!, step!.stage + 1);
        return { instance: moved!, carry: false };
      }
      APPROVAL.assert(instance!.status, 'approved');
      const [approved] = await tx
        .update(approvalInstances)
        .set({ status: 'approved' })
        .where(eq(approvalInstances.id, instance!.id))
        .returning();
      await audit(tx, actor.id, 'approved', approved!, {}, actor.requestId);
      return { instance: approved!, carry: true };
    });
    if (outcome.carry) await carry(outcome.instance, actor);
    return view(outcome.instance.id);
  }

  return {
    gate,
    held,
    stages,
    /** The gate alone, for the owning modules' dependencies. */
    asGate: (): ApprovalGate => ({ gate, held, stages }),
    delegations,
    processes: () => [...byName.values()],
    /** The policy in force for a process (the shipped one when none is). */
    policyOf: (name: string) => policyOf(processOf(name)),
    view,
    decide,

    /** The one who asked takes it back while it is open (or an admin); the record stays. */
    async withdraw(id: string, actor: ApprovalActor): Promise<ApprovalView> {
      await db.transaction(async (tx) => {
        const [i] = await tx
          .select()
          .from(approvalInstances)
          .where(eq(approvalInstances.id, id))
          .for('update');
        const admin = actor.permissions.includes('approvals:policies:manage');
        if (!i || (i.requestedBy !== actor.id && !admin)) throw notFound();
        if (i.status !== 'open') throw decided();
        await endIn(tx, [i.id], 'withdrawn', actor.id, 'Withdrawn.');
        await audit(tx, actor.id, 'withdrawn', i, {}, actor.requestId);
      });
      return view(id);
    },

    /**
     * Steps past their SLA, once each: escalated where the stage says so (its `escalateTo` may
     * then decide too), announced either way.
     */
    async sweep(): Promise<number> {
      const due = await db
        .select({ id: approvalSteps.id })
        .from(approvalSteps)
        .where(
          and(
            eq(approvalSteps.status, 'open'),
            isNull(approvalSteps.breachedAt),
            lte(approvalSteps.dueAt, clock.now()),
          ),
        )
        .orderBy(asc(approvalSteps.dueAt))
        .limit(SWEEP_BATCH);
      let swept = 0;
      for (const { id } of due) {
        swept += await db.transaction(async (tx) => {
          const [step] = await tx
            .select()
            .from(approvalSteps)
            .where(
              and(
                eq(approvalSteps.id, id),
                eq(approvalSteps.status, 'open'),
                isNull(approvalSteps.breachedAt),
              ),
            )
            .for('update');
          if (!step) return 0;
          const now = clock.now();
          const escalate = step.onBreach === 'escalate_to' && step.escalateTo !== null;
          const [breached] = await tx
            .update(approvalSteps)
            .set({ breachedAt: now, ...(escalate ? { escalatedAt: now } : {}) })
            .where(eq(approvalSteps.id, id))
            .returning();
          const [i] = await tx
            .select()
            .from(approvalInstances)
            .where(eq(approvalInstances.id, step.instanceId));
          await announce(tx, i!, breached!, escalate ? 'escalated' : 'breached');
          await audit(tx, 'system', escalate ? 'step_escalated' : 'step_breached', i!, {
            stage: step.stage,
          });
          return 1;
        });
      }
      return swept;
    },

    /**
     * The open steps a person may decide now, themselves or for someone, soonest due first, each
     * with whom the decision would be recorded for (`decideAs`'s answer; null: themselves). SQL
     * narrows to steps naming them or someone who delegated to them (`namingAny`); `decideAs`
     * decides each row; pages are read until the queue is full or the open steps run out.
     */
    async mine(person: ApprovalPerson): Promise<(ApprovalView & { decidesFor: string | null })[]> {
      const given = await delegations.activeTo(db, person.id);
      const naming = namingAny([
        { ...person, process: null },
        ...given.map((d) => ({
          id: d.delegatorId,
          permissions: d.permissions,
          cities: d.cities,
          process: d.process,
        })),
      ]);
      const found: (ApprovalView & { decidesFor: string | null })[] = [];
      let after: { dueAt: Date; id: string } | null = null;
      for (let page = 0; page < QUEUE_PAGES && found.length < QUEUE_LIMIT; page += 1) {
        const rows: {
          step: typeof approvalSteps.$inferSelect;
          instance: typeof approvalInstances.$inferSelect;
        }[] = await db
          .select({ step: approvalSteps, instance: approvalInstances })
          .from(approvalSteps)
          .innerJoin(approvalInstances, eq(approvalInstances.id, approvalSteps.instanceId))
          .where(
            and(
              eq(approvalSteps.status, 'open'),
              eq(approvalInstances.status, 'open'),
              naming,
              after === null ? undefined : afterStep(after),
            ),
          )
          .orderBy(asc(approvalSteps.dueAt), asc(approvalSteps.id))
          .limit(QUEUE_PAGE);
        const steps = await stepsOf(db, [...new Set(rows.map((r) => r.instance.id))]);
        for (const { step, instance } of rows) {
          const mine = given.filter((d) => d.process === null || d.process === instance.process);
          const decided = decideAs(person, toDecide(step), approvalToDecide(instance, steps), mine);
          if ('refused' in decided) continue;
          found.push({
            instance,
            steps: steps.filter((s) => s.instanceId === instance.id),
            decidesFor: decided.for,
          });
        }
        const last: typeof approvalSteps.$inferSelect | undefined = rows[rows.length - 1]?.step;
        // An open step always has a due time (approval_steps_ck); without one the pages end.
        if (rows.length < QUEUE_PAGE || !last?.dueAt) break;
        after = { dueAt: last.dueAt, id: last.id };
      }
      return found.slice(0, QUEUE_LIMIT);
    },

    /**
     * A person's own requests, with their steps (R3-27): those still open or approved, and those
     * closed in the last 30 days, newest first.
     */
    async requested(personId: string): Promise<ApprovalView[]> {
      const since = new Date(clock.now().getTime() - REPLAY_DAYS * DAY_MS);
      const rows = await db
        .select()
        .from(approvalInstances)
        .where(
          and(
            eq(approvalInstances.requestedBy, personId),
            or(
              inArray(approvalInstances.status, ['open', 'approved']),
              gte(approvalInstances.closedAt, since),
            ),
          ),
        )
        .orderBy(desc(approvalInstances.requestedAt))
        .limit(REQUESTS_LIMIT);
      const steps = await stepsOf(
        db,
        rows.map((r) => r.id),
      );
      return rows.map((instance) => ({
        instance,
        steps: steps.filter((s) => s.instanceId === instance.id),
      }));
    },

    /**
     * The 30-day replay (§10.2, R3-27): the process's approvals of the last 30 days re-decided
     * under a draft body, read only (approval-replay.ts says what it can and cannot tell). Its
     * samples are the viewer's cities' alone (cities.md C7).
     */
    async replay(name: string, body: ApprovalPolicyBody, viewer: ApprovalPerson) {
      const process = byName.get(name);
      if (!process) throw new AppError('NOT_FOUND', 404, 'No such approval process.');
      const until = clock.now();
      const since = new Date(until.getTime() - REPLAY_DAYS * DAY_MS);
      const shown = (a: { city: string | null }) => approvalInCities(viewer.cities, a.city);
      // The facts the replay reads, never the payloads; bounded in rows and in time.
      const rows = await db.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local statement_timeout = '${REPLAY_TIMEOUT}'`));
        return tx
          .select({
            id: approvalInstances.id,
            requestedAt: approvalInstances.requestedAt,
            amountPaise: approvalInstances.amountPaise,
            city: approvalInstances.city,
            status: approvalInstances.status,
            ruleLabel: approvalInstances.ruleLabel,
            stages: approvalInstances.stages,
          })
          .from(approvalInstances)
          .where(
            and(eq(approvalInstances.process, name), gte(approvalInstances.requestedAt, since)),
          )
          .orderBy(desc(approvalInstances.requestedAt))
          .limit(REPLAY_LIMIT + 1);
      });
      return {
        process: name,
        since,
        until,
        truncated: rows.length > REPLAY_LIMIT,
        // Facts the process does not give; custom fields are checked when it is drafted.
        problems: policyProblems(body, process, () => true),
        ...replayPolicy(body, rows.slice(0, REPLAY_LIMIT), shown),
      };
    },

    /** Whether a person may see an approval: they asked, decided, may decide, or administer. */
    async visibleTo(v: ApprovalView, person: ApprovalPerson): Promise<boolean> {
      if (v.instance.requestedBy === person.id) return true;
      const administers = person.permissions.some(
        (p) => p === 'approvals:policies:manage' || p === 'customise:read',
      );
      // Administering approvals reads every approval in the person's cities only (cities.md C7).
      if (administers && approvalInCities(person.cities, v.instance.city)) return true;
      if (v.steps.some((s) => s.approvals.some((d) => d.by === person.id || d.for === person.id))) {
        return true;
      }
      const current = v.steps.find((s) => s.status === 'open');
      if (!current) return false;
      const given = (await delegations.activeTo(db, person.id)).filter(
        (d) => d.process === null || d.process === v.instance.process,
      );
      return !(
        'refused' in
        decideAs(person, toDecide(current), approvalToDecide(v.instance, v.steps), given)
      );
    },
  };
}

export type Approvals = ReturnType<typeof createApprovals>;
