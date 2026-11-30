import Fastify, { type FastifyInstance, type RouteOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { installAuthz, requirePrincipal, type Principal } from '../src/index';

const principals: Record<string, Principal> = {
  'user-token': {
    kind: 'user',
    userId: 'usr_1',
    sessionId: 'ses_1',
    activeOrg: { id: 'org_a', kind: 'vendor', role: 'owner' },
    memberships: [{ orgId: 'org_a', kind: 'vendor', role: 'owner' }],
    permissions: ['org:manage'],
  },
};

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function build(
  register: (api: FastifyInstance) => void,
  authenticate?: () => Promise<never>,
) {
  app = Fastify({ logger: false });
  installAuthz(app, {
    authenticate: authenticate ?? (async (token) => principals[token] ?? null),
  });
  const seen: RouteOptions[] = [];
  app.addHook('onRoute', (route) => {
    seen.push(route);
  });
  register(app);
  await app.ready();
  return { app, seen };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe('installAuthz', () => {
  it('refuses to boot when a route has no auth declaration', async () => {
    await expect(
      build((api) => {
        api.get('/v1/open', async () => ({}));
      }),
    ).rejects.toThrow(/GET \/v1\/open has no auth declaration/);
  });

  it('refuses to boot on an unknown permission', async () => {
    await expect(
      build((api) => {
        api.get(
          '/v1/x',
          { config: { auth: { permission: 'nope:nope' as never } } },
          async () => ({}),
        );
      }),
    ).rejects.toThrow(/unknown permission "nope:nope"/);
  });

  it('serves public routes without a token and documents them with no security', async () => {
    const { app: api, seen } = await build((a) => {
      a.get('/v1/public', { config: { auth: { public: true } } }, async (request) => ({
        principal: request.principal,
      }));
    });
    const res = await api.inject({ method: 'GET', url: '/v1/public' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ principal: null });
    expect(seen.find((r) => r.method === 'GET')?.schema).toMatchObject({ security: [] });
  });

  it('authenticates, authorizes and exposes the principal on protected routes', async () => {
    const { app: api, seen } = await build((a) => {
      a.get(
        '/v1/orgs/:orgId',
        { config: { auth: { permission: 'org:manage', orgScoped: true } } },
        async (request) => ({ userId: (requirePrincipal(request) as { userId: string }).userId }),
      );
    });

    expect((await api.inject({ method: 'GET', url: '/v1/orgs/org_a' })).statusCode).toBe(401);
    expect(
      (await api.inject({ method: 'GET', url: '/v1/orgs/org_a', headers: bearer('bad') }))
        .statusCode,
    ).toBe(401);

    const ok = await api.inject({
      method: 'GET',
      url: '/v1/orgs/org_a',
      headers: bearer('user-token'),
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ userId: 'usr_1' });

    const otherOrg = await api.inject({
      method: 'GET',
      url: '/v1/orgs/org_b',
      headers: bearer('user-token'),
    });
    expect(otherOrg.statusCode).toBe(403);

    expect(seen.find((r) => r.method === 'GET')?.schema).toMatchObject({
      security: [{ session: ['org:manage'] }],
    });
  });

  it('documents authenticated-only routes with an empty scope list', async () => {
    const { seen } = await build((a) => {
      a.get('/v1/me', { config: { auth: { authenticated: true } } }, async () => ({}));
    });
    expect(seen.find((r) => r.method === 'GET')?.schema).toMatchObject({
      security: [{ session: [] }],
    });
  });

  it('answers 503 when the authentication backend fails', async () => {
    const { app: api } = await build(
      (a) => {
        a.get('/v1/me', { config: { auth: { authenticated: true } } }, async () => ({}));
      },
      async () => {
        throw new Error('identity down');
      },
    );
    const res = await api.inject({ method: 'GET', url: '/v1/me', headers: bearer('user-token') });
    expect(res.statusCode).toBe(503);
  });

  it('looks once more, past the cache, before refusing a user an organisation', async () => {
    const stale = principals['user-token']!;
    const fresh: Principal = {
      ...stale,
      activeOrg: { id: 'org_b', kind: 'trade_buyer', role: 'owner' },
      memberships: [{ orgId: 'org_b', kind: 'trade_buyer', role: 'owner' }],
    } as Principal;
    const refreshed: string[] = [];
    app = Fastify({ logger: false });
    installAuthz(app, {
      authenticate: async () => stale,
      reauthenticate: async (token) => {
        refreshed.push(token);
        return token === 'user-token' ? fresh : null;
      },
    });
    app.get(
      '/v1/orgs/:orgId',
      { config: { auth: { permission: 'org:manage', orgScoped: true } } },
      async (request) => ({
        org: (requirePrincipal(request) as typeof fresh & { kind: 'user' }).activeOrg?.id,
      }),
    );
    await app.ready();
    // Its own organisation passes on the cached principal; the new one after a fresh look.
    const own = await app.inject({
      method: 'GET',
      url: '/v1/orgs/org_a',
      headers: bearer('user-token'),
    });
    expect(own.statusCode).toBe(200);
    expect(refreshed).toEqual([]);
    const created = await app.inject({
      method: 'GET',
      url: '/v1/orgs/org_b',
      headers: bearer('user-token'),
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({ org: 'org_b' });
    // Still refused when the fresh look does not change the answer.
    const other = await app.inject({
      method: 'GET',
      url: '/v1/orgs/org_c',
      headers: bearer('user-token'),
    });
    expect(other.statusCode).toBe(403);
    expect(refreshed).toEqual(['user-token', 'user-token']);
  });

  it('does not look again for refusals other than an organisation’s', async () => {
    let refreshed = 0;
    app = Fastify({ logger: false });
    installAuthz(app, {
      authenticate: async (token) => principals[token] ?? null,
      reauthenticate: async (token) => {
        refreshed += 1;
        return principals[token] ?? null;
      },
    });
    app.get(
      '/admin/orgs/:orgId',
      { config: { auth: { permission: 'org:manage', kinds: ['staff'] } } },
      async () => ({}),
    );
    app.get('/v1/things', { config: { auth: { permission: 'roles:read' } } }, async () => ({}));
    await app.ready();
    for (const url of ['/admin/orgs/org_a', '/v1/things']) {
      const res = await app.inject({ method: 'GET', url, headers: bearer('user-token') });
      expect(res.statusCode).toBe(403);
    }
    expect(refreshed).toBe(0);
  });

  it('lets unknown routes fall through to 404', async () => {
    const { app: api } = await build(() => {});
    expect((await api.inject({ method: 'GET', url: '/v1/missing' })).statusCode).toBe(404);
  });

  it('requirePrincipal refuses a request without a principal', async () => {
    const { app: api } = await build((a) => {
      a.get('/v1/public', { config: { auth: { public: true } } }, async (request) => {
        requirePrincipal(request);
        return {};
      });
    });
    expect((await api.inject({ method: 'GET', url: '/v1/public' })).statusCode).toBe(401);
  });
});
