// An automation's schedule (docs/design/adaptability.md §6.3): a five-field cron in IST, at most
// hourly. The minute is one number (so a rule runs at most once an hour); hour, day of month,
// month and weekday take `*`, numbers, lists, ranges and `*/n` steps. A slot is a minute that
// matches; the job runs each rule's latest slot once (the run's trigger is the slot). Pure.

const IST_OFFSET_MS = 330 * 60_000;
/** How far back the job looks for a slot it has not run (an instance down for a while). */
export const SCHEDULE_LOOKBACK_MS = 2 * 3_600_000;

export interface Cron {
  minute: number;
  hours: ReadonlySet<number>;
  days: ReadonlySet<number>;
  months: ReadonlySet<number>;
  weekdays: ReadonlySet<number>;
  /** Cron's rule: when both day fields are restricted, either may match. */
  dayOrWeekday: boolean;
}

const FIELDS = [
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'weekday', min: 0, max: 7 },
] as const;

const INT = /^\d{1,2}$/;

function field(
  text: string,
  spec: (typeof FIELDS)[number],
): { values: Set<number>; any: boolean } | string {
  const values = new Set<number>();
  if (text === '*') {
    for (let v = spec.min; v <= spec.max; v++) values.add(v);
    return { values, any: true };
  }
  for (const part of text.split(',')) {
    const step = /^\*\/(\d{1,2})$/.exec(part);
    const range = /^(\d{1,2})-(\d{1,2})$/.exec(part);
    if (step) {
      const n = Number(step[1]);
      if (n < 1) return `${spec.name}: a step of at least 1`;
      for (let v = spec.min; v <= spec.max; v += n) values.add(v);
    } else if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      if (from > to || from < spec.min || to > spec.max)
        return `${spec.name}: ${part} is out of range`;
      for (let v = from; v <= to; v++) values.add(v);
    } else if (INT.test(part)) {
      const v = Number(part);
      if (v < spec.min || v > spec.max) return `${spec.name}: ${part} is out of range`;
      values.add(v);
    } else {
      return `${spec.name}: ${part} is not a number, range, list or */step`;
    }
  }
  return { values, any: false };
}

/** The cron, or why it does not fit (five fields, the minute one number 0–59). */
export function parseCron(text: string): Cron | string {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== 5) return 'a schedule has five fields: minute hour day month weekday';
  const [minute, ...rest] = parts as [string, string, string, string, string];
  if (!INT.test(minute) || Number(minute) > 59) {
    return 'the minute is one number from 0 to 59 (a rule runs at most once an hour)';
  }
  const parsed = rest.map((p, i) => field(p, FIELDS[i]!));
  const problem = parsed.find((p): p is string => typeof p === 'string');
  if (problem) return problem;
  const [hours, days, months, weekdays] = parsed as { values: Set<number>; any: boolean }[];
  // 7 is Sunday too.
  if (weekdays!.values.has(7)) weekdays!.values.add(0);
  return {
    minute: Number(minute),
    hours: hours!.values,
    days: days!.values,
    months: months!.values,
    weekdays: weekdays!.values,
    dayOrWeekday: !days!.any && !weekdays!.any,
  };
}

/** Whether an instant's IST minute is a slot. */
export function matches(cron: Cron, at: Date): boolean {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  if (ist.getUTCMinutes() !== cron.minute) return false;
  if (!cron.hours.has(ist.getUTCHours()) || !cron.months.has(ist.getUTCMonth() + 1)) return false;
  const day = cron.days.has(ist.getUTCDate());
  const weekday = cron.weekdays.has(ist.getUTCDay());
  return cron.dayOrWeekday ? day || weekday : day && weekday;
}

/**
 * The latest slot at or before `now` and after `notBefore` (and within the lookback), or null: the
 * instant of that minute's start.
 */
export function latestSlot(cron: Cron, now: Date, notBefore: Date): Date | null {
  const start = Math.floor(now.getTime() / 60_000) * 60_000;
  const floor = Math.max(notBefore.getTime(), now.getTime() - SCHEDULE_LOOKBACK_MS);
  for (let t = start; t >= floor; t -= 60_000) {
    const at = new Date(t);
    if (matches(cron, at)) return at;
  }
  return null;
}
