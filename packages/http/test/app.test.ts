import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { Writable } from 'node:stream';
import { join } from 'node:path';
import { AppError } from '@platform/kernel';
import { createLogger } from '@platform/kernel/logger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AuthzOptions, Principal } from '@platform/authz';
import { createApp, exportOpenApi, type ZodApp } from '../src/index';

const PUBLIC = { auth: { public: true } } as const;
const staff: Principal = {
  kind: 'staff',
  userId: 'usr_9',
  sessionId: 'ses_9',
  roles: ['finance'],
  permissions: ['ledger:balance:read'],
};
const auth: AuthzOptions = {
  authenticate: async (token) => (token === 'staff-token' ? staff : null),
};

let app: ZodApp;

beforeAll(async () => {
  app = await createApp({ service: 'sample', title: 'Sample', logger: false, auth }, (api) => {
    api.post(
      '/v1/things',
      {
        config: PUBLIC,
        schema: {
          operationId: 'createThing',
          body: z.object({ name: z.string().min(1) }),
          response: { 201: z.object({ id: z.string(), name: z.string() }) },
        },
      },
      async (request, reply) => reply.code(201).send({ id: 'thing_1', name: request.body.name }),
    );
    api.get('/v1/conflict', { config: PUBLIC, schema: { operationId: 'conflict' } }, async () => {
      throw new AppError('HOLD_DISPUTED', 409, 'Hold is disputed', { holdId: 'hold_1' });
    });
    api.get('/v1/crash', { config: PUBLIC, schema: { operationId: 'crash' } }, async () => {
      throw new Error('database password is hunter2');
    });
    api.get(
      '/v1/unavailable',
      { config: PUBLIC, schema: { operationId: 'unavailable' } },
      async () => {
        throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payment provider is unavailable');
      },
    );
    api.get(
      '/v1/wrong-shape',
      {
        config: PUBLIC,
        schema: { operationId: 'wrongShape', response: { 200: z.object({ id: z.string() }) } },
      },
      async () => ({ id: 42 }) as never,
    );
    api.get(
      '/v1/limited',
      {
        schema: { operationId: 'limited' },
        config: { ...PUBLIC, rateLimit: { max: 2, timeWindow: '1 minute' } },
      },
      async () => ({ ok: true }),
    );
    api.get(
      '/v1/balance',
      {
        config: { auth: { permission: 'ledger:balance:read' } },
        schema: { operationId: 'getBalance' },
      },
      async (request) => ({ by: request.principal?.kind }),
    );
  });
});

afterAll(async () => {
  await app.close();
});

describe('createApp', () => {
  it('serves a health route for every service', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'sample' });
  });

  it('sends the security headers on every response, errors included', async () => {
    for (const url of ['/v1/health', '/nowhere']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.headers).toMatchObject({
        'strict-transport-security': expect.stringContaining('max-age=31536000'),
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        'cache-control': 'no-store',
      });
    }
  });

  it('echoes a valid x-request-id and generates one otherwise', async () => {
    const given = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'req_abc-123' },
    });
    expect(given.headers['x-request-id']).toBe('req_abc-123');

    const generated = await app.inject({
      method: 'GET',
      url: '/v1/health',
      headers: { 'x-request-id': 'bad id!' },
    });
    expect(generated.headers['x-request-id']).toMatch(/^req_[0-9A-Z]{26}$/);
  });

  it('validates bodies and returns VALIDATION_FAILED (400) with issues', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/things', payload: { name: '' } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details.issues.length).toBeGreaterThan(0);
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('accepts a valid body', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/things', payload: { name: 'tile' } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ id: 'thing_1', name: 'tile' });
  });

  it('turns AppError into the error envelope with its status', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/conflict' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: {
        code: 'HOLD_DISPUTED',
        message: 'Hold is disputed',
        details: { holdId: 'hold_1' },
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('hides unexpected errors behind INTERNAL (500)', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL');
    expect(res.body).not.toContain('hunter2');
  });

  it('rejects a handler response that breaks its schema with INTERNAL (500)', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/wrong-shape' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL');
  });

  it('keeps the code and message of a deliberate 5xx AppError', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/unavailable' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      message: 'Payment provider is unavailable',
    });
  });

  it('maps malformed JSON to BAD_REQUEST (400)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/things',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('BAD_REQUEST');
  });

  it('maps an unsupported content type to UNSUPPORTED_MEDIA_TYPE (415)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/things',
      headers: { 'content-type': 'application/xml' },
      payload: '<name/>',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('returns NOT_FOUND (404) in the envelope for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('rate limits routes that opt in, with RATE_LIMITED (429) and Retry-After', async () => {
    const statuses: number[] = [];
    let last;
    for (let i = 0; i < 3; i += 1) {
      last = await app.inject({ method: 'GET', url: '/v1/limited' });
      statuses.push(last.statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect(last?.json().error.code).toBe('RATE_LIMITED');
    expect(last?.headers['retry-after']).toBeDefined();
  });

  it('limits each client by the address the proxies in front of it forward (R1-52)', async () => {
    // The apps' servers and the load balancer are private hops: their X-Forwarded-For counts.
    const from = (client: string) =>
      app.inject({ method: 'GET', url: '/v1/limited', headers: { 'x-forwarded-for': client } });
    const first = [await from('203.0.113.7'), await from('203.0.113.7'), await from('203.0.113.7')];
    expect(first.map((r) => r.statusCode)).toEqual([200, 200, 429]);
    expect((await from('203.0.113.8')).statusCode).toBe(200);
  });

  it('ignores X-Forwarded-For from a public address, so a client cannot pick its own bucket', async () => {
    const spoofed = (client: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/limited',
        remoteAddress: '198.51.100.20',
        headers: { 'x-forwarded-for': client },
      });
    const statuses = [];
    for (const client of ['192.0.2.1', '192.0.2.2', '192.0.2.3']) {
      statuses.push((await spoofed(client)).statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
  });

  it('documents the error envelope on every route', () => {
    const doc = app.swagger() as unknown as {
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
    };
    const responses = doc.paths['/v1/conflict']?.get?.responses ?? {};
    expect(Object.keys(responses)).toEqual(expect.arrayContaining(['4XX', '5XX']));
    expect(doc.paths['/v1/health']?.get).toBeDefined();
  });
});

describe('authorization', () => {
  it('refuses to build an app with an undeclared route', async () => {
    await expect(
      createApp({ service: 'bad', title: 'Bad', logger: false, auth }, (api) => {
        api.get('/v1/oops', async () => ({}));
      }),
    ).rejects.toThrow(/GET \/v1\/oops has no auth declaration/);
  });

  it('answers UNAUTHENTICATED (401) in the envelope without a valid token', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/balance' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('serves a protected route to a principal with the permission', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/balance',
      headers: { authorization: 'Bearer staff-token' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ by: 'staff' });
  });

  it('documents the bearer scheme and the permission of each route', () => {
    const doc = app.swagger() as unknown as {
      components: { securitySchemes: Record<string, unknown> };
      paths: Record<string, Record<string, { security?: unknown }>>;
    };
    expect(doc.components.securitySchemes.session).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    expect(doc.paths['/v1/balance']?.get?.security).toEqual([{ session: ['ledger:balance:read'] }]);
    expect(doc.paths['/v1/health']?.get?.security).toEqual([]);
  });
});

describe('exportOpenApi', () => {
  it('writes the OpenAPI document with a trailing newline', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openapi-'));
    const file = join(dir, 'nested', 'sample.json');
    await exportOpenApi(app, file);
    const text = await readFile(file, 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text).info.title).toBe('Sample');
  });
});

describe('error logs', () => {
  it('logs an unhandled database error without its bound values', async () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = await createApp(
      {
        service: 'sample',
        title: 'Sample',
        logger: createLogger({ service: 'sample', destination }),
        auth,
      },
      (api) => {
        api.get('/v1/db', { config: PUBLIC, schema: { operationId: 'db' } }, async () => {
          // The shape drizzle-orm gives a failed query.
          throw Object.assign(
            new Error('Failed query: insert into "leads" ("name") values ($1)\nparams: Priya Rao'),
            {
              name: 'DrizzleQueryError',
              query: 'insert into "leads" ("name") values ($1)',
              params: ['Priya Rao'],
            },
          );
        });
      },
    );
    expect((await logged.inject({ method: 'GET', url: '/v1/db' })).statusCode).toBe(500);
    await logged.close();
    const errorLine = lines.find((line) => line.includes('unhandled error'));
    expect(errorLine).toContain('insert into');
    expect(lines.join('\n')).not.toContain('Priya Rao');
  });
});
