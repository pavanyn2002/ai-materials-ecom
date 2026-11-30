// Sellers' API keys at the route (docs/design/seller-api.md K3): a key reaches only routes that
// list the `apiKey` kind, with the route's scope; anywhere else it is not signed in and is never
// handed to session introspection.
import { AppError } from '@platform/kernel';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  authorizeApiKey,
  installAuthz,
  isApiKeyToken,
  requireApiKey,
  validateDeclaration,
  type ApiKeyPrincipal,
  type Principal,
} from '../src/index';

const KEY = `sak_01M4T0000000000000000KEYA1.${'a'.repeat(43)}`;
const OTHER = `sak_01M4T0000000000000000KEYA2.${'b'.repeat(43)}`;
const keyA: ApiKeyPrincipal = {
  kind: 'apiKey',
  keyId: 'sak_01M4T0000000000000000KEYA1',
  orgId: 'org_a',
  permissions: ['sellerapi:offers:read'],
};
const user: Principal = {
  kind: 'user',
  userId: 'usr_1',
  sessionId: 'ses_1',
  activeOrg: { id: 'org_a', kind: 'seller', role: 'owner' },
  memberships: [{ orgId: 'org_a', kind: 'seller', role: 'owner' }],
  permissions: ['org:manage', 'sellerapi:offers:read'],
};

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function build(withKeys = true) {
  const sessions: string[] = [];
  app = Fastify({ logger: false });
  const seen: { url: string; schema: unknown }[] = [];
  installAuthz(app, {
    authenticate: async (token) => {
      sessions.push(token);
      return token === 'user-token' ? user : null;
    },
    ...(withKeys
      ? { authenticateApiKey: async (token: string) => (token === KEY ? keyA : null) }
      : {}),
  });
  // After installAuthz's own onRoute hook, which documents the security scheme.
  app.addHook('onRoute', (route) => {
    seen.push({ url: route.url, schema: route.schema });
  });
  app.get(
    '/seller-api/v1/offers',
    { config: { auth: { permission: 'sellerapi:offers:read', kinds: ['apiKey'] } } },
    async (request) => ({ orgId: requireApiKey(request).orgId, principal: request.principal }),
  );
  app.post(
    '/seller-api/v1/stock',
    { config: { auth: { permission: 'sellerapi:stock:write', kinds: ['apiKey'] } } },
    async () => ({}),
  );
  app.get(
    '/v1/orgs/:orgId',
    { config: { auth: { permission: 'org:manage', orgScoped: true } } },
    async () => ({ ok: true }),
  );
  app.get('/v1/me', { config: { auth: { authenticated: true } } }, async () => ({ ok: true }));
  await app.ready();
  return { api: app, sessions, seen };
}

describe('API keys at the route', () => {
  it('recognises a key by its shape only', () => {
    expect(isApiKeyToken(KEY)).toBe(true);
    expect(isApiKeyToken(`${KEY}x`)).toBe(false);
    expect(isApiKeyToken('sak_short.abc')).toBe(false);
    expect(isApiKeyToken('user-token')).toBe(false);
  });

  it('serves a key on its own routes with its organisation', async () => {
    const { api, sessions } = await build();
    const res = await api.inject({
      method: 'GET',
      url: '/seller-api/v1/offers',
      headers: bearer(KEY),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ orgId: 'org_a', principal: null });
    expect(sessions).toEqual([]);
  });

  it('refuses a key without the route’s scope, and an unknown key', async () => {
    const { api } = await build();
    const scope = await api.inject({
      method: 'POST',
      url: '/seller-api/v1/stock',
      headers: bearer(KEY),
    });
    expect(scope.statusCode).toBe(403);
    const unknown = await api.inject({
      method: 'GET',
      url: '/seller-api/v1/offers',
      headers: bearer(OTHER),
    });
    expect(unknown.statusCode).toBe(401);
  });

  it('treats a key as signed out anywhere else, without introspecting it', async () => {
    const { api, sessions } = await build();
    for (const url of ['/v1/orgs/org_a', '/v1/me']) {
      const res = await api.inject({ method: 'GET', url, headers: bearer(KEY) });
      expect(res.statusCode, url).toBe(401);
    }
    expect(sessions).toEqual([]);
  });

  it('refuses a person on a key-only route, even with the permission', async () => {
    const { api } = await build();
    const res = await api.inject({
      method: 'GET',
      url: '/seller-api/v1/offers',
      headers: bearer('user-token'),
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses every key when the service cannot verify keys', async () => {
    const { api } = await build(false);
    const res = await api.inject({
      method: 'GET',
      url: '/seller-api/v1/offers',
      headers: bearer(KEY),
    });
    expect(res.statusCode).toBe(401);
  });

  it('documents key routes under their own scheme', async () => {
    const { seen } = await build();
    expect(seen.find((r) => r.url === '/seller-api/v1/offers')?.schema).toMatchObject({
      security: [{ sellerApiKey: ['sellerapi:offers:read'] }],
    });
  });

  it('refuses a caller its limit stops before any key is verified', async () => {
    const verified: string[] = [];
    app = Fastify({ logger: false });
    installAuthz(app, {
      authenticate: async () => null,
      authenticateApiKey: async (token) => {
        verified.push(token);
        return null;
      },
      limitApiKeyCaller: () => {
        throw new AppError('RATE_LIMITED', 429, 'Too many requests.');
      },
    });
    app.get(
      '/seller-api/v1/offers',
      { config: { auth: { permission: 'sellerapi:offers:read', kinds: ['apiKey'] } } },
      async () => ({}),
    );
    await app.ready();
    const res = await app.inject({
      method: 'GET',
      url: '/seller-api/v1/offers',
      headers: bearer(OTHER),
    });
    expect(res.statusCode).toBe(429);
    expect(verified).toEqual([]);
  });

  it('refuses to boot a route that is organisation-scoped and serves keys (K2)', () => {
    expect(() =>
      validateDeclaration('GET /v1/orgs/:orgId/offers', {
        permission: 'sellerapi:offers:read',
        kinds: ['apiKey'],
        orgScoped: true,
      }),
    ).toThrow(/cannot serve API keys/);
    expect(() =>
      validateDeclaration('GET /seller-api/v1/offers', {
        permission: 'sellerapi:offers:read',
        kinds: ['apiKey'],
      }),
    ).not.toThrow();
  });

  it('authorizeApiKey checks the route serves keys and the scope', () => {
    const route = { permission: 'sellerapi:offers:read', kinds: ['apiKey'] } as const;
    expect(authorizeApiKey(route, keyA)).toBeNull();
    expect(authorizeApiKey(route, null)?.status).toBe(401);
    expect(authorizeApiKey({ permission: 'sellerapi:offers:read' }, keyA)?.status).toBe(403);
    expect(
      authorizeApiKey({ permission: 'sellerapi:orders:read', kinds: ['apiKey'] }, keyA)?.status,
    ).toBe(403);
  });
});
