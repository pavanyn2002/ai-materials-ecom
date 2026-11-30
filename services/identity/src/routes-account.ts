// Account self-service: consents, step-up, contacts and the person's language.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { RequestContext } from './auth/challenges';
import type { ContactService } from './auth/contacts';
import { OPTIONAL_PURPOSES, type ConsentService } from './consents';
import type { IdentityCrypto } from './crypto';
import { isPersonLocale, type LocaleService } from './locale';

const Id = z.string().max(64);
const ME = { auth: { authenticated: true, kinds: ['user'] } } as const;
const CodeBody = z.object({ challengeId: Id, code: z.string().regex(/^\d{6}$/) });
const Issued = z.object({
  challengeId: z.string(),
  expiresAt: z.iso.datetime(),
  resendAfterSeconds: z.number().int(),
});

function caller(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return { userId: principal.userId, sessionId: principal.sessionId, requestId: request.id };
}

const contextOf = (request: FastifyRequest): RequestContext => ({
  ip: request.ip,
  requestId: request.id,
  ...(request.headers['user-agent'] ? { userAgent: request.headers['user-agent'] } : {}),
});

export function registerAccountRoutes(
  app: ZodApp,
  deps: {
    crypto: IdentityCrypto;
    consents: ConsentService;
    contacts: ContactService;
    locale: LocaleService;
  },
): void {
  const { consents, contacts } = deps;
  const OTP_LIMIT = { max: 30, timeWindow: '1 minute' } as const;
  /** Each change is audited: 30 an hour per person is many switches, and bounds the audit rows. */
  const LOCALE_LIMIT = {
    max: 30,
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `locale:${principal.userId}` : request.ip;
    },
  };

  app.get(
    '/v1/me/consents',
    {
      config: ME,
      schema: {
        operationId: 'listMyConsents',
        tags: ['me'],
        response: {
          200: z.object({
            consents: z.array(
              z.object({
                purpose: z.string(),
                granted: z.boolean(),
                noticeVersion: z.string().nullable(),
                givenAt: z.iso.datetime().nullable(),
                withdrawnAt: z.iso.datetime().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      consents: (await consents.list(caller(request).userId)).map((c) => ({
        ...c,
        givenAt: c.givenAt?.toISOString() ?? null,
        withdrawnAt: c.withdrawnAt?.toISOString() ?? null,
      })),
    }),
  );

  app.post(
    '/v1/me/consents',
    {
      config: ME,
      schema: {
        operationId: 'recordMyConsent',
        tags: ['me'],
        body: z.object({ purpose: z.enum(OPTIONAL_PURPOSES), granted: z.boolean() }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { userId, requestId } = caller(request);
      await consents.record(userId, request.body, {
        ipHash: deps.crypto.lookupHash(`ip:${request.ip}`),
        requestId,
      });
      return reply.code(204).send(null);
    },
  );

  // R3-02: the language the person's apps and messages use (docs/design/i18n.md §5).
  app.put(
    '/v1/me/locale',
    {
      config: { ...ME, rateLimit: LOCALE_LIMIT },
      schema: {
        operationId: 'setMyLocale',
        tags: ['me'],
        body: z.object({
          // The shipped three's tags, or any known language's (R3-34): `ta-IN`.
          locale: z.string().max(10).refine(isPersonLocale, 'a known language tag, such as hi-IN'),
        }),
        response: { 200: z.object({ locale: z.string() }) },
      },
    },
    async (request) => {
      const { userId, requestId } = caller(request);
      return { locale: await deps.locale.set(userId, request.body.locale, requestId) };
    },
  );

  app.post(
    '/v1/me/step-up',
    {
      config: { ...ME, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'startStepUp',
        tags: ['me'],
        response: { 200: Issued.extend({ sentTo: z.string() }) },
      },
    },
    async (request) => {
      const issued = await contacts.stepUpStart(caller(request), contextOf(request));
      return { ...issued, expiresAt: issued.expiresAt.toISOString() };
    },
  );

  app.post(
    '/v1/me/step-up/verify',
    {
      config: { ...ME, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'verifyStepUp',
        tags: ['me'],
        body: CodeBody,
        response: { 200: z.object({ stepUpUntil: z.iso.datetime() }) },
      },
    },
    async (request) => {
      const result = await contacts.stepUpVerify(caller(request), request.body);
      return { stepUpUntil: result.stepUpUntil.toISOString() };
    },
  );

  app.post(
    '/v1/me/identities',
    {
      config: { ...ME, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'startAddIdentity',
        tags: ['me'],
        body: z.object({
          kind: z.enum(['phone', 'email']),
          value: z.string().min(3).max(320),
          replace: z.boolean().default(false),
        }),
        response: { 200: Issued },
      },
    },
    async (request) => {
      const issued = await contacts.addStart(caller(request), request.body, contextOf(request));
      return { ...issued, expiresAt: issued.expiresAt.toISOString() };
    },
  );

  app.post(
    '/v1/me/identities/verify',
    {
      config: { ...ME, rateLimit: OTP_LIMIT },
      schema: {
        operationId: 'verifyAddIdentity',
        tags: ['me'],
        body: CodeBody,
        response: { 200: z.object({ identityId: z.string() }) },
      },
    },
    async (request) => contacts.addVerify(caller(request), request.body),
  );

  app.delete(
    '/v1/me/identities/:identityId',
    {
      config: ME,
      schema: {
        operationId: 'removeIdentity',
        tags: ['me'],
        params: z.object({ identityId: Id }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await contacts.remove(caller(request), request.params.identityId);
      return reply.code(204).send(null);
    },
  );
}
