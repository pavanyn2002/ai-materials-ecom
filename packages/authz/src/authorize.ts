// Deny-by-default authorization (PRD §14.3 rule 1, plan §5.1). Pure functions: the Fastify glue
// in ./fastify.ts only extracts the token, the principal and the target organisation.
import { AppError } from '@platform/kernel';
import { isPermission, type Permission } from './permissions';

export interface Membership {
  orgId: string;
  kind: string;
  role: string;
}

/** Who is calling, as resolved by Identity's introspection (docs/design/identity.md §4.5). */
export type Principal =
  | {
      kind: 'user';
      userId: string;
      sessionId: string;
      /** Permissions below are for this organisation only. */
      activeOrg?: { id: string; kind: string; role: string };
      memberships: Membership[];
      permissions: readonly Permission[];
    }
  | {
      kind: 'staff';
      userId: string;
      sessionId: string;
      roles: string[];
      permissions: readonly Permission[];
      /**
       * The cities (registry slugs) this person works in (cities.md C7); absent for staff who
       * work in every city. Routes on one city's work refuse the others (core-api's guard).
       */
      cities?: string[];
    }
  | { kind: 'service'; clientId: string; permissions: readonly Permission[] };

export type PrincipalKind = Principal['kind'];

/**
 * A seller's API key (seller-api.md §4.1). Kept apart from `Principal`, so no route that does not
 * list the `apiKey` kind can ever be handed one (K3); the organisation is the key's own (K2).
 */
export interface ApiKeyPrincipal {
  kind: 'apiKey';
  keyId: string;
  orgId: string;
  permissions: readonly Permission[];
}

/** Who a route may serve: a principal's kind, or a seller's API key. */
export type RouteKind = PrincipalKind | 'apiKey';

/** `sak_<ULID>.<43 base64url characters>`: the shape of an API key's token. */
const API_KEY_TOKEN = /^sak_[0-9A-HJKMNP-TV-Z]{26}\.[A-Za-z0-9_-]{43}$/;

export const isApiKeyToken = (token: string): boolean => API_KEY_TOKEN.test(token);

/** Every route declares exactly one of these in `config.auth`. */
export type RouteAuth =
  | { public: true }
  | { authenticated: true; kinds?: readonly RouteKind[] }
  | {
      permission: Permission;
      kinds?: readonly RouteKind[];
      /**
       * The route acts on one organisation (taken from the `orgId` path parameter). A user must
       * have it as their active organisation; staff and services rely on the permission alone.
       */
      orgScoped?: boolean;
    };

/** Throws at boot when a route's declaration is missing or malformed. */
export function validateDeclaration(route: string, auth: unknown): asserts auth is RouteAuth {
  if (auth === undefined || auth === null || typeof auth !== 'object') {
    throw new Error(
      `${route} has no auth declaration. Add config.auth: { public: true } | { authenticated: true } | { permission }.`,
    );
  }
  const declared = auth as Record<string, unknown>;
  const shapes = [
    declared.public === true,
    declared.authenticated === true,
    'permission' in declared,
  ];
  if (shapes.filter(Boolean).length !== 1) {
    throw new Error(
      `${route}: config.auth must set exactly one of public, authenticated, permission.`,
    );
  }
  if ('permission' in declared && !isPermission(declared.permission)) {
    throw new Error(
      `${route}: unknown permission "${String(declared.permission)}". Add it to @platform/authz PERMISSIONS.`,
    );
  }
  // K2: a key's organisation is its own; a route acting on the path's organisation must not
  // serve keys, or a key could name another seller in the path.
  if (
    declared.orgScoped === true &&
    Array.isArray(declared.kinds) &&
    (declared.kinds as unknown[]).includes('apiKey')
  ) {
    throw new Error(
      `${route}: an organisation-scoped route cannot serve API keys; take the organisation from the key.`,
    );
  }
}

const forbidden = (details: Record<string, unknown>) =>
  new AppError('FORBIDDEN', 403, 'You do not have access to this.', details);

/**
 * The cities a principal's work is limited to (cities.md C7): a staff member's scope, or null for
 * anyone who is not limited (staff without a scope, users and services, whose own checks apply).
 * An empty list never means "every city": Identity leaves the field out instead.
 */
export function cityScopeOf(principal: Principal | null): readonly string[] | null {
  if (principal?.kind !== 'staff' || principal.cities === undefined) return null;
  return principal.cities;
}

/** Whether a principal may work on something in `city` (a registry slug; null: no city). */
export function inCityScope(principal: Principal | null, city: string | null): boolean {
  const scope = cityScopeOf(principal);
  if (scope === null) return true;
  return city !== null && scope.includes(city);
}

/** Returns null when allowed, or the error to send. */
export function authorize(
  auth: RouteAuth,
  principal: Principal | null,
  targetOrgId?: string,
): AppError | null {
  if ('public' in auth) return null;
  if (!principal) return new AppError('UNAUTHENTICATED', 401, 'Sign in to continue.');

  if (auth.kinds && !auth.kinds.includes(principal.kind)) {
    return forbidden({ reason: 'principal_kind', kind: principal.kind });
  }
  if ('authenticated' in auth) return null;

  if (!principal.permissions.includes(auth.permission)) {
    return forbidden({ reason: 'missing_permission', permission: auth.permission });
  }
  if (auth.orgScoped && principal.kind === 'user') {
    if (!targetOrgId || principal.activeOrg?.id !== targetOrgId) {
      return forbidden({ reason: 'org_scope', orgId: targetOrgId ?? null });
    }
  }
  if (auth.orgScoped && !targetOrgId) return forbidden({ reason: 'org_scope', orgId: null });
  return null;
}

/** Whether a route serves API keys: only those listing the `apiKey` kind (K3). */
export const acceptsApiKeys = (auth: RouteAuth): boolean =>
  !('public' in auth) && auth.kinds?.includes('apiKey') === true;

/** An API key on a route that serves keys: null when allowed, or the error to send. */
export function authorizeApiKey(auth: RouteAuth, key: ApiKeyPrincipal | null): AppError | null {
  if (!key) return new AppError('UNAUTHENTICATED', 401, 'This API key is not valid.');
  if (!acceptsApiKeys(auth)) return forbidden({ reason: 'principal_kind', kind: 'apiKey' });
  if ('permission' in auth && !key.permissions.includes(auth.permission)) {
    return forbidden({ reason: 'missing_scope', permission: auth.permission });
  }
  return null;
}

/** `Authorization: Bearer <token>` → token, or undefined. */
export function bearerToken(header: string | undefined): string | undefined {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1];
}
