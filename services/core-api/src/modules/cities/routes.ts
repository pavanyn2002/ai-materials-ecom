// City routes (docs/design/cities.md §4): the public registry the site's chooser and city pages
// read, and Ops' registry with each city's readiness, its changes and its launch.
import { cityScopeOf, requirePrincipal } from '@platform/authz';
import { CITY_SLUG } from '@platform/contracts/cities';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { ALIASES_MAX, PREFIXES_CEILING } from './rules';
import type { City } from './schema';
import type { Cities, CityActor } from './service';

const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const READ = { auth: { permission: 'cities:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'cities:manage', kinds: ['staff'] } } as const;
const tags = ['cities'];

const Slug = z.string().regex(CITY_SLUG);
const Prefixes = z.array(z.string().regex(/^[1-9]\d{2,5}$/)).max(PREFIXES_CEILING);
const Aliases = z.array(z.string().trim().min(2).max(80)).max(ALIASES_MAX);

export const PublicCityDto = z.object({
  slug: z.string(),
  name: z.string(),
  stateCode: z.string(),
  /** `planned` shows as coming soon; only `live` takes new work (C4). */
  status: z.enum(['planned', 'live', 'paused']),
  /** The service area as PIN prefixes (C3). */
  pincodePrefixes: z.array(z.string()),
  /** Other spellings of the name places use ("Bangalore"). */
  aliases: z.array(z.string()),
});

const AdminCityDto = PublicCityDto.extend({
  version: z.number().int(),
  launchedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const ReadinessDto = z.object({
  city: AdminCityDto,
  /**
   * The platform's GST registration in the city's state; null: none yet. Its address is null
   * when the state's own place of business is not set (M1). Either way the city cannot launch.
   */
  registration: z.object({ gstin: z.string(), address: z.string().nullable() }).nullable(),
  /** An active platform rate card names the city (else the all-city card prices it). */
  rateCard: z.boolean().nullable(),
  /** Packages offered there, priced from its rates. */
  packages: z.number().int().nullable(),
});

const publicOut = (c: City): z.infer<typeof PublicCityDto> => ({
  slug: c.slug,
  name: c.name,
  stateCode: c.stateCode,
  status: c.status,
  pincodePrefixes: c.pincodePrefixes,
  aliases: c.aliases,
});
const adminOut = (c: City): z.infer<typeof AdminCityDto> => ({
  ...publicOut(c),
  version: c.version,
  launchedAt: c.launchedAt?.toISOString() ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

function actorOf(request: FastifyRequest): CityActor {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return { type: 'staff', id: principal.userId, requestId: request.id };
}

/**
 * I9: the registry is changed only by someone who works in every city. A person scoped to cities
 * who moved PIN prefixes into their city, or added, launched or paused a city, would change
 * which work is theirs and act on cities outside their scope.
 */
function managerOf(request: FastifyRequest): CityActor {
  const actor = actorOf(request);
  if (cityScopeOf(request.principal) !== null) {
    throw new AppError('SCOPE_WIDER', 403, 'Only staff who work in every city change cities.');
  }
  return actor;
}

const SlugParams = z.object({ slug: Slug });

export function registerCityRoutes(app: ZodApp, cities: Cities): void {
  app.get(
    '/v1/cities',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listCities',
        tags,
        response: { 200: z.object({ cities: z.array(PublicCityDto) }) },
      },
    },
    async (_request, reply) => {
      reply.header('cache-control', 'public, max-age=60');
      return { cities: (await cities.list()).map(publicOut) };
    },
  );

  app.get(
    '/v1/cities/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getCity',
        tags,
        params: SlugParams,
        response: { 200: PublicCityDto },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'public, max-age=60');
      return publicOut(await cities.get(request.params.slug));
    },
  );

  app.get(
    '/admin/cities',
    {
      config: READ,
      schema: {
        operationId: 'adminCities',
        tags,
        response: { 200: z.object({ cities: z.array(ReadinessDto) }) },
      },
    },
    async () => ({
      cities: (await cities.readiness()).map((r) => ({ ...r, city: adminOut(r.city) })),
    }),
  );

  app.post(
    '/admin/cities',
    {
      config: MANAGE,
      schema: {
        operationId: 'createCity',
        tags,
        body: z.object({
          slug: Slug,
          name: z.string().trim().min(2).max(80),
          stateCode: z.string().regex(/^\d{2}$/),
          pincodePrefixes: Prefixes,
          aliases: Aliases.optional(),
        }),
        response: { 201: AdminCityDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(adminOut(await cities.create(request.body, managerOf(request)))),
  );

  app.patch(
    '/admin/cities/:slug',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateCity',
        tags,
        params: SlugParams,
        body: z.object({
          name: z.string().trim().min(2).max(80).optional(),
          pincodePrefixes: Prefixes.optional(),
          aliases: Aliases.optional(),
          /** The version read; a later change is not overwritten. */
          version: z.number().int().min(1),
        }),
        response: { 200: AdminCityDto },
      },
    },
    async (request) =>
      adminOut(await cities.update(request.params.slug, request.body, managerOf(request))),
  );

  app.post(
    '/admin/cities/:slug/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'moveCity',
        tags,
        params: SlugParams,
        body: z.object({
          /** `live` launches or resumes it; `paused` stops new work there. */
          status: z.enum(['live', 'paused']),
          version: z.number().int().min(1),
        }),
        response: { 200: AdminCityDto },
      },
    },
    async (request) =>
      adminOut(
        await cities.move(
          request.params.slug,
          request.body.status,
          request.body.version,
          managerOf(request),
        ),
      ),
  );
}
