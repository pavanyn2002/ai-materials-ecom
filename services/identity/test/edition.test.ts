// The edition in Identity (docs/design/editions.md E-D9, §4.3): each product opens only its own
// kinds of business, to people and to staff, and seller API keys need Materials. Combined opens
// every kind, as before (E4); keys made under another edition stay and can still be revoked (E2).
import { DEFAULT_EDITION, type Edition } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { createServiceClientRecord } from '../src/auth/service-clients';
import { DEMO_ORGS, demoOrgsFor } from '../src/demo-orgs';
import {
  partnerKindsFor,
  selfServeKindsFor,
  PARTNER_ORG_KINDS,
  SELF_SERVE_ORG_KINDS,
} from '../src/orgs/service';
import { provisionStaff } from '../src/staff/service';
import { OPS_URL, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness({ staffSso: true });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

let counter = 0;
async function signIn() {
  counter += 1;
  h.clock.advance(31_000);
  const value = `+9199000${String(counter).padStart(5, '0')}`;
  const { data } = await h
    .client()
    .POST('/v1/auth/otp/request', { body: { kind: 'phone', value } });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return verified.data?.sessionToken as string;
}

async function adminToken() {
  counter += 1;
  const email = `edition${counter}@example.in`;
  await provisionStaff(
    h.service.db,
    h.deps.crypto,
    { email, displayName: `Staff ${counter}`, roles: ['admin'] },
    h.clock,
  );
  const start = await h.app.inject({
    method: 'GET',
    url: `/v1/auth/staff/start?returnTo=${encodeURIComponent(`${OPS_URL}/auth/callback`)}`,
  });
  const callback = new URL(
    h.idp.authorize(start.headers.location as string, {
      sub: `edition-sub-${counter}`,
      email,
      amr: ['mfa'],
    }),
  );
  const back = await h.app.inject({ method: 'GET', url: `${callback.pathname}${callback.search}` });
  const code = new URL(back.headers.location as string).searchParams.get('code') as string;
  const { data } = await h.client().POST('/v1/auth/staff/exchange', { body: { code } });
  return data?.sessionToken as string;
}

/** Runs `use` against Identity built for this edition, as server.ts builds it. */
async function inEdition(edition: Edition, use: (app: Harness['app']) => Promise<void>) {
  const app = await buildApp({
    ...h.deps,
    selfServeKinds: selfServeKindsFor('saas', edition),
    edition,
  });
  try {
    await use(app);
  } finally {
    await app.close();
  }
}

const post = (
  app: Harness['app'],
  url: string,
  token: string,
  payload: Record<string, unknown> = {},
) => app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${token}` }, payload });

describe('kinds of business per edition (editions.md E-D9)', () => {
  it('lists each edition’s own kinds, and every kind in Combined', () => {
    expect(selfServeKindsFor('saas', 'combined')).toEqual(SELF_SERVE_ORG_KINDS);
    expect(selfServeKindsFor('saas')).toEqual(selfServeKindsFor('saas', DEFAULT_EDITION));
    expect(selfServeKindsFor('saas', 'materials')).toEqual(['household', 'seller', 'trade_buyer']);
    expect(selfServeKindsFor('saas', 'projects')).toEqual(['household', 'vendor']);
    // The mode still closes partners' own signup within the edition (platform-mode.md §2).
    expect(selfServeKindsFor('company', 'materials')).toEqual(['household', 'trade_buyer']);
    expect(selfServeKindsFor('company', 'projects')).toEqual(['household']);
    expect(partnerKindsFor('combined')).toEqual(PARTNER_ORG_KINDS);
    expect(partnerKindsFor('materials')).toEqual(['seller']);
    expect(partnerKindsFor('projects')).toEqual(['vendor']);
  });

  it('refuses another product’s kind with FEATURE_OFF and opens its own', async () => {
    const token = await signIn();
    const open = (app: Harness['app'], kind: string) =>
      post(app, '/v1/orgs', token, { kind, displayName: 'Kumar Builders' });
    await inEdition('projects', async (app) => {
      for (const kind of ['seller', 'trade_buyer']) {
        const refused = await open(app, kind);
        expect(refused.statusCode).toBe(403);
        expect(refused.json().error).toMatchObject({ code: 'FEATURE_OFF' });
      }
      expect((await open(app, 'vendor')).statusCode).toBe(201);
      expect((await open(app, 'household')).statusCode).toBe(201);
    });
    await inEdition('materials', async (app) => {
      const refused = await open(app, 'vendor');
      expect(refused.statusCode).toBe(403);
      expect(refused.json().error).toMatchObject({
        code: 'FEATURE_OFF',
        details: { part: 'app.pro' },
      });
      expect((await open(app, 'seller')).statusCode).toBe(201);
      expect((await open(app, 'trade_buyer')).statusCode).toBe(201);
    });
  });

  it('lets staff open only the edition’s partner kinds', async () => {
    const admin = await adminToken();
    const open = (app: Harness['app'], kind: string, value: string) =>
      post(app, '/admin/orgs', admin, {
        kind,
        displayName: 'Rao Traders',
        owner: { kind: 'phone', value },
      });
    await inEdition('materials', async (app) => {
      const refused = await open(app, 'vendor', '+919900000201');
      expect(refused.statusCode).toBe(403);
      expect(refused.json().error.code).toBe('FEATURE_OFF');
      expect((await open(app, 'seller', '+919900000202')).statusCode).toBe(201);
    });
    await inEdition('projects', async (app) => {
      const refused = await open(app, 'seller', '+919900000203');
      expect(refused.statusCode).toBe(403);
      expect(refused.json().error.code).toBe('FEATURE_OFF');
      expect((await open(app, 'vendor', '+919900000204')).statusCode).toBe(201);
    });
  });
});

describe('the local seed’s demo businesses per edition (editions.md E-D9)', () => {
  it('seeds every demo business in Combined and only the edition’s own kinds otherwise', () => {
    const kinds = (edition: Edition) => demoOrgsFor(edition).map((o) => o.kind);
    expect(demoOrgsFor('combined')).toEqual(DEMO_ORGS);
    expect(kinds('combined')).toEqual(['vendor', 'seller']);
    expect(kinds('materials')).toEqual(['seller']);
    expect(kinds('projects')).toEqual(['vendor']);
  });
});

describe('seller API keys need Materials (editions.md §4.3)', () => {
  it('refuses making and rotating a key, verifies none, and still revokes one', async () => {
    // A seller and its key made while the deployment was Combined.
    const owner = await signIn();
    const org = await post(h.app, '/v1/orgs', owner, { kind: 'seller', displayName: 'Kaveri' });
    const orgId = org.json().id as string;
    await post(h.app, '/v1/me/active-org', owner, { orgId });
    const made = await post(h.app, `/v1/orgs/${orgId}/api-keys`, owner, {
      name: 'ERP',
      scopes: ['offers:read'],
    });
    expect(made.statusCode, made.body).toBe(201);
    const { key, token } = made.json() as { key: { id: string }; token: string };

    const { clientId, clientSecret } = await createServiceClientRecord(
      h.service.db,
      { name: 'core-edition', permissions: ['apikeys:verify'] },
      h.clock,
    );
    const service = await h.client().POST('/internal/service-token', {
      body: { clientId, clientSecret },
    });
    const serviceToken = service.data!.accessToken;
    const verify = (app: Harness['app']) =>
      post(app, '/internal/api-keys/verify', serviceToken, { token });
    expect((await verify(h.app)).json()).toMatchObject({ active: true });

    await inEdition('materials', async (app) => {
      expect((await verify(app)).json()).toMatchObject({ active: true });
    });
    await inEdition('projects', async (app) => {
      const make = await post(app, `/v1/orgs/${orgId}/api-keys`, owner, {
        name: 'Second',
        scopes: ['offers:read'],
      });
      expect(make.statusCode).toBe(403);
      expect(make.json().error).toMatchObject({
        code: 'FEATURE_OFF',
        details: { part: 'sellerapi' },
      });
      const rotate = await post(app, `/v1/orgs/${orgId}/api-keys/${key.id}/rotate`, owner);
      expect(rotate.statusCode).toBe(403);
      expect(rotate.json().error.code).toBe('FEATURE_OFF');
      expect((await verify(app)).json()).toEqual({ active: false });
      const revoked = await post(app, `/v1/orgs/${orgId}/api-keys/${key.id}/revoke`, owner);
      expect(revoked.statusCode, revoked.body).toBe(200);
    });
  });
});
