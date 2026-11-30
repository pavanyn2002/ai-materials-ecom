import { isAppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  authorize,
  bearerToken,
  isPermission,
  PERMISSIONS,
  validateDeclaration,
  type Principal,
  type RouteAuth,
} from '../src/index';

const user = (overrides: Partial<Extract<Principal, { kind: 'user' }>> = {}): Principal => ({
  kind: 'user',
  userId: 'usr_1',
  sessionId: 'ses_1',
  activeOrg: { id: 'org_a', kind: 'vendor', role: 'owner' },
  memberships: [{ orgId: 'org_a', kind: 'vendor', role: 'owner' }],
  permissions: ['org:read', 'org:manage'],
  ...overrides,
});

const staff: Principal = {
  kind: 'staff',
  userId: 'usr_9',
  sessionId: 'ses_9',
  roles: ['finance'],
  permissions: ['ledger:balance:read', 'org:manage'],
};

const service: Principal = {
  kind: 'service',
  clientId: 'svc_projects',
  permissions: ['payments:hold:release'],
};

const codeOf = (result: ReturnType<typeof authorize>) =>
  result && isAppError(result) ? result.code : null;

describe('permission registry', () => {
  it('uses domain:resource[:action] names and has no duplicates', () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const permission of PERMISSIONS) expect(permission).toMatch(/^[a-z]+(:[a-z_]+){1,2}$/);
  });

  it('recognises registered permissions only', () => {
    expect(isPermission('ledger:entry:create')).toBe(true);
    expect(isPermission('ledger:entry:delete')).toBe(false);
  });
});

describe('validateDeclaration', () => {
  it('requires every route to declare auth', () => {
    expect(() => validateDeclaration('GET /v1/things', undefined)).toThrow(
      /GET \/v1\/things has no auth declaration/,
    );
  });

  it('rejects permissions that are not in the registry', () => {
    expect(() =>
      validateDeclaration('POST /v1/things', { permission: 'things:create' as never }),
    ).toThrow(/unknown permission "things:create"/);
  });

  it('rejects declarations that mix public with a permission', () => {
    expect(() =>
      validateDeclaration('GET /v1/x', { public: true, permission: 'org:read' } as never),
    ).toThrow(/exactly one of/);
  });

  it('accepts the three valid shapes', () => {
    expect(() => validateDeclaration('GET /a', { public: true })).not.toThrow();
    expect(() => validateDeclaration('GET /b', { authenticated: true })).not.toThrow();
    expect(() =>
      validateDeclaration('GET /c', { permission: 'org:read', kinds: ['user'] }),
    ).not.toThrow();
  });
});

describe('authorize', () => {
  const read: RouteAuth = { permission: 'org:read' };

  it('lets anyone through a public route', () => {
    expect(authorize({ public: true }, null)).toBeNull();
  });

  it('requires a principal for everything else (401)', () => {
    expect(codeOf(authorize({ authenticated: true }, null))).toBe('UNAUTHENTICATED');
    expect(codeOf(authorize(read, null))).toBe('UNAUTHENTICATED');
  });

  it('accepts any principal kind on an authenticated route unless kinds are limited', () => {
    expect(authorize({ authenticated: true }, service)).toBeNull();
    expect(codeOf(authorize({ authenticated: true, kinds: ['user'] }, service))).toBe('FORBIDDEN');
  });

  it('requires the permission (403) and names it', () => {
    const denied = authorize({ permission: 'ledger:entry:create' }, staff);
    expect(codeOf(denied)).toBe('FORBIDDEN');
    expect(denied && isAppError(denied) && denied.details).toEqual({
      reason: 'missing_permission',
      permission: 'ledger:entry:create',
    });
    expect(authorize({ permission: 'ledger:balance:read' }, staff)).toBeNull();
    expect(authorize({ permission: 'payments:hold:release' }, service)).toBeNull();
  });

  it('limits kinds on permission routes too', () => {
    expect(codeOf(authorize({ permission: 'org:manage', kinds: ['user'] }, staff))).toBe(
      'FORBIDDEN',
    );
  });

  it('binds users to their active organisation on org-scoped routes', () => {
    const scoped: RouteAuth = { permission: 'org:manage', orgScoped: true };
    expect(authorize(scoped, user(), 'org_a')).toBeNull();

    const other = authorize(scoped, user(), 'org_b');
    expect(codeOf(other)).toBe('FORBIDDEN');
    expect(other && isAppError(other) && other.details).toEqual({
      reason: 'org_scope',
      orgId: 'org_b',
    });

    expect(codeOf(authorize(scoped, user({ activeOrg: undefined }), 'org_a'))).toBe('FORBIDDEN');
  });

  it('does not bind staff or services to memberships on org-scoped routes', () => {
    expect(authorize({ permission: 'org:manage', orgScoped: true }, staff, 'org_b')).toBeNull();
  });

  it('fails closed when an org-scoped route cannot tell which organisation it targets', () => {
    expect(
      codeOf(authorize({ permission: 'org:manage', orgScoped: true }, user(), undefined)),
    ).toBe('FORBIDDEN');
  });
});

describe('bearerToken', () => {
  it('extracts a bearer token and ignores anything else', () => {
    expect(bearerToken('Bearer abc.def')).toBe('abc.def');
    expect(bearerToken('bearer abc')).toBe('abc');
    expect(bearerToken('Basic abc')).toBeUndefined();
    expect(bearerToken('Bearer ')).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });
});
