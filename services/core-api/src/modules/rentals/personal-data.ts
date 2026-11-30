// Equipment rental's part in a person's data rights (docs/design/data-rights.md §6;
// equipment-rental.md §2). The subject is the renter.
// Export: their bookings (the site address and note they gave, the quote's amounts, the deposit
// taken, refunded and kept, each state and date), the handover and return records of those
// bookings (condition, hours, the vehicle's last four, a claim and the owner's words on it), and
// the disputes they raised with Ops' outcome. Never Ops' names or notes, nor the photos' ids (the
// files are the uploader's, in Media's part).
// Erasure, by data class (as Commerce's orders and TD-19's handovers):
// - bookings: detach (the site address "[erased]", the note cleared, their own cancel reason
//   "[erased]"); the machine, quantity, dates, states and every amount stay, the owner's record of
//   the hire; the owner's decline reason is the owner's words, kept;
// - a deposit taken through Payments: hold 8 years from the hire's end (tax and accounting, the
//   owner's books);
// - handover and return records of their bookings: detach (the vehicle's last four cleared); what
//   happened, when, the condition, hours, claim and photos stay. The photos are the recorder's
//   uploads: they go with Media's part when the recorder is erased (Media runs last);
// - disputes they raised: detach (their reason "[erased]"); Ops' outcome and amount stay.
// The owner's staff appear only by id (recorded_by, created_by): pseudonymous, kept.
// Blocks erasure: a booking requested, awaiting its deposit, confirmed, on hire, returned or
// disputed (it is settled, declined, cancelled or expired first).
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type ErasureBlocker,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { PartErasure, PersonalDataPart } from '../privacy';
import type { BookingStatus } from './rules';
import { rentalBookings, rentalDisputes, rentalRecords } from './schema';

/** Bookings still in play: erasure waits for them (design §3). */
export const OPEN_BOOKINGS: readonly BookingStatus[] = [
  'requested',
  'awaiting_deposit',
  'confirmed',
  'on_hire',
  'returned',
  'disputed',
];

export function rentalsPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;
  const theirs = (userId: string) => eq(rentalBookings.renterUserId, userId);

  const idsOf = async (userId: string): Promise<string[]> =>
    (await db.select({ id: rentalBookings.id }).from(rentalBookings).where(theirs(userId))).map(
      (r) => r.id,
    );

  return {
    name: 'core-api.rentals',

    async export(userId): Promise<PersonalRecords> {
      const ids = await idsOf(userId);
      if (ids.length === 0) return { bookings: [], records: [], disputes: [] };
      const [bookings, records, disputes] = await Promise.all([
        db
          .select({
            id: rentalBookings.id,
            equipmentId: rentalBookings.equipmentId,
            ownerOrgId: rentalBookings.ownerOrgId,
            quantity: rentalBookings.quantity,
            startsAt: rentalBookings.startsAt,
            endsAt: rentalBookings.endsAt,
            billingUnit: rentalBookings.billingUnit,
            withOperator: rentalBookings.withOperator,
            handoverMode: rentalBookings.handoverMode,
            siteAddress: rentalBookings.siteAddress,
            note: rentalBookings.note,
            rentPaise: rentalBookings.rentPaise,
            operatorPaise: rentalBookings.operatorPaise,
            depositPaise: rentalBookings.depositPaise,
            depositPaidAt: rentalBookings.depositPaidAt,
            depositRefundedPaise: rentalBookings.depositRefundedPaise,
            depositRetainedPaise: rentalBookings.depositRetainedPaise,
            status: rentalBookings.status,
            declineReason: rentalBookings.declineReason,
            cancelledBy: rentalBookings.cancelledBy,
            cancelReason: rentalBookings.cancelReason,
            requestedAt: rentalBookings.requestedAt,
            confirmedAt: rentalBookings.confirmedAt,
            endedAt: rentalBookings.endedAt,
          })
          .from(rentalBookings)
          .where(theirs(userId))
          .orderBy(asc(rentalBookings.requestedAt)),
        db
          .select({
            id: rentalRecords.id,
            bookingId: rentalRecords.bookingId,
            kind: rentalRecords.kind,
            recordedAt: rentalRecords.recordedAt,
            condition: rentalRecords.condition,
            hoursRun: rentalRecords.hoursRun,
            vehicleClass: rentalRecords.vehicleClass,
            vehicleLast4: rentalRecords.vehicleLast4,
            note: rentalRecords.note,
            claimPaise: rentalRecords.claimPaise,
            claimNote: rentalRecords.claimNote,
          })
          .from(rentalRecords)
          .where(inArray(rentalRecords.bookingId, ids))
          .orderBy(asc(rentalRecords.recordedAt)),
        db
          .select({
            id: rentalDisputes.id,
            bookingId: rentalDisputes.bookingId,
            reason: rentalDisputes.reason,
            raisedAt: rentalDisputes.raisedAt,
            outcome: rentalDisputes.outcome,
            retainedPaise: rentalDisputes.retainedPaise,
            decidedAt: rentalDisputes.decidedAt,
          })
          .from(rentalDisputes)
          .where(inArray(rentalDisputes.bookingId, ids))
          .orderBy(asc(rentalDisputes.raisedAt)),
      ]);
      return {
        bookings: safeRows(bookings),
        records: safeRows(records),
        disputes: safeRows(disputes),
      };
    },

    async blockers(userId): Promise<ErasureBlocker[]> {
      const open = await db
        .select({ id: rentalBookings.id })
        .from(rentalBookings)
        .where(and(theirs(userId), inArray(rentalBookings.status, [...OPEN_BOOKINGS])))
        .orderBy(asc(rentalBookings.requestedAt));
      return open.map((b) => ({
        kind: 'rental_booking',
        ref: b.id,
        reason: 'An equipment hire still open: let it be settled, or cancel it, first.',
      }));
    },

    erase(userId) {
      return db.transaction(async (tx): Promise<PartErasure> => {
        const ids = (
          await tx.select({ id: rentalBookings.id }).from(rentalBookings).where(theirs(userId))
        ).map((r) => r.id);
        if (ids.length === 0) {
          return {
            deleted: {},
            detached: {
              'rental site addresses and notes': 0,
              'rental cancel reasons': 0,
              'rental dispute reasons': 0,
              'rental vehicle numbers': 0,
            },
            held: [],
          };
        }
        // A delivery keeps an address (the table's check), so it becomes "[erased]".
        const words = await tx
          .update(rentalBookings)
          .set({
            siteAddress: sql`case when ${rentalBookings.siteAddress} is null then null else ${ERASED_TEXT} end`,
            note: null,
          })
          .where(
            and(
              theirs(userId),
              or(
                and(
                  isNotNull(rentalBookings.siteAddress),
                  ne(rentalBookings.siteAddress, ERASED_TEXT),
                ),
                isNotNull(rentalBookings.note),
              ),
            ),
          )
          .returning({ id: rentalBookings.id });
        const reasons = await tx
          .update(rentalBookings)
          .set({ cancelReason: ERASED_TEXT })
          .where(
            and(
              theirs(userId),
              eq(rentalBookings.cancelledBy, 'renter'),
              isNotNull(rentalBookings.cancelReason),
              ne(rentalBookings.cancelReason, ERASED_TEXT),
            ),
          )
          .returning({ id: rentalBookings.id });
        const disputes = await tx
          .update(rentalDisputes)
          .set({ reason: ERASED_TEXT })
          .where(
            and(
              inArray(rentalDisputes.bookingId, ids),
              eq(rentalDisputes.raisedBy, userId),
              ne(rentalDisputes.reason, ERASED_TEXT),
            ),
          )
          .returning({ id: rentalDisputes.id });
        const vehicles = await tx
          .update(rentalRecords)
          .set({ vehicleLast4: null })
          .where(and(inArray(rentalRecords.bookingId, ids), isNotNull(rentalRecords.vehicleLast4)))
          .returning({ id: rentalRecords.id });
        const deposits = await tx
          .select({ endedAt: rentalBookings.endedAt, paidAt: rentalBookings.depositPaidAt })
          .from(rentalBookings)
          .where(and(theirs(userId), isNotNull(rentalBookings.depositPaidAt)));
        return {
          deleted: {},
          detached: {
            'rental site addresses and notes': words.length,
            'rental cancel reasons': reasons.length,
            'rental dispute reasons': disputes.length,
            'rental vehicle numbers': vehicles.length,
          },
          held: holdFor(
            'rental deposits',
            HOLD_REASONS.tax,
            deposits.map((d) => d.endedAt ?? d.paidAt!),
            statutoryUntil,
          ),
        };
      });
    },
  };
}
