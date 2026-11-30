// Quiet hours (docs/design/notification-preferences.md §3, N4): lifecycle and marketing messages
// due at night wait for the morning; security and transactional ones never wait.
import type { Category } from './db/schema';

/**
 * The named defaults (owner, 2026-10-22: nothing a buyer of the platform may want to change is
 * hard-coded). configuration.md §S3 turns them into settings Comms reads through core-api.
 */
export const NOTIFICATION_DEFAULTS = {
  quietStart: '21:00',
  quietEnd: '08:00',
  timeZone: 'Asia/Kolkata',
  quietCategories: ['lifecycle', 'marketing'] as Category[],
};

export type QuietHoursSettings = typeof NOTIFICATION_DEFAULTS;

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;

const minuteOf = (hhmm: string) => {
  const [hours = 0, minutes = 0] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
};

/** The minute of the day the zone's wall clock shows at `now`. */
function wallMinute(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return part('hour') * 60 + part('minute');
}

/**
 * When a message of this category may go if it is due at `now`: null when it may go now, else the
 * end of the quiet hours. The window may wrap midnight; its start is quiet, its end is not.
 * shortcut: the wait is counted in wall-clock minutes, so a zone that changes its clock inside the
 * window would be off by the change; IST has none. Upgrade if a zone with DST is configured.
 */
export function quietUntil(
  now: Date,
  category: Category,
  settings: QuietHoursSettings = NOTIFICATION_DEFAULTS,
): Date | null {
  if (!settings.quietCategories.includes(category)) return null;
  const start = minuteOf(settings.quietStart);
  const end = minuteOf(settings.quietEnd);
  const at = wallMinute(now, settings.timeZone);
  const quiet = start <= end ? at >= start && at < end : at >= start || at < end;
  if (!quiet) return null;
  const minuteStart = now.getTime() - (now.getTime() % MINUTE_MS);
  return new Date(minuteStart + ((end - at + DAY_MINUTES) % DAY_MINUTES) * MINUTE_MS);
}

const RELEASE_SPREAD_MS = 15 * MINUTE_MS;

/**
 * When a delivery held until `until` falls due: spread over the quarter hour after it, fixed per
 * delivery, so a night's backlog does not all fall due at the end of the quiet hours at once.
 */
export function releaseAt(until: Date, deliveryId: string): Date {
  let hash = 0;
  for (const char of deliveryId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return new Date(until.getTime() + (hash % RELEASE_SPREAD_MS));
}
