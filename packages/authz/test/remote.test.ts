import { fixedClock } from '@platform/kernel';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { remoteAuthenticator, serviceTokenProvider } from '../src/index';

const IDENTITY = 'http://identity.test';
const clock = fixedClock(new Date('2026-10-13T06:00:00.000Z'));
const now = Math.floor(clock.now().getTime() / 1000);

let privateKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let jwks: { keys: object[] };

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  privateKey = pair.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' }] };
});

const sign = (claims: Record<string, unknown>, issuer = 'identity') =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience('platform')
    .setSubject('svc_payments')
    .setIssuedAt(now)
    .setExpirationTime(now + 900)
    .sign(privateKey);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake Identity that counts calls and can be told to fail. */
function fakeIdentity(
  options: { introspect?: (token: string) => Response; jwksDown?: boolean } = {},
) {
  const calls: string[] = [];
  const fetch = async (request: Request) => {
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (path === '/.well-known/jwks.json') {
      if (options.jwksDown) throw new TypeError('fetch failed');
      return json(200, jwks);
    }
    if (path === '/internal/introspect') {
      const { token } = (await request.json()) as { token: string };
      return options.introspect?.(token) ?? json(200, { active: false });
    }
    if (path === '/internal/service-token') {
      const { clientSecret } = (await request.json()) as { clientSecret: string };
      return clientSecret === 'right-secret-0123456789'
        ? json(200, { accessToken: `token-${calls.length}`, tokenType: 'Bearer', expiresIn: 900 })
        : json(401, { error: { code: 'INVALID_CLIENT', message: 'no', requestId: 'r' } });
    }
    return json(404, {});
  };
  return { fetch, calls };
}

const user = {
  kind: 'user',
  userId: 'usr_1',
  sessionId: 'ses_1',
  memberships: [],
  permissions: ['org:read', 'made:up'],
};

describe('remoteAuthenticator', () => {
  it('verifies service tokens locally and drops unregistered permissions', async () => {
    const identity = fakeIdentity();
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: identity.fetch,
      clock,
    });
    const principal = await auth.authenticate(
      await sign({ permissions: ['ledger:balance:read', 'nope'] }),
      {} as never,
    );
    expect(principal).toEqual({
      kind: 'service',
      clientId: 'svc_payments',
      permissions: ['ledger:balance:read'],
    });
  });

  it('rejects tokens with the wrong issuer, malformed tokens and tokens without permissions', async () => {
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: fakeIdentity().fetch,
      clock,
    });
    expect(
      await auth.authenticate(await sign({ permissions: [] }, 'someone-else'), {} as never),
    ).toBeNull();
    expect(await auth.authenticate('a.b.c', {} as never)).toBeNull();
    expect(await auth.authenticate(await sign({}), {} as never)).toBeNull();
  });

  it('treats an unreachable JWKS as an outage, not a bad token', async () => {
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: fakeIdentity({ jwksDown: true }).fetch,
      clock,
    });
    await expect(auth.authenticate(await sign({ permissions: [] }), {} as never)).rejects.toThrow();
  });

  it('introspects session tokens once per minute and filters permissions', async () => {
    const identity = fakeIdentity({
      introspect: () => json(200, { active: true, principal: user }),
    });
    let current = clock.now().getTime();
    const moving = { now: () => new Date(current) };
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: identity.fetch,
      clock: moving,
    });

    expect(await auth.authenticate('opaque', {} as never)).toMatchObject({
      kind: 'user',
      permissions: ['org:read'],
    });
    await auth.authenticate('opaque', {} as never);
    expect(identity.calls.filter((c) => c === '/internal/introspect')).toHaveLength(1);
    current += 61_000;
    await auth.authenticate('opaque', {} as never);
    expect(identity.calls.filter((c) => c === '/internal/introspect')).toHaveLength(2);
  });

  it('looks past the cache when asked again, at most once every 5 seconds', async () => {
    const identity = fakeIdentity({
      introspect: () => json(200, { active: true, principal: user }),
    });
    let current = clock.now().getTime();
    const auth = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: identity.fetch,
      clock: { now: () => new Date(current) },
    });
    const introspections = () => identity.calls.filter((c) => c === '/internal/introspect');
    await auth.authenticate('opaque', {} as never);
    // The first look again goes to Identity at once, however fresh the cache.
    await auth.reauthenticate!('opaque', {} as never);
    expect(introspections()).toHaveLength(2);
    // Another within 5 seconds answers from the cache; after them, Identity again.
    await auth.reauthenticate!('opaque', {} as never);
    expect(introspections()).toHaveLength(2);
    current += 6_000;
    await auth.reauthenticate!('opaque', {} as never);
    // The fresh answer is cached in turn.
    await auth.authenticate('opaque', {} as never);
    expect(introspections()).toHaveLength(3);
  });

  it('returns null for inactive tokens and throws when introspection fails', async () => {
    const inactive = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: fakeIdentity().fetch,
      clock,
    });
    expect(await inactive.authenticate('opaque', {} as never)).toBeNull();

    const broken = remoteAuthenticator({
      identityUrl: IDENTITY,
      serviceToken: async () => 't',
      fetch: fakeIdentity({ introspect: () => json(500, {}) }).fetch,
      clock,
    });
    await expect(broken.authenticate('opaque', {} as never)).rejects.toThrow(/HTTP 500/);
  });
});

describe('serviceTokenProvider', () => {
  it('caches the token until a minute before expiry and shares one request between callers', async () => {
    const identity = fakeIdentity();
    let current = clock.now().getTime();
    const getToken = serviceTokenProvider({
      identityUrl: IDENTITY,
      clientId: 'svc_1',
      clientSecret: 'right-secret-0123456789',
      fetch: identity.fetch,
      clock: { now: () => new Date(current) },
    });
    const [a, b] = await Promise.all([getToken(), getToken()]);
    expect(a).toBe(b);
    expect(await getToken()).toBe(a);
    current += 841_000;
    expect(await getToken()).not.toBe(a);
    expect(identity.calls.filter((c) => c === '/internal/service-token')).toHaveLength(2);
  });

  it('throws when Identity rejects the credentials', async () => {
    const getToken = serviceTokenProvider({
      identityUrl: IDENTITY,
      clientId: 'svc_1',
      clientSecret: 'wrong-secret-0123456789',
      fetch: fakeIdentity().fetch,
      clock,
    });
    await expect(getToken()).rejects.toThrow(/HTTP 401/);
  });
});
