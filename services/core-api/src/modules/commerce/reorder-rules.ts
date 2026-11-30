// Scheduled reorders' rules (docs/design/trade-extras.md E3, §3): a saved list of materials that
// comes back on its day. Its limits, its states, and the next IST date from its cadence: weekly
// from the last day, or monthly on a day 1–28 (so every month has it). Pure; dates are IST days.
import { AppError, stateMachine } from '@platform/kernel';
import { MAX_LINE_QUANTITY } from './rules';

export const REORDER_STATUSES = ['active', 'paused', 'ended'] as const;
export type ReorderStatus = (typeof REORDER_STATUSES)[number];
/** §3: paused and active swap; ended is the end. */
export const REORDER = stateMachine<ReorderStatus>('reorder', {
  active: ['paused', 'ended'],
  paused: ['active', 'ended'],
  ended: [],
});

export const REORDER_CADENCES = ['weeks', 'monthly'] as const;
export type ReorderCadence = (typeof REORDER_CADENCES)[number];

/**
 * E3: 1–50 lines, every 1–12 weeks (by default; settings move them) or monthly on a day 1–28; §2: 20 live per customer. The live
 * limit and the offer hour are the shipped defaults of their settings (commerce/settings.ts).
 */
export const MAX_REORDER_LINES = 50;
export const MAX_EVERY_WEEKS = 12;
/**
 * The database's bounds (adaptability.md §7, R3-31): `commerce.reorders.max_lines` and
 * `…max_every_weeks` move within them (their defaults are the 50 and 12 above); the routes take
 * up to them.
 */
export const REORDER_LINES_CEILING = 200;
export const EVERY_WEEKS_CEILING = 52;
export const MAX_DAY_OF_MONTH = 28;
export const MAX_LIVE_REORDERS = 20;
export const MAX_REORDER_NAME = 60;
/** Q3: the day's reorders are offered from 08:00 IST, as the projects digest goes at 19:00. */
export const REORDER_HOUR_IST = 8;

export interface ReorderLine {
  variantId: string;
  quantity: number;
}

export type ReorderSchedule =
  | { cadence: 'weeks'; everyWeeks: number; dayOfMonth?: null | undefined }
  | { cadence: 'monthly'; dayOfMonth: number; everyWeeks?: null | undefined };

const DAY_MS = 86_400_000;
const at = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, days: number) => dayOf(new Date(at(day).getTime() + days * DAY_MS));

const refused = (message: string) => new AppError('REORDER_INVALID', 422, message);

/** The limits a reorder is checked against: the settings in force, these by default. */
export interface ReorderLimits {
  maxLines: number;
  maxQuantity: number;
  maxEveryWeeks: number;
}
const SHIPPED_LIMITS: ReorderLimits = {
  maxLines: MAX_REORDER_LINES,
  maxQuantity: MAX_LINE_QUANTITY,
  maxEveryWeeks: MAX_EVERY_WEEKS,
};

/** E3: what a reorder may hold; the first problem refuses it. */
export function assertReorder(
  input: { name: string; lines: readonly ReorderLine[]; schedule: ReorderSchedule },
  limits: ReorderLimits = SHIPPED_LIMITS,
): void {
  const { maxLines, maxQuantity, maxEveryWeeks } = limits;
  const name = input.name.trim();
  if (name.length < 1 || name.length > MAX_REORDER_NAME) {
    throw refused(`Name it in 1 to ${MAX_REORDER_NAME} characters.`);
  }
  if (input.lines.length < 1 || input.lines.length > maxLines) {
    throw refused(`A reorder holds 1 to ${maxLines} items.`);
  }
  if (new Set(input.lines.map((l) => l.variantId)).size !== input.lines.length) {
    throw refused('Each item appears once.');
  }
  if (input.lines.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) {
    throw refused('Each item needs a quantity of at least 1.');
  }
  if (input.lines.some((l) => l.quantity > maxQuantity)) {
    throw refused(`Order at most ${maxQuantity} of an item.`);
  }
  const s = input.schedule;
  if (
    s.cadence === 'weeks' &&
    !(Number.isInteger(s.everyWeeks) && s.everyWeeks >= 1 && s.everyWeeks <= maxEveryWeeks)
  ) {
    throw refused(`Repeat every 1 to ${maxEveryWeeks} weeks.`);
  }
  if (
    s.cadence === 'monthly' &&
    !(Number.isInteger(s.dayOfMonth) && s.dayOfMonth >= 1 && s.dayOfMonth <= MAX_DAY_OF_MONTH)
  ) {
    throw refused(`Choose a day of the month from 1 to ${MAX_DAY_OF_MONTH}.`);
  }
}

/** Day `dayOfMonth` of the month `months` after `day`'s month. */
function monthDay(day: string, months: number, dayOfMonth: number): string {
  const d = at(day);
  return dayOf(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, dayOfMonth)));
}

/** A new reorder's first day: a cadence's length from today, or the next day of the month after it. */
export function firstReorderDay(schedule: ReorderSchedule, today: string): string {
  if (schedule.cadence === 'weeks') return addDays(today, schedule.everyWeeks * 7);
  const thisMonth = monthDay(today, 0, schedule.dayOfMonth);
  return thisMonth > today ? thisMonth : monthDay(today, 1, schedule.dayOfMonth);
}

/**
 * E3, §7: the day after an offer on `due`: weekly from that day on, monthly on its day; always
 * after today, so a reorder whose day passed while the service was down is offered only once.
 */
export function nextReorderDay(schedule: ReorderSchedule, due: string, today: string): string {
  if (schedule.cadence === 'monthly') {
    let next = monthDay(due, 1, schedule.dayOfMonth);
    while (next <= today) next = monthDay(next, 1, schedule.dayOfMonth);
    return next;
  }
  let next = addDays(due, schedule.everyWeeks * 7);
  while (next <= today) next = addDays(next, schedule.everyWeeks * 7);
  return next;
}

/** A row's schedule in the rules' shape. */
export const scheduleOf = (row: {
  cadence: ReorderCadence;
  everyWeeks: number | null;
  dayOfMonth: number | null;
}): ReorderSchedule =>
  row.cadence === 'weeks'
    ? { cadence: 'weeks', everyWeeks: row.everyWeeks! }
    : { cadence: 'monthly', dayOfMonth: row.dayOfMonth! };
