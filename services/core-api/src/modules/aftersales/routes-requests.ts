// Service requests' routes (docs/design/warranties.md §4, R2-41): the customer files and follows
// their own; the vendor sees its revisits and completes them; the seller answers claims on its
// goods; Ops work the aftersales queue. Each reads only its own: another's answers 404.
import { QUICK_JOB_STATUSES, RETURN_STATUSES } from '@platform/contracts/statuses';
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  MAX_DESCRIPTION,
  PROOF_PHOTOS_CEILING,
  REQUEST_PHOTOS_CEILING,
  MAX_RESOLUTION,
  REQUEST_ROUTES,
  REQUEST_STATUSES,
} from './request-rules';
import type { RequestView, ServiceRequests } from './requests';
import { WARRANTY_KINDS } from './rules';
import type { ServiceRequest, Warranty } from './schema';
import type { Actor } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const VENDOR_READ = { auth: { permission: 'org:projects:read', orgScoped: true } } as const;
/** Whoever completes a quick job on site completes a revisit (pro-team.md §3: supervisors too). */
const VENDOR_SITE = {
  auth: { permission: 'org:projects:site', orgScoped: true },
  // pro-team.md T5 (R2-70, PRO-2): a member records a home revisit only with their own valid check.
  siteWork: true,
} as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const READ = { auth: { permission: 'aftersales:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'aftersales:manage', kinds: ['staff'] } } as const;
const tags = ['aftersales'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const Params = z.object({ id: Id('srq') });
const WarrantyParams = z.object({ id: Id('wty') });
const OrgParams = z.object({ orgId: Id('org') });
const OrgRequestParams = OrgParams.extend({ id: Id('srq') });
const When = z.iso.datetime();
const iso = (d: Date | null) => d?.toISOString() ?? null;
const Note = (max: number) => z.string().trim().min(3).max(max);
const Slots = z.object({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
});
const SlotsDto = z.object({
  /** False when the vendor keeps no calendar: Ops book the revisit (§7). */
  calendar: z.boolean(),
  starts: z.array(When),
});
const File = z.object({ id: z.string(), url: z.string().nullable() });
const Status = z.enum(REQUEST_STATUSES);

const SummaryDto = z.object({
  id: z.string(),
  warrantyId: z.string(),
  title: z.string(),
  warrantyKind: z.enum(WARRANTY_KINDS),
  route: z.enum(REQUEST_ROUTES),
  status: Status,
  visitStartsAt: When.nullable(),
  respondBy: When.nullable(),
  resolveBy: When.nullable(),
  createdAt: When,
  updatedAt: When,
});

const RequestDto = SummaryDto.extend({
  partyName: z.string().nullable(),
  description: z.string(),
  photos: z.array(File),
  visitedAt: When.nullable(),
  proofPhotos: z.array(File),
  /** The seller's warranty return in Commerce, as it stands. */
  returnStatus: z.enum(RETURN_STATUSES).nullable(),
  quickJobId: z.string().nullable(),
  jobStatus: z.enum(QUICK_JOB_STATUSES).nullable(),
  declineReason: z.string().nullable(),
  resolution: z.string().nullable(),
  resolvedAt: When.nullable(),
  version: z.number().int(),
});

const Site = z.object({
  line1: z.string(),
  line2: z.string().nullable(),
  landmark: z.string().nullable(),
  city: z.string(),
  pincode: z.string(),
  contactName: z.string().nullable(),
});
const PartyRequestDto = RequestDto.extend({
  /** Where the revisit or pickup happens (personal data, for the party only). */
  site: Site.nullable(),
  /** A product claim's order and line, and how many were delivered. */
  orderId: z.string().nullable(),
  lineNo: z.number().int().nullable(),
  orderedQuantity: z.number().int().nullable(),
  returnId: z.string().nullable(),
});
const StaffRequestDto = PartyRequestDto.extend({
  customerId: z.string(),
  partyOrgId: z.string().nullable(),
  level: z.number().int(),
  respondedAt: When.nullable(),
  respondBreachedAt: When.nullable(),
  resolveBreachedAt: When.nullable(),
  assigneeId: z.string().nullable(),
  tickets: z.array(
    z.object({
      id: z.string(),
      subject: z.string(),
      status: z
        .string()
        .describe("Support's ticket state (support.md); a string until the tickets port is typed"),
    }),
  ),
});
const StaffSummaryDto = SummaryDto.extend({
  customerId: z.string(),
  partyOrgId: z.string().nullable(),
  level: z.number().int(),
  breached: z.boolean(),
  assigneeId: z.string().nullable(),
});

const summaryOut = (r: ServiceRequest, w: Warranty): z.infer<typeof SummaryDto> => ({
  id: r.id,
  warrantyId: r.warrantyId,
  title: w.title,
  warrantyKind: w.kind,
  route: r.route,
  status: r.status,
  visitStartsAt: iso(r.visitStartsAt),
  respondBy: iso(r.respondBy),
  resolveBy: iso(r.resolveBy),
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const requestOut = (v: RequestView): z.infer<typeof RequestDto> => ({
  ...summaryOut(v.request, v.warranty),
  partyName: v.partyName,
  description: v.request.description,
  photos: v.photos,
  visitedAt: iso(v.request.visitedAt),
  proofPhotos: v.proofPhotos,
  returnStatus: v.returnStatus,
  quickJobId: v.request.quickJobId,
  jobStatus: v.jobStatus,
  declineReason: v.request.declineReason,
  resolution: v.request.resolution,
  resolvedAt: iso(v.request.resolvedAt),
  version: v.request.version,
});

const partyOut = (v: RequestView): z.infer<typeof PartyRequestDto> => ({
  ...requestOut(v),
  site: v.site,
  orderId: v.warranty.sourceKind === 'order_line' ? v.warranty.sourceId : null,
  lineNo: v.warranty.lineNo,
  orderedQuantity: v.orderedQuantity,
  returnId: v.request.returnId,
});

const staffOut = (v: RequestView): z.infer<typeof StaffRequestDto> => ({
  ...partyOut(v),
  customerId: v.request.customerId,
  partyOrgId: v.request.partyOrgId,
  level: v.request.level,
  respondedAt: iso(v.request.respondedAt),
  respondBreachedAt: iso(v.request.respondBreachedAt),
  resolveBreachedAt: iso(v.request.resolveBreachedAt),
  assigneeId: v.request.assigneeId,
  tickets: v.tickets,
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

export function registerServiceRequestRoutes(app: ZodApp, requests: ServiceRequests): void {
  // From today on the module's clock (IST) unless the caller names a day.
  const fromOf = (from: string | undefined) => from ?? requests.today();
  const slotsOut = (s: { calendar: boolean; starts: Date[] }) => ({
    calendar: s.calendar,
    starts: s.starts.map((d) => d.toISOString()),
  });
  const summariesOut = async (rows: readonly ServiceRequest[]) =>
    (await requests.summaries(rows)).map(({ request, warranty }) => summaryOut(request, warranty));

  // The customer (§4): their own warranties' requests.
  app.get(
    '/v1/warranties/:id/visit-slots',
    {
      config: USER,
      schema: {
        operationId: 'warrantyVisitSlots',
        tags,
        params: WarrantyParams,
        querystring: Slots,
        response: { 200: SlotsDto },
      },
    },
    async (request) =>
      slotsOut(
        await requests.slotsFor(
          actorOf(request).id!,
          request.params.id,
          fromOf(request.query.from),
          request.query.days,
        ),
      ),
  );

  app.post(
    '/v1/warranties/:id/requests',
    {
      config: USER,
      schema: {
        operationId: 'fileServiceRequest',
        tags,
        params: WarrantyParams,
        body: z.object({
          description: z.string().trim().min(3).max(MAX_DESCRIPTION),
          photoIds: z.array(Id('med')).max(REQUEST_PHOTOS_CEILING).default([]),
          /** A free revisit time for a claim on a vendor's work; booked with the claim. */
          startsAt: When.optional(),
        }),
        response: { 201: RequestDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { startsAt, ...rest } = request.body;
      const view = await requests.file(
        actor.id!,
        request.params.id,
        { ...rest, startsAt: startsAt ? new Date(startsAt) : undefined },
        actor,
      );
      return reply.code(201).send(requestOut(view));
    },
  );

  app.get(
    '/v1/service-requests',
    {
      config: USER,
      schema: {
        operationId: 'myServiceRequests',
        tags,
        querystring: z.object({ warrantyId: Id('wty').optional() }),
        response: { 200: z.object({ requests: z.array(SummaryDto) }) },
      },
    },
    async (request) => ({
      requests: await summariesOut(
        await requests.list(actorOf(request).id!, request.query.warrantyId),
      ),
    }),
  );

  app.get(
    '/v1/service-requests/:id',
    {
      config: USER,
      schema: {
        operationId: 'myServiceRequest',
        tags,
        params: Params,
        response: { 200: RequestDto },
      },
    },
    async (request) => requestOut(await requests.get(actorOf(request).id!, request.params.id)),
  );

  // A claim already filed keeps its revisit times after the cover ends (W3 fixed its route).
  app.get(
    '/v1/service-requests/:id/visit-slots',
    {
      config: USER,
      schema: {
        operationId: 'serviceRequestVisitSlots',
        tags,
        params: Params,
        querystring: Slots,
        response: { 200: SlotsDto },
      },
    },
    async (request) =>
      slotsOut(
        await requests.slotsForRequest(
          actorOf(request).id!,
          request.params.id,
          fromOf(request.query.from),
          request.query.days,
        ),
      ),
  );

  const customerStep = <B extends z.ZodObject>(
    path: string,
    operationId: string,
    body: B | undefined,
    step: (customerId: string, id: string, body: z.infer<B>, actor: Actor) => Promise<RequestView>,
  ) =>
    app.post(
      `/v1/service-requests/:id/${path}`,
      {
        config: USER,
        schema: {
          operationId,
          tags,
          params: Params,
          ...(body ? { body } : {}),
          response: { 200: RequestDto },
        },
      },
      async (request) => {
        const actor = actorOf(request);
        const params = request.params as { id: string };
        return requestOut(await step(actor.id!, params.id, request.body as z.infer<B>, actor));
      },
    );

  customerStep(
    'visit',
    'bookServiceRequestVisit',
    z.object({ startsAt: When }),
    (customerId, id, body, actor) => requests.visit(customerId, id, new Date(body.startsAt), actor),
  );
  customerStep('confirm', 'confirmServiceRequest', undefined, (customerId, id, _b, actor) =>
    requests.confirm(customerId, id, actor),
  );
  customerStep(
    'not-fixed',
    'reopenServiceRequest',
    z.object({ note: Note(MAX_DESCRIPTION) }),
    (customerId, id, body, actor) => requests.notFixed(customerId, id, body.note, actor),
  );
  customerStep('withdraw', 'withdrawServiceRequest', undefined, (customerId, id, _b, actor) =>
    requests.withdraw(customerId, id, actor),
  );

  app.post(
    '/v1/service-requests/:id/book',
    {
      config: USER,
      schema: {
        operationId: 'bookServiceRequestJob',
        tags,
        params: Params,
        headers: IdempotencyHeaders,
        body: z.object({
          packageQuoteId: Id('pkq'),
          startsAt: When,
          notes: z.string().trim().max(1000).optional(),
        }),
        response: {
          201: z.object({
            request: RequestDto,
            jobId: z.string(),
            intentId: z.string(),
            checkout: z.record(z.string(), z.unknown()),
          }),
        },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { view, ...booked } = await requests.book(
        actor.id!,
        request.params.id,
        { ...request.body, startsAt: new Date(request.body.startsAt) },
        idempotencyKeyOf(request),
        actor,
      );
      return reply.code(201).send({ request: requestOut(view), ...booked });
    },
  );

  // The vendor's revisits (Pro).
  app.get(
    '/v1/orgs/:orgId/service-requests',
    {
      config: VENDOR_READ,
      schema: {
        operationId: 'vendorServiceRequests',
        tags,
        params: OrgParams,
        querystring: z.object({ status: Status.optional() }),
        response: { 200: z.object({ requests: z.array(SummaryDto) }) },
      },
    },
    async (request) => ({
      requests: await summariesOut(
        await requests.listForVendor(request.params.orgId, request.query.status),
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/service-requests/:id',
    {
      config: VENDOR_READ,
      schema: {
        operationId: 'vendorServiceRequest',
        tags,
        params: OrgRequestParams,
        response: { 200: PartyRequestDto },
      },
    },
    async (request) =>
      partyOut(await requests.getForVendor(request.params.orgId, request.params.id)),
  );

  app.post(
    '/v1/orgs/:orgId/service-requests/:id/complete',
    {
      config: VENDOR_SITE,
      schema: {
        operationId: 'completeServiceRequest',
        tags,
        params: OrgRequestParams,
        body: z.object({ proofPhotoIds: z.array(Id('med')).min(1).max(PROOF_PHOTOS_CEILING) }),
        response: { 200: PartyRequestDto },
      },
    },
    async (request) =>
      partyOut(
        await requests.complete(
          request.params.orgId,
          request.params.id,
          request.body.proofPhotoIds,
          actorOf(request),
        ),
      ),
  );

  // The seller's claims (Seller Hub).
  app.get(
    '/v1/orgs/:orgId/warranty-claims',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerWarrantyClaims',
        tags,
        params: OrgParams,
        querystring: z.object({ status: Status.optional() }),
        response: { 200: z.object({ claims: z.array(SummaryDto) }) },
      },
    },
    async (request) => ({
      claims: await summariesOut(
        await requests.listForSeller(request.params.orgId, request.query.status),
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/warranty-claims/:id',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerWarrantyClaim',
        tags,
        params: OrgRequestParams,
        response: { 200: PartyRequestDto },
      },
    },
    async (request) =>
      partyOut(await requests.getForSeller(request.params.orgId, request.params.id)),
  );

  app.post(
    '/v1/orgs/:orgId/warranty-claims/:id/accept',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'acceptWarrantyClaim',
        tags,
        params: OrgRequestParams,
        /** How many to replace; the whole line delivered when left out. */
        body: z.object({ quantity: z.number().int().min(1).max(100_000).optional() }),
        response: { 200: PartyRequestDto },
      },
    },
    async (request) =>
      partyOut(
        await requests.accept(
          request.params.orgId,
          request.params.id,
          request.body.quantity,
          actorOf(request),
        ),
      ),
  );

  app.post(
    '/v1/orgs/:orgId/warranty-claims/:id/decline',
    {
      config: SELLER_MANAGE,
      schema: {
        operationId: 'declineWarrantyClaim',
        tags,
        params: OrgRequestParams,
        body: z.object({ reason: Note(500) }),
        response: { 200: PartyRequestDto },
      },
    },
    async (request) =>
      partyOut(
        await requests.decline(
          request.params.orgId,
          request.params.id,
          request.body.reason,
          actorOf(request),
        ),
      ),
  );

  // Ops' aftersales queue (§4): deadlines first, with the linked tickets.
  app.get(
    '/admin/aftersales/requests',
    {
      config: READ,
      schema: {
        operationId: 'adminServiceRequests',
        tags,
        querystring: z.object({
          status: Status.optional(),
          route: z.enum(REQUEST_ROUTES).optional(),
          breached: z.enum(['true', 'false']).optional(),
          customerId: z
            .string()
            .regex(/^usr_[0-9A-Za-z]{1,40}$/)
            .optional(),
        }),
        response: { 200: z.object({ requests: z.array(StaffSummaryDto) }) },
      },
    },
    async (request) => {
      const rows = await requests.adminList({
        ...request.query,
        breached: request.query.breached === 'true',
      });
      return {
        requests: (await requests.summaries(rows)).map(({ request: r, warranty }) => ({
          ...summaryOut(r, warranty),
          customerId: r.customerId,
          partyOrgId: r.partyOrgId,
          level: r.level,
          breached: r.respondBreachedAt !== null || r.resolveBreachedAt !== null,
          assigneeId: r.assigneeId,
        })),
      };
    },
  );

  app.get(
    '/admin/aftersales/requests/:id',
    {
      config: READ,
      schema: {
        operationId: 'adminServiceRequest',
        tags,
        params: Params,
        response: { 200: StaffRequestDto },
      },
    },
    async (request) => staffOut(await requests.adminGet(request.params.id)),
  );

  app.get(
    '/admin/aftersales/requests/:id/visit-slots',
    {
      config: READ,
      schema: {
        operationId: 'adminServiceRequestSlots',
        tags,
        params: Params,
        querystring: Slots,
        response: { 200: SlotsDto },
      },
    },
    async (request) =>
      slotsOut(
        await requests.adminSlots(
          request.params.id,
          fromOf(request.query.from),
          request.query.days,
        ),
      ),
  );

  const staffStep = <B extends z.ZodObject>(
    path: string,
    operationId: string,
    body: B | undefined,
    step: (id: string, body: z.infer<B>, actor: Actor) => Promise<RequestView>,
  ) =>
    app.post(
      `/admin/aftersales/requests/:id/${path}`,
      {
        config: MANAGE,
        schema: {
          operationId,
          tags,
          params: Params,
          ...(body ? { body } : {}),
          response: { 200: StaffRequestDto },
        },
      },
      async (request) => {
        const params = request.params as { id: string };
        return staffOut(await step(params.id, request.body as z.infer<B>, actorOf(request)));
      },
    );

  staffStep('visit', 'adminBookServiceRequestVisit', z.object({ startsAt: When }), (id, b, a) =>
    requests.adminVisit(id, new Date(b.startsAt), a),
  );
  staffStep(
    'override',
    'overrideWarrantyClaim',
    z.object({ quantity: z.number().int().min(1).max(100_000).optional() }),
    (id, b, a) => requests.override(id, b.quantity, a),
  );
  staffStep(
    'close',
    'closeServiceRequest',
    z.object({ resolution: Note(MAX_RESOLUTION) }),
    (id, b, a) => requests.close(id, b.resolution, a),
  );
  staffStep('assign', 'assignServiceRequest', undefined, (id, _b, a) => requests.assign(id, a));
}
