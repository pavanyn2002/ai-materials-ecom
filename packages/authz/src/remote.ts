// How every service other than Identity authenticates callers (identity.md §4.5):
// service JWTs are verified locally against Identity's JWKS; session tokens are introspected and
// cached for 60 seconds, which bounds revocation lag (invariant I4).
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { systemClock, type Clock } from '@platform/kernel';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import type { ApiKeyPrincipal, Principal } from './authorize';
import type { AuthzOptions } from './fastify';
import { isPermission } from './permissions';

const ISSUER = 'identity';
/** The least time between two fresh looks at one session (`reauthenticate`). */
const REFRESH_MIN_MS = 5_000;
const AUDIENCE = 'platform';

type Fetch = (request: Request) => Promise<Response>;

export interface RemoteAuthOptions {
  /** Identity's base URL, e.g. `http://identity.internal`. */
  identityUrl: string;
  /** This service's own token, used to call introspection (see serviceTokenProvider). */
  serviceToken: () => Promise<string>;
  fetch?: Fetch;
  clock?: Clock;
  cacheMs?: number;
}

type IntrospectedPrincipal = { kind: string; permissions: string[] } & Record<string, unknown>;

function toPrincipal(raw: IntrospectedPrincipal): Principal {
  return { ...raw, permissions: raw.permissions.filter(isPermission) } as unknown as Principal;
}

/** jose's validation errors mean "not a valid token"; anything else is an outage. */
const isTokenError = (error: unknown): boolean =>
  typeof (error as { code?: unknown }).code === 'string' &&
  (error as { code: string }).code.startsWith('ERR_JW');

export function remoteAuthenticator(options: RemoteAuthOptions): AuthzOptions {
  const clock = options.clock ?? systemClock;
  const cacheMs = options.cacheMs ?? 60_000;
  const fetcher = options.fetch;
  const jwks = createRemoteJWKSet(
    new URL('/.well-known/jwks.json', options.identityUrl),
    fetcher ? { [customFetch]: (url, init) => fetcher(new Request(url, init)) } : {},
  );
  const identity = createIdentityClient({
    baseUrl: options.identityUrl,
    getToken: options.serviceToken,
    ...(fetcher ? { fetch: fetcher } : {}),
  });
  const cache = new Map<string, { principal: Principal; until: number }>();
  /** Verified API keys, for as long as sessions (K4: a revoked key is refused within that). */
  const keys = new Map<string, { key: ApiKeyPrincipal | null; until: number }>();
  /** When each session was last looked at again past the cache. */
  const refreshed = new Map<string, number>();

  const authenticator: Required<Omit<AuthzOptions, 'limitApiKeyCaller'>> = {
    /** A seller's API key (seller-api.md §4.1): Identity's verify, cached, refusals too. */
    async authenticateApiKey(token) {
      const now = clock.now().getTime();
      const cached = keys.get(token);
      if (cached && cached.until > now) return cached.key;
      keys.delete(token);
      const { data, response } = await identity.POST('/internal/api-keys/verify', {
        body: { token },
      });
      if (!response.ok || !data) throw new Error(`key verify failed with HTTP ${response.status}`);
      const key: ApiKeyPrincipal | null = data.active
        ? {
            kind: 'apiKey',
            keyId: data.key.keyId,
            orgId: data.key.orgId,
            permissions: data.key.permissions.filter(isPermission),
          }
        : null;
      if (keys.size >= 10_000) keys.delete(keys.keys().next().value as string);
      keys.set(token, { key, until: now + cacheMs });
      return key;
    },

    /**
     * A session token past its cache (installAuthz calls it on an org-scoped refusal), at most
     * once every few seconds per token, so repeated refusals do not each reach Identity.
     */
    async reauthenticate(token, request) {
      const now = clock.now().getTime();
      const last = refreshed.get(token);
      if (last !== undefined && now - last < REFRESH_MIN_MS) {
        return authenticator.authenticate(token, request);
      }
      if (refreshed.size >= 10_000) refreshed.delete(refreshed.keys().next().value as string);
      refreshed.set(token, now);
      cache.delete(token);
      return authenticator.authenticate(token, request);
    },

    async authenticate(token) {
      if (token.split('.').length === 3) {
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer: ISSUER,
            audience: AUDIENCE,
            currentDate: clock.now(),
          });
          if (typeof payload.sub !== 'string' || !Array.isArray(payload.permissions)) return null;
          return {
            kind: 'service',
            clientId: payload.sub,
            permissions: (payload.permissions as unknown[]).filter(isPermission),
          };
        } catch (error) {
          if (isTokenError(error)) return null;
          throw error;
        }
      }

      const now = clock.now().getTime();
      const cached = cache.get(token);
      if (cached && cached.until > now) return cached.principal;
      cache.delete(token);

      const { data, response } = await identity.POST('/internal/introspect', { body: { token } });
      if (!response.ok || !data)
        throw new Error(`introspection failed with HTTP ${response.status}`);
      if (!data.active) return null;
      const principal = toPrincipal(data.principal as IntrospectedPrincipal);
      if (cache.size >= 10_000) cache.delete(cache.keys().next().value as string);
      cache.set(token, { principal, until: now + cacheMs });
      return principal;
    },
  };
  return authenticator;
}

export interface ServiceTokenProviderOptions {
  identityUrl: string;
  clientId: string;
  clientSecret: string;
  fetch?: Fetch;
  clock?: Clock;
}

/** Returns this service's token, fetching a new one a minute before the current one expires. */
export function serviceTokenProvider(options: ServiceTokenProviderOptions): () => Promise<string> {
  const clock = options.clock ?? systemClock;
  const identity = createIdentityClient({
    baseUrl: options.identityUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  let current: { token: string; refreshAt: number } | undefined;
  let pending: Promise<string> | undefined;

  return async () => {
    const now = clock.now().getTime();
    if (current && now < current.refreshAt) return current.token;
    pending ??= (async () => {
      const { data, response } = await identity.POST('/internal/service-token', {
        body: { clientId: options.clientId, clientSecret: options.clientSecret },
      });
      if (!response.ok || !data)
        throw new Error(`service token request failed with HTTP ${response.status}`);
      current = { token: data.accessToken, refreshAt: now + (data.expiresIn - 60) * 1000 };
      return data.accessToken;
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
