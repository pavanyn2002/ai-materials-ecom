// Need-by schedules (docs/design/need-by.md; plan TD-23): a business's members read its BOQ's
// schedule (each row's need-by date, order-by date, lead time and its source, risk and next
// action, the history of moved dates and the open alerts); members who prepare its purchases set
// the city and the rows' need-by dates, a moved or cleared date with a reason. A person's own BOQ
// has no schedule. Who may do what is the BOQ's rule (B11): anyone else is told it does not exist.
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { BoqAccess, BoqNeed } from './boq-owners';
import type { Boqs } from './boqs';
import type { ScheduleJudge } from './schedule-judge';
import { MAX_SCHEDULE_REASON, needByProblem } from './schedule-rules';
import { commerceBoqImports, type BoqImport } from './schema-boqs';
import {
  commerceBoqSchedules,
  commerceNeedDates,
  commerceScheduleAlerts,
  commerceScheduleChanges,
  type BoqSchedule,
} from './schema-schedules';
import type { Actor, OrderStore } from './store';

/** The history a schedule shows: its latest changes. */
export const CHANGES_SHOWN = 200;
/** A business's open alerts listed at once, newest first. */
export const ALERTS_LISTED = 200;

export interface ScheduleInput {
  city: string;
  /** Rows whose need-by date is set (a date) or cleared (null); rows not named are left. */
  rows: { rowNo: number; needBy: string | null }[];
  /** Why a date moved or was cleared; required then. */
  reason?: string | undefined;
  /** The schedule's version the member saw; a change since answers 409 `SCHEDULE_CHANGED`. */
  version?: number | undefined;
}

export interface ScheduleDeps {
  db: Db;
  clock: Clock;
  store: OrderStore;
  boqs: Pick<Boqs, 'ofAccess'>;
  judge: ScheduleJudge;
}

const S = commerceBoqSchedules;
const invalid = (message: string) => new AppError('SCHEDULE_INVALID', 422, message);

export function createSchedules(deps: ScheduleDeps) {
  const { db, clock, store, boqs, judge } = deps;

  /** The business's BOQ as `access` may `need` it; a person's own BOQ has no schedule (N1). */
  async function businessBoq(access: BoqAccess, id: string, need: BoqNeed): Promise<BoqImport> {
    const boq = await boqs.ofAccess(access, id, need);
    if (boq.buyerOrgId === null) {
      throw new AppError(
        'SCHEDULE_FOR_BUSINESS',
        409,
        'Need-by dates are kept for a business’s BOQ; make the BOQ for your business.',
      );
    }
    return boq;
  }

  async function scheduleOf(exec: Db | Tx, boqId: string): Promise<BoqSchedule | undefined> {
    const [row] = await exec.select().from(S).where(eq(S.boqId, boqId));
    return row;
  }

  /** N1–N4: the schedule as the business's members see it today. */
  async function read(boq: BoqImport) {
    const schedule = await scheduleOf(db, boq.id);
    const needs = await judge.needDatesOf(db, boq.id);
    const [judged, changes, alerts] = await Promise.all([
      judge.judge(boq, schedule?.city ?? null, needs),
      db
        .select()
        .from(commerceScheduleChanges)
        .where(eq(commerceScheduleChanges.boqId, boq.id))
        .orderBy(desc(commerceScheduleChanges.changedAt), desc(commerceScheduleChanges.id))
        .limit(CHANGES_SHOWN),
      db
        .select()
        .from(commerceScheduleAlerts)
        .where(
          and(eq(commerceScheduleAlerts.boqId, boq.id), isNull(commerceScheduleAlerts.resolvedAt)),
        )
        .orderBy(desc(commerceScheduleAlerts.raisedAt)),
    ]);
    return { boq, schedule: schedule ?? null, judged, changes, alerts };
  }

  /** The rows named once each and every one the BOQ's; the reason within its limit. */
  function checked(boq: BoqImport, input: ScheduleInput): string | null {
    const seen = new Set<number>();
    const rowNos = new Set(boq.rows.map((r) => r.rowNo));
    for (const { rowNo } of input.rows) {
      if (seen.has(rowNo)) throw invalid(`Row ${rowNo} is named twice.`);
      if (!rowNos.has(rowNo)) throw invalid(`The BOQ has no row ${rowNo}.`);
      seen.add(rowNo);
    }
    const reason = input.reason?.trim() || null;
    if (reason && reason.length > MAX_SCHEDULE_REASON) {
      throw invalid(`Give the reason in at most ${MAX_SCHEDULE_REASON} characters.`);
    }
    return reason;
  }

  /** The schedule row, made when absent, locked for this change. */
  async function lockSchedule(tx: Tx, boq: BoqImport, city: string, actor: Actor) {
    const now = clock.now();
    const made = await tx
      .insert(S)
      .values({
        boqId: boq.id,
        buyerOrgId: boq.buyerOrgId!,
        city,
        version: 1,
        updatedBy: actor.id,
        createdAt: now,
        updatedAt: now,
        checkedAt: null,
      })
      .onConflictDoNothing()
      .returning({ boqId: S.boqId });
    const [row] = await tx.select().from(S).where(eq(S.boqId, boq.id)).for('update');
    return { current: row!, created: made.length > 0 };
  }

  /**
   * N1, N5: the city and the rows' need-by dates. A date set the first time needs no reason; a
   * date moved or cleared does (it is kept with the change). The sweep judges the schedule again
   * at once (its alerts follow the new dates).
   */
  async function set(access: BoqAccess, id: string, input: ScheduleInput, actor: Actor) {
    const boq = await businessBoq(access, id, 'prepare');
    const reason = checked(boq, input);
    const today = istDate(clock.now());
    await db.transaction(async (tx) => {
      const { current, created } = await lockSchedule(tx, boq, input.city, actor);
      if (!created && input.version !== undefined && input.version !== current.version) {
        throw new AppError(
          'SCHEDULE_CHANGED',
          409,
          'Someone changed this schedule meanwhile; look at it again.',
        );
      }
      const needs = await judge.needDatesOf(tx, boq.id);
      const now = clock.now();
      let changed = 0;
      for (const { rowNo, needBy } of input.rows) {
        const before = needs.get(rowNo)?.needBy ?? null;
        if (before === needBy) continue;
        if (needBy !== null) {
          const problem = needByProblem(needBy, today);
          if (problem) throw invalid(`Row ${rowNo}: ${problem}`);
        }
        if (before !== null && !reason) {
          throw new AppError(
            'SCHEDULE_REASON_REQUIRED',
            422,
            'Say why a need-by date moved or was cleared; it is kept with the change.',
          );
        }
        if (needBy === null) {
          await tx
            .delete(commerceNeedDates)
            .where(and(eq(commerceNeedDates.boqId, boq.id), eq(commerceNeedDates.rowNo, rowNo)));
        } else {
          const values = {
            needBy,
            purchaserId: actor.id,
            setAt: now,
            plannedOrderBy: null,
            plannedDays: null,
          };
          await tx
            .insert(commerceNeedDates)
            .values({ boqId: boq.id, rowNo, ...values })
            .onConflictDoUpdate({
              target: [commerceNeedDates.boqId, commerceNeedDates.rowNo],
              set: values,
            });
        }
        await tx.insert(commerceScheduleChanges).values({
          id: newId('nbc'),
          boqId: boq.id,
          rowNo,
          kind: 'need_by',
          before,
          after: needBy,
          reason: before === null ? null : reason,
          detail: null,
          actorType: 'user',
          actorId: actor.id,
          changedAt: now,
        });
        changed += 1;
      }
      const cityMoved = current.city !== input.city;
      await tx
        .update(S)
        .set({
          city: input.city,
          version: created || (changed === 0 && !cityMoved) ? current.version : current.version + 1,
          updatedBy: actor.id,
          updatedAt: now,
          checkedAt: null,
        })
        .where(eq(S.boqId, boq.id));
      await store.audit(
        tx,
        actor,
        'commerce.boq.schedule_set',
        { type: 'boq_import', id: boq.id },
        { buyerOrgId: boq.buyerOrgId, rowsChanged: changed, cityMoved },
      );
    });
    return read(boq);
  }

  return {
    set,
    view: async (access: BoqAccess, id: string) => read(await businessBoq(access, id, 'read')),

    /**
     * N4: the business's open alerts, newest first, each with its BOQ's name and row (BOQs
     * discarded are left out; the sweep resolves their alerts).
     */
    async openAlerts(orgId: string) {
      const alerts = await db
        .select({ alert: commerceScheduleAlerts })
        .from(commerceScheduleAlerts)
        .innerJoin(commerceBoqImports, eq(commerceBoqImports.id, commerceScheduleAlerts.boqId))
        .where(
          and(
            eq(commerceScheduleAlerts.buyerOrgId, orgId),
            eq(commerceBoqImports.buyerOrgId, orgId),
            isNull(commerceScheduleAlerts.resolvedAt),
            ne(commerceBoqImports.status, 'discarded'),
          ),
        )
        .orderBy(desc(commerceScheduleAlerts.raisedAt), desc(commerceScheduleAlerts.id))
        .limit(ALERTS_LISTED);
      // Each BOQ read once for its name and rows, not once per alert: a BOQ's rows are large.
      const boqIds = [...new Set(alerts.map(({ alert }) => alert.boqId))];
      const boqs =
        boqIds.length === 0
          ? []
          : await db
              .select({
                id: commerceBoqImports.id,
                name: commerceBoqImports.name,
                rows: commerceBoqImports.rows,
              })
              .from(commerceBoqImports)
              .where(
                and(
                  inArray(commerceBoqImports.id, boqIds),
                  eq(commerceBoqImports.buyerOrgId, orgId),
                ),
              );
      const boqOf = new Map(
        boqs.map(
          (b) =>
            [
              b.id,
              { name: b.name, items: new Map(b.rows.map((r) => [r.rowNo, r.item] as const)) },
            ] as const,
        ),
      );
      return alerts.flatMap(({ alert }) => {
        const boq = boqOf.get(alert.boqId);
        // Gone between the two reads (erased): its alerts went with it.
        if (!boq) return [];
        return [{ alert, boqName: boq.name, item: boq.items.get(alert.rowNo) ?? null }];
      });
    },
  };
}

export type Schedules = ReturnType<typeof createSchedules>;
