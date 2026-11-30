// A booking's deposit at Payments (docs/design/equipment-rental.md I4, I5, §6): opening its hold,
// finding out that it was paid (or that its time ran out), and refunding what goes back. Every
// call that moves money carries a key derived from the booking and the reason (a cancellation's
// refund and a settlement's have their own), so a retry never moves it twice. The booking's step
// is validated and applied first and the money asked for after it, with the booking locked as
// Enquiries' calls are, so a step that is refused never moves money and a refund that fails undoes
// its step.
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { loadBooking, lockBooking, lockMachine, move } from './booking-store';
import { takingsOf } from './calendar';
import { audit, ownerScope, SYSTEM, type RentalsContext } from './context';
import { depositDueAt, fits } from './rules';
import { RENTALS_DEPOSIT_DUE_HOURS } from './settings';
import type { Booking } from './schema';

export const openKey = (bookingId: string) => `rental-deposit:${bookingId}`;
/** Why a deposit goes back: the booking ended before the hire, or the hire was settled. */
export type RefundKind = 'cancel' | 'settle';
export const refundKey = (bookingId: string, kind: RefundKind) =>
  `rental-refund:${kind}:${bookingId}`;
const REFUND_REASON = 'rental deposit returned';

/** What a read learned about the deposit: whether Payments could be asked, and how to pay. */
export interface DepositView {
  checked: boolean;
  checkout: Record<string, unknown> | null;
}

export function createDeposits(ctx: RentalsContext) {
  const { db, clock, settings, ports } = ctx;

  /** Opens the hold for a confirmed request and returns what to keep on the booking. */
  async function open(booking: Booking, now: Date) {
    const intent = await ports.payments.openDeposit(
      { renterRef: booking.renterUserId, bookingId: booking.id, amountPaise: booking.depositPaise },
      openKey(booking.id),
    );
    const dueHours = settings.at(RENTALS_DEPOSIT_DUE_HOURS, now, ownerScope(booking.ownerOrgId));
    // Payments gives an intent up by itself after a while (about 30 minutes): a deposit is not due
    // after that, or the machine would stay held for a checkout that can no longer be paid.
    const due = depositDueAt(now, dueHours);
    return {
      captured: intent.status === 'captured',
      patch: {
        depositIntentId: intent.intentId,
        depositHoldId: intent.holdId,
        depositDueAt: intent.expiresAt < due ? intent.expiresAt : due,
        confirmedAt: now,
      },
    };
  }

  /** Refunds `amountPaise` of the held deposit once (I5); nothing when there is nothing to send. */
  async function refund(booking: Booking, amountPaise: bigint, kind: RefundKind): Promise<void> {
    if (amountPaise <= 0n) return;
    if (!booking.depositHoldId) {
      throw new AppError('RENTAL_DEPOSIT_UNHELD', 409, 'No deposit is held for this booking.');
    }
    await ports.payments.refund(
      booking.depositHoldId,
      amountPaise,
      REFUND_REASON,
      refundKey(booking.id, kind),
    );
  }

  /** Stamps what was refunded and retained on the booking; the amounts never exceed the deposit. */
  const settled = (booking: Booking, refundPaise: bigint, retainedPaise: bigint, now: Date) => ({
    depositRefundedPaise: booking.depositRefundedPaise + refundPaise,
    depositRetainedPaise: booking.depositRetainedPaise + retainedPaise,
    endedAt: now,
  });

  /**
   * The deposit was found paid: the booking is confirmed (under its lock, once). A payment that
   * landed after its time may find the units booked by someone else meanwhile: the machine's
   * calendar is read again under its lock, always (I2), and when they are gone the booking expires and
   * the deposit goes back in full, never double-booking the machine.
   */
  async function paid(tx: Tx, id: string): Promise<Booking> {
    const row = await lockBooking(tx, id);
    if (row.status !== 'awaiting_deposit') return row;
    // Read after the locks, never before a call to Payments that may have straddled the due time.
    const now = clock.now();
    const machine = await lockMachine(tx, row.equipmentId);
    const taken = await takingsOf(tx, machine.id, row.startsAt, row.endsAt, now, row.id);
    if (!fits(machine.units, taken, row.startsAt, row.endsAt, row.quantity)) {
      const expired = await move(ctx, tx, row, 'expired', {
        depositPaidAt: now,
        ...settled(row, row.depositPaise, 0n, now),
      });
      await refund(row, row.depositPaise, 'cancel');
      await audit(ctx, tx, SYSTEM, 'booking.expired_paid_late', { type: 'rental_booking', id });
      return expired;
    }
    const next = await move(ctx, tx, row, 'confirmed', { depositPaidAt: now });
    await audit(ctx, tx, SYSTEM, 'booking.deposit_paid', { type: 'rental_booking', id });
    return next;
  }

  async function lapse(id: string, now: Date): Promise<void> {
    await db.transaction(async (tx) => {
      const row = await lockBooking(tx, id);
      if (row.status !== 'awaiting_deposit') return;
      await move(ctx, tx, row, 'expired', { endedAt: now });
      await audit(ctx, tx, SYSTEM, 'booking.expired', { type: 'rental_booking', id });
    });
  }

  /**
   * Reconciles a booking waiting for its deposit with Payments: paid is confirmed; past its time
   * and unpaid is given up (a payment that lands meanwhile wins). Throws what Payments throws;
   * a caller that only reads may carry on without the answer.
   */
  async function sync(id: string): Promise<{ booking: Booking; view: DepositView }> {
    const booking = await loadBooking(db, id);
    if (booking.status !== 'awaiting_deposit' || !booking.depositIntentId) {
      return { booking, view: { checked: true, checkout: null } };
    }
    const now = clock.now();
    const intent = await ports.payments.intent(booking.depositIntentId);
    if (intent.status === 'captured') {
      await db.transaction((tx) => paid(tx, id));
    } else if (intent.status === 'expired') {
      // Payments gave it up: nothing can be paid, so the units are freed.
      await lapse(id, now);
    } else if (booking.depositDueAt !== null && booking.depositDueAt <= now) {
      const won = await giveUp(booking.depositIntentId);
      if (won === 'paid') await db.transaction((tx) => paid(tx, id));
      else await lapse(id, now);
    } else {
      return { booking, view: { checked: true, checkout: intent.checkout } };
    }
    return { booking: await loadBooking(db, id), view: { checked: true, checkout: null } };
  }

  /** Gives the unpaid intent up; `paid` when the money arrived first. */
  async function giveUp(intentId: string): Promise<'given_up' | 'paid'> {
    try {
      await ports.payments.cancelIntent(intentId);
      return 'given_up';
    } catch (error) {
      if (error instanceof AppError && error.code === 'INTENT_PAID') return 'paid';
      throw error;
    }
  }

  return { open, refund, sync, giveUp, settled, paid };
}

export type Deposits = ReturnType<typeof createDeposits>;
