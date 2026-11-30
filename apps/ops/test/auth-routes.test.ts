// Ops' session routes (R1-52 APP-8): only Ops' own sign-out button ends a session (another site's
// form would sign staff out and clear a site phone's unsent reports), and a GET of the expired
// notice never forgets a cookie. Errors reach Sentry without the query string (APP-11), which on
// search carries phone numbers and emails. The session and Sentry are faked.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as expired } from '../src/app/auth/expired/route';
import { POST as signOut } from '../src/app/auth/signout/route';
import { onRequestError } from '../src/instrumentation';

const fake = vi.hoisted(() => ({ logout: vi.fn(async () => ({})), capture: vi.fn() }));

vi.mock('../src/lib/server', () => ({
  SESSION_COOKIE: 'ops_session',
  config: () => ({ OPS_URL: 'https://ops.example' }),
  sessionToken: async () => 'tok_1',
  identity: () => ({ POST: fake.logout }),
}));
vi.mock('../src/sentry-node', () => ({ capture: fake.capture }));

const OPS = 'https://ops.example';
const signOutFrom = (origin?: string) =>
  signOut(
    new NextRequest(`${OPS}/auth/signout`, {
      method: 'POST',
      headers: origin ? { origin } : {},
    }),
  );

describe('sign-out', () => {
  beforeEach(() => fake.logout.mockClear());

  it('is refused from another origin: the session and the phone stay as they are', async () => {
    const res = await signOutFrom('https://evil.example');
    expect(res.status).toBe(403);
    expect(fake.logout).not.toHaveBeenCalled();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('clear-site-data')).toBeNull();
  });

  it('is refused with no origin at all', async () => {
    const res = await signOutFrom();
    expect(res.status).toBe(403);
    expect(fake.logout).not.toHaveBeenCalled();
  });

  it("signs out from Ops' own page", async () => {
    const res = await signOutFrom(OPS);
    expect(res.status).toBe(303);
    expect(fake.logout).toHaveBeenCalledWith('/v1/auth/logout');
  });
});

describe('the expired notice', () => {
  it('sends the person to sign in again, keeping the cookie on a GET', () => {
    const res = expired();
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${OPS}/login?error=expired`);
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('error reports', () => {
  beforeEach(() => {
    fake.capture.mockReset();
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  });

  it('name the path without its query', async () => {
    const error = new Error('boom');
    await onRequestError(
      error,
      { path: '/search?q=%2B919845012345&kind=phone', method: 'GET', headers: {} },
      {
        routerKind: 'App Router',
        routePath: '/search',
        routeType: 'render',
        renderSource: 'react-server-components',
        revalidateReason: undefined,
      },
    );
    expect(fake.capture).toHaveBeenCalledWith(error, {
      path: '/search',
      method: 'GET',
      routePath: '/search',
    });
    expect(JSON.stringify(fake.capture.mock.calls)).not.toContain('9845');
  });
});
