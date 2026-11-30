// The personal-data breach register (docs/design/dpdp-loose-ends.md): Ops record a breach, the
// steps taken and each notice as given; the clocks run from awareness and the sweep flags each
// overdue one once. Nothing here sends anything. Every write is audited in its transaction with
// ids, kinds, counts and times only: the free text may describe people and is never audited (B7).
import { auditLog, writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNull, lte, notExists, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import {
  CLOSED_LIMIT,
  closeProblem,
  clocksFrom,
  dueOf,
  extensionProblem,
  FUTURE_SKEW_MS,
  nextDue,
  noticeTimeProblem,
  NOTICE_KINDS,
  OPEN_LIMIT,
  overdueKinds,
  registerOrder,
  SWEEP_BATCH,
  timelineProblem,
  type DataCategory,
  type NoticeKind,
  type NoticeOutcome,
  type PrincipalKind,
  type StepKind,
} from './rules';
import {
  dataBreachNotices,
  dataBreaches,
  dataBreachSteps,
  type DataBreach,
  type DataBreachNotice,
} from './schema';
import { clockHoursAt } from './settings';

export interface Staff {
  id: string;
  requestId?: string | undefined;
}

export interface BreachInput {
  title: string;
  summary: string;
  awareAt: Date;
  startedAt?: Date | null | undefined;
  containedAt?: Date | null | undefined;
  categories: readonly DataCategory[];
  principalKinds: readonly PrincipalKind[];
  affectedCount?: number | null | undefined;
}

/** What a later account changes; awareness never moves (its clocks were fixed by it, B2). */
export type FactsInput = Partial<Omit<BreachInput, 'awareAt'>>;

export interface StepInput {
  kind: StepKind;
  takenAt: Date;
  note: string;
}

export interface NoticeInput {
  kind: NoticeKind;
  outcome: NoticeOutcome;
  sentAt: Date;
  channel?: string | undefined;
  reference?: string | undefined;
  recipients?: number | undefined;
  body: string;
}

export type RegisterView = 'open' | 'closed';

const AGGREGATE = 'data_breach';
const LATE_COLUMN = {
  board_intimation: 'intimationLateAt',
  board_report: 'reportLateAt',
  principals: 'principalsLateAt',
} as const satisfies Record<NoticeKind, keyof DataBreach>;

const notFound = () => new AppError('NOT_FOUND', 404, 'No such breach.');
const closed = () => new AppError('BREACH_CLOSED', 409, 'This breach is closed.');
const PROBLEMS = {
  BREACH_IN_FUTURE: 'A time cannot be later than now.',
  BREACH_TIMELINE: 'It cannot start after it was found, or be contained before it started.',
  BREACH_NOT_CONTAINED: 'Record when it was contained before closing it.',
  BREACH_NOTICES_OPEN: 'Record every notice, sent or not owed, before closing it.',
} as const;
const problem = (code: keyof typeof PROBLEMS) => new AppError(code, 409, PROBLEMS[code]);

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

export function createBreaches({
  db,
  clock,
  settings,
  onOverdue,
}: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  /** Told of each clock the sweep finds overdue (the log's warning for the alarm): ids only. */
  onOverdue?: ((breach: { id: string; kind: NoticeKind; dueAt: Date }) => void) | undefined;
}) {
  const audit = (tx: Tx, actor: Staff | null, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: 'staff', id: actor.id } : { type: 'system' },
        action,
        aggregate: { type: AGGREGATE, id },
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const lock = async (tx: Tx, id: string) => {
    const [row] = await tx.select().from(dataBreaches).where(eq(dataBreaches.id, id)).for('update');
    if (!row) throw notFound();
    return row;
  };

  const noticesOf = (exec: Db | Tx, ids: readonly string[]) =>
    ids.length === 0
      ? Promise.resolve([] as DataBreachNotice[])
      : exec.select().from(dataBreachNotices).where(inArray(dataBreachNotices.breachId, ids));

  async function detail(id: string) {
    const [breach] = await db.select().from(dataBreaches).where(eq(dataBreaches.id, id));
    if (!breach) throw notFound();
    const [steps, notices, trail] = await Promise.all([
      db
        .select()
        .from(dataBreachSteps)
        .where(eq(dataBreachSteps.breachId, id))
        .orderBy(asc(dataBreachSteps.takenAt), asc(dataBreachSteps.id)),
      noticesOf(db, [id]),
      db
        .select({
          action: auditLog.action,
          actorType: auditLog.actorType,
          actorId: auditLog.actorId,
          after: auditLog.after,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(and(eq(auditLog.aggregateType, AGGREGATE), eq(auditLog.aggregateId, id)))
        .orderBy(asc(auditLog.createdAt), asc(auditLog.id)),
    ]);
    const order = (n: DataBreachNotice) => NOTICE_KINDS.indexOf(n.kind);
    return { breach, steps, notices: [...notices].sort((a, b) => order(a) - order(b)), trail };
  }

  return {
    detail,

    /** B1, B2: a breach, its clocks fixed from the settings in force when it became known. */
    async create(input: BreachInput, staff: Staff) {
      const now = clock.now();
      const facts = {
        awareAt: input.awareAt,
        startedAt: input.startedAt ?? null,
        containedAt: input.containedAt ?? null,
      };
      const bad = timelineProblem(facts, now);
      if (bad) throw problem(bad);
      const clocks = clocksFrom(input.awareAt, clockHoursAt(settings, input.awareAt));
      const id = newId('pdb');
      const categories = unique(input.categories);
      const principalKinds = unique(input.principalKinds);
      await db.transaction(async (tx) => {
        await tx.insert(dataBreaches).values({
          id,
          title: input.title,
          summary: input.summary,
          ...facts,
          categories,
          principalKinds,
          affectedCount: input.affectedCount ?? null,
          ...clocks,
          status: 'open',
          createdBy: staff.id,
          createdAt: now,
          updatedAt: now,
        });
        await audit(tx, staff, 'breaches.recorded', id, {
          awareAt: input.awareAt.toISOString(),
          categories,
          principalKinds,
          affectedCount: input.affectedCount ?? null,
        });
      });
      return detail(id);
    },

    /** The register: open ones with an overdue clock first, then by their next deadline. */
    async list(view: RegisterView) {
      const now = clock.now();
      const rows = await db
        .select()
        .from(dataBreaches)
        .where(eq(dataBreaches.status, view))
        .orderBy(
          view === 'open' ? asc(dataBreaches.awareAt) : desc(dataBreaches.closedAt),
          asc(dataBreaches.id),
        )
        .limit(view === 'open' ? OPEN_LIMIT : CLOSED_LIMIT);
      const notices = await noticesOf(
        db,
        rows.map((r) => r.id),
      );
      const of = (id: string) => notices.filter((n) => n.breachId === id);
      const next = (row: DataBreach) => ({
        overdue: overdueKinds(row, of(row.id), now).length > 0,
        nextDue: nextDue(row, of(row.id), now),
      });
      return registerOrder(rows, next).map((breach) => ({ breach, notices: of(breach.id) }));
    },

    /** B6: a later, better account of the facts; awareness and the clocks stay. */
    async updateFacts(id: string, input: FactsInput, staff: Staff) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status === 'closed') throw closed();
        const next = {
          title: input.title ?? row.title,
          summary: input.summary ?? row.summary,
          startedAt: input.startedAt === undefined ? row.startedAt : input.startedAt,
          containedAt: input.containedAt === undefined ? row.containedAt : input.containedAt,
          categories: input.categories ? unique(input.categories) : row.categories,
          principalKinds: input.principalKinds ? unique(input.principalKinds) : row.principalKinds,
          affectedCount:
            input.affectedCount === undefined ? row.affectedCount : input.affectedCount,
        };
        const bad = timelineProblem({ awareAt: row.awareAt, ...next }, clock.now());
        if (bad) throw problem(bad);
        await tx
          .update(dataBreaches)
          .set({ ...next, updatedAt: clock.now() })
          .where(eq(dataBreaches.id, id));
        await audit(tx, staff, 'breaches.facts.updated', id, {
          // Which facts changed, and the counts and kinds; never the words.
          changed: Object.keys(input).sort(),
          startedAt: next.startedAt?.toISOString() ?? null,
          containedAt: next.containedAt?.toISOString() ?? null,
          categories: next.categories,
          principalKinds: next.principalKinds,
          affectedCount: next.affectedCount,
        });
      });
      return detail(id);
    },

    /** B4: a step in the timeline; never changed once recorded. */
    async addStep(id: string, input: StepInput, staff: Staff) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status === 'closed') throw closed();
        if (input.takenAt.getTime() > clock.now().getTime() + FUTURE_SKEW_MS) {
          throw problem('BREACH_IN_FUTURE');
        }
        const stepId = newId('pds');
        await tx.insert(dataBreachSteps).values({
          id: stepId,
          breachId: id,
          kind: input.kind,
          takenAt: input.takenAt,
          note: input.note,
          recordedBy: staff.id,
          createdAt: clock.now(),
        });
        await audit(tx, staff, 'breaches.step.recorded', id, {
          stepId,
          kind: input.kind,
          takenAt: input.takenAt.toISOString(),
        });
      });
      return detail(id);
    },

    /**
     * B3: a notice as given, with its text, or counsel's decision that it is not owed. One of each
     * kind; nothing is sent from here.
     */
    async recordNotice(id: string, input: NoticeInput, staff: Staff) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status === 'closed') throw closed();
        if (noticeTimeProblem(row.awareAt, input.sentAt, clock.now())) {
          throw new AppError(
            'NOTICE_TIME',
            409,
            'A notice is given after the breach was found, and not later than now.',
          );
        }
        if (input.outcome === 'sent' && !input.channel) {
          throw new AppError('VALIDATION', 422, 'Say how the notice was sent.');
        }
        const [already] = await tx
          .select({ id: dataBreachNotices.id })
          .from(dataBreachNotices)
          .where(and(eq(dataBreachNotices.breachId, id), eq(dataBreachNotices.kind, input.kind)));
        if (already) {
          throw new AppError('NOTICE_RECORDED', 409, 'This notice is already recorded.');
        }
        const noticeId = newId('pdn');
        await tx.insert(dataBreachNotices).values({
          id: noticeId,
          breachId: id,
          kind: input.kind,
          outcome: input.outcome,
          sentAt: input.sentAt,
          channel: input.channel ?? null,
          reference: input.reference ?? null,
          recipients: input.kind === 'principals' ? (input.recipients ?? null) : null,
          body: input.body,
          recordedBy: staff.id,
          createdAt: clock.now(),
        });
        const due = dueOf(input.kind, row);
        await audit(tx, staff, 'breaches.notice.recorded', id, {
          noticeId,
          kind: input.kind,
          outcome: input.outcome,
          sentAt: input.sentAt.toISOString(),
          late: input.outcome === 'sent' && input.sentAt.getTime() > due.getTime(),
          recipients: input.kind === 'principals' ? (input.recipients ?? null) : null,
        });
      });
      return detail(id);
    },

    /** r.7(2)(b): the Board allowed longer for the detailed report, on a request in writing. */
    async extendReport(id: string, input: { until: Date; reference: string }, staff: Staff) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        if (row.status === 'closed') throw closed();
        if (extensionProblem(row.reportDueAt, input.until)) {
          throw new AppError(
            'EXTENSION_EARLY',
            409,
            'An extension runs later than the 72-hour deadline.',
          );
        }
        const [report] = await tx
          .select({ id: dataBreachNotices.id })
          .from(dataBreachNotices)
          .where(
            and(eq(dataBreachNotices.breachId, id), eq(dataBreachNotices.kind, 'board_report')),
          );
        if (report) throw new AppError('NOTICE_RECORDED', 409, 'The report is already recorded.');
        await tx
          .update(dataBreaches)
          .set({
            reportExtendedTo: input.until,
            extensionReference: input.reference,
            // A new deadline: the sweep flags it again if it passes.
            reportLateAt: null,
            updatedAt: clock.now(),
          })
          .where(eq(dataBreaches.id, id));
        await audit(tx, staff, 'breaches.report.extended', id, {
          until: input.until.toISOString(),
        });
      });
      return detail(id);
    },

    /** B5: closed once contained and every notice is recorded. */
    async close(id: string, note: string, staff: Staff) {
      await db.transaction(async (tx) => {
        const row = await lock(tx, id);
        const bad = closeProblem(row.status, row.containedAt, await noticesOf(tx, [id]));
        if (bad === 'BREACH_CLOSED') throw closed();
        if (bad) throw problem(bad);
        const now = clock.now();
        await tx
          .update(dataBreaches)
          .set({
            status: 'closed',
            closedAt: now,
            closedBy: staff.id,
            closeNote: note,
            updatedAt: now,
          })
          .where(eq(dataBreaches.id, id));
        await audit(tx, staff, 'breaches.closed', id, {});
      });
      return detail(id);
    },

    /** B3: flags each clock found overdue, once, with an audit row and the log's warning. */
    async sweep(): Promise<number> {
      const now = clock.now();
      const unrecorded = (kind: NoticeKind) =>
        notExists(
          db
            .select({ id: dataBreachNotices.id })
            .from(dataBreachNotices)
            .where(
              and(
                eq(dataBreachNotices.breachId, dataBreaches.id),
                eq(dataBreachNotices.kind, kind),
              ),
            ),
        );
      const flagged = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(dataBreaches)
          .where(
            and(
              eq(dataBreaches.status, 'open'),
              // Only clocks past their deadline, not yet flagged, and with no notice recorded.
              or(
                and(
                  isNull(dataBreaches.intimationLateAt),
                  lte(dataBreaches.intimationDueAt, now),
                  unrecorded('board_intimation'),
                ),
                and(
                  isNull(dataBreaches.reportLateAt),
                  sql`coalesce(${dataBreaches.reportExtendedTo}, ${dataBreaches.reportDueAt}) <= ${now}`,
                  unrecorded('board_report'),
                ),
                and(
                  isNull(dataBreaches.principalsLateAt),
                  lte(dataBreaches.principalsDueAt, now),
                  unrecorded('principals'),
                ),
              ),
            ),
          )
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        const notices = await noticesOf(
          tx,
          rows.map((r) => r.id),
        );
        const found: { id: string; kind: NoticeKind; dueAt: Date }[] = [];
        for (const row of rows) {
          const late = overdueKinds(
            row,
            notices.filter((n) => n.breachId === row.id),
            now,
          ).filter((kind) => row[LATE_COLUMN[kind]] === null);
          if (late.length === 0) continue;
          await tx
            .update(dataBreaches)
            .set(Object.fromEntries(late.map((kind) => [LATE_COLUMN[kind], now])))
            .where(eq(dataBreaches.id, row.id));
          for (const kind of late) {
            const dueAt = dueOf(kind, row);
            await audit(tx, null, 'breaches.clock.overdue', row.id, {
              kind,
              dueAt: dueAt.toISOString(),
            });
            found.push({ id: row.id, kind, dueAt });
          }
        }
        return found;
      });
      for (const f of flagged) onOverdue?.(f);
      return flagged.length;
    },
  };
}

export type Breaches = ReturnType<typeof createBreaches>;
