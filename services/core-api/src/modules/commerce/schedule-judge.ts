// Judging a schedule's rows today (docs/design/need-by.md N2, N3; plan TD-23): each row's
// lead time from the buy box at the schedule's city (the winner for the quantity its rows would
// buy), and with the buffers and the working calendar its order-by date and risk. Shared by the
// buyer's view and the sweep, so both say the same. Reads only.
import { istDate, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import type { WorkingCalendar } from '../logistics';
import type { SettingsReader } from '../settings';
import { progressOf } from './boq-lineage';
import { ownerOf } from './boq-owners';
import type { BoqRow } from './boq-rules';
import type { BuyBoxService } from './buy-box';
import {
  addCalendarDays,
  judgeRow,
  stateOf,
  type LeadTime,
  type NoLeadTime,
  type RowSchedule,
  type ScheduleBuffers,
  type ScheduleState,
} from './schedule-rules';
import type { BoqImport } from './schema-boqs';
import { commerceNeedDates, type NeedDate } from './schema-schedules';
import { scheduleBuffers } from './settings';

/** Holidays are read from this many days back, so a past order-by date is worked out with them. */
const CALENDAR_BACK_DAYS = 60;
/** Buy boxes asked at once while a schedule is judged; one variant each. */
const BUY_BOX_BATCH = 8;

export interface JudgeDeps {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  buyBox: Pick<BuyBoxService, 'forVariant'>;
  /** Logistics' holidays and working week; the shipped week alone when unset. */
  holidaysFrom?: ((from: string) => Promise<WorkingCalendar>) | undefined;
}

/** A row as judged today. */
export interface JudgedRow extends RowSchedule {
  row: BoqRow;
  state: ScheduleState;
  need: NeedDate | null;
  lead: LeadTime | NoLeadTime | null;
}

export interface Judged {
  today: string;
  buffers: ScheduleBuffers;
  rows: JudgedRow[];
}

const leftOut = (row: BoqRow) => row.match.status === 'left_out';
const variantOf = (row: BoqRow) =>
  row.match.status === 'matched' && row.match.variantId ? row.match.variantId : null;

export function createScheduleJudge(deps: JudgeDeps) {
  const { db, clock, settings, buyBox } = deps;

  async function calendar(today: string): Promise<WorkingCalendar> {
    if (!deps.holidaysFrom) return new Set<string>();
    return deps.holidaysFrom(addCalendarDays(today, -CALENDAR_BACK_DAYS));
  }

  /**
   * N2: each variant's lead time from its buy box's winner at the city, for every unit its rows to
   * judge would buy; a variant no offer can serve there has none (`no_offer`).
   */
  async function leadTimes(
    city: string,
    rows: readonly BoqRow[],
  ): Promise<Map<string, LeadTime | null>> {
    const units = new Map<string, number>();
    for (const row of rows) {
      const id = variantOf(row);
      if (id) units.set(id, (units.get(id) ?? 0) + Math.max(1, row.cartQuantity ?? 1));
    }
    const out = new Map<string, LeadTime | null>();
    const ids = [...units.keys()];
    for (let i = 0; i < ids.length; i += BUY_BOX_BATCH) {
      const batch = ids.slice(i, i + BUY_BOX_BATCH);
      const boxes = await Promise.all(
        batch.map((variantId) =>
          buyBox.forVariant({ variantId, city, pincode: null, quantity: units.get(variantId)! }),
        ),
      );
      batch.forEach((variantId, j) => {
        const winner = boxes[j]!.winner;
        out.set(
          variantId,
          winner
            ? {
                offerId: winner.offerId,
                leadDays: winner.leadDays,
                transitDays: winner.transitDays ?? 0,
                stockFreshness: winner.stockFreshness,
                stockCountedOn: winner.stockCountedAt ? istDate(winner.stockCountedAt) : null,
              }
            : null,
        );
      });
    }
    return out;
  }

  /** The schedule's need dates, keyed by row. */
  async function needDatesOf(exec: Db | Tx, boqId: string): Promise<Map<number, NeedDate>> {
    const rows = await exec
      .select()
      .from(commerceNeedDates)
      .where(eq(commerceNeedDates.boqId, boqId));
    return new Map(rows.map((r) => [r.rowNo, r]));
  }

  /**
   * N2, N3: every row of the BOQ as it stands today. Lead times are asked only for rows with a
   * need-by date still to buy; the others need none to be judged.
   */
  async function judge(
    boq: BoqImport,
    city: string | null,
    needs: ReadonlyMap<number, NeedDate>,
  ): Promise<Judged> {
    const today = istDate(clock.now());
    const buffers = scheduleBuffers(settings);
    const [progress, days] = await Promise.all([
      progressOf(db, ownerOf(boq), boq.id),
      calendar(today),
    ]);
    const states = new Map(
      boq.rows.map((r) => [r.rowNo, stateOf(leftOut(r), progress.get(r.rowNo))] as const),
    );
    const toJudge = boq.rows.filter((r) => {
      const state = states.get(r.rowNo);
      return needs.has(r.rowNo) && (state === 'to_order' || state === 'in_cart');
    });
    const leads = city ? await leadTimes(city, toJudge) : new Map<string, LeadTime | null>();
    const judging = new Set(toJudge.map((r) => r.rowNo));
    const rows = boq.rows.map((row): JudgedRow => {
      const state = states.get(row.rowNo)!;
      const need = needs.get(row.rowNo) ?? null;
      const id = variantOf(row);
      const lead: LeadTime | NoLeadTime | null = !judging.has(row.rowNo)
        ? null
        : !id
          ? 'not_matched'
          : (leads.get(id) ?? 'no_offer');
      const judged = judgeRow(
        { state, needBy: need?.needBy ?? null, lead: lead ?? 'not_matched' },
        today,
        buffers,
        days,
      );
      return { ...judged, row, state, need, lead };
    });
    return { today, buffers, rows };
  }

  return { judge, needDatesOf };
}

export type ScheduleJudge = ReturnType<typeof createScheduleJudge>;
