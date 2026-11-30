// Data request routes (docs/design/data-rights.md §4.1): the person's own requests, and the queue
// in Ops for those that need a person.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { LegalHold } from '@platform/contracts/data-rights';
import { z } from 'zod';
import type { DataRequest, DataRequestPart } from './record';
import { personView, type DataRights } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'privacy:requests:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'privacy:requests:manage', kinds: ['staff'] } } as const;
/** Per person: requests a person may open in an hour (§4.1). */
const OPEN_LIMIT = {
  max: 10,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) =>
    request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
};
const tags = ['privacy'];

const Params = z.object({ id: z.string().regex(/^dsr_[0-9A-HJKMNP-TV-Z]{26}$/) });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const KINDS = ['export', 'erasure'] as const;
const STATUSES = [
  'cooling_off',
  'in_progress',
  'ready',
  'needs_person',
  'done',
  'expired',
  'cancelled',
  'rejected',
] as const;

const MyRequestDto = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  status: z.enum(STATUSES),
  createdAt: When,
  eraseAfter: When.nullable(),
  readyAt: When.nullable(),
  expiresAt: When.nullable(),
  completedAt: When.nullable(),
  cancelledAt: When.nullable(),
  /** A blocked erasure: what must close first, in plain words. */
  waitingFor: z.array(z.string()),
  closeReason: z.string().nullable(),
});

const Outcome = z.object({
  part: z.string(),
  deleted: z.record(z.string(), z.number()),
  detached: z.record(z.string(), z.number()),
  held: z.array(LegalHold),
});

const AdminRequestDto = z.object({
  id: z.string(),
  userId: z.string(),
  kind: z.enum(KINDS),
  status: z.enum(STATUSES),
  attention: z.enum(['blocked', 'part_failed', 'bundle_failed']).nullable(),
  blockers: z.array(
    z.object({ part: z.string(), kind: z.string(), ref: z.string(), reason: z.string() }),
  ),
  verifiedAt: When,
  /** A3 (dpdp-loose-ends.md): the account consent the person acted under; null when none. */
  consentId: z.string().nullable(),
  /** The privacy notice's version: the consent's, or the one in force; null before FG-07. */
  noticeVersion: z.string().nullable(),
  eraseAfter: When.nullable(),
  readyAt: When.nullable(),
  expiresAt: When.nullable(),
  summary: z.array(Outcome).nullable(),
  completedAt: When.nullable(),
  cancelledAt: When.nullable(),
  closedBy: z.string().nullable(),
  closeReason: z.string().nullable(),
  nextRunAt: When.nullable(),
  createdAt: When,
  updatedAt: When,
});

const PartDto = z.object({
  part: z.string(),
  position: z.number().int(),
  status: z.enum(['pending', 'done']),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  nextAttemptAt: When.nullable(),
  doneAt: When.nullable(),
  outcome: Outcome.nullable(),
});

const TrailDto = z.object({
  action: z.string(),
  actorType: z.string(),
  actorId: z.string().nullable(),
  after: z.unknown(),
  createdAt: When,
});

function myOut(row: DataRequest): z.infer<typeof MyRequestDto> {
  const view = personView(row);
  return {
    ...view,
    createdAt: view.createdAt.toISOString(),
    eraseAfter: iso(view.eraseAfter),
    readyAt: iso(view.readyAt),
    expiresAt: iso(view.expiresAt),
    completedAt: iso(view.completedAt),
    cancelledAt: iso(view.cancelledAt),
  };
}

const adminOut = (row: DataRequest): z.infer<typeof AdminRequestDto> => ({
  id: row.id,
  userId: row.userId,
  kind: row.kind,
  status: row.status,
  attention: row.attention,
  blockers: row.blockers ?? [],
  verifiedAt: row.verifiedAt.toISOString(),
  consentId: row.consentId,
  noticeVersion: row.noticeVersion,
  eraseAfter: iso(row.eraseAfter),
  readyAt: iso(row.readyAt),
  expiresAt: iso(row.expiresAt),
  summary: row.summary,
  completedAt: iso(row.completedAt),
  cancelledAt: iso(row.cancelledAt),
  closedBy: row.closedBy,
  closeReason: row.closeReason,
  nextRunAt: iso(row.nextRunAt),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const partOut = (p: DataRequestPart): z.infer<typeof PartDto> => ({
  part: p.part,
  position: p.position,
  status: p.status,
  attempts: p.attempts,
  lastError: p.lastError,
  nextAttemptAt: iso(p.nextAttemptAt),
  doneAt: iso(p.doneAt),
  outcome: p.outcome,
});

function person(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return { userId: principal.userId, sessionId: principal.sessionId };
}

function staffOf(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Only for staff.');
  return { userId: principal.userId };
}

function registerMyRoutes(app: ZodApp, rights: DataRights): void {
  app.post(
    '/v1/me/data-requests',
    {
      config: { ...USER, rateLimit: OPEN_LIMIT },
      schema: {
        operationId: 'openDataRequest',
        tags,
        body: z.object({ kind: z.enum(KINDS) }),
        response: { 201: MyRequestDto },
      },
    },
    async (request, reply) => {
      const row = await rights.create(person(request), request.body.kind, request.id);
      return reply.code(201).send(myOut(row));
    },
  );

  app.get(
    '/v1/me/data-requests',
    {
      config: USER,
      schema: {
        operationId: 'myDataRequests',
        tags,
        response: { 200: z.object({ requests: z.array(MyRequestDto) }) },
      },
    },
    async (request) => ({ requests: (await rights.mine(person(request).userId)).map(myOut) }),
  );

  app.post(
    '/v1/me/data-requests/:id/cancel',
    {
      config: USER,
      schema: {
        operationId: 'cancelDataRequest',
        tags,
        params: Params,
        response: { 200: MyRequestDto },
      },
    },
    async (request) =>
      myOut(await rights.cancel(person(request).userId, request.params.id, request.id)),
  );

  app.post(
    '/v1/me/data-requests/:id/download',
    {
      config: USER,
      schema: {
        operationId: 'downloadDataExport',
        tags,
        params: Params,
        response: { 200: z.object({ url: z.string(), expiresAt: When }) },
      },
    },
    async (request) => {
      const link = await rights.download(requirePrincipal(request), request.params.id, request.id);
      return { url: link.url, expiresAt: link.expiresAt.toISOString() };
    },
  );
}

function registerQueueRoutes(app: ZodApp, rights: DataRights): void {
  app.get(
    '/admin/data-requests',
    {
      config: READ,
      schema: {
        operationId: 'listDataRequests',
        tags,
        querystring: z.object({ status: z.enum(STATUSES).default('needs_person') }),
        response: { 200: z.object({ requests: z.array(AdminRequestDto) }) },
      },
    },
    async (request) => ({ requests: (await rights.queue(request.query.status)).map(adminOut) }),
  );

  app.get(
    '/admin/data-requests/:id',
    {
      config: READ,
      schema: {
        operationId: 'getDataRequest',
        tags,
        params: Params,
        response: {
          200: z.object({
            request: AdminRequestDto,
            parts: z.array(PartDto),
            trail: z.array(TrailDto),
          }),
        },
      },
    },
    async (request) => {
      const { request: row, parts, trail } = await rights.detail(request.params.id);
      return {
        request: adminOut(row),
        parts: parts.map(partOut),
        trail: trail.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() })),
      };
    },
  );

  app.post(
    '/admin/data-requests/:id/retry',
    {
      config: MANAGE,
      schema: {
        operationId: 'retryDataRequest',
        tags,
        params: Params,
        response: { 200: AdminRequestDto },
      },
    },
    async (request) =>
      adminOut(await rights.retry(staffOf(request), request.params.id, request.id)),
  );

  app.post(
    '/admin/data-requests/:id/reject',
    {
      config: MANAGE,
      schema: {
        operationId: 'rejectDataRequest',
        tags,
        params: Params,
        body: z.object({ reason: z.string().trim().min(5).max(500) }),
        response: { 200: AdminRequestDto },
      },
    },
    async (request) =>
      adminOut(
        await rights.reject(staffOf(request), request.params.id, request.body.reason, request.id),
      ),
  );
}

export function registerPrivacyRoutes(app: ZodApp, rights: DataRights): void {
  registerMyRoutes(app, rights);
  registerQueueRoutes(app, rights);
}
