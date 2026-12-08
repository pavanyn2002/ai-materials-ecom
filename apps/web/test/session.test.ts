// The customer area's session check: only a session Identity refuses sends the customer to sign
// in; Identity failing for a moment is an error to retry, never a sign-out.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  me: (): Promise<unknown> => Promise.resolve({}),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'web_session' && state.cookie ? { name, value: state.cookie } : undefined,
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  // One call per test stands in for one request.
  cache: <T>(fn: T) => fn,
}));
vi.mock('../src/lib/config', () => ({
  env: () => ({ IDENTITY_URL: 'http://identity.test', CORE_API_URL: '', COMMS_URL: '' }),
}));
vi.mock('../src/lib/forwarded', () => ({ forwardedFor: () => undefined }));
vi.mock('@platform/contracts/clients/identity', () => ({
  createIdentityClient: () => ({ GET: () => state.me() }),
}));

const { IdentityUnavailable, requireCustomer } = await import('../src/lib/account/session');

const answered = (status: number, data?: unknown) => () =>
  Promise.resolve({ data, response: { status } });

describe('requireCustomer', () => {
  beforeEach(() => {
    state.cookie = 'tok_1';
  });

  it('returns the customer Identity names', async () => {
    state.me = answered(200, { user: { id: 'usr_1', displayName: 'Asha' } });

    await expect(requireCustomer('/account/orders')).resolves.toEqual({
      token: 'tok_1',
      userId: 'usr_1',
      displayName: 'Asha',
    });
  });

  it('sends a visitor without a session to sign in and back', async () => {
    state.cookie = undefined;

    await expect(requireCustomer('/account/orders')).rejects.toThrow(
      /^REDIRECT .*next=%2Faccount%2Forders/,
    );
  });

  it.each([401, 403])('sends a session Identity refuses (%i) to sign in', async (status) => {
    state.me = answered(status);

    await expect(requireCustomer('/account/orders')).rejects.toThrow(/^REDIRECT /);
  });

  it.each([500, 502, 503, 429])(
    'throws IdentityUnavailable, not a sign-out, when Identity answers %i',
    async (status) => {
      state.me = answered(status);

      await expect(requireCustomer('/account/orders')).rejects.toBeInstanceOf(IdentityUnavailable);
    },
  );

  it('throws IdentityUnavailable when Identity cannot be reached', async () => {
    state.me = () => Promise.reject(new TypeError('fetch failed'));

    await expect(requireCustomer('/account/orders')).rejects.toBeInstanceOf(IdentityUnavailable);
  });
});
