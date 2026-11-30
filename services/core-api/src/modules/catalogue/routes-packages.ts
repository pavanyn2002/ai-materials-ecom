// Service package routes (docs/design/packages.md §5): what the public site lists and previews,
// quotes customers take for themselves, and Ops' upkeep and quotes for leads.
import { requirePrincipal } from '@platform/authz';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { Package, PackageQuote, PackageService } from './packages';
import { SERVICE_CODE, SLUG, WORK_UNITS } from './rules';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/** The public site's package list and price preview: no sign-in, limited per client (R1-52). */
const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const tags = ['catalogue'];

const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const City = z.string().trim().min(2).max(80);
const Measured = z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, 'a quantity with at most two decimals');
const PerUnit = z.string().regex(/^\d{1,4}(\.\d{1,3})?$/);

const PackageBody = z.object({
  slug: z.string().regex(SLUG).max(80),
  serviceCode: z.string().regex(SERVICE_CODE),
  name: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(2).max(500),
  tier: z.string().trim().min(1).max(40).nullable().default(null),
  kind: z.enum(['measured', 'fixed']),
  unit: z.enum(WORK_UNITS),
  minQuantity: Measured,
  maxQuantity: Measured,
  lines: z
    .array(z.object({ workItemId: Id('wki'), perUnit: PerUnit }))
    .min(1)
    .max(20),
  /** Set to book the package as a quick job: its length (quick-jobs.md Q1). */
  jobMinutes: z.number().int().min(30).max(480).multipleOf(30).nullable().default(null),
});

const PackageDto = PackageBody.extend({
  id: z.string(),
  status: z.enum(['draft', 'active', 'archived']),
  version: z.number().int(),
  tier: z.string().nullable(),
  jobMinutes: z.number().int().nullable(),
});
const packageOut = (p: Package): z.infer<typeof PackageDto> => ({
  id: p.id,
  slug: p.slug,
  serviceCode: p.serviceCode,
  name: p.name,
  summary: p.summary,
  tier: p.tier,
  kind: p.kind,
  unit: p.unit,
  minQuantity: p.minQuantity,
  maxQuantity: p.maxQuantity,
  lines: p.lines,
  jobMinutes: p.jobMinutes,
  status: p.status,
  version: p.version,
});

const Snapshot = z.record(z.string(), z.unknown());
const QuoteDto = z.object({
  id: z.string(),
  packageId: z.string(),
  packageVersion: z.number().int(),
  city: z.string(),
  quantity: z.string(),
  totalPaise: z.string(),
  validUntil: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  /** Lines with the rates they used, and Pricing's totals (K1, K2). */
  snapshot: Snapshot,
});
const quoteOut = (q: PackageQuote): z.infer<typeof QuoteDto> => ({
  id: q.id,
  packageId: q.packageId,
  packageVersion: q.packageVersion,
  city: q.city,
  quantity: q.quantity,
  totalPaise: String(q.totalPaise),
  validUntil: q.validUntil.toISOString(),
  createdAt: q.createdAt.toISOString(),
  snapshot: q.snapshot,
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { userId: principal.userId, requestId: request.id };
};

export function registerPackageRoutes(app: ZodApp, packages: PackageService): void {
  app.get(
    '/v1/packages',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listPackages',
        tags,
        querystring: z.object({
          city: City,
          service: z.string().regex(SERVICE_CODE).optional(),
          /** Only packages booked as quick jobs (quick-jobs.md §2). */
          quickJobs: z.enum(['true', 'false']).optional(),
        }),
        response: {
          200: z.object({
            packages: z.array(
              z.object({
                slug: z.string(),
                serviceCode: z.string(),
                name: z.string(),
                summary: z.string(),
                tier: z.string().nullable(),
                kind: z.enum(['measured', 'fixed']),
                unit: z.string(),
                minQuantity: z.string(),
                maxQuantity: z.string(),
                /** A quick job's length; null when the package is not booked as one. */
                jobMinutes: z.number().int().nullable(),
                /** Before GST. */
                perUnitPaise: z.string(),
                /** The total, with GST, for the minimum quantity. */
                fromTotalPaise: z.string(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      packages: (
        await packages.offered(
          request.query.city,
          request.query.service,
          request.query.quickJobs === 'true',
        )
      ).map(({ pkg, perUnitPaise, fromTotalPaise }) => ({
        slug: pkg.slug,
        serviceCode: pkg.serviceCode,
        name: pkg.name,
        summary: pkg.summary,
        tier: pkg.tier,
        kind: pkg.kind,
        unit: pkg.unit,
        minQuantity: pkg.minQuantity,
        maxQuantity: pkg.maxQuantity,
        jobMinutes: pkg.jobMinutes,
        perUnitPaise: String(perUnitPaise),
        fromTotalPaise,
      })),
    }),
  );

  app.get(
    '/v1/packages/:slug/price',
    {
      config: PUBLIC,
      schema: {
        operationId: 'pricePackage',
        tags,
        params: z.object({ slug: z.string().regex(SLUG).max(80) }),
        querystring: z.object({ city: City, quantity: Measured }),
        response: { 200: z.object({ price: Snapshot }) },
      },
    },
    async (request) => ({
      price: await packages.preview(
        request.params.slug,
        request.query.city,
        request.query.quantity,
      ),
    }),
  );

  app.post(
    '/v1/packages/:slug/quotes',
    {
      config: USER,
      schema: {
        operationId: 'quotePackage',
        tags,
        params: z.object({ slug: z.string().regex(SLUG).max(80) }),
        headers: IdempotencyHeaders,
        body: z.object({ city: City, quantity: Measured }),
        response: { 201: QuoteDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      // Priced first, outside the transaction that saves it (ADR-0023).
      const priced = await packages.priceQuote(
        request.params.slug,
        request.body.city,
        request.body.quantity,
      );
      const result = await packages.idempotent(
        `quotePackage:${actor.userId}`,
        idempotencyKeyOf(request),
        { slug: request.params.slug, ...request.body },
        async (tx) => ({
          status: 201,
          body: quoteOut(
            await packages.saveQuote(priced, { kind: 'user', ref: actor.userId }, actor, tx),
          ),
        }),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/v1/package-quotes/:id',
    {
      config: USER,
      schema: {
        operationId: 'getMyPackageQuote',
        tags,
        params: z.object({ id: Id('pkq') }),
        response: { 200: QuoteDto },
      },
    },
    async (request) => {
      const quote = await packages.getQuote(request.params.id);
      // Another customer's quote looks like one that does not exist.
      if (quote.subjectKind !== 'user' || quote.subjectRef !== actorOf(request).userId) {
        throw new AppError('NOT_FOUND', 404, 'No such package quote.');
      }
      return quoteOut(quote);
    },
  );

  registerAdminPackageRoutes(app, packages);
}

function registerAdminPackageRoutes(app: ZodApp, packages: PackageService): void {
  const Item = z.object({ id: Id('pkg') });

  app.get(
    '/admin/catalogue/packages',
    {
      config: READ,
      schema: {
        operationId: 'listAllPackages',
        tags,
        querystring: z.object({ status: z.enum(['draft', 'active', 'archived']).optional() }),
        response: { 200: z.object({ packages: z.array(PackageDto) }) },
      },
    },
    async (request) => ({ packages: (await packages.list(request.query.status)).map(packageOut) }),
  );

  app.post(
    '/admin/catalogue/packages',
    {
      config: MANAGE,
      schema: {
        operationId: 'createPackage',
        tags,
        body: PackageBody,
        response: { 201: PackageDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(packageOut(await packages.create(request.body, actorOf(request)))),
  );

  app.put(
    '/admin/catalogue/packages/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updatePackage',
        tags,
        params: Item,
        body: PackageBody,
        response: { 200: PackageDto },
      },
    },
    async (request) =>
      packageOut(await packages.update(request.params.id, request.body, actorOf(request))),
  );

  app.post(
    '/admin/catalogue/packages/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setPackageStatus',
        tags,
        params: Item,
        body: z.object({ status: z.enum(['draft', 'active', 'archived']) }),
        response: { 200: PackageDto },
      },
    },
    async (request) =>
      packageOut(
        await packages.setStatus(request.params.id, request.body.status, actorOf(request)),
      ),
  );

  app.post(
    '/admin/catalogue/packages/:id/quotes',
    {
      config: MANAGE,
      schema: {
        operationId: 'quotePackageForLead',
        tags,
        params: Item,
        headers: IdempotencyHeaders,
        body: z.object({ city: City, quantity: Measured, leadId: Id('led') }),
        response: { 201: QuoteDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const pkg = await packages.get(request.params.id);
      const { leadId, city, quantity } = request.body;
      await packages.checkLead(leadId);
      const priced = await packages.priceQuote(pkg.slug, city, quantity);
      const result = await packages.idempotent(
        `quotePackageForLead:${actor.userId}`,
        idempotencyKeyOf(request),
        { id: request.params.id, ...request.body },
        async (tx) => ({
          status: 201,
          body: quoteOut(await packages.saveQuote(priced, { kind: 'ops', ref: leadId }, actor, tx)),
        }),
      );
      return reply.code(201).send(result.body);
    },
  );

  app.get(
    '/admin/catalogue/package-quotes/:id',
    {
      config: READ,
      schema: {
        operationId: 'getPackageQuote',
        tags,
        params: z.object({ id: Id('pkq') }),
        response: { 200: QuoteDto },
      },
    },
    async (request) => quoteOut(await packages.getQuote(request.params.id)),
  );
}
