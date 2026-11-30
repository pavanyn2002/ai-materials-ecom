// Scheduling rules (docs/design/scheduling.md §2, S2, S3): booking types, India time, and slot
// generation. Pure, so tested without a database.

/** `viewing`: an enquiry's visit to a partner's offering (adaptability.md §5.2, R3-22). */
export const BOOKING_TYPES = ['consult', 'site_visit', 'quick_job', 'viewing'] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];

export interface TypeRules {
  /** Fixed length in minutes; quick jobs take theirs from the caller within min..max. */
  minutes: number;
  minMinutes: number;
  maxMinutes: number;
  /** Travel time blocked on each side. */
  bufferMinutes: number;
  noticeMinutes: number;
  horizonDays: number;
  /** The subject or vendor may change it until this long before the start. */
  cutoffMinutes: number;
  video: boolean;
  needsLocation: boolean;
  resourceKinds: readonly ('staff' | 'vendor')[];
}

const HOUR = 60;

export const TYPES: Record<BookingType, TypeRules> = {
  consult: {
    minutes: 30,
    minMinutes: 30,
    maxMinutes: 30,
    bufferMinutes: 0,
    noticeMinutes: 2 * HOUR,
    horizonDays: 14,
    cutoffMinutes: 1 * HOUR,
    video: true,
    needsLocation: false,
    resourceKinds: ['staff'],
  },
  site_visit: {
    minutes: 60,
    minMinutes: 60,
    maxMinutes: 60,
    bufferMinutes: 30,
    noticeMinutes: 12 * HOUR,
    horizonDays: 21,
    cutoffMinutes: 4 * HOUR,
    video: false,
    needsLocation: true,
    resourceKinds: ['staff', 'vendor'],
  },
  quick_job: {
    minutes: 2 * HOUR,
    minMinutes: 30,
    maxMinutes: 8 * HOUR,
    bufferMinutes: 30,
    noticeMinutes: 3 * HOUR,
    horizonDays: 14,
    cutoffMinutes: 4 * HOUR,
    video: false,
    needsLocation: true,
    resourceKinds: ['vendor'],
  },
  // A partner's (or Ops') viewing of an offering: the line sets its length within these bounds;
  // the place is the offering's, so no Identity address is named.
  viewing: {
    minutes: 60,
    minMinutes: 30,
    maxMinutes: 4 * HOUR,
    bufferMinutes: 15,
    noticeMinutes: 2 * HOUR,
    horizonDays: 30,
    cutoffMinutes: 2 * HOUR,
    video: false,
    needsLocation: false,
    resourceKinds: ['staff', 'vendor'],
  },
};

export const SLOT_STEP_MINUTES = 30;
const MINUTE = 60_000;
const DAY = 24 * HOUR * MINUTE;
const IST_OFFSET = 330 * MINUTE;

export interface Range {
  from: Date;
  until: Date;
}

/** Half-open ranges [from, until) overlap. */
export const overlaps = (a: Range, b: Range) => a.from < b.until && b.from < a.until;

/** The IST calendar date of an instant, as `YYYY-MM-DD`. */
export const istDate = (at: Date) => new Date(at.getTime() + IST_OFFSET).toISOString().slice(0, 10);

/** The instant at `minute` past midnight IST on the given IST date. */
export const istInstant = (date: string, minute: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET + minute * MINUTE);

/** ISO weekday (1 = Monday … 7 = Sunday) of an IST date. */
export const isoWeekday = (date: string) => {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);

export interface Hours {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface Problem {
  field: string;
  message: string;
}

/** Working hours on a 30-minute grid, within a day, not overlapping on one weekday. */
export function hoursProblems(hours: readonly Hours[]): Problem[] {
  const problems: Problem[] = [];
  for (const [index, h] of hours.entries()) {
    const field = `hours.${index}`;
    if (!Number.isInteger(h.weekday) || h.weekday < 1 || h.weekday > 7) {
      problems.push({ field, message: 'Weekdays run 1 (Monday) to 7 (Sunday).' });
    }
    if (h.startMinute % SLOT_STEP_MINUTES || h.endMinute % SLOT_STEP_MINUTES) {
      problems.push({ field, message: 'Hours start and end on the hour or half hour.' });
    }
    if (h.startMinute < 0 || h.endMinute > 24 * HOUR || h.startMinute >= h.endMinute) {
      problems.push({ field, message: 'A window starts before it ends, within one day.' });
    }
  }
  const sorted = [...hours].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i += 1) {
    const [prev, cur] = [sorted[i - 1], sorted[i]];
    if (prev && cur && prev.weekday === cur.weekday && cur.startMinute < prev.endMinute) {
      problems.push({ field: 'hours', message: `Windows overlap on weekday ${cur.weekday}.` });
    }
  }
  return problems;
}

export interface SlotQuery {
  type: BookingType;
  minutes: number;
  hours: readonly Hours[];
  /** Time off and other bookings' blocked ranges. */
  busy: readonly Range[];
  /** IST date to start from, and how many days to look at. */
  fromDate: string;
  days: number;
  now: Date;
  /** Ops dispatching a quick job they agreed with the vendor book inside the notice. */
  waiveNotice?: boolean | undefined;
  /** The type's rules in force (settings); its shipped rules when unset. */
  rules?: TypeRules | undefined;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
}

/** What a booking at `startsAt` blocks: the appointment plus the travel buffer (S1). */
export function blockedRange(
  type: BookingType,
  startsAt: Date,
  minutes: number,
  rules: TypeRules = TYPES[type],
): Range {
  const buffer = rules.bufferMinutes * MINUTE;
  return {
    from: new Date(startsAt.getTime() - buffer),
    until: new Date(startsAt.getTime() + minutes * MINUTE + buffer),
  };
}

/** Every free slot (S2): inside working hours, after the notice, within the horizon. */
export function slotsFor(query: SlotQuery): Slot[] {
  const rules = query.rules ?? TYPES[query.type];
  const earliest = query.now.getTime() + (query.waiveNotice ? 0 : rules.noticeMinutes * MINUTE);
  const latest = query.now.getTime() + rules.horizonDays * DAY;
  const slots: Slot[] = [];
  for (let d = 0; d < query.days; d += 1) {
    const date = addDays(query.fromDate, d);
    const weekday = isoWeekday(date);
    for (const window of query.hours.filter((h) => h.weekday === weekday)) {
      for (
        let minute = window.startMinute;
        minute + query.minutes <= window.endMinute;
        minute += SLOT_STEP_MINUTES
      ) {
        const startsAt = istInstant(date, minute);
        if (startsAt.getTime() < earliest || startsAt.getTime() > latest) continue;
        const blocked = blockedRange(query.type, startsAt, query.minutes, rules);
        if (query.busy.some((range) => overlaps(range, blocked))) continue;
        slots.push({ startsAt, endsAt: new Date(startsAt.getTime() + query.minutes * MINUTE) });
      }
    }
  }
  return slots;
}

/** How long this booking runs: fixed by type, or the caller's within the type's bounds. */
export function lengthOf(type: BookingType, minutes?: number): number {
  const rules = TYPES[type];
  const chosen = minutes ?? rules.minutes;
  if (chosen < rules.minMinutes || chosen > rules.maxMinutes || chosen % SLOT_STEP_MINUTES) {
    throw new RangeError(
      `A ${type} lasts ${rules.minMinutes} to ${rules.maxMinutes} minutes, in half hours.`,
    );
  }
  return chosen;
}

/** May the subject or vendor still change a booking starting at `startsAt`? (S5) */
export const beforeCutoff = (
  type: BookingType,
  startsAt: Date,
  now: Date,
  rules: TypeRules = TYPES[type],
) => startsAt.getTime() - now.getTime() >= rules.cutoffMinutes * MINUTE;
