// Identity HTTP routes, slice 1: OTP login, logout, me, sessions, active organisation.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, isAppError } from '@platform/kernel';
import { emitMetric } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { OtpService, RequestContext } from './auth/otp';
import type { SessionService } from './auth/sessions';
import type { IdentityCrypto } from './crypto';
import { identities, memberships, organisations, users } from './db/schema';
import { deviceName } from './device';
import { maskContact } from './mask';

interface RouteDeps {
  db: Db;
  crypto: IdentityCrypto;
  otp: OtpService;
  sessions: SessionService;
}

const OrgSummary = z.object({
  id: z.string(),
  kind: z.string(),
  displayName: z.string(),
  role: z.string(),
});

const LoginResponse = z.object({
  sessionToken: z.string(),
  expiresAt: z.iso.datetime(),
  user: z.object({ id: z.string(), displayName: z.string().nullable() }),
  organisations: z.array(OrgSummary),
  activeOrgId: z.string().nullable(),
});

const MeResponse = z.object({
  user: z.object({
    id: z.string(),
    displayName: z.string().nullable(),
    status: z.string(),
    locale: z.string(),
  }),
  identities: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['phone', 'email']),
      masked: z.string(),
      verified: z.boolean(),
      primary: z.boolean(),
    }),
  ),
  organisations: z.array(OrgSummary),
  activeOrgId: z.string().nullable(),
  /** What the active organisation's role allows (pro-team.md §3), so apps need not repeat roles. */
  permissions: z.array(z.string()),
});

const SessionsResponse = z.object({
  sessions: z.array(
    z.object({
      id: z.string(),
      issuedAt: z.iso.datetime(),
      lastSeenAt: z.iso.datetime(),
      userAgent: z.string().nullable(),
      deviceLabel: z.string().nullable(),
      current: z.boolean(),
    }),
  ),
});

const OTP_LIMIT = { max: 60, timeWindow: '1 minute' } as const; // burst guard; real limits in OtpService

const contextOf = (request: FastifyRequest): RequestContext => ({
  ip: request.ip,
  requestId: request.id,
  ...(request.headers['user-agent'] ? { userAgent: request.headers['user-agent'] } : {}),
});

function userPrincipal(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return principal;
}

export function registerRoutes(app: ZodApp, deps: RouteDeps): void {
  const { db, crypto, otp, sessions } = deps;

  app.post(
    '/v1/auth/otp/request',
    {
      config: { auth: { public: true }, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'requestOtp',
        tags: ['auth'],
        body: z.object({
          kind: z.enum(['phone', 'email']),
          value: z.string().min(3).max(320),
          purpose: z.literal('login').default('login'),
        }),
        response: {
          200: z.object({
            challengeId: z.string(),
            expiresAt: z.iso.datetime(),
            resendAfterSeconds: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const result = await otp.request(request.body, contextOf(request));
      return { ...result, expiresAt: result.expiresAt.toISOString() };
    },
  );

  app.post(
    '/v1/auth/otp/verify',
    {
      config: { auth: { public: true }, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'verifyOtp',
        tags: ['auth'],
        body: z.object({
          challengeId: z.string().max(64),
          code: z.string().regex(/^\d{6}$/),
          adultDeclared: z
            .boolean()
            .optional()
            .describe(
              'The person declares they are 18 or over. Needed when the code creates an account (DPDP Rules 2025 r.10): without it that answers 422 ADULT_DECLARATION_REQUIRED and the code stays good.',
            ),
        }),
        response: { 200: LoginResponse },
      },
    },
    async (request) => {
      try {
        const result = await otp.verify(request.body, contextOf(request));
        return { ...result, expiresAt: result.expiresAt.toISOString() };
      } catch (error) {
        // The OTP failure-spike alarm counts these (R0-13); the code says which kind. A missing
        // declaration of age is not a failed code (the code was right and stays good).
        if (isAppError(error) && error.code !== 'ADULT_DECLARATION_REQUIRED') {
          emitMetric(request.log, {
            namespace: 'platform/identity',
            name: 'OtpVerifyFailed',
            dimensions: { code: error.code },
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/v1/auth/logout',
    {
      config: { auth: { authenticated: true, kinds: ['user', 'staff'] } },
      schema: { operationId: 'logout', tags: ['auth'], response: { 204: z.null() } },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request);
      if (principal.kind !== 'service') {
        await sessions.revoke({
          sessionId: principal.sessionId,
          reason: 'logout',
          actor: { type: principal.kind, id: principal.userId },
          requestId: request.id,
        });
      }
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/v1/me',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: { operationId: 'getMe', tags: ['me'], response: { 200: MeResponse } },
    },
    async (request) => {
      const principal = userPrincipal(request);
      const [user] = await db.select().from(users).where(eq(users.id, principal.userId));
      if (!user) throw new AppError('NOT_FOUND', 404, 'User not found.');
      const ids = await db.select().from(identities).where(eq(identities.userId, user.id));
      const orgs = await db
        .select({
          id: organisations.id,
          kind: organisations.kind,
          displayName: organisations.displayName,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(organisations, eq(organisations.id, memberships.orgId))
        .where(and(eq(memberships.userId, user.id), eq(memberships.status, 'active')));
      return {
        user: {
          id: user.id,
          displayName: user.displayName,
          status: user.status,
          locale: user.locale,
        },
        identities: ids.map((identity) => ({
          id: identity.id,
          kind: identity.kind,
          masked: maskContact(identity.kind, crypto.decrypt(identity.valueEnc)),
          verified: identity.verifiedAt !== null,
          primary: identity.isPrimary,
        })),
        organisations: orgs,
        activeOrgId: principal.activeOrg?.id ?? null,
        permissions: [...principal.permissions],
      };
    },
  );

  app.post(
    '/v1/me/active-org',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'setActiveOrg',
        tags: ['me'],
        body: z.object({ orgId: z.string().max(64) }),
        response: { 200: z.object({ activeOrgId: z.string() }) },
      },
    },
    async (request) => {
      const principal = userPrincipal(request);
      await sessions.setActiveOrg({
        sessionId: principal.sessionId,
        userId: principal.userId,
        orgId: request.body.orgId,
        requestId: request.id,
      });
      return { activeOrgId: request.body.orgId };
    },
  );

  app.get(
    '/v1/me/sessions',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: { operationId: 'listMySessions', tags: ['me'], response: { 200: SessionsResponse } },
    },
    async (request) => {
      const principal = userPrincipal(request);
      const rows = await sessions.listActive(principal.userId);
      return {
        sessions: rows.map((row) => ({
          ...row,
          deviceLabel: row.deviceLabel ?? deviceName(row.userAgent),
          issuedAt: row.issuedAt.toISOString(),
          lastSeenAt: row.lastSeenAt.toISOString(),
          current: row.id === principal.sessionId,
        })),
      };
    },
  );

  // ASVS 3.3.4: sign out every other device, keeping this one (pro-team.md T6).
  app.post(
    '/v1/me/sessions/revoke-others',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'revokeMyOtherSessions',
        tags: ['me'],
        response: { 200: z.object({ revoked: z.number().int() }) },
      },
    },
    async (request) => {
      const principal = userPrincipal(request);
      const revoked = await sessions.revokeAllForUser({
        userId: principal.userId,
        exceptSessionId: principal.sessionId,
        reason: 'user_revoked',
        actor: { type: 'user', id: principal.userId },
        requestId: request.id,
      });
      return { revoked };
    },
  );

  app.delete(
    '/v1/me/sessions/:sessionId',
    {
      config: { auth: { authenticated: true, kinds: ['user'] } },
      schema: {
        operationId: 'revokeMySession',
        tags: ['me'],
        params: z.object({ sessionId: z.string().max(64) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const principal = userPrincipal(request);
      const revoked = await sessions.revoke({
        sessionId: request.params.sessionId,
        userId: principal.userId,
        reason: 'user_revoked',
        actor: { type: 'user', id: principal.userId },
        requestId: request.id,
      });
      if (!revoked) throw new AppError('NOT_FOUND', 404, 'Session not found.');
      return reply.code(204).send(null);
    },
  );
}
