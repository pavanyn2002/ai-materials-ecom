// A business's working calendar for its project schedules (docs/design/project-schedule.md T4):
// the days of its working week and the dates no one works, and counting in working days over
// calendar dates (`YYYY-MM-DD`, India's day). Pure.

/** The days of the week, Sunday first (`getUTCDay`'s order). */
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Monday to Saturday: the shipped working week. */
export const WORKING_WEEK: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const DAY_MS = 86_400_000;
/** No horizon of working days is searched past this many calendar days (a week with no work). */
const SEARCH_LIMIT_DAYS = 4_000;

export interface Calendar {
  readonly week: ReadonlySet<Weekday>;
  readonly holidays: ReadonlySet<string>;
}

export const calendarOf = (week: readonly string[], holidays: readonly string[]): Calendar => ({
  week: new Set(WEEKDAYS.filter((day) => week.includes(day))),
  holidays: new Set(holidays),
});

/** The date `days` calendar days from `date` (negative: before). */
export const shiftDate = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** A real calendar date: 30 February does not roll over into March. */
export function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

const weekdayOf = (date: string): Weekday => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

export const isWorkingDay = (date: string, calendar: Calendar): boolean =>
  calendar.week.has(weekdayOf(date)) && !calendar.holidays.has(date);

/** Whether the calendar has any working day at all (an empty week never does). */
export const hasWorkingDays = (calendar: Calendar): boolean => calendar.week.size > 0;

/**
 * The first working day on or after `date`. A calendar with no working week is refused by the
 * settings; one whose holidays cover the whole search is a programming error and throws.
 */
export function onOrAfter(date: string, calendar: Calendar): string {
  let day = date;
  for (let i = 0; i <= SEARCH_LIMIT_DAYS; i += 1) {
    if (isWorkingDay(day, calendar)) return day;
    day = shiftDate(day, 1);
  }
  throw new Error('The calendar has no working day in reach.');
}

/** The last working day on or before `date`. */
export function onOrBefore(date: string, calendar: Calendar): string {
  let day = date;
  for (let i = 0; i <= SEARCH_LIMIT_DAYS; i += 1) {
    if (isWorkingDay(day, calendar)) return day;
    day = shiftDate(day, -1);
  }
  throw new Error('The calendar has no working day in reach.');
}

/** Working days in a whole number of weeks: the days of the week the business works. */
const perWeek = (calendar: Calendar): number => calendar.week.size;

/** The holidays on a working weekday past `from` up to and including `to`, in either direction. */
function holidaysWithin(from: string, to: string, calendar: Calendar): number {
  const [early, late] = from <= to ? [from, to] : [to, from];
  let count = 0;
  for (const holiday of calendar.holidays) {
    const inside =
      from <= to ? holiday > early && holiday <= late : holiday >= early && holiday < late;
    if (inside && calendar.week.has(weekdayOf(holiday))) count += 1;
  }
  return count;
}

/**
 * The working day `count` working days after (or, negative, before) the working day `date`. Whole
 * weeks are jumped, then the last days walked, so a long plan costs weeks, not days.
 */
export function addWorkingDays(date: string, count: number, calendar: Calendar): string {
  if (count === 0) return date;
  if (perWeek(calendar) === 0) throw new Error('The calendar has no working day in reach.');
  const step = count < 0 ? -1 : 1;
  const wanted = Math.abs(count);
  // The jump stops short of the wanted day: its whole weeks hold at most `wanted - 1` working
  // days, fewer by each holiday on a working weekday inside them, which the walk then makes up.
  const weeks = Math.floor((wanted - 1) / perWeek(calendar));
  let day = shiftDate(date, step * weeks * 7);
  let found = weeks * perWeek(calendar) - holidaysWithin(date, day, calendar);
  for (let i = 0; found < wanted; i += 1) {
    if (i > SEARCH_LIMIT_DAYS * 4) throw new Error('The calendar has no working day in reach.');
    day = shiftDate(day, step);
    if (isWorkingDay(day, calendar)) found += 1;
  }
  return day;
}

/** The working days in the whole weeks of `(early, late]`, and the holidays among them. */
function workingDaysAfter(early: string, late: string, calendar: Calendar): number {
  const days = Math.round(
    (Date.parse(`${late}T00:00:00Z`) - Date.parse(`${early}T00:00:00Z`)) / DAY_MS,
  );
  const weeks = Math.floor(days / 7);
  let count = weeks * perWeek(calendar);
  for (let day = shiftDate(early, weeks * 7 + 1); day <= late; day = shiftDate(day, 1)) {
    if (calendar.week.has(weekdayOf(day))) count += 1;
  }
  for (const holiday of calendar.holidays) {
    if (holiday > early && holiday <= late && calendar.week.has(weekdayOf(holiday))) count -= 1;
  }
  return count;
}

/**
 * Working days from `from` to `to`: positive when `to` is later. Counts the working days after
 * `from` up to and including `to`; two dates on one day, or a stretch with no working day, are 0.
 */
export function workingDaysBetween(from: string, to: string, calendar: Calendar): number {
  if (from === to) return 0;
  return from < to ? workingDaysAfter(from, to, calendar) : -workingDaysAfter(to, from, calendar);
}

/** The working days from `start` to `finish`, both counted: at least one. */
export const spanDays = (start: string, finish: string, calendar: Calendar): number =>
  Math.max(
    1,
    workingDaysBetween(start, finish, calendar) + (isWorkingDay(start, calendar) ? 1 : 0),
  );
