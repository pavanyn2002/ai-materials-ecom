// The hire itself (docs/design/equipment-rental.md §3): the machine goes out (handover) and comes
// back (return) with photos, hours and condition; a damage claim is accepted, settled after its
// window or disputed to Ops; the deposit then goes back to the renter less what is kept for the
// owner (I4, I9). The amount kept for the owner stays held at Payments for Finance to release
// (design §7): nothing here pays the owner.
import { AppError, newId } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { lockBooking, move, ownerBooking, recordsOf, renterBooking } from './booking-store';
import { audit, ownerScope, type Actor, type RentalsContext } from './context';
import type { Deposits } from './deposits';
import {
  assertClaim,
  assertPhotos,
  decidedRetained,
  disputeWindowEnds,
  settle,
  type Condition,
  type DisputeOutcome,
} from './rules';
import {
  rentalDisputes,
  rentalProofMedia,
  rentalRecords,
  type Booking,
  type RentalDispute,
  type RentalRecord,
} from './schema';
import { RENTALS_DISPUTE_HOURS, RENTALS_PROOF_PHOTOS_MIN } from './settings';

/** What the owner writes down when a machine goes out or comes back. */
export interface RecordInput {
  condition: Condition;
  hoursRun: number | null;
  vehicleClass: string | null;
  vehicleLast4: string | null;
  note: string | null;
  photoMediaIds: string[];
}

export interface ReturnInput extends RecordInput {
  /** The damage claim: its amount (at most the deposit) and the owner's words. */
  claimPaise: bigint | null;
  claimNote: string | null;
}

export interface Decision {
  outcome: DisputeOutcome;
  /** The amount kept for the owner, for a split. */
  splitPaise: bigint | null;
  note: string | null;
}

const trimmed = (text: string | null) => text?.trim() || null;

export function createLifecycle(ctx: RentalsContext, deposits: Deposits) {
  const { db, clock, settings, ports } = ctx;

  /** Photos the person uploaded themselves, in number, each used once (I7). */
  async function assertProof(ownerOrgId: string, userId: string, ids: readonly string[], at: Date) {
    assertPhotos(ids, settings.at(RENTALS_PROOF_PHOTOS_MIN, at, ownerScope(ownerOrgId)));
    const owned = await ports.media.ownedFiles(userId, ids);
    if (ids.some((id) => !owned.has(id))) {
      throw new AppError('RENTAL_PROOF_INVALID', 422, 'Use photos you uploaded yourself.');
    }
  }

  async function writeRecord(
    tx: Tx,
    booking: Booking,
    kind: 'handover' | 'return',
    input: RecordInput & { claimPaise?: bigint | null; claimNote?: string | null },
    actor: Actor,
    now: Date,
  ): Promise<RentalRecord> {
    const row: RentalRecord = {
      id: newId('rqr'),
      bookingId: booking.id,
      kind,
      recordedBy: actor.id ?? 'system',
      recordedAt: now,
      condition: input.condition,
      hoursRun: input.hoursRun,
      vehicleClass: input.vehicleClass,
      vehicleLast4: input.vehicleLast4?.trim() || null,
      note: trimmed(input.note),
      photoMediaIds: [...input.photoMediaIds],
      claimPaise: input.claimPaise ?? null,
      claimNote: trimmed(input.claimNote ?? null),
    };
    await tx.insert(rentalRecords).values(row);
    if (row.photoMediaIds.length > 0) {
      const taken = await tx
        .insert(rentalProofMedia)
        .values(row.photoMediaIds.map((mediaId) => ({ mediaId, recordId: row.id })))
        .onConflictDoNothing()
        .returning({ mediaId: rentalProofMedia.mediaId });
      if (taken.length !== row.photoMediaIds.length) {
        throw new AppError('RENTAL_PROOF_REUSED', 422, 'A photo already proves another record.');
      }
    }
    return row;
  }

  /** The deposit's end: what goes back is refunded once, what is kept stays held (I4, I5). */
  async function settleIn(
    tx: Tx,
    booking: Booking,
    retainedPaise: bigint,
    actor: Actor,
  ): Promise<Booking> {
    const outcome = settle(booking.depositPaise, retainedPaise);
    // The step first (a settled or cancelled booking moves no money), then the refund.
    const next = await move(
      ctx,
      tx,
      booking,
      'settled',
      deposits.settled(booking, outcome.refundPaise, outcome.retainedPaise, clock.now()),
    );
    await deposits.refund(booking, outcome.refundPaise, 'settle');
    await audit(
      ctx,
      tx,
      actor,
      'booking.settled',
      { type: 'rental_booking', id: booking.id },
      {
        refundedPaise: outcome.refundPaise.toString(),
        retainedPaise: outcome.retainedPaise.toString(),
      },
    );
    return next;
  }

  const returnRecord = async (tx: Tx, bookingId: string): Promise<RentalRecord> => {
    const [row] = await tx
      .select()
      .from(rentalRecords)
      .where(and(eq(rentalRecords.bookingId, bookingId), eq(rentalRecords.kind, 'return')));
    if (!row) throw new AppError('RENTAL_NO_RETURN', 409, 'The machine has not been returned.');
    return row;
  };

  return {
    /** The machine goes out: confirmed (deposit held when one is due) to on hire. */
    async handover(
      ownerOrgId: string,
      id: string,
      input: RecordInput,
      actor: Actor,
    ): Promise<Booking> {
      const seen = await ownerBooking(db, ownerOrgId, id);
      const now = clock.now();
      await assertProof(ownerOrgId, actor.id ?? '', input.photoMediaIds, now);
      const next = await db.transaction(async (tx) => {
        const booking = await lockBooking(tx, seen.id);
        const moved = await move(ctx, tx, booking, 'on_hire');
        await writeRecord(tx, booking, 'handover', input, actor, now);
        await audit(ctx, tx, actor, 'booking.handed_over', { type: 'rental_booking', id });
        await ports.media.claimFiles(actor.id ?? '', input.photoMediaIds);
        return moved;
      });
      return next;
    },

    /** The machine comes back; with no claim the deposit is settled at once. */
    async returned(
      ownerOrgId: string,
      id: string,
      input: ReturnInput,
      actor: Actor,
    ): Promise<Booking> {
      const seen = await ownerBooking(db, ownerOrgId, id);
      assertClaim(input.claimPaise, seen.depositPaise);
      const now = clock.now();
      await assertProof(ownerOrgId, actor.id ?? '', input.photoMediaIds, now);
      const next = await db.transaction(async (tx) => {
        const booking = await lockBooking(tx, seen.id);
        assertClaim(input.claimPaise, booking.depositPaise);
        const moved = await move(
          ctx,
          tx,
          booking,
          'returned',
          {},
          { claimPaise: input.claimPaise },
        );
        await writeRecord(tx, booking, 'return', input, actor, now);
        await audit(ctx, tx, actor, 'booking.returned', { type: 'rental_booking', id });
        await ports.media.claimFiles(actor.id ?? '', input.photoMediaIds);
        return input.claimPaise === null ? settleIn(tx, moved, 0n, actor) : moved;
      });
      return next;
    },

    /** The renter accepts the claim: the deposit is settled with it kept (I9). */
    async acceptClaim(userId: string, id: string, actor: Actor): Promise<Booking> {
      await renterBooking(db, userId, id);
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        const claim = (await returnRecord(tx, id)).claimPaise;
        if (booking.status !== 'returned' || claim === null) {
          throw new AppError('INVALID_TRANSITION', 409, 'There is no claim to accept.');
        }
        return settleIn(tx, booking, claim, actor);
      });
    },

    /** After the window the owner may settle a claim the renter left alone. */
    async settleAfterWindow(ownerOrgId: string, id: string, actor: Actor): Promise<Booking> {
      await ownerBooking(db, ownerOrgId, id);
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        const record = await returnRecord(tx, id);
        if (booking.status !== 'returned' || record.claimPaise === null) {
          throw new AppError('INVALID_TRANSITION', 409, 'There is no open claim to settle.');
        }
        const hours = settings.at(RENTALS_DISPUTE_HOURS, clock.now(), ownerScope(ownerOrgId));
        if (clock.now() < disputeWindowEnds(record.recordedAt, hours)) {
          throw new AppError('RENTAL_WINDOW_OPEN', 409, 'The renter still has time to respond.');
        }
        return settleIn(tx, booking, record.claimPaise, actor);
      });
    },

    /** The renter disputes the claim within the window: Ops decide (I9). */
    async dispute(userId: string, id: string, reason: string, actor: Actor): Promise<Booking> {
      await renterBooking(db, userId, id);
      return db.transaction(async (tx) => {
        const booking = await lockBooking(tx, id);
        const record = await returnRecord(tx, id);
        if (booking.status !== 'returned' || record.claimPaise === null) {
          throw new AppError('INVALID_TRANSITION', 409, 'There is no claim to dispute.');
        }
        const now = clock.now();
        const hours = settings.at(RENTALS_DISPUTE_HOURS, now, ownerScope(booking.ownerOrgId));
        if (now >= disputeWindowEnds(record.recordedAt, hours)) {
          throw new AppError(
            'RENTAL_WINDOW_CLOSED',
            409,
            'The time to dispute this claim has passed.',
          );
        }
        const moved = await move(ctx, tx, booking, 'disputed');
        await tx.insert(rentalDisputes).values({
          id: newId('rqd'),
          bookingId: id,
          ownerOrgId: booking.ownerOrgId,
          reason: reason.trim(),
          raisedBy: userId,
          raisedAt: now,
          outcome: null,
          retainedPaise: null,
          decisionNote: null,
          decidedBy: null,
          decidedAt: null,
        });
        await audit(ctx, tx, actor, 'booking.disputed', { type: 'rental_booking', id });
        return moved;
      });
    },

    /** Ops decide a dispute: between nothing and the deposit is kept for the owner (I9). */
    async decide(disputeId: string, decision: Decision, actor: Actor): Promise<Booking> {
      return db.transaction(async (tx) => {
        const [dispute] = await tx
          .select()
          .from(rentalDisputes)
          .where(and(eq(rentalDisputes.id, disputeId), isNull(rentalDisputes.decidedAt)))
          .for('update');
        if (!dispute) throw new AppError('NOT_FOUND', 404, 'No such open dispute.');
        const booking = await lockBooking(tx, dispute.bookingId);
        const claim = (await returnRecord(tx, booking.id)).claimPaise ?? 0n;
        const retained = decidedRetained(
          decision.outcome,
          claim,
          booking.depositPaise,
          decision.splitPaise,
        );
        await tx
          .update(rentalDisputes)
          .set({
            outcome: decision.outcome,
            retainedPaise: retained,
            decisionNote: trimmed(decision.note),
            decidedBy: actor.id ?? 'system',
            decidedAt: clock.now(),
          })
          .where(eq(rentalDisputes.id, disputeId));
        await audit(
          ctx,
          tx,
          actor,
          'dispute.decided',
          { type: 'rental_booking', id: booking.id },
          {
            outcome: decision.outcome,
            retainedPaise: retained.toString(),
          },
        );
        return settleIn(tx, booking, retained, actor);
      });
    },

    /** A booking's handover and return, oldest first: to its parties and to Ops. */
    records: (bookingId: string) => recordsOf(db, bookingId),

    async disputeOf(bookingId: string): Promise<RentalDispute | null> {
      const [row] = await db
        .select()
        .from(rentalDisputes)
        .where(eq(rentalDisputes.bookingId, bookingId));
      return row ?? null;
    },

    /** Disputes waiting for Ops, oldest first. */
    async openDisputes(): Promise<RentalDispute[]> {
      return db
        .select()
        .from(rentalDisputes)
        .where(isNull(rentalDisputes.decidedAt))
        .orderBy(asc(rentalDisputes.raisedAt))
        .limit(200);
    },
  };
}

export type Lifecycle = ReturnType<typeof createLifecycle>;
