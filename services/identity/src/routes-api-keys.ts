// Sellers' API keys (docs/design/seller-api.md §4.1): owners list, make, rotate and revoke them in
// Seller Hub; core-api verifies a key's token here. A token is answered once, at make or rotate.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import { z } from 'zod';
import { API_KEY_SCOPES, isLive, type ApiKey, type ApiKeys } from './auth/api-keys';

const MANAGE = { auth: { permission: 'org:integrations:manage', orgScoped: true } } as const;
const tags = ['api-keys'];

const OrgParams = z.object({ orgId: z.string().max(64) });
const KeyParams = OrgParams.extend({
  keyId: z.string().regex(/^sak_[0-9A-HJKMNP-TV-Z]{26}$/),
});

const ApiKeyDto = z.object({
  id: z.string(),
  name: z.string(),
  scopes: z.array(z.enum(API_KEY_SCOPES)),
  /** `active` (working), `ending` (rotated, working until `expiresAt`), `ended`, `revoked`. */
  state: z.enum(['active', 'ending', 'ended', 'revoked']),
  expiresAt: z.iso.datetime().nullable(),
  replacedBy: z.string().nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});

const IssuedDto = z.object({
  key: ApiKeyDto,
  /** The whole key, shown this once: only its hash is kept (K1). */
  token: z.string(),
});

function keyOut(key: ApiKey, now: Date): z.infer<typeof ApiKeyDto> {
  const state =
    key.status === 'revoked'
      ? 'revoked'
      : !isLive(key, now)
        ? 'ended'
        : key.expiresAt
          ? 'ending'
          : 'active';
  return {
    id: key.id,
    name: key.name,
    scopes: key.scopes.filter((s): s is (typeof API_KEY_SCOPES)[number] =>
      (API_KEY_SCOPES as readonly string[]).includes(s),
    ),
    state,
    expiresAt: key.expiresAt?.toISOString() ?? null,
    replacedBy: key.replacedBy,
    createdAt: key.createdAt.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    revokedAt: key.revokedAt?.toISOString() ?? null,
  };
}

function actor(request: FastifyRequest) {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'Only for signed-in users.');
  return { userId: principal.userId, requestId: request.id };
}

export function registerApiKeyRoutes(app: ZodApp, deps: { keys: ApiKeys; clock: Clock }): void {
  const { keys, clock } = deps;

  app.get(
    '/v1/orgs/:orgId/api-keys',
    {
      config: MANAGE,
      schema: {
        operationId: 'listApiKeys',
        tags,
        params: OrgParams,
        response: { 200: z.object({ keys: z.array(ApiKeyDto) }) },
      },
    },
    async (request) => {
      const now = clock.now();
      return { keys: (await keys.list(request.params.orgId)).map((k) => keyOut(k, now)) };
    },
  );

  app.post(
    '/v1/orgs/:orgId/api-keys',
    {
      config: MANAGE,
      schema: {
        operationId: 'createApiKey',
        tags,
        params: OrgParams,
        body: z.object({
          name: z.string().trim().min(1).max(60),
          scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).max(API_KEY_SCOPES.length),
        }),
        response: { 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const made = await keys.create(request.params.orgId, request.body, actor(request));
      return reply.code(201).send({ key: keyOut(made.key, clock.now()), token: made.token });
    },
  );

  app.post(
    '/v1/orgs/:orgId/api-keys/:keyId/rotate',
    {
      config: MANAGE,
      schema: {
        operationId: 'rotateApiKey',
        tags,
        params: KeyParams,
        response: { 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const made = await keys.rotate(request.params.orgId, request.params.keyId, actor(request));
      return reply.code(201).send({ key: keyOut(made.key, clock.now()), token: made.token });
    },
  );

  app.post(
    '/v1/orgs/:orgId/api-keys/:keyId/revoke',
    {
      config: MANAGE,
      schema: {
        operationId: 'revokeApiKey',
        tags,
        params: KeyParams,
        response: { 200: ApiKeyDto },
      },
    },
    async (request) =>
      keyOut(
        await keys.revoke(request.params.orgId, request.params.keyId, actor(request)),
        clock.now(),
      ),
  );

  // core-api, for every call a key makes (cached there for a minute, K4).
  app.post(
    '/internal/api-keys/verify',
    {
      config: { auth: { permission: 'apikeys:verify', kinds: ['service'] } },
      schema: {
        operationId: 'verifyApiKey',
        tags: ['internal'],
        body: z.object({ token: z.string().max(200) }),
        response: {
          200: z.union([
            z.object({
              active: z.literal(true),
              key: z.object({
                keyId: z.string(),
                orgId: z.string(),
                permissions: z.array(z.string()),
              }),
            }),
            z.object({ active: z.literal(false) }),
          ]),
        },
      },
    },
    async (request) => {
      const key = await keys.verify(request.body.token);
      return key ? { active: true as const, key } : { active: false as const };
    },
  );
}
