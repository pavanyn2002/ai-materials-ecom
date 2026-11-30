import { AppError } from '@platform/kernel';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  acceptsApiKeys,
  authorize,
  authorizeApiKey,
  bearerToken,
  isApiKeyToken,
  validateDeclaration,
  type ApiKeyPrincipal,
  type Principal,
  type RouteAuth,
} from './authorize';

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: RouteAuth;
  }
  interface FastifyRequest {
    /** Set by the authz hook on every non-public route; null on public routes. */
    principal: Principal | null;
    /** Set instead of `principal` when a seller's API key called a route that serves keys. */
    apiKey: ApiKeyPrincipal | null;
    /**
     * Looks at the session once more, past the cache, and makes the answer the principal; set
     * on a user's session when the backend can (`reauthenticate`). For checks a route makes
     * itself on the active organisation (a business's BOQs), as the hook does for org-scoped
     * routes.
     */
    refreshPrincipal: (() => Promise<Principal | null>) | null;
  }
}

export interface AuthzOptions {
  /**
   * Resolves a bearer token to a principal (Identity introspection, cached), or null when the
   * token is unknown, expired or revoked. Throwing means Identity is unreachable.
   */
  authenticate(token: string, request: FastifyRequest): Promise<Principal | null>;
  /**
   * Resolves the token again past any cache. Called once when a user is refused an
   * organisation-scoped route, so a session that just created, joined or switched to that
   * organisation is not refused for the cache's lifetime.
   */
  reauthenticate?(token: string, request: FastifyRequest): Promise<Principal | null>;
  /**
   * Resolves a seller's API key token (seller-api.md §4.1), or null when unknown, revoked or
   * expired. Called only on routes that list the `apiKey` kind; without it every key is refused.
   */
  authenticateApiKey?(token: string, request: FastifyRequest): Promise<ApiKeyPrincipal | null>;
  /**
   * Called before a key is verified, on routes that serve keys: throws (e.g. 429) to refuse the
   * caller, so a flood of made-up keys cannot reach the verifier (seller-api.md Q4).
   */
  limitApiKeyCaller?(request: FastifyRequest): void;
}

/** OpenAPI security scheme name used for every protected route. */
export const SECURITY_SCHEME = 'session';
/** The scheme of the routes a seller's API key calls (seller-api.md §4.2). */
export const API_KEY_SECURITY_SCHEME = 'sellerApiKey';

/**
 * Installs deny-by-default authorization on the root instance. Call before registering any
 * route: a route without `config.auth`, or with an unknown permission, stops the app booting.
 */
export function installAuthz(app: FastifyInstance, options: AuthzOptions): void {
  app.decorateRequest('principal', null);
  app.decorateRequest('apiKey', null);
  app.decorateRequest('refreshPrincipal', null);

  app.addHook('onRoute', (route) => {
    const method = Array.isArray(route.method) ? route.method.join(',') : route.method;
    const auth = route.config?.auth;
    validateDeclaration(`${method} ${route.url}`, auth);
    // Document the rule in the contract, so access changes show up in review.
    const scopes = 'permission' in auth ? [auth.permission] : [];
    const security =
      'public' in auth
        ? []
        : acceptsApiKeys(auth)
          ? [{ [API_KEY_SECURITY_SCHEME]: scopes }]
          : [{ [SECURITY_SCHEME]: scopes }];
    // `security` is an OpenAPI key typed by @fastify/swagger, which this package does not load.
    route.schema = { ...route.schema, security } as typeof route.schema;
  });

  // onRequest runs after routing and before body parsing: unauthorised bodies are never parsed.
  app.addHook('onRequest', async (request) => {
    const auth = request.routeOptions.config.auth;
    // Only the not-found handler has no declaration; let it answer 404.
    if (!auth || 'public' in auth) return;

    const token = bearerToken(request.headers.authorization);
    const resolve = async <T>(how: (token: string, request: FastifyRequest) => Promise<T>) => {
      try {
        return await how(token!, request);
      } catch (error) {
        request.log.error({ err: error }, 'authentication backend failed');
        throw new AppError('AUTH_UNAVAILABLE', 503, 'Sign-in is temporarily unavailable.');
      }
    };
    // A seller's API key (K3): resolved only where a route serves keys, never introspected as a
    // session elsewhere, where it is simply not signed in.
    if (token && isApiKeyToken(token)) {
      if (!acceptsApiKeys(auth) || !options.authenticateApiKey) {
        throw new AppError('UNAUTHENTICATED', 401, 'Sign in to continue.');
      }
      options.limitApiKeyCaller?.(request);
      const key = await resolve(options.authenticateApiKey);
      const refused = authorizeApiKey(auth, key);
      if (refused) throw refused;
      request.apiKey = key;
      return;
    }
    let principal = token ? await resolve(options.authenticate) : null;

    const param = (request.params as Record<string, unknown> | undefined)?.orgId;
    const orgId = typeof param === 'string' ? param : undefined;
    let denied = authorize(auth, principal, orgId);
    // A cached session may predate the organisation it now works in (its active organisation,
    // and the role's permissions there): look once more, fresh, on an organisation-scoped route.
    const reason = (denied?.details as { reason?: unknown } | undefined)?.reason;
    const stale = reason === 'org_scope' || reason === 'missing_permission';
    if (
      stale &&
      'permission' in auth &&
      auth.orgScoped &&
      principal?.kind === 'user' &&
      options.reauthenticate
    ) {
      principal = await resolve(options.reauthenticate);
      denied = authorize(auth, principal, orgId);
    }
    if (denied) throw denied;
    request.principal = principal;
    const again = options.reauthenticate;
    if (token && again && principal?.kind === 'user') {
      request.refreshPrincipal = async () => {
        request.principal = await resolve(again);
        return request.principal;
      };
    }
  });
}

/** For handlers of routes that serve only API keys: the key is always set there. */
export function requireApiKey(request: FastifyRequest): ApiKeyPrincipal {
  if (!request.apiKey) throw new AppError('UNAUTHENTICATED', 401, 'An API key is required.');
  return request.apiKey;
}

/**
 * The session looked at once more past the cache (`refreshPrincipal`), for a check a route makes
 * itself; null when the backend cannot, or the session is gone.
 */
export const refreshPrincipal = (request: FastifyRequest): Promise<Principal | null> =>
  request.refreshPrincipal ? request.refreshPrincipal() : Promise.resolve(null);

/** For handlers on non-public routes: the principal is always set there. */
export function requirePrincipal(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError('UNAUTHENTICATED', 401, 'Sign in to continue.');
  return request.principal;
}
