// Calendar dates for permits (docs/design/permits.md §2, PM4, PM6): `YYYY-MM-DD` in India's day,
// within 2000 to 2100, and the reminder a permit is owed today. Pure.

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const FIRST_DATE = '2000-01-01';
export const LAST_DATE = '2100-12-31';

/** A real calendar date in the form `YYYY-MM-DD`, within 2000 to 2100. */
export function isPermitDate(value: string): boolean {
  if (!DATE.test(value) || value < FIRST_DATE || value > LAST_DATE) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** The date `days` after `date` (before, when negative). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`: negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS,
  );
}

/** Reminder leads as a sweep uses them: whole days, each once, furthest first. */
export function leadsOf(days: readonly number[]): number[] {
  return [...new Set(days)].sort((a, b) => b - a);
}

/**
 * PM6: the lead to remind at now, or null. A permit due in `daysLeft` days is owed the nearest
 * lead it has reached and not been reminded at (`reminded` is the last lead sent; null: none).
 * A sweep that comes late sends only the nearest, never the leads it missed; a permit past its
 * date is owed nothing.
 */
export function dueLead(
  daysLeft: number,
  leads: readonly number[],
  reminded: number | null,
): number | null {
  if (daysLeft < 0) return null;
  const owed = leads.filter((lead) => lead >= daysLeft && (reminded === null || lead < reminded));
  return owed.length === 0 ? null : Math.min(...owed);
}

/** PM6: whether an approval lapsing in `daysLeft` days is owed its one reminder. */
export const expiryOwed = (daysLeft: number, leadDays: number, reminded: boolean): boolean =>
  !reminded && leadDays > 0 && daysLeft >= 0 && daysLeft <= leadDays;
