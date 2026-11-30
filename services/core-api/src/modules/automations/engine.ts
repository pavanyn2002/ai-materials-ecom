// The automations engine (docs/design/adaptability.md §6.3, D-ADAPT-11): rules in force start on
// an allow-listed event core-api's inbox hands over (in the consumer's transaction) or on their
// schedule's slot, check their condition, and run their actions once per (rule, event or slot).
// One pass: every event an action causes carries `causedBy` (withEventCause) and starts nothing.
// Budgets per rule and for the deployment, counted under one lock, so two consumers cannot both
// pass the last run. Each action runs in its own savepoint: one failing never undoes or blocks
// the others; calls outside (webhooks, Comms) are queued in the run's transaction and sent later.
import type { KnownEvent } from '@platform/contracts';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { withEventCause, type Db, type Tx } from '@platform/outbox';
import { and, count, eq, gt, ne, sql } from 'drizzle-orm';
import type { CustomiseReader, InForceItem } from '../customise';
import { webhookBody } from './webhook-signing';
import type { SettingsReader } from '../settings';
import { evaluate, pathsOf, valueAt, type Facts } from './expression';
import {
  AUTOMATION,
  isCoreField,
  isTriggerEvent,
  needsRecord,
  WEBHOOK_ENDPOINT,
  type Action,
  type AutomationBody,
} from './kinds';
import type {
  AutomationActor,
  AutomationPorts,
  AutomationRecord,
  NotifyTarget,
  RecordRef,
} from './ports';
import { latestSlot, parseCron } from './schedule';
import {
  automationDeliveries,
  automationRuns,
  opsTasks,
  type ActionOutcome,
  type RunStatus,
} from './schema';
import { RULE_RUNS_PER_HOUR, RUNS_PER_HOUR } from './settings';

/** The lock budgets are counted under (a transaction's advisory lock). */
export const BUDGET_LOCK = 'core-api.automations.budget';
const HOUR_MS = 3_600_000;
const IST_OFFSET_MS = 330 * 60_000;

export interface EngineDeps {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'active' | 'at'>;
  settings: SettingsReader;
  ports: AutomationPorts;
  logger?: Logger | false | undefined;
}

/** What started a run. */
export interface Trigger {
  kind: 'event' | 'schedule';
  /** The event's id, or `schedule:<slot>`. */
  id: string;
  eventType: string | null;
  occurredAt: Date;
  data: Readonly<Record<string, unknown>>;
  ref: RecordRef | null;
}

type Rule = InForceItem<AutomationBody>;

interface RunContext {
  rule: Rule;
  runId: string;
  trigger: Trigger;
  record: AutomationRecord | null;
  facts: Facts;
  actor: AutomationActor;
}

const codeOf = (error: unknown): string =>
  error instanceof AppError
    ? error.code
    : (((error as { code?: unknown }).code as string | undefined) ?? 'error');

const asId = (value: unknown, prefix: string): string | null =>
  typeof value === 'string' && value.startsWith(`${prefix}_`) ? value : null;

/** The event's own facts: what it is and when (IST hour and weekday for schedules' conditions). */
export function eventFacts(trigger: Trigger): Record<string, unknown> {
  const ist = new Date(trigger.occurredAt.getTime() + IST_OFFSET_MS);
  return {
    id: trigger.id,
    type: trigger.eventType ?? 'schedule',
    occurredAt: trigger.occurredAt.toISOString(),
    hourIst: ist.getUTCHours(),
    weekdayIst: ist.getUTCDay(),
  };
}

export const recordFacts = (r: AutomationRecord): Record<string, unknown> => ({
  type: r.type,
  id: r.id,
  state: r.state,
  serviceCode: r.serviceCode,
  city: r.city,
  custom: r.custom,
});

/** A rule needs its record when its condition reads it or an action works on it. */
export const ruleNeedsRecord = (body: AutomationBody): boolean =>
  (body.if !== undefined && pathsOf(body.if).some((p) => p.startsWith('record.'))) ||
  body.then.some(needsRecord);

/** The outcome of a run from its actions' outcomes. */
export function runStatus(
  outcomes: readonly ActionOutcome[],
): Exclude<RunStatus, 'running' | 'budget_exceeded'> {
  const failed = outcomes.filter((o) => o.outcome === 'failed').length;
  if (failed === 0) return 'done';
  return failed === outcomes.length ? 'failed' : 'partial';
}

/** Round robin's pick: the person after the last, by the rule's earlier runs. */
export const roundRobin = (staff: readonly string[], earlierRuns: number): string =>
  staff[earlierRuns % staff.length]!;

/** Least open's pick: the fewest open, the first listed on a tie. */
export function leastOpen(staff: readonly string[], open: ReadonlyMap<string, number>): string {
  return staff.reduce((best, id) => ((open.get(id) ?? 0) < (open.get(best) ?? 0) ? id : best));
}

/** The people a notification goes to, from the record or else the event's own ids. */
export function targetsOf(
  action: Extract<Action, { type: 'notify' }>,
  record: AutomationRecord | null,
  data: Readonly<Record<string, unknown>>,
): NotifyTarget[] {
  const refs = action.to.flatMap((r): NotifyTarget[] => {
    const one = (id: string | null) => (id ? [{ ref: id }] : []);
    switch (r.kind) {
      case 'customer':
        return one(record?.customerId ?? asId(data.customerId, 'usr'));
      case 'vendor':
        return one(record?.vendorOrgId ?? asId(data.vendorOrgId, 'org'));
      case 'assignee':
        return one(record?.assigneeId ?? asId(data.assignedTo, 'usr'));
      case 'staff':
        return r.userIds.map((ref) => ({ ref }));
      case 'list':
        return [{ list: r.list }];
    }
  });
  const seen = new Set<string>();
  return refs.filter((t) => {
    const key = 'ref' in t ? t.ref : `list:${t.list}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function createEngine(deps: EngineDeps) {
  const { db, clock, reader, settings, ports, logger } = deps;

  const warn = (fields: object, message: string) => {
    if (logger) logger.warn(fields, message);
  };

  const takeBudgetLock = (tx: Tx) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${BUDGET_LOCK}, 0))`);

  /** A template's variables: literals, or facts by path (never a custom field's value). */
  function variablesOf(
    action: Extract<Action, { type: 'notify' }>,
    facts: Facts,
  ): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(action.variables).map(([name, v]) => {
        if (typeof v !== 'object') return [name, v];
        if (v.path.startsWith('record.custom')) return [name, null];
        const value = valueAt(facts, v.path);
        return [name, value === undefined || typeof value === 'object' ? null : value];
      }),
    );
  }

  async function queue(
    tx: Tx,
    ctx: RunContext,
    index: number,
    kind: 'webhook' | 'notify',
    target: string,
    payload: Record<string, unknown>,
  ) {
    const now = clock.now();
    await tx.insert(automationDeliveries).values({
      id: newId('awd'),
      runId: ctx.runId,
      ruleKey: ctx.rule.key,
      actionIndex: index,
      kind,
      target,
      payload,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
    });
  }

  /** One action, in its savepoint; what it did, as a code. */
  async function perform(
    tx: Tx,
    action: Action,
    index: number,
    ctx: RunContext,
  ): Promise<ActionOutcome> {
    const done: ActionOutcome = { type: action.type, outcome: 'done' };
    const skipped = (code: string): ActionOutcome => ({
      type: action.type,
      outcome: 'skipped',
      code,
    });
    const { record } = ctx;
    switch (action.type) {
      case 'create_task': {
        const now = clock.now();
        const assignee = action.assignee;
        await tx.insert(opsTasks).values({
          id: newId('otk'),
          title: action.title,
          recordType: ctx.trigger.ref?.type ?? null,
          recordId: ctx.trigger.ref?.id ?? null,
          assigneeUserId: assignee.kind === 'staff' ? assignee.userId : null,
          assigneePermission: assignee.kind === 'permission' ? assignee.permission : null,
          city:
            assignee.kind === 'permission'
              ? assignee.city === 'record'
                ? (record?.city ?? null)
                : (assignee.city ?? null)
              : null,
          dueAt: new Date(now.getTime() + action.dueInHours * HOUR_MS),
          status: 'open',
          ruleKey: ctx.rule.key,
          runId: ctx.runId,
          createdAt: now,
        });
        return done;
      }
      case 'set_field': {
        if (!record) return skipped('no_record');
        if (isCoreField(action.field)) {
          if (!ports.isTarget('lead', record)) return skipped('not_a_lead');
          const at = new Date(clock.now().getTime() + Number(action.value) * HOUR_MS);
          await ports.followUp(tx, record, at, ctx.actor);
          return done;
        }
        if (action.field.split('.')[0] !== record.type) return skipped('other_record_type');
        await ports.writeField(tx, { record, field: action.field, value: action.value }, ctx.actor);
        return done;
      }
      case 'assign': {
        if (!record || !ports.isTarget(action.target, record)) return skipped('no_record');
        let userId = action.staff[0]!;
        if (action.strategy === 'round_robin') {
          const [row] = await tx
            .select({ n: count() })
            .from(automationRuns)
            .where(
              and(
                eq(automationRuns.ruleKey, ctx.rule.key),
                ne(automationRuns.id, ctx.runId),
                ne(automationRuns.status, 'budget_exceeded'),
              ),
            );
          userId = roundRobin(action.staff, row?.n ?? 0);
        } else if (action.strategy === 'least_open') {
          userId = leastOpen(action.staff, await ports.openCounts(tx, action.target, action.staff));
        }
        await ports.assign(
          tx,
          { target: action.target, record, userId, team: action.team },
          ctx.actor,
        );
        return done;
      }
      case 'notify': {
        const targets = targetsOf(action, ctx.record, ctx.trigger.data);
        if (targets.length === 0) return skipped('no_recipient');
        await queue(tx, ctx, index, 'notify', action.template, {
          templateKey: action.template,
          targets,
          variables: variablesOf(action, ctx.facts),
        });
        return { type: action.type, outcome: 'queued' } as const;
      }
      case 'call_webhook': {
        if (!reader.at(WEBHOOK_ENDPOINT, action.endpoint)) {
          return { type: action.type, outcome: 'failed', code: 'endpoint_not_in_force' } as const;
        }
        const { trigger } = ctx;
        await queue(
          tx,
          ctx,
          index,
          'webhook',
          action.endpoint,
          webhookBody({
            eventId: trigger.kind === 'event' ? trigger.id : ctx.runId,
            type: trigger.eventType ?? 'automation.schedule',
            createdAt: trigger.occurredAt,
            data: {
              rule: ctx.rule.key,
              run: ctx.runId,
              record: trigger.ref,
              event: trigger.data,
            },
          }),
        );
        return { type: action.type, outcome: 'queued' } as const;
      }
    }
  }

  /** An action marked as the rule's cause, in a savepoint; a failure is its outcome, not the run's. */
  async function act(
    tx: Tx,
    action: Action,
    index: number,
    ctx: RunContext,
  ): Promise<ActionOutcome> {
    const cause = { kind: 'automation' as const, rule: ctx.rule.key, run: ctx.runId };
    try {
      return await withEventCause(cause, () =>
        tx.transaction((savepoint) => perform(savepoint, action, index, ctx)),
      );
    } catch (error) {
      warn(
        { err: error, rule: ctx.rule.key, run: ctx.runId, action: index },
        'automation action failed',
      );
      return { type: action.type, outcome: 'failed', code: codeOf(error) };
    }
  }

  /**
   * One rule on one trigger, in the caller's transaction: the condition, then once per (rule,
   * trigger) under the budget lock, then each action. True when the rule ran (or was over budget).
   */
  async function runRule(
    tx: Tx,
    rule: Rule,
    trigger: Trigger,
    loadRecord: () => Promise<AutomationRecord | null>,
  ): Promise<boolean> {
    const record = ruleNeedsRecord(rule.body) ? await loadRecord() : null;
    const facts: Facts = {
      data: trigger.data,
      event: eventFacts(trigger),
      record: record ? recordFacts(record) : null,
    };
    if (rule.body.if && !evaluate(rule.body.if, facts)) return false;
    await takeBudgetLock(tx);
    const now = clock.now();
    const runId = newId('aru');
    const [inserted] = await tx
      .insert(automationRuns)
      .values({
        id: runId,
        ruleKey: rule.key,
        ruleItemId: rule.itemId,
        ruleRevision: rule.revision,
        trigger: trigger.kind,
        triggerId: trigger.id,
        eventType: trigger.eventType,
        recordType: trigger.ref?.type ?? null,
        recordId: trigger.ref?.id ?? null,
        status: 'running',
        actions: [],
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: automationRuns.id });
    // Once per (rule, event or slot): the inbox's own dedupe aside, a replay acts on nothing.
    if (!inserted) return false;
    const since = new Date(now.getTime() - HOUR_MS);
    const counted = (ruleKey?: string) =>
      tx
        .select({ n: count() })
        .from(automationRuns)
        .where(
          and(
            gt(automationRuns.createdAt, since),
            ne(automationRuns.id, runId),
            ne(automationRuns.status, 'budget_exceeded'),
            ruleKey ? eq(automationRuns.ruleKey, ruleKey) : undefined,
          ),
        );
    const [[all], [mine]] = await Promise.all([counted(), counted(rule.key)]);
    const ruleLimit = Math.min(
      rule.body.maxRunsPerHour ?? settings.at(RULE_RUNS_PER_HOUR),
      settings.at(RULE_RUNS_PER_HOUR),
    );
    if ((all?.n ?? 0) >= settings.at(RUNS_PER_HOUR) || (mine?.n ?? 0) >= ruleLimit) {
      await tx
        .update(automationRuns)
        .set({ status: 'budget_exceeded', finishedAt: now })
        .where(eq(automationRuns.id, runId));
      warn({ rule: rule.key, run: runId }, 'automation over its budget');
      return true;
    }
    const ctx: RunContext = {
      rule,
      runId,
      trigger,
      record,
      facts,
      actor: { type: 'system', id: `automation:${rule.key}`, requestId: runId },
    };
    const outcomes: ActionOutcome[] = [];
    for (const [index, action] of rule.body.then.entries()) {
      outcomes.push(await act(tx, action, index, ctx));
    }
    await tx
      .update(automationRuns)
      .set({ status: runStatus(outcomes), actions: outcomes, finishedAt: clock.now() })
      .where(eq(automationRuns.id, runId));
    return true;
  }

  /**
   * The record of a trigger, read once however many rules ask; a failed read is not kept, so the
   * next rule (in its own savepoint) reads again.
   */
  const recordLoader = (tx: Tx, ref: RecordRef | null) => {
    let loaded: Promise<AutomationRecord | null> | undefined;
    return () => {
      if (!ref) return Promise.resolve(null);
      loaded ??= ports.loadRecord(tx, ref).catch((error: unknown) => {
        loaded = undefined;
        throw error;
      });
      return loaded;
    };
  };

  const rulesInForce = (): Rule[] =>
    [...reader.active(AUTOMATION)].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  /** The rules in force on an event; none when it is not a trigger or an automation caused it. */
  const rulesOn = (event: KnownEvent): Rule[] =>
    !isTriggerEvent(event.type) || event.causedBy
      ? []
      : rulesInForce().filter(
          (r) => r.body.when.kind === 'event' && r.body.when.event === event.type,
        );

  /**
   * A rule that failed outside its actions (its savepoint rolled back): a `failed` run with no
   * actions, so the log shows it, in a savepoint of its own; when even that fails, the log line
   * the caller wrote is all there is. Never retried (the lane's call: dropped, not redone).
   */
  async function recordFailedRun(tx: Tx, rule: Rule, trigger: Trigger): Promise<void> {
    const now = clock.now();
    try {
      await tx.transaction(async (savepoint) => {
        await savepoint
          .insert(automationRuns)
          .values({
            id: newId('aru'),
            ruleKey: rule.key,
            ruleItemId: rule.itemId,
            ruleRevision: rule.revision,
            trigger: trigger.kind,
            triggerId: trigger.id,
            eventType: trigger.eventType,
            recordType: trigger.ref?.type ?? null,
            recordId: trigger.ref?.id ?? null,
            status: 'failed',
            actions: [],
            createdAt: now,
            finishedAt: now,
          })
          .onConflictDoNothing();
      });
    } catch (error) {
      warn(
        { rule: rule.key, trigger: trigger.id, code: codeOf(error) },
        'automation failed run not recorded',
      );
    }
  }

  return {
    runRule,

    /**
     * The budget lock, taken by the consumer before any other module's handling when the event
     * will start a rule: a transaction then never waits for it while holding row locks another
     * run's actions want (no deadlock). Re-entrant, so the run's own take is free.
     */
    async lockFor(event: KnownEvent, tx: Tx): Promise<void> {
      if (rulesOn(event).length > 0) await takeBudgetLock(tx);
    },

    /**
     * §6.3, in the consumer's transaction: an allow-listed event starts the rules on it, unless
     * an automation caused it. Each rule in its own savepoint: one failing outside its actions is
     * rolled back, logged and recorded as failed, and never undoes other modules' handling of the
     * event or sends it to the dead-letter queue. How many rules ran.
     */
    async handleEvent(event: KnownEvent, tx: Tx): Promise<number> {
      const rules = rulesOn(event);
      if (rules.length === 0) return 0;
      const trigger: Trigger = {
        kind: 'event',
        id: event.id,
        eventType: event.type,
        occurredAt: new Date(event.occurredAt),
        data: event.data as Record<string, unknown>,
        ref: ports.recordOf(event),
      };
      const load = recordLoader(tx, trigger.ref);
      let ran = 0;
      for (const rule of rules) {
        try {
          if (await tx.transaction((savepoint) => runRule(savepoint, rule, trigger, load))) {
            ran += 1;
          }
        } catch (error) {
          // Codes and ids only: an error's text may hold a record's values.
          warn({ rule: rule.key, event: event.id, code: codeOf(error) }, 'automation rule failed');
          await recordFailedRun(tx, rule, trigger);
        }
      }
      return ran;
    },

    /** Each scheduled rule's latest slot since it came into force, once (the job, every pass). */
    async runSchedules(): Promise<number> {
      const now = clock.now();
      let ran = 0;
      for (const rule of rulesInForce()) {
        if (rule.body.when.kind !== 'schedule') continue;
        const cron = parseCron(rule.body.when.cron);
        if (typeof cron === 'string') continue;
        const slot = latestSlot(cron, now, rule.validFrom);
        if (!slot) continue;
        const trigger: Trigger = {
          kind: 'schedule',
          id: `schedule:${slot.toISOString()}`,
          eventType: null,
          occurredAt: slot,
          data: {},
          ref: null,
        };
        const [seen] = await db
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(
            and(eq(automationRuns.ruleKey, rule.key), eq(automationRuns.triggerId, trigger.id)),
          );
        if (seen) continue;
        const didRun = await db.transaction((tx) => runRule(tx, rule, trigger, async () => null));
        if (didRun) ran += 1;
      }
      return ran;
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
