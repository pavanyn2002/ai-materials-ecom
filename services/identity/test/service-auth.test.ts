import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { injectFetch } from '@platform/testing';
import { eq } from 'drizzle-orm';
import { createLocalJWKSet, jwtVerify } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServiceClientRecord, rotateServiceClient } from '../src/auth/service-clients';
import { serviceClients, staff } from '../src/db/schema';
import { provisionStaff } from '../src/staff/service';
import { startHarness, type Harness } from './harness';

let h: Harness;
const IDENTITY = 'http://identity.test';

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

async function newClient(permissions: string[] = ['sessions:introspect']) {
  return createServiceClientRecord(
    h.service.db,
    { name: `svc-${Math.random().toString(36).slice(2, 8)}`, permissions },
    h.clock,
  );
}

async function userToken() {
  const { data } = await h.client().POST('/v1/auth/otp/request', {
    body: { kind: 'phone', value: '+919900000000' },
  });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return verified.data?.sessionToken as string;
}

describe('service tokens', () => {
  it('exchanges client credentials for a short-lived ES256 token verifiable with the JWKS', async () => {
    const { clientId, clientSecret } = await newClient([
      'sessions:introspect',
      'payments:hold:release',
    ]);
    const { data, response } = await h.client().POST('/internal/service-token', {
      body: { clientId, clientSecret },
    });
    expect(response.status).toBe(200);
    expect(data).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });

    const jwks = await h.client().GET('/.well-known/jwks.json');
    expect(jwks.data?.keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
    expect(jwks.data?.keys[0]).not.toHaveProperty('d');
    // The shared no-store default does not override a route's own caching.
    expect(jwks.response.headers.get('cache-control')).toBe('public, max-age=300');

    const { payload, protectedHeader } = await jwtVerify(
      data?.accessToken as string,
      createLocalJWKSet(jwks.data as never),
      { issuer: 'identity', audience: 'platform', currentDate: h.clock.now() },
    );
    expect(protectedHeader.alg).toBe('ES256');
    expect(payload).toMatchObject({
      sub: clientId,
      permissions: ['sessions:introspect', 'payments:hold:release'],
    });
  });

  it('rejects a wrong secret, an unknown client and a disabled client with INVALID_CLIENT', async () => {
    const { clientId, clientSecret } = await newClient();
    const wrong = await h
      .client()
      .POST('/internal/service-token', { body: { clientId, clientSecret: 'x'.repeat(43) } });
    expect(wrong.response.status).toBe(401);
    expect(wrong.error?.error.code).toBe('INVALID_CLIENT');

    const unknown = await h.client().POST('/internal/service-token', {
      body: { clientId: 'svc_01JABCDEF0123456789ABCDEFG', clientSecret },
    });
    expect(unknown.error?.error.code).toBe('INVALID_CLIENT');

    await h.service.db
      .update(serviceClients)
      .set({ status: 'disabled' })
      .where(eq(serviceClients.id, clientId));
    const disabled = await h
      .client()
      .POST('/internal/service-token', { body: { clientId, clientSecret } });
    expect(disabled.error?.error.code).toBe('INVALID_CLIENT');
  });

  it('refuses to register permissions that are not in the registry', async () => {
    await expect(newClient(['not:a:permission'])).rejects.toThrow(/unknown permission/);
  });

  it('rotates a client by name: same id, new secret and permissions, old secret refused', async () => {
    const token = (body: { clientId: string; clientSecret: string }) =>
      h.client().POST('/internal/service-token', { body });
    const first = await rotateServiceClient(
      h.service.db,
      { name: 'payments', permissions: ['sessions:introspect'] },
      h.clock,
    );
    expect((await token(first)).response.status).toBe(200);

    const second = await rotateServiceClient(
      h.service.db,
      { name: 'payments', permissions: ['sessions:introspect', 'templates:read'] },
      h.clock,
    );
    expect(second.clientId).toBe(first.clientId);
    expect((await token(first)).error?.error.code).toBe('INVALID_CLIENT');
    expect((await token(second)).response.status).toBe(200);
    const [row] = await h.service.db
      .select()
      .from(serviceClients)
      .where(eq(serviceClients.id, first.clientId));
    expect(row?.permissions).toEqual(['sessions:introspect', 'templates:read']);
    await expect(
      rotateServiceClient(h.service.db, { name: 'payments', permissions: ['nope'] }, h.clock),
    ).rejects.toThrow(/unknown permission/);
  });
});

describe('introspection', () => {
  async function serviceToken(permissions: string[]) {
    const { clientId, clientSecret } = await newClient(permissions);
    const { data } = await h
      .client()
      .POST('/internal/service-token', { body: { clientId, clientSecret } });
    return data?.accessToken as string;
  }

  it('resolves a user session for a service holding sessions:introspect', async () => {
    const token = await userToken();
    const caller = await serviceToken(['sessions:introspect']);
    const { data } = await h.client(caller).POST('/internal/introspect', { body: { token } });
    expect(data).toMatchObject({ active: true, principal: { kind: 'user', permissions: [] } });
  });

  it('reports unknown or revoked tokens as inactive', async () => {
    const caller = await serviceToken(['sessions:introspect']);
    const { data } = await h
      .client(caller)
      .POST('/internal/introspect', { body: { token: 'nope' } });
    expect(data).toEqual({ active: false });
  });

  it('refuses callers without the permission and callers that are users', async () => {
    const token = await userToken();
    const weak = await serviceToken(['payments:hold:release']);
    expect(
      (await h.client(weak).POST('/internal/introspect', { body: { token } })).response.status,
    ).toBe(403);
    expect(
      (await h.client(token).POST('/internal/introspect', { body: { token } })).response.status,
    ).toBe(403);
  });

  it('rejects an expired service token', async () => {
    const caller = await serviceToken(['sessions:introspect']);
    h.clock.advance(16 * 60_000);
    const res = await h.client(caller).POST('/internal/introspect', { body: { token: 'x' } });
    expect(res.response.status).toBe(401);
  });
});

describe('remote authenticator (used by every other service)', () => {
  it('verifies service tokens locally and introspects user sessions, with caching', async () => {
    const fetch = injectFetch(h.app);
    const { clientId, clientSecret } = await newClient([
      'sessions:introspect',
      'ledger:balance:read',
    ]);
    const getToken = serviceTokenProvider({
      identityUrl: IDENTITY,
      clientId,
      clientSecret,
      fetch,
      clock: h.clock,
    });
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: getToken,
      fetch,
      clock: h.clock,
    });

    const service = await auth.authenticate(await getToken(), {} as never);
    expect(service).toEqual({
      kind: 'service',
      clientId,
      permissions: ['sessions:introspect', 'ledger:balance:read'],
    });

    const token = await userToken();
    const user = await auth.authenticate(token, {} as never);
    expect(user).toMatchObject({ kind: 'user' });

    // Revocation reaches other services once their cache entry expires (≤ 60 s).
    await h.client(token).POST('/v1/auth/logout');
    expect(await auth.authenticate(token, {} as never)).toMatchObject({ kind: 'user' });
    h.clock.advance(61_000);
    expect(await auth.authenticate(token, {} as never)).toBeNull();
    expect(await auth.authenticate('garbage.not.jwt', {} as never)).toBeNull();
  });
});

describe('recipients for message delivery', () => {
  async function serviceToken(permissions: string[]) {
    const { clientId, clientSecret } = await newClient(permissions);
    const { data } = await h
      .client()
      .POST('/internal/service-token', { body: { clientId, clientSecret } });
    return data?.accessToken as string;
  }

  it('returns verified contacts and the language for users and the owners of an organisation', async () => {
    const session = await userToken();
    const me = await h.client(session).GET('/v1/me');
    const userId = me.data?.user.id as string;
    const org = await h.client(session).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors' },
    });
    // R3-02: Comms writes in the person's language.
    await h.client(session).PUT('/v1/me/locale', { body: { locale: 'kn-IN' } });
    const token = await serviceToken(['users:contacts:read']);
    const res = await h.client(token).POST('/internal/recipients', {
      body: { refs: [userId, org.data?.id as string] },
    });
    expect(res.data?.recipients).toEqual([
      {
        ref: userId,
        userId,
        email: null,
        phone: '+919900000000',
        locale: 'kn-IN',
        // The kinds of organisation the person works in: Comms links a message into their app.
        orgKinds: ['vendor'],
      },
      {
        ref: org.data?.id,
        userId,
        email: null,
        phone: '+919900000000',
        locale: 'kn-IN',
        orgKinds: ['vendor'],
      },
    ]);
  });

  it('reaches an active staff member at their work address, for calendar invites', async () => {
    const { userId } = await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const token = await serviceToken(['users:contacts:read']);
    const recipients = async () =>
      (await h.client(token).POST('/internal/recipients', { body: { refs: [userId] } })).data
        ?.recipients;
    expect(await recipients()).toEqual([
      { ref: userId, userId, email: 'asha@example.in', phone: null, locale: 'en-IN', orgKinds: [] },
    ]);
    await h.service.db.update(staff).set({ status: 'disabled' }).where(eq(staff.userId, userId));
    expect(await recipients()).toEqual([
      { ref: userId, userId, email: null, phone: null, locale: 'en-IN', orgKinds: [] },
    ]);
  });

  it('resolves a user’s own addresses for a service holding addresses:read, and no one else’s', async () => {
    const session = await userToken();
    const me = await h.client(session).GET('/v1/me');
    const userId = me.data?.user.id as string;
    const created = await h.client(session).POST('/v1/me/addresses', {
      body: {
        label: 'Site',
        line1: '12, 4th Cross',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560038',
      },
    });
    const addressId = created.data?.id as string;
    const token = await serviceToken(['addresses:read']);
    const resolve = (ownerId: string) =>
      h.client(token).POST('/internal/addresses/resolve', {
        body: { owner: { kind: 'user', id: ownerId }, ids: [addressId] },
      });
    expect((await resolve(userId)).data?.addresses.map((a) => [a.id, a.pincode])).toEqual([
      [addressId, '560038'],
    ]);
    // Someone else's id for the owner returns nothing, so ids cannot be guessed.
    expect((await resolve('usr_01M4T000000000000000000000')).data?.addresses).toEqual([]);
    const denied = await h
      .client(await serviceToken(['users:contacts:read']))
      .POST('/internal/addresses/resolve', {
        body: { owner: { kind: 'user', id: userId }, ids: [addressId] },
      });
    expect(denied.response.status).toBe(403);
  });

  it('tells a service holding subjects:facts:read when users and organisations were created', async () => {
    const session = await userToken();
    const me = await h.client(session).GET('/v1/me');
    const userId = me.data?.user.id as string;
    const org = await h.client(session).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors' },
    });
    const orgId = org.data?.id as string;
    const facts = (token: string) =>
      h.client(token).POST('/internal/subjects/facts', { body: { refs: [userId, orgId] } });
    const res = await facts(await serviceToken(['subjects:facts:read']));
    expect(res.data?.subjects).toEqual([
      { ref: userId, createdAt: expect.any(String), orgKind: null, memberIds: [], members: [] },
      {
        ref: orgId,
        createdAt: expect.any(String),
        orgKind: 'vendor',
        memberIds: [userId],
        members: [{ userId, role: 'owner', displayName: me.data?.user.displayName ?? null }],
      },
    ]);
    expect((await facts(await serviceToken(['users:contacts:read']))).response.status).toBe(403);
  });

  it('resolves users on their own, and nobody for an organisation that does not exist', async () => {
    const session = await userToken();
    const me = await h.client(session).GET('/v1/me');
    const userId = me.data?.user.id as string;
    const token = await serviceToken(['users:contacts:read']);
    const resolve = (refs: string[]) =>
      h.client(token).POST('/internal/recipients', { body: { refs } });

    const users = await resolve([userId]);
    const unknownOrg = await resolve(['org_01M4T000000000000000000000']);

    expect(users.data?.recipients).toEqual([
      { ref: userId, userId, email: null, phone: '+919900000000', locale: 'en-IN', orgKinds: [] },
    ]);
    expect(unknownOrg.data?.recipients).toEqual([]);
  });

  it('answers facts for users alone or organisations alone, and skips unknown ids', async () => {
    const session = await userToken();
    const me = await h.client(session).GET('/v1/me');
    const userId = me.data?.user.id as string;
    const org = await h.client(session).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors' },
    });
    const orgId = org.data?.id as string;
    const token = await serviceToken(['subjects:facts:read']);
    const facts = (refs: string[]) =>
      h.client(token).POST('/internal/subjects/facts', { body: { refs } });

    const users = await facts([userId, 'usr_01M4T000000000000000000000']);
    const orgs = await facts([orgId, 'org_01M4T000000000000000000000']);

    expect(users.data?.subjects).toEqual([
      { ref: userId, createdAt: expect.any(String), orgKind: null, memberIds: [], members: [] },
    ]);
    expect(orgs.data?.subjects).toEqual([
      {
        ref: orgId,
        createdAt: expect.any(String),
        orgKind: 'vendor',
        memberIds: [userId],
        members: [{ userId, role: 'owner', displayName: me.data?.user.displayName ?? null }],
      },
    ]);
  });

  it('needs users:contacts:read', async () => {
    const token = await serviceToken(['sessions:introspect']);
    const res = await h.client(token).POST('/internal/recipients', {
      body: { refs: ['usr_01M4T000000000000000000USR'] },
    });
    expect(res.response.status).toBe(403);
  });
});

// Who may own a project (projects.md §11, TP-13): core-api asks for staff and one permission.
describe('staff facts for a permission', () => {
  async function serviceToken(permissions: string[]) {
    const { clientId, clientSecret } = await newClient(permissions);
    const { data } = await h
      .client()
      .POST('/internal/service-token', { body: { clientId, clientSecret } });
    return data?.accessToken as string;
  }

  const provision = (
    email: string,
    displayName: string,
    roles: ('ops' | 'support')[],
    cities?: string[],
  ) =>
    provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email, displayName, roles, ...(cities ? { cities } : {}) },
      h.clock,
    );

  it('answers names, status, the permission and cities for the ids asked about', async () => {
    const asha = await provision('asha@example.in', 'Asha', ['ops'], ['pune']);
    const ravi = await provision('ravi@example.in', 'Ravi', ['support']);
    const token = await serviceToken(['staff:facts:read']);
    const facts = async (userIds: string[]) =>
      (
        await h.client(token).POST('/internal/staff/facts', {
          body: { permission: 'projects:manage', userIds },
        })
      ).data?.staff;

    expect(await facts([asha.userId, ravi.userId, 'usr_01M4T000000000000000000000'])).toEqual(
      expect.arrayContaining([
        { userId: asha.userId, displayName: 'Asha', active: true, holds: true, cities: ['pune'] },
        { userId: ravi.userId, displayName: 'Ravi', active: true, holds: false, cities: null },
      ]),
    );
    // A disabled person is still named (history), but no longer active.
    await h.service.db
      .update(staff)
      .set({ status: 'disabled' })
      .where(eq(staff.userId, asha.userId));
    expect(await facts([asha.userId])).toEqual([
      { userId: asha.userId, displayName: 'Asha', active: false, holds: true, cities: ['pune'] },
    ]);
  });

  it('lists the active staff holding the permission when no ids are given', async () => {
    const asha = await provision('asha@example.in', 'Asha', ['ops']);
    const ravi = await provision('ravi@example.in', 'Ravi', ['support']);
    const meera = await provision('meera@example.in', 'Meera', ['ops']);
    await h.service.db
      .update(staff)
      .set({ status: 'disabled' })
      .where(eq(staff.userId, meera.userId));
    const token = await serviceToken(['staff:facts:read']);
    const res = await h.client(token).POST('/internal/staff/facts', {
      body: { permission: 'projects:owners:assign' },
    });
    const ids = (res.data?.staff ?? []).map((s) => s.userId);
    expect(ids).toContain(asha.userId);
    expect(ids).not.toContain(ravi.userId);
    expect(ids).not.toContain(meera.userId);
  });

  it('needs staff:facts:read and a registered permission', async () => {
    const weak = await serviceToken(['subjects:facts:read']);
    const refused = await h.client(weak).POST('/internal/staff/facts', {
      body: { permission: 'projects:manage' },
    });
    expect(refused.response.status).toBe(403);
    const token = await serviceToken(['staff:facts:read']);
    const unknown = await h.client(token).POST('/internal/staff/facts', {
      body: { permission: 'projects:everything' },
    });
    expect(unknown.response.status).toBe(400);
  });
});
