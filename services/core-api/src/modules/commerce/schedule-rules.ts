// Need-by scheduling (docs/design/need-by.md; plan TD-23): a business's BOQ row needed on site
// by a date is ordered by a date worked back from it, through the business's approval, the
// seller's lead days, the transit and the site's unloading and inspection, each in working days
// and each disclosed. A row with no product or no seller to deliver it has no known lead time and
// waits for review; nothing is guessed. Pure, so tested without a database. Dates are IST calendar
// dates (`YYYY-MM-DD`), as the codebase keeps them.
import { isWorkingDay, type WorkingCalendar } from '../logistics';
import type { RowProgress } from './boq-source-rules';
import type { StockFreshness } from './stock-rules';

/** At most this far ahead a need-by date may be set: two years. */
export const NEED_BY_MAX_DAYS = 730;
/** The longest reason a member gives for a changed need-by date. */
export const MAX_SCHEDULE_REASON = 300;
/** A calendar walk gives up past this many days (a calendar with no working day). */
const MAX_STEPS = 1_200;
const DAY_MS = 86_400_000;

/** The buffers in force, in working days (settings `commerce.schedule.*`, owner to confirm). */
export interface ScheduleBuffers {
  /** The business approving and placing the order. */
  approvalDays: number;
  /** Unloading at the site after delivery. */
  unloadingDays: number;
  /** Checking what came before it is used. */
  inspectionDays: number;
  /** An order-by date within this many working days of today is at risk. */
  atRiskDays: number;
}

/** The shipped buffers (owner to confirm): one working day each, three days' warning. */
export const SCHEDULE_BUFFERS: ScheduleBuffers = {
  approvalDays: 1,
  unloadingDays: 1,
  inspectionDays: 1,
  atRiskDays: 3,
};
/** Each buffer's ceiling in the settings: six weeks of working days. */
export const BUFFER_DAYS_CEILING = 30;
/** The shipped hour (IST) from which the day's alerts are raised. */
export const ALERT_HOUR_IST = 8;

/** Where a row's lead time came from: the buy box's winner for it today, at the schedule's city. */
export interface LeadTime {
  offerId: string;
  /** The seller's lead days on the offer (working days to get it ready). */
  leadDays: number;
  /** Transit days to the schedule's city by the city rule; 0 within a city. */
  transitDays: number;
  /** TD-08: how far its stock count can be trusted now; shown, never a reservation. */
  stockFreshness: StockFreshness;
  /** The IST date the seller last counted its stock; null untracked or never counted. */
  stockCountedOn: string | null;
}

/** Why a row has no lead time: no product chosen, or no seller delivering it to the city. */
export type NoLeadTime = 'not_matched' | 'no_offer';

/** A row's state of buying: bought in a paid order for the business, in a cart, or still to buy. */
export const SCHEDULE_STATES = ['to_order', 'in_cart', 'ordered', 'left_out'] as const;
export type ScheduleState = (typeof SCHEDULE_STATES)[number];

/**
 * What the row's dates say (TD-23): `overdue` past its order-by date, `at_risk` within the
 * warning, `on_track`, `lead_time_unknown` (review it), `no_date` (none set), `done` (ordered) and
 * `not_needed` (left out).
 */
export const SCHEDULE_RISKS = [
  'overdue',
  'at_risk',
  'lead_time_unknown',
  'on_track',
  'no_date',
  'done',
  'not_needed',
] as const;
export type ScheduleRisk = (typeof SCHEDULE_RISKS)[number];

/** The next thing to do about a row, as the screen words it. */
export const NEXT_ACTIONS = [
  'set_need_by',
  'choose_product',
  'find_seller',
  'order_now',
  'check_out',
  'order_by',
  'none',
] as const;
export type NextAction = (typeof NEXT_ACTIONS)[number];

/** The risks an alert is raised for, once while it holds (TD-23: reminders deduplicated). */
export const ALERT_KINDS = ['overdue', 'at_risk', 'lead_time_unknown'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const isAlertKind = (risk: ScheduleRisk): risk is AlertKind =>
  (ALERT_KINDS as readonly string[]).includes(risk);

const shift = (date: string, days: number) =>
  new Date(new Date(`${date}T00:00:00.000Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

/** The calendar date `days` after `date` (negative: before). */
export const addCalendarDays = shift;

/** The date `days` working days before `date` (not counting it); zero is the date itself. */
export function workingDaysBefore(date: string, days: number, calendar: WorkingCalendar): string {
  if (!Number.isInteger(days) || days < 0) throw new RangeError(`Bad day count ${days}.`);
  let current = date;
  let left = days;
  for (let step = 0; left > 0; step += 1) {
    if (step > MAX_STEPS) throw new RangeError('No working day within the calendar.');
    current = shift(current, -1);
    if (isWorkingDay(current, calendar)) left -= 1;
  }
  return current;
}

/** Working days from `from` to `to` (not counting `from`); 0 when `to` is not after it. */
export function workingDaysBetween(from: string, to: string, calendar: WorkingCalendar): number {
  let n = 0;
  let current = from;
  for (let step = 0; current < to; step += 1) {
    if (step > MAX_STEPS) return n;
    current = shift(current, 1);
    if (isWorkingDay(current, calendar)) n += 1;
  }
  return n;
}

/** Each part of the working back, disclosed to the buyer (TD-23). */
export interface OrderByWorking {
  approvalDays: number;
  leadDays: number;
  transitDays: number;
  unloadingDays: number;
  inspectionDays: number;
  totalDays: number;
}

export function workingOf(lead: LeadTime, buffers: ScheduleBuffers): OrderByWorking {
  const parts = {
    approvalDays: buffers.approvalDays,
    leadDays: lead.leadDays,
    transitDays: lead.transitDays,
    unloadingDays: buffers.unloadingDays,
    inspectionDays: buffers.inspectionDays,
  };
  return {
    ...parts,
    totalDays:
      parts.approvalDays +
      parts.leadDays +
      parts.transitDays +
      parts.unloadingDays +
      parts.inspectionDays,
  };
}

export interface RowFacts {
  state: ScheduleState;
  needBy: string | null;
  /** The row's lead time, or why there is none. */
  lead: LeadTime | NoLeadTime;
}

export interface RowSchedule {
  orderBy: string | null;
  working: OrderByWorking | null;
  risk: ScheduleRisk;
  nextAction: NextAction;
}

/**
 * TD-23: a row's order-by date and what it says today. A bought row is done and a left-out one
 * not needed whatever its dates; otherwise a row with no date asks for one, a row with no lead
 * time asks for review, and the order-by date against today says overdue, at risk or on track.
 */
export function judgeRow(
  facts: RowFacts,
  today: string,
  buffers: ScheduleBuffers,
  calendar: WorkingCalendar,
): RowSchedule {
  const none = { orderBy: null, working: null };
  if (facts.state === 'ordered') return { ...none, risk: 'done', nextAction: 'none' };
  if (facts.state === 'left_out') return { ...none, risk: 'not_needed', nextAction: 'none' };
  if (facts.needBy === null) return { ...none, risk: 'no_date', nextAction: 'set_need_by' };
  if (typeof facts.lead === 'string') {
    return {
      ...none,
      risk: 'lead_time_unknown',
      nextAction: facts.lead === 'not_matched' ? 'choose_product' : 'find_seller',
    };
  }
  const working = workingOf(facts.lead, buffers);
  const orderBy = workingDaysBefore(facts.needBy, working.totalDays, calendar);
  const buy: NextAction = facts.state === 'in_cart' ? 'check_out' : 'order_now';
  if (orderBy < today) return { orderBy, working, risk: 'overdue', nextAction: buy };
  if (workingDaysBetween(today, orderBy, calendar) <= buffers.atRiskDays) {
    return { orderBy, working, risk: 'at_risk', nextAction: buy };
  }
  return { orderBy, working, risk: 'on_track', nextAction: 'order_by' };
}

/** A row's buying state from its match and its lineage (B8). */
export function stateOf(leftOut: boolean, progress: RowProgress | undefined): ScheduleState {
  if (progress === 'ordered') return 'ordered';
  if (leftOut) return 'left_out';
  return progress === 'in_cart' ? 'in_cart' : 'to_order';
}

/**
 * Whether a need-by date may be set today: a calendar date from today to two years ahead. A date
 * kept as it was is never refused, so a row whose date has passed can be saved with the others.
 */
export function needByProblem(needBy: string, today: string): string | null {
  const parsed = new Date(`${needBy}T00:00:00.000Z`);
  // A real calendar date only: 30 February does not roll over into March.
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(needBy) ||
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== needBy
  ) {
    return 'Give each need-by date as a calendar date.';
  }
  if (needBy < today) return 'A need-by date cannot be before today.';
  if (needBy > shift(today, NEED_BY_MAX_DAYS)) {
    return 'Set need-by dates at most two years ahead.';
  }
  return null;
}

/** An open alert as kept: one per row and kind while it holds. */
export interface OpenAlert {
  rowNo: number;
  kind: AlertKind;
}

/**
 * TD-23: the alerts to raise and those to resolve, from the rows' risks today. A row keeps its
 * open alert while its risk holds (a sweep running twice raises nothing again); a risk that moves
 * (at risk to overdue) resolves the old one and raises the new; a risk that ends resolves it.
 * `quiet` (the hourly look before the day's alert hour): nothing is raised, so nobody is told at
 * night, and an alert whose risk only moved stays open until the day's judging moves it; one
 * whose risk ended (the row bought, left out or its date cleared) is still resolved.
 */
export function alertMoves(
  risks: ReadonlyMap<number, ScheduleRisk>,
  open: readonly OpenAlert[],
  quiet = false,
): { raise: OpenAlert[]; resolve: OpenAlert[] } {
  if (quiet) {
    const ended = (a: OpenAlert) => {
      const risk = risks.get(a.rowNo);
      return risk === undefined || !isAlertKind(risk);
    };
    return { raise: [], resolve: open.filter(ended) };
  }
  const held = new Set(open.map((a) => `${a.rowNo}:${a.kind}`));
  const raise: OpenAlert[] = [];
  for (const [rowNo, risk] of risks) {
    if (isAlertKind(risk) && !held.has(`${rowNo}:${risk}`)) raise.push({ rowNo, kind: risk });
  }
  const resolve = open.filter((a) => risks.get(a.rowNo) !== a.kind);
  return { raise, resolve };
}

/** Why an open alert was resolved, as kept on it. */
export const ALERT_RESOLUTIONS = [
  'ordered',
  'changed',
  'cleared',
  'not_needed',
  'discarded',
  'site_closed',
] as const;
export type AlertResolution = (typeof ALERT_RESOLUTIONS)[number];

/** An alert's resolution from the row's risk now. */
export function resolutionOf(risk: ScheduleRisk | undefined): AlertResolution {
  switch (risk) {
    case 'done':
      return 'ordered';
    case 'not_needed':
      return 'not_needed';
    case 'no_date':
    case undefined:
      return 'cleared';
    default:
      return 'changed';
  }
}

/** The instant today's alerts start: `hour` o'clock IST on `today`. */
export const alertStart = (today: string, hour: number): Date =>
  new Date(`${today}T${String(hour).padStart(2, '0')}:00:00.000+05:30`);
