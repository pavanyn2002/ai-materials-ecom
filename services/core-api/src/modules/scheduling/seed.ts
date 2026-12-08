// A demo's consultation calendar (scheduling.md §2): one member of staff who takes consultation
// calls in office hours, so the customer site has free times to offer. Safe to run again.
import type { Hours } from './rules';
import type { Actor, Resource } from './store';

const STAFF_REF = /^usr_[0-9A-HJKMNP-TV-Z]{26}$/;
/** Monday to Saturday, 10:00 to 18:00 IST. */
export const DEMO_CONSULT_HOURS: readonly Hours[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  startMinute: 600,
  endMinute: 1080,
}));

interface Calendars {
  byRef(kind: 'staff', ref: string): Promise<Resource | undefined>;
  create(
    kind: 'staff',
    ref: string,
    input: { name: string; skills: ['consult']; status: 'active' },
    actor: Actor,
  ): Promise<Resource>;
  setHours(resourceId: string, hours: Hours[], actor: Actor): Promise<unknown>;
}

/**
 * Makes `staffUserId`'s consultation calendar with the demo's hours; a calendar they already have
 * is left as it is, hours and all. Returns whether one was made.
 */
export async function seedConsultCalendar(
  calendars: Calendars,
  staffUserId: string,
  actor: Actor,
): Promise<boolean> {
  if (!STAFF_REF.test(staffUserId)) throw new Error('the staff user id is not one of Identity’s');
  if (await calendars.byRef('staff', staffUserId)) return false;
  const made = await calendars.create(
    'staff',
    staffUserId,
    { name: 'Consultation desk', skills: ['consult'], status: 'active' },
    actor,
  );
  await calendars.setHours(made.id, [...DEMO_CONSULT_HOURS], actor);
  return true;
}
