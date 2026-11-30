// Request and response shapes for the scheduling routes (docs/design/scheduling.md §4).
import { z } from 'zod';
import { BOOKING_TYPES } from './rules';
import type { Booking, Resource } from './store';

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_${ULID}$`), `a ${prefix} id`);

export const When = z.iso.datetime();
export const BookingId = id('bkg');
export const ResourceId = id('rsc');
export const TimeOffId = id('tof');
export const OrgParams = z.object({ orgId: id('org') });
export const Type = z.enum(BOOKING_TYPES);
export const Reason = z.string().trim().min(3).max(500);
/** Context ids from other modules: a lead, project or quick job. */
export const ContextRef = z.string().regex(/^[a-z]{2,5}_[0-9A-HJKMNP-TV-Z]{26}$/, 'an id');

export const SlotQuery = z.object({
  from: z.iso.date(),
  days: z.coerce.number().int().min(1).max(21).default(7),
});

export const Hours = z
  .array(
    z.object({
      weekday: z.number().int().min(1).max(7),
      startMinute: z.number().int().min(0).max(1440),
      endMinute: z.number().int().min(0).max(1440),
    }),
  )
  .max(28);

export const TimeOffBody = z.object({
  startsAt: When,
  endsAt: When,
  reason: z.string().trim().min(2).max(200),
});

/** Time off as its calendar's owner sees it (FS-06): to list and remove it. */
export const TimeOffDto = z.object({
  id: z.string(),
  startsAt: When,
  endsAt: When,
  reason: z.string(),
});
export const TimeOffListDto = z.object({ timeOff: z.array(TimeOffDto) });
export const timeOffOut = (t: {
  id: string;
  startsAt: Date;
  endsAt: Date;
  reason: string;
}): z.infer<typeof TimeOffDto> => ({
  id: t.id,
  startsAt: t.startsAt.toISOString(),
  endsAt: t.endsAt.toISOString(),
  reason: t.reason,
});

export const SlotDto = z.object({ startsAt: When, endsAt: When });
export const SlotsDto = z.object({ slots: z.array(SlotDto) });

export const BookingDto = z.object({
  id: z.string(),
  type: Type,
  status: z.enum(['confirmed', 'rescheduled', 'cancelled', 'completed', 'no_show']),
  startsAt: When,
  endsAt: When,
  joinUrl: z.string().nullable(),
  contextRef: z.string().nullable(),
  locationRef: z.string().nullable(),
  rescheduledFrom: z.string().nullable(),
});

/** What staff see in addition: whose calendar, and who it is for. */
export const StaffBookingDto = BookingDto.extend({
  resourceId: z.string(),
  subjectKind: z.enum(['user', 'org']),
  subjectRef: z.string(),
  changedBy: z.string().nullable(),
  cancelReason: z.string().nullable(),
});

export const ResourceDto = z.object({
  id: z.string(),
  kind: z.enum(['staff', 'vendor']),
  ref: z.string(),
  name: z.string(),
  skills: z.array(Type),
  status: z.enum(['active', 'inactive']),
});

export const HoursDto = z.object({ hours: Hours });

const iso = (d: Date) => d.toISOString();

export const bookingOut = (b: Booking): z.infer<typeof BookingDto> => ({
  id: b.id,
  type: b.type,
  status: b.status,
  startsAt: iso(b.startsAt),
  endsAt: iso(b.endsAt),
  joinUrl: b.joinUrl,
  contextRef: b.contextRef,
  locationRef: b.locationRef,
  rescheduledFrom: b.rescheduledFrom,
});

export const staffBookingOut = (b: Booking): z.infer<typeof StaffBookingDto> => ({
  ...bookingOut(b),
  resourceId: b.resourceId,
  subjectKind: b.subjectKind,
  subjectRef: b.subjectRef,
  changedBy: b.changedBy,
  cancelReason: b.cancelReason,
});

export const resourceOut = (r: Resource): z.infer<typeof ResourceDto> => ({
  id: r.id,
  kind: r.kind,
  ref: r.ref,
  name: r.name,
  skills: r.skills,
  status: r.status,
});

export const slotsOut = (slots: { startsAt: Date; endsAt: Date }[]) => ({
  slots: slots.map((s) => ({ startsAt: iso(s.startsAt), endsAt: iso(s.endsAt) })),
});
