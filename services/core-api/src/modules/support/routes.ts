// Support desk routes (docs/design/support.md §4): customers' own tickets on the web, and
// Support's desk in Ops.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { aiAnswer, aiAnswerSchema } from '../ai';
import { placeAllowedOf } from '../cities';
import {
  CHANNELS,
  ENTRY_KINDS,
  EXTERNAL_REF,
  MAX_BODY,
  TEAMS,
  TICKET_KINDS,
  TICKET_STATUSES,
  type TicketStatus,
} from './rules';
import type { Ticket, TicketEntry } from './schema';
import type { Actor, Support } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/** Per person, not per address: customers on mobile networks share addresses. */
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal ? request.principal.userId : request.ip;
/** Anti-automation (R1-52): tickets a person may open in an hour, far beyond real need. */
const OPEN_LIMIT = { max: 30, timeWindow: '1 hour', keyGenerator: perPerson };
/** Anti-automation (R1-52): messages a person may write in an hour, room for a conversation. */
const MESSAGE_LIMIT = { max: 120, timeWindow: '1 hour', keyGenerator: perPerson };
const READ = { auth: { permission: 'support:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'support:manage', kinds: ['staff'] } } as const;
const tags = ['support'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const Params = z.object({ id: Id('tkt') });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const Body = z.string().trim().min(2).max(MAX_BODY);
const Subject = z.string().trim().min(3).max(200);

const CustomerLinks = z.object({
  projectId: Id('prj').optional(),
  milestoneId: Id('pms').optional(),
  quickJobId: Id('qjb').optional(),
  orderId: Id('mto').optional(),
  serviceRequestId: Id('srq').optional(),
});
const StaffLinks = CustomerLinks.extend({
  holdId: z.string().max(64).optional(),
  conversationId: z.string().max(64).optional(),
});

const EntryDto = z.object({
  id: z.string(),
  kind: z.enum(ENTRY_KINDS),
  visibility: z.enum(['customer', 'internal']),
  body: z.string().nullable(),
  actorType: z.enum(['user', 'staff', 'system']),
  actorId: z.string().nullable(),
  createdAt: When,
});

const CustomerTicketDto = z.object({
  id: z.string(),
  kind: z.enum(TICKET_KINDS),
  /** How it reached us, and NCH's docket for one it forwarded: the complainant's copy (CP8, CP9). */
  channel: z.enum(CHANNELS),
  externalRef: z.string().nullable(),
  subject: z.string(),
  status: z.enum(TICKET_STATUSES),
  projectId: z.string().nullable(),
  milestoneId: z.string().nullable(),
  quickJobId: z.string().nullable(),
  orderId: z.string().nullable(),
  serviceRequestId: z.string().nullable(),
  respondBy: When,
  resolveBy: When,
  firstResponseAt: When.nullable(),
  resolution: z.string().nullable(),
  resolvedAt: When.nullable(),
  csatScore: z.number().int().nullable(),
  createdAt: When,
  updatedAt: When,
});

const StaffTicketDto = CustomerTicketDto.extend({
  customerId: z.string().nullable(),
  holdId: z.string().nullable(),
  conversationId: z.string().nullable(),
  team: z.enum(TEAMS),
  assigneeId: z.string().nullable(),
  level: z.number().int(),
  respondBreachedAt: When.nullable(),
  resolveBreachedAt: When.nullable(),
  closedAt: When.nullable(),
  csatComment: z.string().nullable(),
  version: z.number().int(),
});

const customerOut = (t: Ticket): z.infer<typeof CustomerTicketDto> => ({
  id: t.id,
  kind: t.kind,
  channel: t.channel,
  externalRef: t.externalRef,
  subject: t.subject,
  status: t.status,
  projectId: t.projectId,
  milestoneId: t.milestoneId,
  quickJobId: t.quickJobId,
  orderId: t.orderId,
  serviceRequestId: t.serviceRequestId,
  respondBy: t.respondBy.toISOString(),
  resolveBy: t.resolveBy.toISOString(),
  firstResponseAt: iso(t.firstResponseAt),
  resolution: t.resolution,
  resolvedAt: iso(t.resolvedAt),
  csatScore: t.csatScore,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

const staffOut = (t: Ticket): z.infer<typeof StaffTicketDto> => ({
  ...customerOut(t),
  customerId: t.customerId,
  holdId: t.holdId,
  conversationId: t.conversationId,
  team: t.team,
  assigneeId: t.assigneeId,
  level: t.level,
  respondBreachedAt: iso(t.respondBreachedAt),
  resolveBreachedAt: iso(t.resolveBreachedAt),
  closedAt: iso(t.closedAt),
  csatComment: t.csatComment,
  version: t.version,
});

const entryOut = (e: TicketEntry): z.infer<typeof EntryDto> => ({
  id: e.id,
  kind: e.kind,
  visibility: e.visibility,
  body: e.body,
  actorType: e.actorType,
  actorId: e.actorId,
  createdAt: e.createdAt.toISOString(),
});

/** Staff also see which replies began as an AI draft (ai-assists-ops.md A2); customers do not. */
const StaffEntryDto = EntryDto.extend({ aiAssisted: z.boolean() });
const staffEntryOut = (e: TicketEntry): z.infer<typeof StaffEntryDto> => ({
  ...entryOut(e),
  aiAssisted: e.aiCallId !== null,
});

const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

export function registerSupportRoutes(app: ZodApp, support: Support): void {
  // Customers (S1, S2).
  app.post(
    '/v1/support/tickets',
    {
      config: { ...USER, rateLimit: OPEN_LIMIT },
      schema: {
        operationId: 'openSupportTicket',
        tags,
        body: z.object({
          kind: z.enum(TICKET_KINDS),
          subject: Subject,
          message: Body,
          links: CustomerLinks.optional(),
        }),
        response: { 201: CustomerTicketDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const ticket = await support.openForCustomer(actor.id!, request.body, actor);
      return reply.code(201).send(customerOut(ticket));
    },
  );

  app.get(
    '/v1/support/tickets',
    {
      config: USER,
      schema: {
        operationId: 'mySupportTickets',
        tags,
        response: { 200: z.object({ tickets: z.array(CustomerTicketDto) }) },
      },
    },
    async (request) => ({
      tickets: (await support.listForCustomer(actorOf(request).id!)).map(customerOut),
    }),
  );

  app.get(
    '/v1/support/tickets/:id',
    {
      config: USER,
      schema: {
        operationId: 'mySupportTicket',
        tags,
        params: Params,
        response: {
          200: z.object({ ticket: CustomerTicketDto, entries: z.array(EntryDto) }),
        },
      },
    },
    async (request) => {
      const { ticket, entries } = await support.customerView(
        actorOf(request).id!,
        request.params.id,
      );
      return { ticket: customerOut(ticket), entries: entries.map(entryOut) };
    },
  );

  app.post(
    '/v1/support/tickets/:id/messages',
    {
      config: { ...USER, rateLimit: MESSAGE_LIMIT },
      schema: {
        operationId: 'writeOnSupportTicket',
        tags,
        params: Params,
        body: z.object({ body: Body }),
        response: { 200: CustomerTicketDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return customerOut(
        await support.customerMessage(actor.id!, request.params.id, request.body.body, actor),
      );
    },
  );

  app.post(
    '/v1/support/tickets/:id/csat',
    {
      config: USER,
      schema: {
        operationId: 'rateSupportTicket',
        tags,
        params: Params,
        body: z.object({
          score: z.number().int().min(1).max(5),
          comment: z.string().trim().max(1000).optional(),
        }),
        response: { 200: CustomerTicketDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return customerOut(await support.rate(actor.id!, request.params.id, request.body, actor));
    },
  );

  // Staff.
  app.get(
    '/admin/support/tickets',
    {
      config: READ,
      schema: {
        operationId: 'supportQueue',
        tags,
        querystring: z.object({
          status: z.enum(TICKET_STATUSES).optional(),
          kind: z.enum(TICKET_KINDS).optional(),
          team: z.enum(TEAMS).optional(),
          assigneeId: z.string().max(40).optional(),
          customerId: z.string().startsWith('usr_').max(40).optional(),
          /** The tickets linked to one warranty claim or paid request (warranties.md §4). */
          serviceRequestId: Id('srq').optional(),
          breached: z.enum(['true', 'false']).optional(),
        }),
        response: { 200: z.object({ tickets: z.array(StaffTicketDto) }) },
      },
    },
    async (request) => ({
      tickets: (
        await support.list({ ...request.query, breached: request.query.breached === 'true' })
      ).map(staffOut),
    }),
  );

  app.post(
    '/admin/support/tickets',
    {
      config: MANAGE,
      schema: {
        operationId: 'logSupportTicket',
        tags,
        body: z.object({
          kind: z.enum(TICKET_KINDS),
          channel: z.enum(CHANNELS),
          customerId: z.string().startsWith('usr_').max(40).nullable(),
          subject: Subject,
          message: Body,
          links: StaffLinks.optional(),
          /** NCH's docket number, required on channel `nch` (CP8). */
          externalRef: z.string().trim().regex(EXTERNAL_REF).nullable().optional(),
        }),
        response: { 201: StaffTicketDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(staffOut(await support.openForStaff(request.body, actorOf(request)))),
  );

  app.get(
    '/admin/support/tickets/:id',
    {
      config: READ,
      schema: {
        operationId: 'supportTicket',
        tags,
        params: Params,
        response: { 200: z.object({ ticket: StaffTicketDto, entries: z.array(StaffEntryDto) }) },
      },
    },
    async (request) => {
      const { ticket, entries } = await support.staffView(request.params.id);
      return { ticket: staffOut(ticket), entries: entries.map(staffEntryOut) };
    },
  );

  app.post(
    '/admin/support/tickets/:id/entries',
    {
      config: MANAGE,
      schema: {
        operationId: 'addSupportEntry',
        tags,
        params: Params,
        body: z.object({
          kind: z.enum(['reply', 'note']),
          body: Body,
          /** The `ticket_reply` draft this reply began as (ai-assists-ops.md A2). */
          aiCallId: Id('aic').optional(),
        }),
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(await support.addEntry(request.params.id, request.body, actorOf(request))),
  );

  // AI assists (docs/design/ai-assists-ops.md §4): drafts for staff, answered 200 with or
  // without one, so the desk keeps working when an assist cannot help.
  app.post(
    '/admin/support/tickets/:id/ai/summary',
    {
      config: READ,
      schema: {
        operationId: 'supportTicketAiSummary',
        tags,
        params: Params,
        response: {
          200: aiAnswerSchema(
            z.object({
              summary: z.string(),
              customerWants: z.string(),
              openQuestions: z.array(z.string()),
              nextStep: z.string(),
            }),
          ),
        },
      },
    },
    async (request) => aiAnswer(await support.aiSummary(request.params.id, actorOf(request))),
  );

  app.post(
    '/admin/support/tickets/:id/ai/reply',
    {
      config: MANAGE,
      schema: {
        operationId: 'supportTicketAiReply',
        tags,
        params: Params,
        response: { 200: aiAnswerSchema(z.object({ reply: z.string() })) },
      },
    },
    async (request) => aiAnswer(await support.aiReply(request.params.id, actorOf(request))),
  );

  app.post(
    '/admin/support/tickets/:id/assign',
    {
      config: MANAGE,
      schema: {
        operationId: 'assignSupportTicket',
        tags,
        params: Params,
        body: z.object({
          team: z.enum(TEAMS),
          assigneeId: z.string().startsWith('usr_').max(40).nullable(),
        }),
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(await support.assign(request.params.id, request.body, actorOf(request))),
  );

  app.post(
    '/admin/support/tickets/:id/escalate',
    {
      config: MANAGE,
      schema: {
        operationId: 'escalateSupportTicket',
        tags,
        params: Params,
        body: z.object({ team: z.enum(TEAMS), note: Body }),
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(await support.escalate(request.params.id, request.body, actorOf(request))),
  );

  app.put(
    '/admin/support/tickets/:id/links',
    {
      config: MANAGE,
      schema: {
        operationId: 'linkSupportTicket',
        tags,
        params: Params,
        body: StaffLinks,
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(
        await support.link(
          request.params.id,
          request.body,
          actorOf(request),
          placeAllowedOf(request),
        ),
      ),
  );

  app.post(
    '/admin/support/tickets/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setSupportTicketStatus',
        tags,
        params: Params,
        body: z.object({
          status: z.enum(TICKET_STATUSES),
          /** Required to resolve: sent to the customer (S6). */
          resolution: Body.optional(),
        }),
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(
        await support.setStatus(
          request.params.id,
          request.body as { status: TicketStatus; resolution?: string },
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/admin/support/tickets/:id/dispute',
    {
      config: MANAGE,
      schema: {
        operationId: 'disputeFromSupportTicket',
        tags,
        params: Params,
        /** What is wrong, in words: recorded on the milestone or job (10–2,000 characters). */
        body: z.object({ issue: z.string().trim().min(10).max(2000) }),
        response: { 200: StaffTicketDto },
      },
    },
    async (request) =>
      staffOut(
        await support.dispute(
          request.params.id,
          request.body.issue,
          actorOf(request),
          placeAllowedOf(request),
        ),
      ),
  );
}
