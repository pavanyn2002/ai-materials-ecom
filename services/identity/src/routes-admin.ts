// Staff sign-in (public) and administration routes for Ops (staff principals only).
import { createHash, timingSafeEqual } from 'node:crypto';
import { requirePrincipal, type Permission, type RouteAuth } from '@platform/authz';
import { CITY_SLUG, STAFF_CITIES_MAX } from '@platform/contracts/cities';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { UserAdmin } from './admin';
import { ORG_ROLES, STAFF_ROLES, type StaffRole } from './roles';
import type { StaffService } from './staff/service';
import type { StaffSso, StaffTestSignIn } from './staff/sso';

const STAFF_ROLE = z.enum(Object.keys(STAFF_ROLES) as [StaffRole, ...StaffRole[]]);
const Id = z.string().max(64);
const UserParams = z.object({ userId: Id });

const staffOnly = (permission: Permission): { auth: RouteAuth } => ({
  auth: { permission, kinds: ['staff'] },
});

function actor(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'staff') throw new AppError('FORBIDDEN', 403, 'Staff only.');
  return { userId: principal.userId, requestId: request.id };
}

/** The staff actor with their cities, when scoped (cities.md I9): absent means every city. */
function scopedActor(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  return { ...actor(request), cities: principal.kind === 'staff' ? principal.cities : undefined };
}

export function registerAdminRoutes(
  app: ZodApp,
  deps: { sso: StaffSso; staff: StaffService; users: UserAdmin; testSignIn?: StaffTestSignIn },
): void {
  const { sso } = deps;
  const StaffSession = z.object({
    sessionToken: z.string(),
    expiresAt: z.iso.datetime(),
    staff: z.object({
      userId: z.string(),
      displayName: z.string().nullable(),
      roles: z.array(z.string()),
    }),
  });

  // Staging and the local stack only (config.ts), and absent from the published contract: the
  // route exists only when configured.
  const test = deps.testSignIn;
  if (test) {
    const expected = createHash('sha256').update(test.secret).digest();
    app.post(
      '/v1/auth/staff/test-session',
      {
        config: { auth: { public: true }, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: {
          operationId: 'createStaffTestSession',
          tags: ['auth'],
          body: z.object({ email: z.email().max(320) }),
          response: { 200: StaffSession },
        },
      },
      async (request) => {
        const given = createHash('sha256')
          .update(String(request.headers['x-staff-test-secret'] ?? ''))
          .digest();
        const allowed =
          timingSafeEqual(given, expected) &&
          request.body.email.toLowerCase() === test.email.toLowerCase();
        if (!allowed) throw new AppError('FORBIDDEN', 403, 'Not allowed.');
        const result = await sso.testSignIn(request.body.email, {
          ip: request.ip,
          requestId: request.id,
        });
        return { ...result, expiresAt: result.expiresAt.toISOString() };
      },
    );
  }

  app.get(
    '/v1/auth/staff/start',
    {
      config: { auth: { public: true }, rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        operationId: 'startStaffSignIn',
        tags: ['auth'],
        querystring: z.object({ returnTo: z.url().max(500) }),
      },
    },
    async (request, reply) => reply.redirect(await sso.start(request.query.returnTo)),
  );

  app.get(
    '/v1/auth/staff/callback',
    {
      config: { auth: { public: true }, rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        operationId: 'staffSignInCallback',
        tags: ['auth'],
        querystring: z
          .object({ code: z.string().max(2000).optional(), state: z.string().max(200) })
          .loose(),
      },
    },
    async (request, reply) => {
      const query = new URLSearchParams(request.url.split('?')[1] ?? '');
      return reply.redirect(await sso.callback(query, { ip: request.ip, requestId: request.id }));
    },
  );

  app.post(
    '/v1/auth/staff/exchange',
    {
      config: { auth: { public: true }, rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        operationId: 'exchangeStaffCode',
        tags: ['auth'],
        body: z.object({ code: z.string().min(20).max(200) }),
        response: { 200: StaffSession },
      },
    },
    async (request) => {
      const result = await sso.exchange(request.body.code);
      return { ...result, expiresAt: result.expiresAt.toISOString() };
    },
  );

  app.get(
    '/admin/users',
    {
      config: staffOnly('users:read'),
      schema: {
        operationId: 'searchUsers',
        tags: ['admin'],
        querystring: z
          .object({
            userId: Id.optional(),
            phone: z.string().max(20).optional(),
            email: z.string().max(320).optional(),
          })
          .refine((q) => q.userId ?? q.phone ?? q.email, 'give userId, phone or email'),
        response: {
          200: z.object({
            users: z.array(
              z.object({
                id: z.string(),
                displayName: z.string().nullable(),
                status: z.string(),
                createdAt: z.iso.datetime(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      users: (await deps.users.search(request.query)).map((u) => ({
        ...u,
        createdAt: u.createdAt.toISOString(),
      })),
    }),
  );

  app.get(
    '/admin/users/:userId',
    {
      config: staffOnly('users:read'),
      schema: {
        operationId: 'getUserDetail',
        tags: ['admin'],
        params: UserParams,
        response: {
          200: z.object({
            id: z.string(),
            displayName: z.string().nullable(),
            status: z.string(),
            createdAt: z.iso.datetime(),
            lastActiveAt: z.iso.datetime().nullable(),
            identities: z.array(
              z.object({ kind: z.string(), masked: z.string(), verified: z.boolean() }),
            ),
            memberships: z.array(
              z.object({
                orgId: z.string(),
                orgName: z.string(),
                role: z.string(),
                status: z.string(),
              }),
            ),
            activeSessions: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const detail = await deps.users.detail(request.params.userId);
      return {
        ...detail,
        createdAt: detail.createdAt.toISOString(),
        lastActiveAt: detail.lastActiveAt?.toISOString() ?? null,
      };
    },
  );

  app.post(
    '/admin/users/:userId/suspend',
    {
      config: staffOnly('users:suspend'),
      schema: {
        operationId: 'suspendUser',
        tags: ['admin'],
        params: UserParams,
        response: {
          200: z.object({ status: z.literal('suspended'), sessionsRevoked: z.number().int() }),
        },
      },
    },
    async (request) => deps.users.suspend(request.params.userId, actor(request)),
  );

  app.post(
    '/admin/users/:userId/reactivate',
    {
      config: staffOnly('users:suspend'),
      schema: {
        operationId: 'reactivateUser',
        tags: ['admin'],
        params: UserParams,
        response: { 200: z.object({ status: z.literal('active') }) },
      },
    },
    async (request) => deps.users.reactivate(request.params.userId, actor(request)),
  );

  app.post(
    '/admin/users/:userId/sessions/revoke-all',
    {
      config: staffOnly('users:sessions:revoke'),
      schema: {
        operationId: 'revokeAllUserSessions',
        tags: ['admin'],
        params: UserParams,
        response: { 200: z.object({ sessionsRevoked: z.number().int() }) },
      },
    },
    async (request) => deps.users.revokeAll(request.params.userId, actor(request)),
  );

  app.get(
    '/admin/staff',
    {
      config: staffOnly('staff:manage'),
      schema: {
        operationId: 'listStaff',
        tags: ['admin'],
        response: {
          200: z.object({
            staff: z.array(
              z.object({
                userId: z.string(),
                displayName: z.string().nullable(),
                status: z.string(),
                roles: z.array(z.string()),
                signedInBefore: z.boolean(),
                /** Registry slugs; empty with `allCities` (cities.md C7). */
                cities: z.array(z.string()),
                allCities: z.boolean(),
                /** Who asked to widen them to every city, waiting for a second admin. */
                widening: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async () => ({ staff: await deps.staff.list() }),
  );

  app.post(
    '/admin/staff',
    {
      config: staffOnly('staff:manage'),
      schema: {
        operationId: 'provisionStaff',
        tags: ['admin'],
        body: z.object({
          email: z.string().max(320),
          displayName: z.string().trim().min(2).max(120),
          roles: z.array(STAFF_ROLE).max(4),
        }),
        response: { 201: z.object({ userId: z.string() }) },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      const { userId, requestId } = actor(request);
      // cities.md I9: a scoped admin's new person works in that admin's cities alone.
      const created = await deps.staff.provision({
        ...request.body,
        createdBy: userId,
        requestId,
        cities: principal.kind === 'staff' ? principal.cities : undefined,
      });
      return reply.code(201).send(created);
    },
  );

  app.put(
    '/admin/staff/:userId/roles',
    {
      config: staffOnly('roles:assign'),
      schema: {
        operationId: 'setStaffRoles',
        tags: ['admin'],
        params: UserParams,
        body: z.object({ roles: z.array(STAFF_ROLE).max(4) }),
        response: { 200: z.object({ userId: z.string(), roles: z.array(z.string()) }) },
      },
    },
    async (request) => ({
      userId: request.params.userId,
      roles: await deps.staff.setRoles(
        request.params.userId,
        request.body.roles,
        scopedActor(request),
      ),
    }),
  );

  // The cities a staff member works in (docs/design/cities.md C7): a list narrows them at once;
  // every city is an explicit choice that a second admin approves. Never one's own.
  app.put(
    '/admin/staff/:userId/cities',
    {
      config: staffOnly('roles:assign'),
      schema: {
        operationId: 'setStaffCities',
        tags: ['admin'],
        params: UserParams,
        body: z.union([
          z.object({ allCities: z.literal(true) }).strict(),
          z
            .object({ cities: z.array(z.string().regex(CITY_SLUG)).min(1).max(STAFF_CITIES_MAX) })
            .strict(),
        ]),
        response: {
          200: z.object({
            userId: z.string(),
            allCities: z.boolean(),
            cities: z.array(z.string()),
            /** Widening asked for, waiting for a second admin. */
            pending: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const scope = await deps.staff.setCities(
        request.params.userId,
        request.body,
        scopedActor(request),
      );
      return { userId: request.params.userId, ...scope };
    },
  );

  app.post(
    '/admin/staff/:userId/disable',
    {
      config: staffOnly('staff:manage'),
      schema: {
        operationId: 'disableStaff',
        tags: ['admin'],
        params: UserParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await deps.staff.disable(request.params.userId, scopedActor(request));
      return reply.code(204).send(null);
    },
  );

  const RoleList = z.array(z.object({ key: z.string(), permissions: z.array(z.string()) }));
  app.get(
    '/admin/roles',
    {
      config: staffOnly('roles:read'),
      schema: {
        operationId: 'listRoles',
        tags: ['admin'],
        response: { 200: z.object({ orgRoles: RoleList, staffRoles: RoleList }) },
      },
    },
    async () => ({
      orgRoles: Object.entries(ORG_ROLES).map(([key, permissions]) => ({
        key,
        permissions: [...permissions],
      })),
      staffRoles: Object.entries(STAFF_ROLES).map(([key, permissions]) => ({
        key,
        permissions: [...permissions],
      })),
    }),
  );
}
