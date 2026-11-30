// Shared data access for scheduling (docs/design/scheduling.md §3, §5): audit rows and booking
// events written in the caller's transaction.
import {
  BookingCancelledV1,
  BookingConfirmedV1,
  BookingReminderV1,
  BookingRescheduledV1,
} from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, stateMachine, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import {
  schedulingBookings,
  schedulingResources,
  type BookingStatus,
  type ChangedBy,
} from './schema';

export type Resource = typeof schedulingResources.$inferSelect;
export type Booking = typeof schedulingBookings.$inferSelect;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Actor {
  type: 'user' | 'staff' | 'service' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

export const BOOKING = stateMachine<BookingStatus>('booking', {
  confirmed: ['rescheduled', 'cancelled', 'completed', 'no_show'],
  rescheduled: [],
  cancelled: [],
  completed: [],
  no_show: [],
});

export const notFound = (what: string) => new AppError('NOT_FOUND', 404, `No such ${what}.`);

/** The trigger behind S1 raises exclusion_violation (23P01) for an overlapping booking. */
export const isOverlap = (error: unknown): boolean => {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === '23P01';
};

export function createStore({ db, clock }: { db: Db; clock: Clock }) {
  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: id.startsWith('bkg_') ? 'booking' : 'scheduling_resource', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const bookingData = (booking: Booking, resource: Resource) => ({
    bookingId: booking.id,
    type: booking.type,
    subjectRef: booking.subjectRef,
    vendorRef: resource.kind === 'vendor' ? resource.ref : null,
    startsAt: booking.startsAt.toISOString(),
    endsAt: booking.endsAt.toISOString(),
    joinUrl: booking.joinUrl,
  });

  const meta = (actor: Actor) => ({
    producer: 'core-api',
    ...(actor.requestId ? { requestId: actor.requestId } : {}),
  });

  return {
    db,
    clock,
    audit,

    async resource(id: string, tx: Db | Tx = db): Promise<Resource> {
      const [row] = await tx
        .select()
        .from(schedulingResources)
        .where(eq(schedulingResources.id, id));
      if (!row) throw notFound('calendar');
      return row;
    },

    confirmed: (tx: Tx, booking: Booking, resource: Resource, actor: Actor) =>
      enqueueEvent(
        tx,
        BookingConfirmedV1,
        { data: bookingData(booking, resource), ...meta(actor) },
        clock,
      ),

    rescheduled: (tx: Tx, booking: Booking, resource: Resource, previous: string, actor: Actor) =>
      enqueueEvent(
        tx,
        BookingRescheduledV1,
        {
          data: { ...bookingData(booking, resource), previousBookingId: previous },
          ...meta(actor),
        },
        clock,
      ),

    cancelled: (tx: Tx, booking: Booking, resource: Resource, by: ChangedBy, actor: Actor) =>
      enqueueEvent(
        tx,
        BookingCancelledV1,
        { data: { ...bookingData(booking, resource), cancelledBy: by }, ...meta(actor) },
        clock,
      ),

    reminder: (tx: Tx, booking: Booking, resource: Resource, lead: '24h' | '1h') =>
      enqueueEvent(
        tx,
        BookingReminderV1,
        { data: { ...bookingData(booking, resource), lead }, producer: 'core-api' },
        clock,
      ),
  };
}

export type Store = ReturnType<typeof createStore>;
