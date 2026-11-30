// Provider contract test: the generated client in @platform/contracts calls the real routes
// (in-process, no network). A route change without regenerating contracts fails
// `pnpm contracts:check`; a generated client that no longer matches the handlers fails here.
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { injectFetch } from '@platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { offlineDeps } from '../src/offline';

describe('identity contract', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let offline: Awaited<ReturnType<typeof offlineDeps>>;

  beforeAll(async () => {
    offline = await offlineDeps();
    app = await buildApp(offline.deps);
  });

  afterAll(async () => {
    await app.close();
    await offline.close();
  });

  it('GET /v1/health returns the documented body', async () => {
    const client = createIdentityClient({
      baseUrl: 'http://identity.test',
      fetch: injectFetch(app),
    });

    const { data, response } = await client.GET('/v1/health');

    expect(response.status).toBe(200);
    expect(data).toEqual({ status: 'ok', service: 'identity' });
  });

  it('documents every route with an operationId', () => {
    const doc = app.swagger() as {
      paths: Record<string, Record<string, { operationId?: string }>>;
    };
    const operations = Object.values(doc.paths).flatMap((methods) => Object.values(methods));

    expect(operations.length).toBeGreaterThan(0);
    for (const op of operations) expect(op.operationId).toMatch(/^[a-z][A-Za-z0-9]+$/);
  });
});
