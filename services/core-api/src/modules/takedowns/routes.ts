// Takedown routes (docs/design/intermediary-takedowns.md §4): Ops' queue, an order's record and
// the steps on it. Staff only; reading needs takedowns:read, every write takedowns:manage (T7).
// The evidence kept with each piece of content is never served (T4).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  isOverdue,
  isTargetRef,
  MAX_CONTACT,
  MAX_DETAILS,
  MAX_LOCATOR,
  MAX_REFERENCE,
  MAX_REPLY,
  MAX_REQUESTER_NAME,
  MAX_SOURCE,
  MAX_TARGETS,
  MIN_REPLY,
  OUTCOMES,
  TAKEDOWN_KINDS,
  TAKEDOWN_STATUSES,
  TARGET_KINDS,
  TARGET_STATUSES,
} from './rules';
import type { TakedownOrder, TakedownTarget } from './schema';
import type { Takedowns } from './service';

const READ = { auth: { permission: 'takedowns:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'takedowns:manage', kinds: ['staff'] } } as const;
const tags = ['takedowns'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const Params = z.object({ id: Id('tdo') });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const Line = (max: number) =>
  z
    .string()
    .trim()
    .min(2)
    .max(max)
    .regex(/^[^\r\n]*$/, 'one line');

const TargetBody = z
  .object({
    kind: z.enum(TARGET_KINDS),
    /** The owning module's id: rev_, pfi_, prj_ (the project's gallery), cpi_ or cmg_. */
    ref: z.string().max(40),
    /** How the order names it (a URL, a description). */
    locator: z.string().trim().min(1).max(MAX_LOCATOR).optional(),
  })
  .refine((t) => isTargetRef(t.kind, t.ref), {
    message: 'an id of that kind',
    path: ['ref'],
  });
const Targets = z.array(TargetBody).min(1).max(MAX_TARGETS);

const OrderDto = z.object({
  id: z.string(),
  kind: z.enum(TAKEDOWN_KINDS),
  source: z.string(),
  reference: z.string(),
  receivedAt: When,
  dueAt: When,
  status: z.enum(TAKEDOWN_STATUSES).describe('open: content waits; actioned: awaiting the reply'),
  /** Still open at or past its deadline, now. */
  overdue: z.boolean(),
  breachedAt: When.nullable(),
  actionedAt: When.nullable(),
  outcome: z.enum(OUTCOMES).nullable(),
  repliedAt: When.nullable(),
  createdAt: When,
});

const TargetDto = z.object({
  id: z.string(),
  kind: z.enum(TARGET_KINDS),
  ref: z.string(),
  locator: z.string().nullable(),
  status: z.enum(TARGET_STATUSES),
  actedAt: When.nullable(),
  actedBy: z.string().nullable(),
  /** Whether a copy of what was removed is preserved (r.3(1)(g)); the copy itself is never served. */
  hasEvidence: z.boolean(),
});

const DetailDto = z.object({
  order: OrderDto.extend({
    /** Null once purged (T4). */
    requesterName: z.string().nullable(),
    requesterContact: z.string().nullable(),
    details: z.string().nullable(),
    reply: z.string().nullable(),
    repliedBy: z.string().nullable(),
    purgedAt: When.nullable(),
    createdBy: z.string(),
  }),
  targets: z.array(TargetDto),
  trail: z.array(
    z.object({
      action: z.string(),
      actorType: z.string(),
      actorId: z.string().nullable(),
      after: z.unknown(),
      createdAt: When,
    }),
  ),
});

const QueueDto = z.object({
  orders: z.array(
    OrderDto.extend({ targetCount: z.number().int(), pendingCount: z.number().int() }),
  ),
});

const orderOut = (o: TakedownOrder, now: Date): z.infer<typeof OrderDto> => ({
  id: o.id,
  kind: o.kind,
  source: o.source,
  reference: o.reference,
  receivedAt: o.receivedAt.toISOString(),
  dueAt: o.dueAt.toISOString(),
  status: o.status,
  overdue: isOverdue(o, now),
  breachedAt: iso(o.breachedAt),
  actionedAt: iso(o.actionedAt),
  outcome: o.outcome,
  repliedAt: iso(o.repliedAt),
  createdAt: o.createdAt.toISOString(),
});

const targetOut = (t: TakedownTarget): z.infer<typeof TargetDto> => ({
  id: t.id,
  kind: t.kind,
  ref: t.ref,
  locator: t.locator,
  status: t.status,
  actedAt: iso(t.actedAt),
  actedBy: t.actedBy,
  hasEvidence: t.evidence !== null,
});

const staffOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'For staff.');
  return { type: 'staff' as const, id: principal.userId, requestId: request.id };
};

export function registerTakedownRoutes(app: ZodApp, takedowns: Takedowns, now: () => Date): void {
  const detailOut = ({ order, targets, trail }: Awaited<ReturnType<Takedowns['detail']>>) => ({
    order: {
      ...orderOut(order, now()),
      requesterName: order.requesterName,
      requesterContact: order.requesterContact,
      details: order.details,
      reply: order.reply,
      repliedBy: order.repliedBy,
      purgedAt: iso(order.purgedAt),
      createdBy: order.createdBy,
    },
    targets: targets.map(targetOut),
    trail: trail.map((t) => ({
      ...t,
      after: t.after ?? null,
      createdAt: t.createdAt.toISOString(),
    })),
  });

  app.get(
    '/admin/takedowns',
    {
      config: READ,
      schema: {
        operationId: 'takedownQueue',
        tags,
        querystring: z.object({ view: z.enum(['active', 'closed']).default('active') }),
        response: { 200: QueueDto },
      },
    },
    async (request) => {
      const at = now();
      return {
        orders: (await takedowns.list(request.query.view)).map(({ order, targets, pending }) => ({
          ...orderOut(order, at),
          targetCount: targets,
          pendingCount: pending,
        })),
      };
    },
  );

  app.post(
    '/admin/takedowns',
    {
      config: MANAGE,
      schema: {
        operationId: 'recordTakedown',
        tags,
        body: z.object({
          kind: z.enum(TAKEDOWN_KINDS),
          source: Line(MAX_SOURCE),
          reference: Line(MAX_REFERENCE),
          /** When it reached the platform: its deadline runs from here. */
          receivedAt: When,
          requester: z.object({
            name: Line(MAX_REQUESTER_NAME),
            /** An email or a postal address, where the reply goes. */
            contact: z.string().trim().min(3).max(MAX_CONTACT),
          }),
          details: z.string().trim().min(1).max(MAX_DETAILS).optional(),
          targets: Targets,
        }),
        response: { 201: DetailDto },
      },
    },
    async (request, reply) => {
      const b = request.body;
      const created = await takedowns.create(
        {
          kind: b.kind,
          source: b.source,
          reference: b.reference,
          receivedAt: new Date(b.receivedAt),
          requesterName: b.requester.name,
          requesterContact: b.requester.contact,
          details: b.details,
          targets: b.targets,
        },
        staffOf(request),
      );
      return reply.code(201).send(detailOut(created));
    },
  );

  app.get(
    '/admin/takedowns/:id',
    {
      config: READ,
      schema: {
        operationId: 'takedownOrder',
        tags,
        params: Params,
        response: { 200: DetailDto },
      },
    },
    async (request) => detailOut(await takedowns.detail(request.params.id)),
  );

  app.post(
    '/admin/takedowns/:id/targets',
    {
      config: MANAGE,
      schema: {
        operationId: 'addTakedownTargets',
        tags,
        params: Params,
        body: z.object({ targets: Targets }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await takedowns.addTargets(request.params.id, request.body.targets, staffOf(request)),
      ),
  );

  app.post(
    '/admin/takedowns/:id/targets/:targetId/remove',
    {
      config: MANAGE,
      schema: {
        operationId: 'removeTakedownTarget',
        tags,
        params: Params.extend({ targetId: Id('tdt') }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(
        await takedowns.removeTarget(request.params.id, request.params.targetId, staffOf(request)),
      ),
  );

  app.post(
    '/admin/takedowns/:id/reply',
    {
      config: MANAGE,
      schema: {
        operationId: 'replyToTakedown',
        tags,
        params: Params,
        body: z.object({
          outcome: z.enum(OUTCOMES),
          /** The words sent to the requester, from the officer's mailbox. */
          reply: z.string().trim().min(MIN_REPLY).max(MAX_REPLY),
        }),
        response: { 200: DetailDto },
      },
    },
    async (request) =>
      detailOut(await takedowns.reply(request.params.id, request.body, staffOf(request))),
  );
}
