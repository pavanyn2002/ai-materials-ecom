// The 7-day dry run (docs/design/adaptability.md §6.3, §10.2; R3-29): a rule's body, saved or
// not, over what would have started it in the last seven days (the events core-api raised, kept in
// its outbox, since every allow-listed trigger is core-api's own; or its schedule's slots), with
// the condition evaluated and each action's outcome said, in a read-only transaction: nothing is
// written, sent or queued. Records are read as they are now, not as they were at the event, and
// the budget counted is the rule's own (other rules' runs are not replayed). A person's condition
// reads a custom field's values only when they may read the field (its staffRead and its record
// type's), so the matches never tell them what they could not see.
import type { KnownEvent } from '@platform/contracts';
import { AppError, type Clock } from '@platform/kernel';
import { outboxEvents, type Db, type Tx } from '@platform/outbox';
import { and, asc, count, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type { CustomiseReader } from '../customise';
import type { SettingsReader } from '../settings';
import {
  eventFacts,
  leastOpen,
  recordFacts,
  roundRobin,
  ruleNeedsRecord,
  runStatus,
  targetsOf,
  type Trigger,
} from './engine';
import { evaluate, pathsOf, type Facts } from './expression';
import { isCoreField, WEBHOOK_ENDPOINT, type Action, type AutomationBody } from './kinds';
import type { AutomationPorts, AutomationRecord, RecordRef } from './ports';
import { matches, parseCron } from './schedule';
import { automationRuns, type ActionOutcome, type RunStatus } from './schema';
import { RULE_RUNS_PER_HOUR } from './settings';

export const DRY_RUN_DAYS = 7;
/** At most this many events or slots are looked at; the answer says when there were more. */
export const MAX_EXAMINED = 2_000;
/** At most this many runs are listed; all are counted. */
export const MAX_LISTED = 50;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

type OpenCounts = ReadonlyMap<string, number>;

/** What an action would have done: the run log's outcome, and what it would have acted on. */
export interface DryAction extends ActionOutcome {
  /** The person assigned, the task's title, the field, the recipients' count or the endpoint. */
  detail?: string | undefined;
}

export interface DryRunItem {
  triggerId: string;
  eventType: string | null;
  occurredAt: Date;
  recordType: string | null;
  recordId: string | null;
  status: Exclude<RunStatus, 'running'>;
  actions: DryAction[];
}

export interface DryRun {
  from: Date;
  to: Date;
  trigger: 'event' | 'schedule';
  /** Events of the trigger's type (or schedule slots) in the window, up to MAX_EXAMINED. */
  examined: number;
  /** Events an automation's own action caused: they start nothing (one pass). */
  caused: number;
  /** Triggers whose condition held: the rule would have run (or been over its budget). */
  matched: number;
  overBudget: number;
  /** More than MAX_EXAMINED in the window: the oldest are looked at. */
  truncated: boolean;
  /** The first MAX_LISTED runs, oldest first. */
  runs: DryRunItem[];
}

/** Who asks for the dry run: their permissions decide which custom fields a condition may read. */
export interface DryRunViewer {
  permissions: readonly string[];
}

/** The custom fields' names a condition reads (`record.custom.<name>…`). */
export function customNamesOf(body: AutomationBody): string[] {
  if (!body.if) return [];
  const names = pathsOf(body.if).flatMap((p) => {
    const [root, part, name] = p.split('.');
    return root === 'record' && part === 'custom' && name ? [name] : [];
  });
  return [...new Set(names)];
}

export interface DryRunDeps {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'at'>;
  settings: SettingsReader;
  ports: AutomationPorts;
}

/** Whether a run at `at` is over the rule's budget, given the earlier runs that were not. */
export function overBudget(earlier: readonly number[], at: number, limit: number): boolean {
  return earlier.filter((t) => t > at - HOUR_MS && t <= at).length >= limit;
}

/** A schedule's slots in (from, to], oldest first, at most `most`; null when the cron is wrong. */
export function slotsBetween(cron: string, from: Date, to: Date, most: number): Date[] | null {
  const parsed = parseCron(cron);
  if (typeof parsed === 'string') return null;
  const slots: Date[] = [];
  const first = Math.ceil((from.getTime() + 1) / MINUTE_MS) * MINUTE_MS;
  for (let t = first; t <= to.getTime() && slots.length < most; t += MINUTE_MS) {
    const at = new Date(t);
    if (matches(parsed, at)) slots.push(at);
  }
  return slots;
}

/** The rule's limit an hour: its own when lower than the setting's. */
const ruleLimit = (body: AutomationBody, settings: SettingsReader) =>
  Math.min(body.maxRunsPerHour ?? settings.at(RULE_RUNS_PER_HOUR), settings.at(RULE_RUNS_PER_HOUR));

export function createDryRun(deps: DryRunDeps) {
  const { db, clock, reader, settings, ports } = deps;

  /** One action, as the engine would do it, without doing it. */
  async function predict(
    tx: Tx,
    action: Action,
    record: AutomationRecord | null,
    data: Readonly<Record<string, unknown>>,
    earlierRuns: number,
    openCounts: (target: 'lead' | 'ticket', staff: readonly string[]) => Promise<OpenCounts>,
  ): Promise<DryAction> {
    const done = (detail?: string): DryAction => ({ type: action.type, outcome: 'done', detail });
    const skipped = (code: string): DryAction => ({ type: action.type, outcome: 'skipped', code });
    switch (action.type) {
      case 'create_task':
        return done(action.title);
      case 'set_field':
        if (!record) return skipped('no_record');
        if (isCoreField(action.field)) {
          return ports.isTarget('lead', record) ? done(action.field) : skipped('not_a_lead');
        }
        if (action.field.split('.')[0] !== record.type) return skipped('other_record_type');
        return done(action.field);
      case 'assign': {
        if (!record || !ports.isTarget(action.target, record)) return skipped('no_record');
        if (action.strategy === 'round_robin') return done(roundRobin(action.staff, earlierRuns));
        if (action.strategy === 'least_open') {
          return done(leastOpen(action.staff, await openCounts(action.target, action.staff)));
        }
        return done(action.staff[0]);
      }
      case 'notify': {
        const targets = targetsOf(action, record, data);
        if (targets.length === 0) return skipped('no_recipient');
        return { type: action.type, outcome: 'queued', detail: String(targets.length) };
      }
      case 'call_webhook':
        return reader.at(WEBHOOK_ENDPOINT, action.endpoint)
          ? { type: action.type, outcome: 'queued', detail: action.endpoint }
          : { type: action.type, outcome: 'failed', code: 'endpoint_not_in_force' };
    }
  }

  /** The rule's runs so far (a saved rule's round robin goes on from them). */
  async function runsSoFar(tx: Tx, ruleKey: string | undefined): Promise<number> {
    if (!ruleKey) return 0;
    const [row] = await tx
      .select({ n: count() })
      .from(automationRuns)
      .where(
        and(eq(automationRuns.ruleKey, ruleKey), ne(automationRuns.status, 'budget_exceeded')),
      );
    return row?.n ?? 0;
  }

  /** What would have started the rule in the window: its events, or its schedule's slots. */
  async function triggersOf(
    tx: Tx,
    body: AutomationBody,
    from: Date,
    to: Date,
  ): Promise<{ triggers: Trigger[]; caused: number; truncated: boolean }> {
    if (body.when.kind === 'schedule') {
      const slots = slotsBetween(body.when.cron, from, to, MAX_EXAMINED + 1) ?? [];
      return {
        triggers: slots.slice(0, MAX_EXAMINED).map((slot): Trigger => ({
          kind: 'schedule',
          id: `schedule:${slot.toISOString()}`,
          eventType: null,
          occurredAt: slot,
          data: {},
          ref: null,
        })),
        caused: 0,
        truncated: slots.length > MAX_EXAMINED,
      };
    }
    const rows = await tx
      .select({ envelope: outboxEvents.envelope })
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.type, body.when.event),
          gte(outboxEvents.createdAt, from),
          lte(outboxEvents.createdAt, to),
        ),
      )
      .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id))
      .limit(MAX_EXAMINED + 1);
    const events = rows.slice(0, MAX_EXAMINED).map((r) => r.envelope as KnownEvent);
    // One pass: what an automation's action caused starts nothing, so it is not replayed either.
    const own = events.filter((e) => !e.causedBy);
    return {
      triggers: own.map((event): Trigger => ({
        kind: 'event',
        id: event.id,
        eventType: event.type,
        occurredAt: new Date(event.occurredAt),
        data: event.data as Record<string, unknown>,
        ref: ports.recordOf(event),
      })),
      caused: events.length - own.length,
      truncated: rows.length > MAX_EXAMINED,
    };
  }

  /**
   * Refuses a condition that reads a custom field of `recordType` the viewer may not read (none in
   * force counts as unreadable: a retired field's values stay on records). No viewer: trusted.
   */
  function readableCheck(body: AutomationBody, viewer: DryRunViewer | undefined) {
    const names = customNamesOf(body);
    const checked = new Set<string>();
    return (recordType: string) => {
      if (!viewer) return;
      for (const name of names) {
        const key = `${recordType}.${name}`;
        if (checked.has(key)) continue;
        if (!ports.mayReadField?.(key, viewer.permissions)) {
          throw new AppError(
            'FIELD_NOT_READABLE',
            403,
            'The condition reads a custom field you cannot read, so it cannot be dry-run.',
            { problems: [`record.custom.${name}: you cannot read ${key}`] },
          );
        }
        checked.add(key);
      }
    };
  }

  return {
    /**
     * §6.3: the rule over the last seven days, without side effects. `viewer`: the person asking,
     * whose condition reads only the custom fields they may read (unset: a trusted caller).
     */
    async run(body: AutomationBody, ruleKey?: string, viewer?: DryRunViewer): Promise<DryRun> {
      const to = clock.now();
      const from = new Date(to.getTime() - DRY_RUN_DAYS * DAY_MS);
      const limit = ruleLimit(body, settings);
      const mayRead = readableCheck(body, viewer);
      return db.transaction(async (tx) => {
        // Read only, and bounded: a slow read gives up rather than holding a connection.
        await tx.execute(sql`set transaction read only`);
        await tx.execute(sql`set local statement_timeout = '15s'`);
        const { triggers, caused, truncated } = await triggersOf(tx, body, from, to);
        let earlierRuns = await runsSoFar(tx, ruleKey);
        const records = new Map<string, Promise<AutomationRecord | null>>();
        const recordOf = (ref: RecordRef | null) => {
          if (!ref || !ruleNeedsRecord(body)) return Promise.resolve(null);
          const key = `${ref.type}:${ref.id}`;
          let loaded = records.get(key);
          if (!loaded) {
            loaded = ports.loadRecord(tx, ref);
            records.set(key, loaded);
          }
          return loaded;
        };
        // Nothing is written, so each person's open count is the same for every run: read once.
        const counts = new Map<string, Promise<OpenCounts>>();
        const openCounts = (target: 'lead' | 'ticket', staff: readonly string[]) => {
          const key = `${target}:${staff.join(',')}`;
          let read = counts.get(key);
          if (!read) {
            read = ports.openCounts(tx, target, staff);
            counts.set(key, read);
          }
          return read;
        };
        const ran: number[] = [];
        const runs: DryRunItem[] = [];
        let matched = 0;
        let over = 0;
        for (const trigger of triggers) {
          const record = await recordOf(trigger.ref);
          if (record) mayRead(record.type);
          const facts: Facts = {
            data: trigger.data,
            event: eventFacts(trigger),
            record: record ? recordFacts(record) : null,
          };
          if (body.if && !evaluate(body.if, facts)) continue;
          matched += 1;
          const at = trigger.occurredAt.getTime();
          const item = {
            triggerId: trigger.id,
            eventType: trigger.eventType,
            occurredAt: trigger.occurredAt,
            recordType: trigger.ref?.type ?? null,
            recordId: trigger.ref?.id ?? null,
          };
          if (overBudget(ran, at, limit)) {
            over += 1;
            if (runs.length < MAX_LISTED) {
              runs.push({ ...item, status: 'budget_exceeded', actions: [] });
            }
            continue;
          }
          ran.push(at);
          const actions: DryAction[] = [];
          for (const action of body.then) {
            actions.push(await predict(tx, action, record, trigger.data, earlierRuns, openCounts));
          }
          earlierRuns += 1;
          if (runs.length < MAX_LISTED) {
            runs.push({ ...item, status: runStatus(actions), actions });
          }
        }
        return {
          from,
          to,
          trigger: body.when.kind,
          examined: triggers.length + caused,
          caused,
          matched,
          overBudget: over,
          truncated,
          runs,
        };
      });
    },
  };
}

export type DryRunner = ReturnType<typeof createDryRun>;
