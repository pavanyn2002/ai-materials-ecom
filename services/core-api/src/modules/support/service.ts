// Support desk (docs/design/support.md): tickets from every channel with their timeline, the
// deadlines each kind runs against and their escalation (S3, S4), disputes raised through
// Projects (S5), resolution and CSAT (S6). Every change is audited in its transaction (S7).
import {
  TicketOpenedV1,
  TicketRepliedV1,
  TicketResolvedV1,
  TicketSlaBreachedV1,
  type EventDefinition,
} from '@platform/contracts';
import type { AiPrompt } from '@platform/ai';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type { z } from 'zod';
import { NO_AI, type AiDrafts } from '../ai';
import {
  canReopen,
  deadlines,
  externalRefProblem,
  SWEEP_BATCH,
  TICKET,
  type Channel,
  type EntryKind,
  type Team,
  type TicketKind,
  type TicketStatus,
} from './rules';
import {
  AI_TIMELINE_ENTRIES,
  TICKET_REPLY_PROMPT,
  TICKET_SUMMARY_PROMPT,
  type TicketForAi,
} from './ai-prompts';
import { supportTicketEntries, supportTickets, type Ticket } from './schema';
import type { SettingsReader } from '../settings';
import {
  AUTO_CLOSE_DAYS,
  DEADLINE_SETTINGS,
  deadlinesIn,
  DEFAULT_TEAM,
  REOPEN_DAYS,
} from './settings';

export interface Actor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

export interface Links {
  projectId?: string | null | undefined;
  milestoneId?: string | null | undefined;
  quickJobId?: string | null | undefined;
  orderId?: string | null | undefined;
  holdId?: string | null | undefined;
  conversationId?: string | null | undefined;
  serviceRequestId?: string | null | undefined;
}

/** What Support reads and asks of other modules, wired in app.ts (§6). */
export interface SupportPorts {
  /** Whose the subject is (S2); undefined when there is no such subject. */
  projectCustomer(projectId: string): Promise<string | undefined>;
  /** The milestone's project, when it exists. */
  milestoneProject(milestoneId: string): Promise<string | undefined>;
  quickJobCustomer(jobId: string): Promise<string | undefined>;
  orderCustomer(orderId: string): Promise<string | undefined>;
  /** A warranty claim or paid request's customer (warranties.md §4). */
  serviceRequestCustomer(requestId: string): Promise<string | undefined>;
  /**
   * Where a linked project, quick job or order is (cities.md C7), read by the module that owns
   * it; null when there is no such work.
   */
  placeOf(
    subject: { projectId: string } | { quickJobId: string } | { orderId: string },
  ): Promise<{ city: string; pincode: string } | null>;
  /** S5: raise the issue through Projects, which disputes the hold first. */
  raiseIssue(
    subject: { milestoneId: string; projectId: string } | { quickJobId: string },
    text: string,
    actor: Actor,
  ): Promise<void>;
}

/** The caller's city test (cities.md C7), when they are scoped to cities; else undefined. */
export type PlaceTest = (place: { city: string; pincode: string | null }) => boolean;

export interface NewTicket {
  kind: TicketKind;
  channel: Channel;
  customerId: string | null;
  subject: string;
  message: string;
  links?: Links | undefined;
  /** NCH's docket number, for a complaint it forwarded (channel `nch`, CP8); else none. */
  externalRef?: string | null | undefined;
}

const notFound = () => new AppError('NOT_FOUND', 404, 'No such ticket.');
/** A2: not this person's draft for this ticket from the last day, or already sent. */
const draftRefused = () =>
  new AppError(
    'AI_CALL_UNKNOWN',
    422,
    'That draft is not yours for this ticket from the last day, or it was sent already.',
  );
const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';
const closed = () => new AppError('TICKET_CLOSED', 409, 'This ticket is closed; open a new one.');
/** CP8: what a channel and a docket number that do not fit together are told. */
const REF_PROBLEMS: Record<NonNullable<ReturnType<typeof externalRefProblem>>, string> = {
  EXTERNAL_REF_REQUIRED:
    "A complaint from the National Consumer Helpline needs NCH's docket number.",
  NCH_IS_GRIEVANCE: 'A complaint from the National Consumer Helpline is logged as a grievance.',
  EXTERNAL_REF_NOT_EXPECTED:
    'Only a complaint from the National Consumer Helpline carries a docket number.',
};
/** S2: a link to work that is not the ticket's customer's, or not there at all. */
const linkRefused = (by: Actor) =>
  new AppError(
    'LINK_NOT_FOUND',
    422,
    by.type === 'user'
      ? 'Link only your own project, job, order or service request.'
      : "Link only this ticket's customer's project, job, order or service request.",
  );

export function createSupport({
  db,
  clock,
  ports,
  ai,
  settings,
}: {
  db: Db;
  clock: Clock;
  ports: SupportPorts;
  /** Unset: the assists answer `disabled` (docs/design/ai-assists-ops.md §7). */
  ai?: AiDrafts | undefined;
  settings: SettingsReader;
}) {
  /** S3: each kind's deadlines in force now. */
  const deadlinesNow = (kind: TicketKind, now: Date) =>
    deadlines(kind, now, deadlinesIn(settings)(kind, now));
  const audit = (tx: Tx, actor: Actor, action: string, id: string, after: unknown = {}) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'support_ticket', id },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  const publish = <T extends string, S extends z.ZodObject>(
    tx: Tx,
    event: EventDefinition<T, S>,
    data: z.input<S>,
  ) => enqueueEvent(tx, event, { data, producer: 'core-api' }, clock);

  const entry = (
    tx: Tx,
    ticketId: string,
    kind: EntryKind,
    actor: Actor,
    body: string | null,
    visibility: 'customer' | 'internal',
    aiCallId: string | null = null,
  ) =>
    tx.insert(supportTicketEntries).values({
      id: newId('ste'),
      ticketId,
      kind,
      visibility,
      body,
      actorType: actor.type,
      actorId: actor.id ?? null,
      aiCallId,
      createdAt: clock.now(),
    });

  async function lock(tx: Tx, id: string): Promise<Ticket> {
    const [row] = await tx
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, id))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  async function save(tx: Tx, ticket: Ticket, set: Partial<Ticket>): Promise<Ticket> {
    const [row] = await tx
      .update(supportTickets)
      .set({ ...set, version: ticket.version + 1, updatedAt: clock.now() })
      .where(eq(supportTickets.id, ticket.id))
      .returning();
    return row!;
  }

  /** Moves along §3 with its audit row. */
  async function move(
    tx: Tx,
    ticket: Ticket,
    to: TicketStatus,
    actor: Actor,
    set: Partial<Ticket> = {},
  ): Promise<Ticket> {
    TICKET.assert(ticket.status, to);
    const row = await save(tx, ticket, { ...set, status: to });
    await audit(tx, actor, `support.ticket.${to}`, ticket.id, { from: ticket.status });
    return row;
  }

  /** Back to open from resolved, with a fresh resolution deadline. */
  const reopen = (tx: Tx, ticket: Ticket, actor: Actor) =>
    move(tx, ticket, 'open', actor, {
      resolution: null,
      resolvedAt: null,
      resolveBy: deadlinesNow(ticket.kind, clock.now()).resolveBy,
      resolveBreachedAt: null,
    });

  /**
   * S2: every project, job or order linked is the ticket's customer's, whoever links it (R1-52:
   * staff too, so a reply or a dispute never crosses customers; an unknown caller's ticket links
   * none); a milestone belongs to its project.
   */
  async function checkLinks(links: Links, customerId: string | null, by: Actor): Promise<void> {
    const owned = (owner: string | undefined) => owner !== undefined && owner === customerId;
    const refused = () => linkRefused(by);
    if (links.projectId && !owned(await ports.projectCustomer(links.projectId))) throw refused();
    if (links.milestoneId) {
      const project = await ports.milestoneProject(links.milestoneId);
      if (!project || project !== links.projectId) throw refused();
    }
    if (links.quickJobId && !owned(await ports.quickJobCustomer(links.quickJobId))) throw refused();
    if (links.orderId && !owned(await ports.orderCustomer(links.orderId))) throw refused();
    if (
      links.serviceRequestId &&
      !owned(await ports.serviceRequestCustomer(links.serviceRequestId))
    ) {
      throw refused();
    }
  }

  /**
   * C7: whether every project, quick job and order linked is in the caller's cities (a milestone
   * is where its project is); a caller who works in every city passes. Tickets themselves are not
   * scoped (I7); the work they reach is.
   */
  async function inScope(links: Links, within: PlaceTest | undefined): Promise<boolean> {
    if (!within) return true;
    const subjects = [
      links.projectId ? { projectId: links.projectId } : null,
      links.quickJobId ? { quickJobId: links.quickJobId } : null,
      links.orderId ? { orderId: links.orderId } : null,
    ].filter((s): s is NonNullable<typeof s> => s !== null);
    for (const subject of subjects) {
      const place = await ports.placeOf(subject);
      if (place && !within(place)) return false;
    }
    return true;
  }

  /** The customer's own ticket (S1); anyone else's is as good as missing. */
  async function mine(customerId: string, id: string): Promise<Ticket> {
    const [row] = await db
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.id, id), eq(supportTickets.customerId, customerId)));
    if (!row) throw notFound();
    return row;
  }

  /** The ticket as the AI assists read it: its facts and newest entries, oldest first. */
  async function forAi(id: string): Promise<TicketForAi> {
    const ticket = await get(id);
    const entries = (await entriesOf(id, false)).slice(-AI_TIMELINE_ENTRIES);
    const links = (
      [
        ['project', ticket.projectId],
        ['milestone', ticket.milestoneId],
        ['quick job', ticket.quickJobId],
        ['order', ticket.orderId],
        ['payment hold', ticket.holdId],
        ['conversation', ticket.conversationId],
        ['service request', ticket.serviceRequestId],
      ] as const
    ).flatMap(([name, value]) => (value ? [name] : []));
    return {
      kind: ticket.kind,
      channel: ticket.channel,
      status: ticket.status,
      subject: ticket.subject,
      links,
      timeline: entries.map((e) => ({
        kind: e.kind,
        who: e.actorType === 'user' ? 'customer' : e.actorType,
        visibility: e.visibility,
        body: e.body,
        at: e.createdAt,
      })),
    };
  }

  function draftFor<O>(
    prompt: AiPrompt<TicketForAi, O>,
    ticketId: string,
    input: TicketForAi,
    actor: Actor,
  ) {
    if (!ai) return Promise.resolve(NO_AI);
    return ai.draft(prompt, input, {
      orgKey: 'staff',
      actorRef: actor.id ?? 'staff',
      subjectRef: ticketId,
    });
  }

  async function get(id: string): Promise<Ticket> {
    const [row] = await db.select().from(supportTickets).where(eq(supportTickets.id, id));
    if (!row) throw notFound();
    return row;
  }

  const entriesOf = (id: string, customerView: boolean) =>
    db
      .select()
      .from(supportTicketEntries)
      .where(
        and(
          eq(supportTicketEntries.ticketId, id),
          customerView ? eq(supportTicketEntries.visibility, 'customer') : undefined,
        ),
      )
      .orderBy(asc(supportTicketEntries.createdAt), asc(supportTicketEntries.id));

  async function open(input: NewTicket, actor: Actor): Promise<Ticket> {
    const externalRef = input.externalRef ?? null;
    const refProblem = externalRefProblem(input.channel, input.kind, externalRef);
    if (refProblem) throw new AppError(refProblem, 422, REF_PROBLEMS[refProblem]);
    const links = input.links ?? {};
    await checkLinks(links, input.customerId, actor);
    const now = clock.now();
    const due = deadlinesNow(input.kind, now);
    const opened = db.transaction(async (tx) => {
      const [row] = await tx
        .insert(supportTickets)
        .values({
          id: newId('tkt'),
          kind: input.kind,
          channel: input.channel,
          customerId: input.customerId,
          subject: input.subject,
          projectId: links.projectId ?? null,
          milestoneId: links.milestoneId ?? null,
          quickJobId: links.quickJobId ?? null,
          orderId: links.orderId ?? null,
          holdId: links.holdId ?? null,
          conversationId: links.conversationId ?? null,
          serviceRequestId: links.serviceRequestId ?? null,
          externalRef,
          status: 'open',
          team: settings.at(DEFAULT_TEAM),
          level: 0,
          respondBy: due.respondBy,
          resolveBy: due.resolveBy,
          // S3: a grievance is acknowledged as it is received (the opened message says so).
          firstResponseAt: input.kind === 'grievance' && input.customerId ? now : null,
          version: 1,
          createdBy: actor.id ?? 'system',
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await entry(tx, row!.id, 'created', actor, input.message, 'customer');
      await audit(tx, actor, 'support.ticket.opened', row!.id, {
        kind: input.kind,
        channel: input.channel,
      });
      if (input.customerId) {
        await publish(tx, TicketOpenedV1, {
          ticketId: row!.id,
          customerId: input.customerId,
          kind: input.kind,
          // The window a grievance is stamped with, so its acknowledgement states it (S3).
          grievanceResolveDays: settings.at(DEADLINE_SETTINGS.grievance.resolve, now),
        });
      }
      return row!;
    });
    // CP8: one ticket per NCH docket (support_tickets_external_ref_uq).
    return opened.catch((error: unknown) => {
      if (externalRef !== null && isUniqueViolation(error)) {
        throw new AppError(
          'EXTERNAL_REF_TAKEN',
          409,
          'A ticket with this NCH docket number is already logged.',
        );
      }
      throw error;
    });
  }

  return {
    // Customers.
    openForCustomer: (
      customerId: string,
      input: Omit<NewTicket, 'channel' | 'customerId'>,
      actor: Actor,
    ) => open({ ...input, channel: 'web', customerId }, actor),

    listForCustomer: (customerId: string) =>
      db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.customerId, customerId))
        .orderBy(desc(supportTickets.createdAt))
        .limit(100),

    async customerView(customerId: string, id: string) {
      const ticket = await mine(customerId, id);
      return { ticket, entries: await entriesOf(id, true) };
    },

    /** The customer writes: a waiting ticket opens; a resolved one reopens within a week. */
    async customerMessage(customerId: string, id: string, body: string, actor: Actor) {
      await mine(customerId, id);
      return db.transaction(async (tx) => {
        let ticket = await lock(tx, id);
        if (ticket.status === 'closed') throw closed();
        if (ticket.status === 'resolved') {
          const window = settings.at(REOPEN_DAYS) * 86_400_000;
          if (!canReopen(ticket.resolvedAt, clock.now(), window)) throw closed();
          ticket = await reopen(tx, ticket, actor);
          await entry(tx, id, 'reopened', actor, null, 'customer');
        } else if (ticket.status === 'waiting') {
          ticket = await move(tx, ticket, 'open', actor);
        }
        await entry(tx, id, 'customer_message', actor, body, 'customer');
        return ticket;
      });
    },

    /** S6: once, by the ticket's customer, after resolution; a rated ticket closes. */
    async rate(
      customerId: string,
      id: string,
      input: { score: number; comment?: string | undefined },
      actor: Actor,
    ) {
      await mine(customerId, id);
      return db.transaction(async (tx) => {
        const ticket = await lock(tx, id);
        if (ticket.status !== 'resolved' && ticket.status !== 'closed') {
          throw new AppError('TICKET_NOT_RESOLVED', 409, 'Rate a ticket once it is resolved.');
        }
        if (ticket.csatAt) throw new AppError('ALREADY_RATED', 409, 'You already rated this.');
        const now = clock.now();
        const set = { csatScore: input.score, csatComment: input.comment ?? null, csatAt: now };
        const row =
          ticket.status === 'resolved'
            ? await move(tx, ticket, 'closed', actor, { ...set, closedAt: now })
            : await save(tx, ticket, set);
        await entry(tx, id, 'csat', actor, `${input.score} of 5`, 'customer');
        await audit(tx, actor, 'support.ticket.rated', id, { score: input.score });
        return row;
      });
    },

    // Staff.
    openForStaff: (input: NewTicket, actor: Actor) => open(input, actor),

    list(filter: {
      status?: TicketStatus | undefined;
      kind?: TicketKind | undefined;
      team?: Team | undefined;
      assigneeId?: string | undefined;
      customerId?: string | undefined;
      serviceRequestId?: string | undefined;
      breached?: boolean | undefined;
    }) {
      return db
        .select()
        .from(supportTickets)
        .where(
          and(
            // A request's tickets are listed whatever their status; the queue shows live ones.
            filter.status
              ? eq(supportTickets.status, filter.status)
              : filter.serviceRequestId
                ? undefined
                : inArray(supportTickets.status, ['open', 'waiting']),
            filter.kind ? eq(supportTickets.kind, filter.kind) : undefined,
            filter.team ? eq(supportTickets.team, filter.team) : undefined,
            filter.assigneeId ? eq(supportTickets.assigneeId, filter.assigneeId) : undefined,
            filter.customerId ? eq(supportTickets.customerId, filter.customerId) : undefined,
            filter.serviceRequestId
              ? eq(supportTickets.serviceRequestId, filter.serviceRequestId)
              : undefined,
            filter.breached
              ? or(
                  isNotNull(supportTickets.respondBreachedAt),
                  isNotNull(supportTickets.resolveBreachedAt),
                )
              : undefined,
          ),
        )
        .orderBy(asc(supportTickets.resolveBy))
        .limit(200);
    },

    async staffView(id: string) {
      return { ticket: await get(id), entries: await entriesOf(id, false) };
    },

    /** A ticket's summary for staff, from everything they can see (ai-assists-ops.md §1). */
    async aiSummary(id: string, actor: Actor) {
      return draftFor(TICKET_SUMMARY_PROMPT, id, await forAi(id), actor);
    },

    /** A reply for the staff member to edit and send; nobody to reply to, or closed, refuses. */
    async aiReply(id: string, actor: Actor) {
      const ticket = await get(id);
      if (ticket.status === 'closed') throw closed();
      if (!ticket.customerId) {
        throw new AppError('NO_CUSTOMER', 409, 'This caller has no account to reply to.');
      }
      return draftFor(TICKET_REPLY_PROMPT, id, await forAi(id), actor);
    },

    /** A reply to the customer (the first one is the response, S3) or an internal note (S1). */
    async addEntry(
      id: string,
      input: { kind: 'reply' | 'note'; body: string; aiCallId?: string | undefined },
      actor: Actor,
    ) {
      // A2: a reply that began as a draft names the call, which must be this person's own.
      const aiCallId = input.aiCallId ?? null;
      if (
        aiCallId &&
        (input.kind !== 'reply' ||
          !actor.id ||
          !(await ai?.drafted(aiCallId, TICKET_REPLY_PROMPT.purpose, actor.id, id)))
      ) {
        throw draftRefused();
      }
      const recorded = db.transaction(async (tx) => {
        const ticket = await lock(tx, id);
        if (ticket.status === 'closed') throw closed();
        const reply = input.kind === 'reply';
        if (reply && !ticket.customerId) {
          throw new AppError('NO_CUSTOMER', 409, 'This caller has no account to reply to.');
        }
        await entry(
          tx,
          id,
          input.kind,
          actor,
          input.body,
          reply ? 'customer' : 'internal',
          aiCallId,
        );
        await audit(
          tx,
          actor,
          `support.ticket.${input.kind}`,
          id,
          aiCallId ? { aiAssisted: true } : {},
        );
        if (reply) {
          await publish(tx, TicketRepliedV1, { ticketId: id, customerId: ticket.customerId! });
        }
        return save(
          tx,
          ticket,
          reply && !ticket.firstResponseAt ? { firstResponseAt: clock.now() } : {},
        );
      });
      // A2: the same draft sent twice (two tabs, a double click) is refused the second time.
      return recorded.catch((error: unknown) => {
        if (aiCallId && isUniqueViolation(error)) throw draftRefused();
        throw error;
      });
    },

    /** Within `outer` when given (an automation's run, adaptability.md §6.3): a savepoint. */
    async assign(
      id: string,
      input: { team: Team; assigneeId: string | null },
      actor: Actor,
      outer?: Tx,
    ) {
      return (outer ?? db).transaction(async (tx) => {
        const ticket = await lock(tx, id);
        const to = input.assigneeId ? `${input.team}: ${input.assigneeId}` : input.team;
        await entry(tx, id, 'assigned', actor, to, 'internal');
        await audit(tx, actor, 'support.ticket.assigned', id, input);
        return save(tx, ticket, { team: input.team, assigneeId: input.assigneeId });
      });
    },

    async escalate(id: string, input: { team: Team; note: string }, actor: Actor) {
      return db.transaction(async (tx) => {
        const ticket = await lock(tx, id);
        if (ticket.status === 'resolved' || ticket.status === 'closed') {
          throw new AppError('TICKET_NOT_OPEN', 409, 'Only an open ticket is escalated.');
        }
        await entry(tx, id, 'escalated', actor, input.note, 'internal');
        await audit(tx, actor, 'support.ticket.escalated', id, { team: input.team });
        return save(tx, ticket, { team: input.team, level: ticket.level + 1, assigneeId: null });
      });
    },

    async link(id: string, links: Links, actor: Actor, within?: PlaceTest) {
      const current = await get(id);
      // A milestone is checked against the project it is linked with, old or new.
      const checked = links.milestoneId
        ? { ...links, projectId: links.projectId ?? current.projectId }
        : links;
      await checkLinks(checked, current.customerId, actor);
      // C7: work in another city is linked no more than work that does not exist.
      if (!(await inScope(checked, within))) throw linkRefused(actor);
      return db.transaction(async (tx) => {
        const ticket = await lock(tx, id);
        const set = Object.fromEntries(
          Object.entries(links).filter(([, value]) => value !== undefined),
        ) as Partial<Ticket>;
        await entry(tx, id, 'linked', actor, Object.keys(set).join(', '), 'internal');
        await audit(tx, actor, 'support.ticket.linked', id, set);
        return save(tx, ticket, set);
      });
    },

    /** §3 for staff: waiting, reopened, resolved with words sent to the customer (S6), closed. */
    async setStatus(
      id: string,
      input: { status: TicketStatus; resolution?: string | undefined },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const ticket = await lock(tx, id);
        if (input.status === 'resolved') {
          if (!input.resolution) {
            throw new AppError('RESOLUTION_REQUIRED', 422, 'Say how it was resolved.');
          }
          const row = await move(tx, ticket, 'resolved', actor, {
            resolution: input.resolution,
            resolvedAt: clock.now(),
          });
          await entry(tx, id, 'resolved', actor, input.resolution, 'customer');
          if (ticket.customerId) {
            await publish(tx, TicketResolvedV1, {
              ticketId: id,
              customerId: ticket.customerId,
              reopenDays: settings.at(REOPEN_DAYS),
            });
          }
          return row;
        }
        if (input.status === 'open' && ticket.status === 'resolved') {
          const row = await reopen(tx, ticket, actor);
          await entry(tx, id, 'reopened', actor, null, 'customer');
          return row;
        }
        const row = await move(tx, ticket, input.status, actor, {
          ...(input.status === 'closed' ? { closedAt: clock.now() } : {}),
        });
        await entry(tx, id, 'status', actor, input.status, 'internal');
        return row;
      });
    },

    /**
     * S5: the issue is raised on the linked milestone or quick job through Projects, which
     * disputes the hold at Payments first (so the auto-release stops). Ops decide it. R1-52:
     * never from a closed ticket, and only on the ticket's customer's own work, checked afresh
     * (a link may predate that rule).
     */
    async dispute(id: string, text: string, actor: Actor, within?: PlaceTest) {
      const ticket = await get(id);
      if (ticket.status === 'closed') throw closed();
      const subject =
        ticket.milestoneId && ticket.projectId
          ? { milestoneId: ticket.milestoneId, projectId: ticket.projectId }
          : ticket.quickJobId
            ? { quickJobId: ticket.quickJobId }
            : undefined;
      if (!subject) {
        throw new AppError('NOTHING_TO_DISPUTE', 409, 'Link a milestone or quick job first.');
      }
      await checkLinks(subject, ticket.customerId, actor);
      // C7: a person scoped to cities disputes only work in theirs; elsewhere it is not found.
      if (!(await inScope(subject, within))) {
        throw new AppError('NOT_FOUND', 404, 'No such milestone or job.');
      }
      await ports.raiseIssue(subject, text, actor);
      return db.transaction(async (tx) => {
        const current = await lock(tx, id);
        await entry(tx, id, 'dispute', actor, text, 'internal');
        await audit(tx, actor, 'support.ticket.disputed', id, subject);
        return save(tx, current, current.kind === 'dispute' ? {} : { kind: 'dispute' });
      });
    },

    /**
     * S4: each missed deadline is recorded once, escalates the ticket and alerts Support; a
     * resolved ticket nobody touched for a week closes. Returns how many tickets changed.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const system: Actor = { type: 'system' };
      return db.transaction(async (tx) => {
        let changed = 0;
        for (const deadline of ['respond', 'resolve'] as const) {
          const respond = deadline === 'respond';
          const rows = await tx
            .select()
            .from(supportTickets)
            .where(
              and(
                inArray(supportTickets.status, ['open', 'waiting']),
                lte(respond ? supportTickets.respondBy : supportTickets.resolveBy, now),
                isNull(
                  respond ? supportTickets.respondBreachedAt : supportTickets.resolveBreachedAt,
                ),
                respond ? isNull(supportTickets.firstResponseAt) : undefined,
              ),
            )
            .limit(SWEEP_BATCH)
            .for('update', { skipLocked: true });
          for (const ticket of rows) {
            const row = await save(tx, ticket, {
              level: ticket.level + 1,
              ...(respond ? { respondBreachedAt: now } : { resolveBreachedAt: now }),
            });
            await entry(tx, ticket.id, 'sla_breach', system, deadline, 'internal');
            await audit(tx, system, 'support.ticket.sla_breached', ticket.id, { deadline });
            await publish(tx, TicketSlaBreachedV1, {
              ticketId: ticket.id,
              kind: ticket.kind,
              deadline,
              dueAt: (respond ? ticket.respondBy : ticket.resolveBy).toISOString(),
              level: row.level,
            });
            changed += 1;
          }
        }
        const stale = await tx
          .select()
          .from(supportTickets)
          .where(
            and(
              eq(supportTickets.status, 'resolved'),
              lte(
                supportTickets.resolvedAt,
                new Date(now.getTime() - settings.at(AUTO_CLOSE_DAYS) * 86_400_000),
              ),
            ),
          )
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const ticket of stale) {
          await move(tx, ticket, 'closed', system, { closedAt: now });
          changed += 1;
        }
        return changed;
      });
    },
  };
}

export type Support = ReturnType<typeof createSupport>;
