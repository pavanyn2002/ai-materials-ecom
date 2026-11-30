// Service requests' moved work with Projects off (warranties.md §6; editions.md §4.2): a request's
// revisit booking that moved, read without Projects' quick jobs, which an absent Projects has none
// of. Shared tables only, so it compiles in either product cut (E7).
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { aftersalesServiceRequests, type RequestPorts } from '../modules/aftersales';
import { schedulingBookings } from '../modules/scheduling';

export function movedBookingsOnly(db: Db): RequestPorts['movedWork'] {
  return async (statuses, limit) => {
    const r = aftersalesServiceRequests;
    const rows = await db
      .select({
        requestId: r.id,
        bookingId: r.bookingId,
        booking: schedulingBookings.status,
        quickJobId: r.quickJobId,
      })
      .from(r)
      .innerJoin(schedulingBookings, eq(schedulingBookings.id, r.bookingId))
      .where(
        and(
          eq(r.status, 'in_progress'),
          inArray(schedulingBookings.status, [...statuses.bookings] as never[]),
        ),
      )
      .orderBy(asc(r.updatedAt))
      .limit(limit);
    return rows.map((row) => ({ ...row, job: null }));
  };
}
