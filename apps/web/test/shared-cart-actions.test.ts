// Shared carts' forms (docs/design/shared-carts.md §3): sharing answers the link as the form's state
// (shown once, never in a URL) or says why not; taking copies the lines into the visitor's cart at
// their place with the token in the body, then goes to the cart naming what was skipped, or to sign
// in and back; revoking returns to the sharer's list with a code.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const post = vi.fn();
let token: string | null = 'session';

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: async () => token,
  requireCustomer: async (next: string) => {
    if (!token) throw new Redirect(`/account/sign-in?next=${encodeURIComponent(next)}`);
    return { token };
  },
  coreApi: () => ({ POST: post }),
}));
vi.mock('../src/lib/content', () => ({
  absolute: (path: string) => `https://example.test${path}`,
}));
vi.mock('../src/lib/site-data', () => ({
  visitorPlace: async () => ({ place: { city: 'Bengaluru', pincode: '560038' }, cities: [] }),
}));

const { revokeCartShare, shareCart, takeSharedCart } =
  await import('../src/app/actions/shared-carts');

// A link token's shape: 43 base64url characters.
const TOKEN = 'T'.repeat(43);
const VAR = (n: number) => `var_01M4T00000000000000000VAR${n}`;
const SHARE = 'shc_01M4T00000000000000000SHR1';
const IDLE = { status: 'idle' } as const;

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) f.append(name, v);
  }
  return f;
};

async function redirected(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof Redirect) return error.url;
    throw error;
  }
  throw new Error('expected a redirect');
}

const answer = (status: number, data?: unknown, code?: string) => ({
  data,
  response: new Response(null, { status }),
  error: code ? { error: { code, message: 'x', requestId: 'r' } } : undefined,
});

beforeEach(() => {
  token = 'session';
  post.mockReset();
});

describe('sharing the cart', () => {
  it('answers the link once, as state, with its expiry', async () => {
    post.mockResolvedValue(
      answer(201, { token: TOKEN, share: { expiresAt: '2026-11-02T10:00:00.000Z' } }),
    );
    expect(await shareCart(IDLE, form({ note: '  For the kitchen ' }))).toEqual({
      status: 'shared',
      link: `https://example.test/c/${TOKEN}`,
      expiresAt: '2026-11-02T10:00:00.000Z',
    });
    expect(post).toHaveBeenCalledWith('/v1/cart/shares', { body: { note: 'For the kitchen' } });
  });

  it('sends no note when none was written', async () => {
    post.mockResolvedValue(answer(201, { token: TOKEN, share: { expiresAt: 'x' } }));
    await shareCart(IDLE, form({}));
    expect(post).toHaveBeenCalledWith('/v1/cart/shares', { body: { note: null } });
  });

  it('refuses a long note, or no session, without calling core-api', async () => {
    const long = await shareCart(IDLE, form({ note: 'x'.repeat(301) }));
    expect(long).toMatchObject({ status: 'error', message: expect.stringMatching(/300/) });
    token = null;
    expect(await shareCart(IDLE, form({}))).toMatchObject({
      status: 'error',
      message: expect.stringMatching(/Sign in/),
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('says why core-api refused, and when the session has gone or it is down', async () => {
    post.mockResolvedValueOnce(answer(422, undefined, 'CART_EMPTY'));
    expect(await shareCart(IDLE, form({}))).toMatchObject({
      message: expect.stringMatching(/cart is empty/),
    });
    post.mockResolvedValueOnce(answer(401, undefined, 'UNAUTHENTICATED'));
    expect(await shareCart(IDLE, form({}))).toMatchObject({
      message: expect.stringMatching(/Sign in/),
    });
    post.mockRejectedValueOnce(new Error('down'));
    expect(await shareCart(IDLE, form({}))).toMatchObject({
      message: expect.stringMatching(/could not make the link/),
    });
  });
});

describe('taking a shared cart', () => {
  const lines = [`${VAR(1)} matt-tile`, `${VAR(2)} grout`];

  it('takes it at the visitor’s place with the token in the body, then goes to the cart', async () => {
    post.mockResolvedValue(answer(200, { skipped: [] }));
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN, line: lines })))).toBe(
      '/cart?cart=shared_taken',
    );
    expect(post).toHaveBeenCalledWith('/v1/shared-carts/take', {
      body: { token: TOKEN, city: 'Bengaluru', pincode: '560038' },
    });
  });

  it('names the skipped lines’ products for the cart', async () => {
    post.mockResolvedValue(answer(200, { skipped: [{ variantId: VAR(2), code: 'NOT_OFFERED' }] }));
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN, line: lines })))).toBe(
      '/cart?cart=shared_taken_some&skipped=grout',
    );
  });

  it('sends a visitor without a session, or whose session has gone, to sign in and back', async () => {
    const signIn = `/account/sign-in?next=${encodeURIComponent(`/c/${TOKEN}`)}`;
    token = null;
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN })))).toBe(signIn);
    expect(post).not.toHaveBeenCalled();
    token = 'session';
    post.mockResolvedValue(answer(401, undefined, 'UNAUTHENTICATED'));
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN })))).toBe(signIn);
  });

  it('returns to the link when it has stopped working, or says the take failed', async () => {
    post.mockResolvedValueOnce(answer(404, undefined, 'NOT_FOUND'));
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN })))).toBe(`/c/${TOKEN}`);
    post.mockResolvedValueOnce(answer(429, undefined, 'RATE_LIMITED'));
    expect(await redirected(() => takeSharedCart(form({ token: TOKEN })))).toBe(
      `/c/${TOKEN}?take=failed`,
    );
  });

  it('refuses a malformed token, calling nothing', async () => {
    expect(await redirected(() => takeSharedCart(form({ token: 'short' })))).toBe(
      '/cart?cart=failed',
    );
    expect(post).not.toHaveBeenCalled();
  });
});

describe('revoking a link', () => {
  it('revokes the sharer’s link and says so', async () => {
    post.mockResolvedValue(answer(200, {}));
    expect(await redirected(() => revokeCartShare(form({ shareId: SHARE })))).toBe(
      '/account/shared-carts?share=revoked',
    );
    expect(post).toHaveBeenCalledWith('/v1/cart/shares/{id}/revoke', {
      params: { path: { id: SHARE } },
    });
  });

  it('says it failed for a refusal or a malformed id', async () => {
    post.mockResolvedValue(answer(404, undefined, 'NOT_FOUND'));
    expect(await redirected(() => revokeCartShare(form({ shareId: SHARE })))).toBe(
      '/account/shared-carts?share=failed',
    );
    post.mockReset();
    expect(await redirected(() => revokeCartShare(form({ shareId: 'shc_bad' })))).toBe(
      '/account/shared-carts?share=failed',
    );
    expect(post).not.toHaveBeenCalled();
  });
});
