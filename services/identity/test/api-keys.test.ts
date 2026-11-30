// Sellers' API keys (docs/design/seller-api.md §8): the token shown once and kept as a hash (K1),
// verify with the key's scopes and organisation (K2), revocation and the rotation's overlap on a
// fake clock (K4), owners only, sellers only, and audit rows without the secret.
import { createHash } from 'node:crypto';
import { remoteAuthenticator } from '@platform/authz';
import { injectFetch } from '@platform/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_ACTIVE_KEYS, secretMatches } from '../src/auth/api-keys';
import { createServiceClientRecord } from '../src/auth/service-clients';
import { apiKeys, auditLog } from '../src/db/schema';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const TOKEN = /^sak_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/;
const DAY = 24 * 3_600_000;

async function signIn(value: string) {
  h.clock.advance(31_000);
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

async function business(token: string, kind: 'seller' | 'vendor' = 'seller') {
  const res = await h.client(token).POST('/v1/orgs', {
    body: { kind, displayName: 'Kaveri Tiles' },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  await h.client(token).POST('/v1/me/active-org', { body: { orgId: res.data!.id } });
  return res.data!.id;
}

const path = (orgId: string) => ({ params: { path: { orgId } } });

async function makeKey(token: string, orgId: string, scopes = ['offers:read', 'stock:write']) {
  const res = await h.client(token).POST('/v1/orgs/{orgId}/api-keys', {
    ...path(orgId),
    body: { name: 'ERP', scopes: scopes as never },
  });
  return res;
}

/** core-api's view: a service client with `apikeys:verify`, through the remote authenticator. */
async function verifier() {
  const { clientId, clientSecret } = await createServiceClientRecord(
    h.service.db,
    { name: `core-${Math.random().toString(36).slice(2, 8)}`, permissions: ['apikeys:verify'] },
    h.clock,
  );
  const token = await h.client().POST('/internal/service-token', {
    body: { clientId, clientSecret },
  });
  const serviceToken = token.data!.accessToken;
  const verify = async (key: string) =>
    (await h.client(serviceToken).POST('/internal/api-keys/verify', { body: { token: key } }))
      .data!;
  return { serviceToken, verify };
}

describe('API keys', () => {
  it('shows the token once, keeps only its hash, and verifies it with its scopes', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    const made = await makeKey(owner, orgId);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const { key, token } = made.data!;
    expect(token).toMatch(TOKEN);
    expect(token.startsWith(`${key.id}.`)).toBe(true);
    expect(key).toMatchObject({
      name: 'ERP',
      state: 'active',
      scopes: ['offers:read', 'stock:write'],
    });

    const [row] = await h.service.db.select().from(apiKeys).where(eq(apiKeys.id, key.id));
    const secret = token.split('.')[1]!;
    expect(row!.secretHash).toBe(createHash('sha256').update(secret).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(secretMatches(secret, row!.secretHash)).toBe(true);
    expect(secretMatches(`${secret.slice(0, -1)}x`, row!.secretHash)).toBe(false);

    // The list never carries a token again.
    const list = await h.client(owner).GET('/v1/orgs/{orgId}/api-keys', path(orgId));
    expect(list.data!.keys.map((k) => k.id)).toEqual([key.id]);
    expect(JSON.stringify(list.data)).not.toContain(secret);

    const { verify } = await verifier();
    expect(await verify(token)).toEqual({
      active: true,
      key: {
        keyId: key.id,
        orgId,
        permissions: ['sellerapi:offers:read', 'sellerapi:stock:write'],
      },
    });
    expect(await verify(`${key.id}.${'A'.repeat(43)}`)).toEqual({ active: false });
    expect(await verify('sak_nothing.short')).toEqual({ active: false });

    // Last used is written on use.
    const [used] = await h.service.db.select().from(apiKeys).where(eq(apiKeys.id, key.id));
    expect(used!.lastUsedAt).not.toBeNull();

    // Audit rows name the key, never its secret.
    const audits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, key.id));
    expect(audits.map((a) => a.action)).toEqual(['api_key.created']);
    expect(JSON.stringify(audits)).not.toContain(secret);
  });

  it('refuses a revoked key at once', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    const { key, token } = (await makeKey(owner, orgId)).data!;
    const revoked = await h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/revoke', {
      params: { path: { orgId, keyId: key.id } },
    });
    expect(revoked.data?.state).toBe('revoked');
    const { verify } = await verifier();
    expect(await verify(token)).toEqual({ active: false });
  });

  it('keeps a rotated key working for 24 hours beside its replacement, then never', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    const first = (await makeKey(owner, orgId, ['orders:read'])).data!;
    const rotated = await h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/rotate', {
      params: { path: { orgId, keyId: first.key.id } },
    });
    expect(rotated.response.status, JSON.stringify(rotated.error)).toBe(201);
    const second = rotated.data!;
    expect(second.key).toMatchObject({ name: 'ERP', scopes: ['orders:read'], state: 'active' });
    expect(second.token).not.toBe(first.token);

    const { verify } = await verifier();
    expect((await verify(first.token)).active).toBe(true);
    expect((await verify(second.token)).active).toBe(true);
    const list = await h.client(owner).GET('/v1/orgs/{orgId}/api-keys', path(orgId));
    expect(list.data!.keys.find((k) => k.id === first.key.id)).toMatchObject({
      state: 'ending',
      replacedBy: second.key.id,
    });

    const again = await h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/rotate', {
      params: { path: { orgId, keyId: first.key.id } },
    });
    expect(again.response.status).toBe(409);
    expect((again.error as { error: { code: string } }).error.code).toBe('ALREADY_ROTATED');

    h.clock.advance(DAY + 1_000);
    // A day on, core-api's service token has long expired: it takes a new one.
    const { verify: verifyLater } = await verifier();
    expect(await verifyLater(first.token)).toEqual({ active: false });
    expect((await verifyLater(second.token)).active).toBe(true);
    const later = await h.client(owner).GET('/v1/orgs/{orgId}/api-keys', path(orgId));
    expect(later.data!.keys.find((k) => k.id === first.key.id)?.state).toBe('ended');
  });

  it('is for sellers’ owners, and a business sees only its own keys', async () => {
    const vendorOwner = await signIn('+919900000002');
    const vendorOrg = await business(vendorOwner, 'vendor');
    const refused = await makeKey(vendorOwner, vendorOrg);
    expect(refused.response.status).toBe(409);
    expect((refused.error as { error: { code: string } }).error.code).toBe('NOT_A_SELLER');

    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    const { key } = (await makeKey(owner, orgId)).data!;

    // A member of the seller cannot manage keys.
    await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919811111111', role: 'member' },
    });
    const member = await signIn('+919811111111');
    const [invitation] = (await h.client(member).GET('/v1/me/invitations')).data?.invitations ?? [];
    await h.client(member).POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: invitation?.id as string } },
    });
    await h.client(member).POST('/v1/me/active-org', { body: { orgId } });
    expect(
      (await h.client(member).GET('/v1/orgs/{orgId}/api-keys', path(orgId))).response.status,
    ).toBe(403);

    // Another seller's owner neither lists them nor revokes one through its own business.
    const other = await signIn('+919900000003');
    const otherOrg = await business(other);
    expect(
      (await h.client(other).GET('/v1/orgs/{orgId}/api-keys', path(orgId))).response.status,
    ).toBe(403);
    const cross = await h.client(other).POST('/v1/orgs/{orgId}/api-keys/{keyId}/revoke', {
      params: { path: { orgId: otherOrg, keyId: key.id } },
    });
    expect(cross.response.status).toBe(404);
  });

  it(`holds at most ${MAX_ACTIVE_KEYS} working keys per seller`, async () => {
    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    for (let i = 0; i < MAX_ACTIVE_KEYS; i += 1) {
      expect((await makeKey(owner, orgId)).response.status).toBe(201);
    }
    const over = await makeKey(owner, orgId);
    expect(over.response.status).toBe(409);
    expect((over.error as { error: { code: string } }).error.code).toBe('TOO_MANY_KEYS');
    // A rotation would make an eleventh working key (the old one works through its overlap).
    const [first] = (await h.client(owner).GET('/v1/orgs/{orgId}/api-keys', path(orgId))).data!
      .keys;
    const rotate = () =>
      h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/rotate', {
        params: { path: { orgId, keyId: first!.id } },
      });
    const refused = await rotate();
    expect((refused.error as { error: { code: string } }).error.code).toBe('TOO_MANY_KEYS');
    const [, other] = (await h.client(owner).GET('/v1/orgs/{orgId}/api-keys', path(orgId))).data!
      .keys;
    await h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/revoke', {
      params: { path: { orgId, keyId: other!.id } },
    });
    expect((await rotate()).response.status).toBe(201);
    // Chained rotations while the first overlap runs are capped the same way.
    expect((await makeKey(owner, orgId)).response.status).toBe(409);
  });

  it('reaches core-api as an apiKey principal through the remote authenticator', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await business(owner);
    const { key, token } = (await makeKey(owner, orgId, ['orders:read'])).data!;
    const { serviceToken } = await verifier();
    const auth = remoteAuthenticator({
      identityUrl: 'http://identity.test',
      serviceToken: async () => serviceToken,
      fetch: injectFetch(h.app),
      clock: h.clock,
    });
    expect(await auth.authenticateApiKey!(token, undefined as never)).toEqual({
      kind: 'apiKey',
      keyId: key.id,
      orgId,
      permissions: ['sellerapi:orders:read'],
    });
    // Revoked: refused once the minute's cache has passed (K4).
    await h.client(owner).POST('/v1/orgs/{orgId}/api-keys/{keyId}/revoke', {
      params: { path: { orgId, keyId: key.id } },
    });
    expect(await auth.authenticateApiKey!(token, undefined as never)).not.toBeNull();
    h.clock.advance(61_000);
    expect(await auth.authenticateApiKey!(token, undefined as never)).toBeNull();
  });
});
