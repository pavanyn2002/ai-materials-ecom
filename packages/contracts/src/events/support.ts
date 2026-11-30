// Support desk events (core-api support module, docs/design/support.md §5). Ids only.
import { z } from 'zod';
import { defineEvent } from './define-event';

const TicketId = z.string().startsWith('tkt_');
const UserId = z.string().startsWith('usr_');
const Kind = z.enum(['question', 'complaint', 'dispute', 'grievance']);

/** Days, as a setting holds them. */
const Days = z.number().int().positive();

/** A ticket was opened: the customer is acknowledged (a grievance names the officer, S3). */
export const TicketOpenedV1 = defineEvent(
  'support.ticket.opened.v1',
  z.object({
    ticketId: TicketId,
    customerId: UserId,
    kind: Kind,
    /**
     * `support.deadlines.grievance.resolve_days` when the ticket was opened: a grievance's own
     * redress window, which its acknowledgement states (configuration.md S3). Absent from events
     * published before it was added.
     */
    grievanceResolveDays: Days.optional(),
  }),
);

/** Support replied on the ticket: the customer hears there is an answer. */
export const TicketRepliedV1 = defineEvent(
  'support.ticket.replied.v1',
  z.object({ ticketId: TicketId, customerId: UserId }),
);

/** Resolved with a resolution in words; the customer is asked to rate it (S6). */
export const TicketResolvedV1 = defineEvent(
  'support.ticket.resolved.v1',
  z.object({
    ticketId: TicketId,
    customerId: UserId,
    /** `support.tickets.reopen_days` at the resolution, which the message states (S3). */
    reopenDays: Days.optional(),
  }),
);

/** A deadline passed unmet (S4): the ticket was escalated and Support is alerted. */
export const TicketSlaBreachedV1 = defineEvent(
  'support.ticket.sla_breached.v1',
  z.object({
    ticketId: TicketId,
    kind: Kind,
    deadline: z.enum(['respond', 'resolve']),
    dueAt: z.iso.datetime(),
    level: z.number().int(),
  }),
);
