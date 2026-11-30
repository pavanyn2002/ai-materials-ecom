// Bookings: a renter asks, the owner confirms (or declines), the deposit is held, either side may
// cancel before the machine goes out (docs/design/equipment-rental.md §3). The price is the
// server's, frozen at the request (I3); availability is decided under the machine's lock at the
// confirmation (I2). Handover, return and settlement are in lifecycle.ts.
import { AppError, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { takingsOf } from './calendar';
import {
  announce,
  bookingsWhere,
  loadBooking,
  lockBooking,
  lockMachine,
  move,
  ownerBooking,
  renterBooking,
} from './booking-store';
import { audit, isEnabled, ownerScope, SYSTEM, type Actor, type RentalsContext } from './context';
import type { Deposits } from './deposits';
import {
  fits,
  OPEN_PER_RENTER_MAX,
  quoteRent,
  type BillingUnit,
  type BookingStatus,
  type HandoverMode,
  type Quote,
} from './rules';
import { quoteToStore, rentalBookings, type Booking, type Equipment } from './schema';
import {
  RENTALS_AUTO_CONFIRM,
  RENTALS_DEPOSIT_MIN,
  RENTALS_DEPOSIT_PERCENT,
  RENTALS_HORIZON_DAYS,
  RENTALS_MAX_HIRE_DAYS,
  RENTALS_MIN_NOTICE_HOURS,
  RENTALS_MONTH_DAYS,
} from './settings';

export interface BookingRequest {
  unit: BillingUnit;
  startsAt: Date;
  endsAt: Date;
  quantity: number;
  withOperator: boolean;
  handoverMode: HandoverMode;
  siteAddress: string | null;
  note: string | null;
}

/** Who is cancelling: the renter or the owner's organisation. */
export type Canceller = { by: 'renter'; userId: string } | { by: 'owner'; orgId: string };

const trimmed = (text: string | null) => text?.trim() || null;

export function createBookings(
  ctx: RentalsContext,
  deposits: Deposits,
  machineOf: (id: string) => Promise<Equipment>,
) {
  const { db, clock, settings } = ctx;

  /** The business's terms for a quote at `now`, the owner's own where it sets them. */
  function termsFor(ownerOrgId: string, now: Date) {
    const party = ownerScope(ownerOrgId);
    return {
      now,
      monthDays: settings.at(RENTALS_MONTH_DAYS, now),
      minNoticeHours: settings.at(RENTALS_MIN_NOTICE_HOURS, now, party),
      maxHireDays: settings.at(RENTALS_MAX_HIRE_DAYS, now, party),
      horizonDays: settings.at(RENTALS_HORIZON_DAYS, now),
      depositPercentBps: settings.at(RENTALS_DEPOSIT_PERCENT, now, party),
      depositMinPaise: BigInt(settings.at(RENTALS_DEPOSIT_MIN, now, party)),
    };
  }

  /** The price of asking for this machine this way, or the 422 saying what is wrong with it. */
  function quoteFor(machine: Equipment, input: BookingRequest, now: Date): Quote {
    if (input.quantity > machine.units) {
      throw new AppError('RENTAL_QUANTITY_INVALID', 422, 'The owner has fewer units than that.');
    }
    return quoteRent({
      unit: input.unit,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      quantity: input.quantity,
      rates: {
        hourPaise: machine.rateHourPaise,
        dayPaise: machine.rateDayPaise,
        monthPaise: machine.rateMonthPaise,
      },
      withOperator: input.withOperator,
      operatorAvailable: machine.operatorAvailable,
      operatorRateDayPaise: machine.operatorRateDayPaise,
      depositPerUnitPaise: machine.depositPaise,
      terms: termsFor(machine.ownerOrgId, now),
    });
  }

  function assertHandover(machine: Equipment, input: BookingRequest): void {
    if (input.handoverMode === 'pickup' && !machine.selfPickup) {
      throw new AppError('RENTAL_HANDOVER_UNAVAILABLE', 422, 'This owner does not offer pickup.');
    }
    if (input.handoverMode === 'delivery' && !machine.delivers) {
      throw new AppError('RENTAL_HANDOVER_UNAVAILABLE', 422, 'This owner does not deliver.');
    }
    if (input.handoverMode === 'delivery' && !trimmed(input.siteAddress)) {
      throw new AppError('RENTAL_SITE_REQUIRED', 422, 'Say where the machine is to be delivered.');
    }
  }

  /** A renter may keep only so many open requests on a machine, so the owner's list stays theirs. */
  async function assertRoomForRequest(tx: Tx, machineId: string, renterUserId: string) {
    const [open] = await tx
      .select({ n: sql<string>`count(*)` })
      .from(rentalBookings)
      .where(
        and(
          eq(rentalBookings.equipmentId, machineId),
          eq(rentalBookings.renterUserId, renterUserId),
          inArray(rentalBookings.status, ['requested', 'awaiting_deposit']),
        ),
      );
    if (Number(open?.n ?? 0) >= OPEN_PER_RENTER_MAX) {
      throw new AppError(
        'RENTAL_TOO_MANY_OPEN',
        409,
        `You have ${OPEN_PER_RENTER_MAX} open requests on this machine; wait for the owner or cancel one.`,
      );
    }
  }

  async function assertFree(machine: Equipment, input: BookingRequest, now: Date, except?: string) {
    const taken = await takingsOf(db, machine.id, input.startsAt, input.endsAt, now, except);
    if (!fits(machine.units, taken, input.startsAt, input.endsAt, input.quantity)) {
      throw new AppError('RENTAL_UNITS_TAKEN', 409, 'Those units are not free for that period.');
    }
  }

  /** The owner confirms: units checked under the machine's lock, the deposit's hold opened. */
  async function confirm(ownerOrgId: string, id: string, actor: Actor): Promise<Booking> {
    return db.transaction(async (tx) => {
      const booking = await lockBooking(tx, id);
      if (booking.ownerOrgId !== ownerOrgId)
        throw new AppError('NOT_FOUND', 404, 'No such booking.');
      if (booking.status !== 'requested') {
        throw new AppError(
          'INVALID_TRANSITION',
          409,
          `A ${booking.status} booking cannot be confirmed.`,
        );
      }
      const machine = await lockMachine(tx, booking.equipmentId);
      if (machine.status !== 'listed' || !isEnabled(ctx, machine.ownerOrgId)) {
        throw new AppError('RENTALS_OFF', 409, 'This machine is not open for bookings.');
      }
      const now = clock.now();
      const taken = await takingsOf(tx, machine.id, booking.startsAt, booking.endsAt, now, id);
      if (!fits(machine.units, taken, booking.startsAt, booking.endsAt, booking.quantity)) {
        throw new AppError(
          'RENTAL_UNITS_TAKEN',
          409,
          'Those units are no longer free for that period.',
        );
      }
      const confirmed = await confirmedBooking(tx, booking, now);
      await audit(ctx, tx, actor, `booking.${confirmed.status}`, { type: 'rental_booking', id });
      return confirmed;
    });
  }

  async function reconciled(id: string) {
    try {
      return await deposits.sync(id);
    } catch (error) {
      if (!(error instanceof AppError) || error.status < 500) throw error;
      const [booking] = await db.select().from(rentalBookings).where(eq(rentalBookings.id, id));
      return { booking: booking as Booking, view: { checked: false, checkout: null } };
    }
  }

  return {
    /** The price without asking: what the renter is shown first. */
    async quote(machineId: string, input: BookingRequest): Promise<Quote> {
      const machine = await machineOf(machineId);
      return quoteFor(machine, input, clock.now());
    },

    /**
     * A request, in the caller's transaction (so a replayed key returns the first answer). A
     * renter belonging to the owning organisation is refused (I8).
     */
    async requestIn(
      tx: Tx,
      machineId: string,
      renterUserId: string,
      renterOrgIds: readonly string[],
      input: BookingRequest,
      actor: Actor,
    ): Promise<Booking> {
      const machine = await machineOf(machineId);
      if (renterOrgIds.includes(machine.ownerOrgId)) {
        throw new AppError(
          'RENTAL_OWN_EQUIPMENT',
          403,
          'You cannot hire your own organisation’s machine.',
        );
      }
      assertHandover(machine, input);
      const now = clock.now();
      const quote = quoteFor(machine, input, now);
      await assertFree(machine, input, now);
      // The machine's row, locked, makes counting a renter's open requests and adding one a single
      // step: requests of one renter for one machine take turns (the same lock confirmations use).
      await lockMachine(tx, machine.id);
      await assertRoomForRequest(tx, machine.id, renterUserId);
      const row: Booking = {
        id: newId('rqb'),
        equipmentId: machine.id,
        ownerOrgId: machine.ownerOrgId,
        renterUserId,
        quantity: input.quantity,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        billingUnit: input.unit,
        withOperator: input.withOperator,
        handoverMode: input.handoverMode,
        siteAddress: trimmed(input.siteAddress),
        note: trimmed(input.note),
        quote: quoteToStore(quote),
        rentPaise: quote.rentPaise,
        operatorPaise: quote.operatorPaise,
        depositPaise: quote.depositPaise,
        depositIntentId: null,
        depositHoldId: null,
        depositDueAt: null,
        depositPaidAt: null,
        depositRefundedPaise: 0n,
        depositRetainedPaise: 0n,
        status: 'requested',
        declineReason: null,
        cancelledBy: null,
        cancelReason: null,
        requestedAt: now,
        confirmedAt: null,
        endedAt: null,
        version: 1,
        updatedAt: now,
      };
      await tx.insert(rentalBookings).values(row);
      await audit(ctx, tx, actor, 'booking.requested', { type: 'rental_booking', id: row.id });
      await announce(ctx, tx, row, null);
      return row;
    },

    /** With `rentals.bookings.auto_confirm` on for the owner, the confirmation follows the request. */
    async autoConfirm(id: string): Promise<Booking> {
      const [row] = await db.select().from(rentalBookings).where(eq(rentalBookings.id, id));
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such booking.');
      if (
        row.status !== 'requested' ||
        !settings.at(RENTALS_AUTO_CONFIRM, clock.now(), ownerScope(row.ownerOrgId))
      ) {
        return row;
      }
      try {
        return await confirm(row.ownerOrgId, id, SYSTEM);
      } catch (error) {
        // The request stands for the owner to confirm or decline; the renter is told its state.
        if (error instanceof AppError) return row;
        throw error;
      }
    },

    confirm,

    async decline(ownerOrgId: string, id: string, reason: string, actor: Actor): Promise<Booking> {
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        if (booking.ownerOrgId !== ownerOrgId)
          throw new AppError('NOT_FOUND', 404, 'No such booking.');
        const next = await move(ctx, tx, booking, 'declined', {
          declineReason: reason.trim(),
          endedAt: clock.now(),
        });
        await audit(ctx, tx, actor, 'booking.declined', { type: 'rental_booking', id });
        return next;
      });
    },

    /**
     * Before the machine goes out, either side may cancel; a deposit held is refunded in full
     * (design Q7). A deposit paid in the same moment is found first and refunded, never lost.
     */
    async cancel(who: Canceller, id: string, reason: string, actor: Actor): Promise<Booking> {
      const seen =
        who.by === 'renter'
          ? await renterBooking(db, who.userId, id)
          : await ownerBooking(db, who.orgId, id);
      if (seen.status === 'awaiting_deposit') await deposits.sync(id);
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        if (booking.status === 'awaiting_deposit' && booking.depositIntentId) {
          if ((await deposits.giveUp(booking.depositIntentId)) === 'paid') {
            throw new AppError(
              'RENTAL_DEPOSIT_PAID',
              409,
              'The deposit has just been paid; try again.',
            );
          }
        }
        const held =
          booking.depositPaidAt !== null ? booking.depositPaise - booking.depositRefundedPaise : 0n;
        // The step first (a booking that cannot be cancelled moves no money), then the refund.
        const next = await move(ctx, tx, booking, 'cancelled', {
          cancelledBy: who.by,
          cancelReason: reason.trim(),
          ...deposits.settled(booking, held, 0n, clock.now()),
        });
        await deposits.refund(booking, held, 'cancel');
        await audit(
          ctx,
          tx,
          actor,
          'booking.cancelled',
          { type: 'rental_booking', id },
          { by: who.by },
        );
        return next;
      });
    },

    /** The renter's booking, its deposit reconciled with Payments first (a read need not fail). */
    async readForRenter(userId: string, id: string) {
      await renterBooking(db, userId, id);
      return reconciled(id);
    },

    async readForOwner(ownerOrgId: string, id: string) {
      await ownerBooking(db, ownerOrgId, id);
      return reconciled(id);
    },

    reconciled,

    get: (id: string) => loadBooking(db, id),
    ofRenter: (userId: string, statuses?: readonly BookingStatus[]) =>
      bookingsWhere(db, { renterUserId: userId }, statuses),
    ofOwner: (ownerOrgId: string, statuses?: readonly BookingStatus[]) =>
      bookingsWhere(db, { ownerOrgId }, statuses),
    all: (statuses?: readonly BookingStatus[]) => bookingsWhere(db, { all: true }, statuses),
  };

  /** Opens the deposit's hold, or confirms at once when none is due (or it was already paid). */
  async function confirmedBooking(tx: Tx, booking: Booking, now: Date): Promise<Booking> {
    if (booking.depositPaise === 0n)
      return move(ctx, tx, booking, 'confirmed', { confirmedAt: now });
    const opened = await deposits.open(booking, now);
    if (opened.captured) {
      return move(ctx, tx, booking, 'confirmed', { ...opened.patch, depositPaidAt: now });
    }
    return move(ctx, tx, booking, 'awaiting_deposit', opened.patch);
  }
}

export type Bookings = ReturnType<typeof createBookings>;
