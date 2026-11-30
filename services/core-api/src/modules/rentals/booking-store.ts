// A booking's rows: locking, moving along the state machine (§3, I6) and reading. Every change
// of a booking goes through `move`, so an invalid step is 409 `INVALID_TRANSITION` and each change
// bumps the version.
import { RentalBookingMovedV1 } from '@platform/contracts';
import { AppError } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { RentalsContext } from './context';
import { bookingMachine, type BookingStatus } from './rules';
import {
  rentalBookings,
  rentalEquipment,
  rentalRecords,
  type Booking,
  type Equipment,
  type RentalRecord,
} from './schema';

type Exec = Db | Tx;

/** Columns a step may change besides the status, the version and the time. */
export type BookingPatch = Partial<
  Pick<
    Booking,
    | 'depositIntentId'
    | 'depositHoldId'
    | 'depositDueAt'
    | 'depositPaidAt'
    | 'depositRefundedPaise'
    | 'depositRetainedPaise'
    | 'declineReason'
    | 'cancelledBy'
    | 'cancelReason'
    | 'confirmedAt'
    | 'endedAt'
  >
>;

export const bookingNotFound = () => new AppError('NOT_FOUND', 404, 'No such booking.');

export async function lockBooking(tx: Tx, id: string): Promise<Booking> {
  const [row] = await tx
    .select()
    .from(rentalBookings)
    .where(eq(rentalBookings.id, id))
    .for('update');
  if (!row) throw bookingNotFound();
  return row;
}

/** The machine's row, locked: the one place two confirmations of it take turns (I2). */
export async function lockMachine(tx: Tx, id: string): Promise<Equipment> {
  const [row] = await tx
    .select()
    .from(rentalEquipment)
    .where(eq(rentalEquipment.id, id))
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 404, 'No such machine.');
  return row;
}

/** One step along §3, under the booking's lock. */
export async function move(
  ctx: RentalsContext,
  tx: Tx,
  booking: Booking,
  to: BookingStatus,
  patch: BookingPatch = {},
  facts: { claimPaise?: bigint | null } = {},
): Promise<Booking> {
  bookingMachine.assert(booking.status, to);
  const [row] = await tx
    .update(rentalBookings)
    .set({ ...patch, status: to, version: booking.version + 1, updatedAt: ctx.clock.now() })
    .where(eq(rentalBookings.id, booking.id))
    .returning();
  await announce(ctx, tx, row as Booking, booking.status, facts.claimPaise ?? null);
  return row as Booking;
}

/**
 * The move told to whoever it waits for (handoff-notifications.md H1), in the move's transaction:
 * ids, states and paise only, never the site, a note or a reason (§5).
 */
export async function announce(
  ctx: RentalsContext,
  tx: Tx,
  booking: Booking,
  from: BookingStatus | null,
  claimPaise: bigint | null = null,
): Promise<void> {
  await enqueueEvent(
    tx,
    RentalBookingMovedV1,
    {
      data: {
        bookingId: booking.id,
        equipmentId: booking.equipmentId,
        ownerOrgId: booking.ownerOrgId,
        renterId: booking.renterUserId,
        from,
        to: booking.status,
        cancelledBy: booking.status === 'cancelled' ? booking.cancelledBy : null,
        claimPaise: claimPaise === null ? null : claimPaise.toString(),
        refundedPaise: booking.depositRefundedPaise.toString(),
        retainedPaise: booking.depositRetainedPaise.toString(),
      },
      producer: 'core-api',
    },
    ctx.clock,
  );
}

export async function loadBooking(exec: Exec, id: string): Promise<Booking> {
  const [row] = await exec.select().from(rentalBookings).where(eq(rentalBookings.id, id));
  if (!row) throw bookingNotFound();
  return row;
}

/** The renter's own booking; another person's is absent (I8). */
export async function renterBooking(exec: Exec, userId: string, id: string): Promise<Booking> {
  const row = await loadBooking(exec, id);
  if (row.renterUserId !== userId) throw bookingNotFound();
  return row;
}

/** The owner's own booking; another owner's is absent (I8). */
export async function ownerBooking(exec: Exec, ownerOrgId: string, id: string): Promise<Booking> {
  const row = await loadBooking(exec, id);
  if (row.ownerOrgId !== ownerOrgId) throw bookingNotFound();
  return row;
}

export const recordsOf = (exec: Exec, bookingId: string): Promise<RentalRecord[]> =>
  exec.select().from(rentalRecords).where(eq(rentalRecords.bookingId, bookingId));

const PAGE = 200;

export function bookingsWhere(
  exec: Exec,
  scope: { ownerOrgId: string } | { renterUserId: string } | { all: true },
  statuses?: readonly BookingStatus[],
): Promise<Booking[]> {
  const b = rentalBookings;
  const who =
    'ownerOrgId' in scope
      ? eq(b.ownerOrgId, scope.ownerOrgId)
      : 'renterUserId' in scope
        ? eq(b.renterUserId, scope.renterUserId)
        : undefined;
  const status = statuses && statuses.length > 0 ? inArray(b.status, [...statuses]) : undefined;
  return exec.select().from(b).where(and(who, status)).orderBy(desc(b.requestedAt)).limit(PAGE);
}
