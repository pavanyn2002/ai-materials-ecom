// The schedules' sweep (docs/design/need-by.md N3, N4; plan TD-23): each schedule changed
// since it was judged, each not judged since today's alert hour (IST), and each with an open alert
// not judged for an hour, is judged again. An order-by date that moved is kept with its working
// days before and after; an alert is raised once per row and kind while it holds (a unique index:
// a sweep running twice, or retried, raises nothing again) and resolved when it ends or moves; the
// business's owners hear once of the alerts each judging raised, and never from the hourly look
// before the day's alert hour (a row turning overdue at midnight is told from that hour). An open
// alert's dates follow its row's while its risk holds. A discarded BOQ's alerts are resolved and
// its schedule let go; a closed site's alerts resolved.
import { BoqScheduleAlertedV1 } from '@platform/contracts';
import { istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, exists, isNull, lt, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { JudgedRow, ScheduleJudge } from './schedule-judge';
import {
  alertMoves,
  alertStart,
  resolutionOf,
  type AlertKind,
  type AlertResolution,
  type OpenAlert,
  type ScheduleRisk,
} from './schedule-rules';
import { commerceBoqImports } from './schema-boqs';
import { commerceProcurementContexts } from './schema-procurement';
import {
  commerceBoqSchedules,
  commerceNeedDates,
  commerceScheduleAlerts,
  commerceScheduleChanges,
  type BoqSchedule,
} from './schema-schedules';
import { SCHEDULE_ALERT_HOUR } from './settings';
import type { OrderStore } from './store';

/** Schedules judged in one pass of the sweep; the next pass takes the rest. */
export const SCHEDULES_PER_SWEEP = 20;
/** A schedule with an open alert is judged again after this long, so a bought row's alert ends. */
const RECHECK_MS = 3_600_000;
const S = commerceBoqSchedules;
const A = commerceScheduleAlerts;

/** Risks still to buy for: an order-by date judged for one is a plan worth keeping. */
const PLANNING: ReadonlySet<ScheduleRisk> = new Set([
  'overdue',
  'at_risk',
  'on_track',
  'lead_time_unknown',
]);

export interface SweepDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  judge: ScheduleJudge;
}

export function createScheduleSweep(deps: SweepDeps) {
  const { db, clock, settings, store, judge } = deps;

  const openAlertsOf = (tx: Tx, boqId: string) =>
    tx
      .select()
      .from(A)
      .where(and(eq(A.boqId, boqId), isNull(A.resolvedAt)));

  async function resolveAll(tx: Tx, boqId: string, resolution: AlertResolution) {
    await tx
      .update(A)
      .set({ resolvedAt: clock.now(), resolution })
      .where(and(eq(A.boqId, boqId), isNull(A.resolvedAt)));
  }

  /** N3: an order-by date that moved since last judged is kept with why; the plan updated. */
  async function keepPlans(tx: Tx, boqId: string, rows: readonly JudgedRow[]) {
    const needs = await judge.needDatesOf(tx, boqId);
    const now = clock.now();
    for (const judged of rows) {
      const need = needs.get(judged.row.rowNo);
      if (!need || !PLANNING.has(judged.risk)) continue;
      const days = judged.working?.totalDays ?? null;
      if (need.plannedOrderBy === judged.orderBy && need.plannedDays === days) continue;
      if (need.plannedOrderBy !== null && need.plannedOrderBy !== judged.orderBy) {
        await tx.insert(commerceScheduleChanges).values({
          id: newId('nbc'),
          boqId,
          rowNo: need.rowNo,
          kind: 'order_by',
          before: need.plannedOrderBy,
          after: judged.orderBy,
          reason: null,
          detail: { daysBefore: need.plannedDays, daysAfter: days },
          actorType: 'system',
          actorId: null,
          changedAt: now,
        });
      }
      await tx
        .update(commerceNeedDates)
        .set({ plannedOrderBy: judged.orderBy, plannedDays: judged.orderBy === null ? null : days })
        .where(and(eq(commerceNeedDates.boqId, boqId), eq(commerceNeedDates.rowNo, need.rowNo)));
    }
  }

  /**
   * N4: alerts raised once while they hold and resolved when they end; the owners told once.
   * `quiet`: nothing raised or told (the hourly look before the day's alert hour).
   */
  async function moveAlerts(
    tx: Tx,
    schedule: BoqSchedule,
    rows: readonly JudgedRow[],
    quiet: boolean,
  ) {
    const risks = new Map(
      rows.filter((r) => r.need !== null).map((r) => [r.row.rowNo, r.risk] as const),
    );
    const byRow = new Map(rows.map((r) => [r.row.rowNo, r]));
    const open = await openAlertsOf(tx, schedule.boqId);
    const { raise, resolve } = alertMoves(
      risks,
      open.map((a): OpenAlert => ({ rowNo: a.rowNo, kind: a.kind })),
      quiet,
    );
    const now = clock.now();
    for (const gone of resolve) {
      await tx
        .update(A)
        .set({ resolvedAt: now, resolution: resolutionOf(risks.get(gone.rowNo)) })
        .where(
          and(
            eq(A.boqId, schedule.boqId),
            eq(A.rowNo, gone.rowNo),
            eq(A.kind, gone.kind),
            isNull(A.resolvedAt),
          ),
        );
    }
    // An alert that holds shows its row's dates as they are now (a need-by date moved, a lead
    // time changed, the row still overdue); nobody is told again.
    for (const held of open) {
      const judged = byRow.get(held.rowNo);
      if (!judged?.need || judged.risk !== held.kind) continue;
      const orderBy = held.kind === 'lead_time_unknown' ? null : judged.orderBy;
      if (held.needBy === judged.need.needBy && held.orderBy === orderBy) continue;
      await tx.update(A).set({ needBy: judged.need.needBy, orderBy }).where(eq(A.id, held.id));
    }
    const raised: AlertKind[] = [];
    for (const alert of raise) {
      const judged = byRow.get(alert.rowNo)!;
      const made = await tx
        .insert(A)
        .values({
          id: newId('sca'),
          buyerOrgId: schedule.buyerOrgId,
          boqId: schedule.boqId,
          rowNo: alert.rowNo,
          kind: alert.kind,
          needBy: judged.need!.needBy,
          orderBy: alert.kind === 'lead_time_unknown' ? null : judged.orderBy,
          raisedOn: istDate(now),
          raisedAt: now,
          resolvedAt: null,
          resolution: null,
        })
        // The open alert's unique index: one raised meanwhile stands, and is not told twice.
        .onConflictDoNothing()
        .returning({ kind: A.kind });
      raised.push(...made.map((m) => m.kind));
    }
    if (raised.length === 0) return;
    const count = (kind: AlertKind) => raised.filter((k) => k === kind).length;
    const data = {
      boqId: schedule.boqId,
      buyerOrgId: schedule.buyerOrgId,
      raisedOn: istDate(now),
      overdue: count('overdue'),
      atRisk: count('at_risk'),
      leadTimeUnknown: count('lead_time_unknown'),
    };
    await store.publish(tx, BoqScheduleAlertedV1, data);
    await store.audit(
      tx,
      null,
      'commerce.boq.schedule_alerted',
      { type: 'boq_import', id: schedule.boqId },
      data,
    );
  }

  /**
   * One schedule judged; 1 when anything was done, 0 when a change meanwhile left it for later.
   * `quiet`: its alerts that ended are resolved, none raised (the sweep's hourly look at night).
   */
  async function judgeOne(schedule: BoqSchedule, quiet = false): Promise<number> {
    const [boq] = await db
      .select()
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.id, schedule.boqId));
    const [context] = boq?.procurementContextId
      ? await db
          .select({ status: commerceProcurementContexts.status })
          .from(commerceProcurementContexts)
          .where(eq(commerceProcurementContexts.id, boq.procurementContextId))
      : [];
    if (!boq || boq.status === 'discarded' || boq.buyerOrgId !== schedule.buyerOrgId) {
      await db.transaction(async (tx) => {
        await resolveAll(tx, schedule.boqId, 'discarded');
        await tx.delete(S).where(eq(S.boqId, schedule.boqId));
      });
      return 1;
    }
    if (context?.status === 'closed') {
      await db.transaction(async (tx) => {
        await resolveAll(tx, schedule.boqId, 'site_closed');
        await tx.update(S).set({ checkedAt: clock.now() }).where(eq(S.boqId, schedule.boqId));
      });
      return 1;
    }
    // Read and judged before the lock: the buy boxes are asked with no row held.
    const judged = await judge.judge(boq, schedule.city, await judge.needDatesOf(db, boq.id));
    return db.transaction(async (tx) => {
      const [current] = await tx.select().from(S).where(eq(S.boqId, boq.id)).for('update');
      // Changed by a member meanwhile: its checked time is cleared, so the next pass judges it.
      if (!current || current.version !== schedule.version) return 0;
      await keepPlans(tx, boq.id, judged.rows);
      await moveAlerts(tx, current, judged.rows, quiet);
      await tx.update(S).set({ checkedAt: clock.now() }).where(eq(S.boqId, boq.id));
      return 1;
    });
  }

  return {
    judgeOne,

    /** N4: the schedules due now, a pass at a time; how many were judged. */
    async sweep(): Promise<number> {
      const now = clock.now();
      const start = alertStart(istDate(now), settings.at(SCHEDULE_ALERT_HOUR));
      const hasOpen = exists(
        db
          .select({ one: sql`1` })
          .from(A)
          .where(and(eq(A.boqId, S.boqId), isNull(A.resolvedAt))),
      );
      const due = await db
        .select()
        .from(S)
        .where(
          or(
            isNull(S.checkedAt),
            now >= start ? lt(S.checkedAt, start) : sql`false`,
            and(lt(S.checkedAt, new Date(now.getTime() - RECHECK_MS)), hasOpen),
          ),
        )
        .orderBy(sql`${S.checkedAt} asc nulls first`, asc(S.boqId))
        .limit(SCHEDULES_PER_SWEEP);
      let judged = 0;
      for (const schedule of due) {
        // Before the day's alert hour only a member's change (not yet judged) raises alerts; a
        // schedule looked at again for its open alerts raises none until that hour.
        judged += await judgeOne(schedule, now < start && schedule.checkedAt !== null);
      }
      return judged;
    },
  };
}

export type ScheduleSweep = ReturnType<typeof createScheduleSweep>;
