// Support's part in a person's data rights (docs/design/data-rights.md §6; support.md §2).
// Export: the tickets they are the customer of, with the entries they can see on them (internal
// notes are staff's working notes and stay out); never staff ids.
// Erasure:
// - tickets: hold, 3 years from opening (a consumer complaint or grievance can be pursued that
//   long); the subject and the CSAT comment are replaced with "[erased]";
// - their own messages on any ticket: detach, the body replaced with "[erased]";
// - staff's replies and notes: kept as they are, under the same hold (staff's words, not theirs).
// Blocks erasure: an open dispute (it freezes escrow, S5) or an open grievance (redress is owed
// within a month, compliance note §4). An open question or complaint does not block: nothing is
// owed by law, and Support can still close it.
import {
  complaintsUntil,
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  type ErasureBlocker,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { supportTicketEntries, supportTickets } from './schema';

/** Consumer complaints and grievances are kept three years after they were raised. */
const COMPLAINTS_HOLD = HOLD_REASONS.consumer;

export function supportPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;
  const theirs = (userId: string) => eq(supportTickets.customerId, userId);

  return {
    name: 'core-api.support',

    async export(userId): Promise<PersonalRecords> {
      const tickets = await db
        .select({
          id: supportTickets.id,
          kind: supportTickets.kind,
          channel: supportTickets.channel,
          subject: supportTickets.subject,
          projectId: supportTickets.projectId,
          milestoneId: supportTickets.milestoneId,
          quickJobId: supportTickets.quickJobId,
          orderId: supportTickets.orderId,
          holdId: supportTickets.holdId,
          serviceRequestId: supportTickets.serviceRequestId,
          status: supportTickets.status,
          team: supportTickets.team,
          respondBy: supportTickets.respondBy,
          resolveBy: supportTickets.resolveBy,
          resolution: supportTickets.resolution,
          resolvedAt: supportTickets.resolvedAt,
          closedAt: supportTickets.closedAt,
          csatScore: supportTickets.csatScore,
          csatComment: supportTickets.csatComment,
          createdAt: supportTickets.createdAt,
        })
        .from(supportTickets)
        .where(theirs(userId))
        .orderBy(asc(supportTickets.createdAt));
      const ids = tickets.map((t) => t.id);
      const entries =
        ids.length === 0
          ? []
          : await db
              .select({
                id: supportTicketEntries.id,
                ticketId: supportTicketEntries.ticketId,
                kind: supportTicketEntries.kind,
                body: supportTicketEntries.body,
                author: supportTicketEntries.actorType,
                createdAt: supportTicketEntries.createdAt,
              })
              .from(supportTicketEntries)
              .where(
                and(
                  inArray(supportTicketEntries.ticketId, ids),
                  eq(supportTicketEntries.visibility, 'customer'),
                ),
              )
              .orderBy(asc(supportTicketEntries.createdAt));
      return { tickets: safeRows(tickets), ticket_messages: safeRows(entries) };
    },

    async blockers(userId): Promise<ErasureBlocker[]> {
      const open = await db
        .select({ id: supportTickets.id, kind: supportTickets.kind })
        .from(supportTickets)
        .where(
          and(
            theirs(userId),
            inArray(supportTickets.status, ['open', 'waiting']),
            inArray(supportTickets.kind, ['dispute', 'grievance']),
          ),
        );
      return open.map((t) => ({
        kind: `support_${t.kind}`,
        ref: t.id,
        reason:
          t.kind === 'dispute'
            ? 'An open dispute: Support resolves it first.'
            : 'An open grievance: the Grievance Officer answers it first.',
      }));
    },

    erase(userId) {
      return db.transaction(async (tx) => {
        const subjects = await tx
          .update(supportTickets)
          .set({ subject: ERASED_TEXT })
          .where(and(theirs(userId), ne(supportTickets.subject, ERASED_TEXT)))
          .returning({ id: supportTickets.id });
        const csat = await tx
          .update(supportTickets)
          .set({ csatComment: ERASED_TEXT })
          .where(
            and(
              theirs(userId),
              isNotNull(supportTickets.csatComment),
              ne(supportTickets.csatComment, ERASED_TEXT),
            ),
          )
          .returning({ id: supportTickets.id });
        // Their own words on any ticket; staff's replies stay under the hold.
        const messages = await tx
          .update(supportTicketEntries)
          .set({ body: ERASED_TEXT })
          .where(
            and(
              eq(supportTicketEntries.actorType, 'user'),
              eq(supportTicketEntries.actorId, userId),
              isNotNull(supportTicketEntries.body),
              ne(supportTicketEntries.body, ERASED_TEXT),
            ),
          )
          .returning({ id: supportTicketEntries.id });
        const kept = await tx
          .select({ createdAt: supportTickets.createdAt })
          .from(supportTickets)
          .where(theirs(userId));
        const changed = new Set([...subjects, ...csat].map((t) => t.id));
        return {
          deleted: {},
          detached: { 'support tickets': changed.size, 'ticket messages': messages.length },
          held: holdFor(
            'support tickets',
            COMPLAINTS_HOLD,
            kept.map((t) => t.createdAt),
            complaintsUntil,
          ),
        };
      });
    },
  };
}
