// Scheduling's part in a person's data rights (docs/design/data-rights.md §6; scheduling.md §2,
// S4, video-meetings.md V1).
// Export: the bookings made for them (subject `user`): type, status, times, the calendar, the
// context, the video link and a cancel reason; never the meeting provider's key or its sync state.
// Erasure:
// - bookings: hold (logs), a year from each booking's end. History is never rewritten (S4): a
//   booking is never deleted and keeps its calendar, time and subject, so the row stays, naming
//   them only by id; the site is an Identity address id, which Identity erases;
// - a cancel reason (written by them or by staff about them) becomes "[erased]": detach.
// Calendars are staff's (staff accounts are never erased, Identity's blocker) and vendors'.
// Blocks erasure: a confirmed booking that has not ended (they cancel it, or it happens, first).
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  logsUntil,
  safeRows,
  type ErasureBlocker,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, gt, isNotNull, ne } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { schedulingBookings as bookings } from './schema';

const theirs = (userId: string) =>
  and(eq(bookings.subjectKind, 'user'), eq(bookings.subjectRef, userId));

export function schedulingPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db, clock } = deps;

  return {
    name: 'core-api.scheduling',

    async export(userId): Promise<PersonalRecords> {
      const rows = await db
        .select({
          id: bookings.id,
          resourceId: bookings.resourceId,
          type: bookings.type,
          status: bookings.status,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
          contextRef: bookings.contextRef,
          locationRef: bookings.locationRef,
          joinUrl: bookings.joinUrl,
          rescheduledFrom: bookings.rescheduledFrom,
          cancelReason: bookings.cancelReason,
          changedBy: bookings.changedBy,
          createdAt: bookings.createdAt,
          updatedAt: bookings.updatedAt,
        })
        .from(bookings)
        .where(theirs(userId))
        .orderBy(asc(bookings.startsAt));
      return { bookings: safeRows(rows) };
    },

    async blockers(userId): Promise<ErasureBlocker[]> {
      const open = await db
        .select({ id: bookings.id })
        .from(bookings)
        .where(
          and(theirs(userId), eq(bookings.status, 'confirmed'), gt(bookings.endsAt, clock.now())),
        )
        .orderBy(asc(bookings.startsAt));
      return open.map((b) => ({
        kind: 'booking',
        ref: b.id,
        reason: 'A booking still to come: cancel it, or let it happen, first.',
      }));
    },

    erase(userId, { at }) {
      return db.transaction(async (tx) => {
        const reasons = await tx
          .update(bookings)
          .set({ cancelReason: ERASED_TEXT, updatedAt: at })
          .where(
            and(
              theirs(userId),
              isNotNull(bookings.cancelReason),
              ne(bookings.cancelReason, ERASED_TEXT),
            ),
          )
          .returning({ id: bookings.id });
        const kept = await tx
          .select({ endsAt: bookings.endsAt })
          .from(bookings)
          .where(theirs(userId));
        return {
          deleted: {},
          detached: { 'booking cancel reasons': reasons.length },
          held: holdFor(
            'bookings',
            HOLD_REASONS.logs,
            kept.map((b) => b.endsAt),
            logsUntil,
          ),
        };
      });
    },
  };
}
