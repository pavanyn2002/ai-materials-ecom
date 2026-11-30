// The cart's swap (docs/design/alternatives.md §3, A4): a line replaced by an in-stock alternative at
// the same quantity with the alternative's offer, then back to the cart, which prices it again. In
// the account's cart the alternative goes in first and the line comes out once it is in; in this
// device's cart both happen in one cookie write.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const put = vi.fn();
const del = vi.fn();
const jar = new Map<string, string>();
let token: string | null = 'session';

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
  }),
}));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: async () => token,
  requireCustomer: async () => ({ token }),
  coreApi: () => ({ PUT: put, DELETE: del }),
}));
vi.mock('../src/lib/site-data', () => ({
  visitorPlace: async () => ({ place: { city: 'Bengaluru', pincode: '560038' }, cities: [] }),
}));
vi.mock('../src/lib/storefront/guest-move', () => ({ moveGuestCartInto: vi.fn() }));
vi.mock('../src/lib/storefront/report', () => ({ report: vi.fn() }));

const { swapCartLine } = await import('../src/app/actions/cart');
const { CART_COOKIE, cartNotice, decodeGuestCart, encodeGuestCart } =
  await import('../src/lib/storefront/cart');

const FROM = 'var_01M4T00000000000000000VAR1';
const TO = 'var_01M4T00000000000000000VAR2';
const OTHER = 'var_01M4T00000000000000000VAR3';
const OFFER = 'cpi_01M4T00000000000000000FFR2';

function form(over: Record<string, string> = {}) {
  const f = new FormData();
  const fields = {
    fromVariantId: FROM,
    productSlug: 'matt-tile',
    variantId: TO,
    offerId: OFFER,
    quantity: '12',
    ...over,
  };
  for (const [name, value] of Object.entries(fields)) f.set(name, value);
  return f;
}

async function swapped(f: FormData): Promise<string> {
  try {
    await swapCartLine(f);
  } catch (error) {
    if (error instanceof Redirect) return error.url;
    throw error;
  }
  throw new Error('expected a redirect');
}

const ok = (status = 200) => ({ response: new Response(null, { status }), error: undefined });
const refused = (status: number, code: string) => ({
  response: new Response(null, { status }),
  error: { error: { code, message: 'x', requestId: 'r' } },
});

describe('swapping a line in the account’s cart', () => {
  beforeEach(() => {
    token = 'session';
    jar.clear();
    put.mockReset();
    del.mockReset();
  });

  it('adds the alternative at the line’s quantity with its offer, then removes the line', async () => {
    put.mockResolvedValue(ok());
    del.mockResolvedValue(ok(204));
    expect(await swapped(form())).toBe('/cart?cart=swapped');
    expect(put).toHaveBeenCalledWith('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: TO } },
      body: { quantity: 12, offerId: OFFER, city: 'Bengaluru', pincode: '560038' },
    });
    expect(del).toHaveBeenCalledWith('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: FROM } },
    });
    expect(put.mock.invocationCallOrder[0]!).toBeLessThan(del.mock.invocationCallOrder[0]!);
    expect(cartNotice('swapped', 'en')).toMatch(/same quantity/);
  });

  it('keeps the line when the alternative is refused, and says why', async () => {
    put.mockResolvedValue(refused(422, 'NOT_OFFERED'));
    expect(await swapped(form())).toBe('/cart?cart=NOT_OFFERED');
    expect(del).not.toHaveBeenCalled();
  });

  it('says it failed when the line could not be removed after the add', async () => {
    put.mockResolvedValue(ok());
    del.mockResolvedValue(refused(500, 'INTERNAL'));
    expect(await swapped(form())).toBe('/cart?cart=failed');
  });

  it('refuses a form that names no line, the same variant or no quantity, calling nothing', async () => {
    expect(await swapped(form({ fromVariantId: 'var_bad' }))).toBe('/cart?cart=failed');
    expect(await swapped(form({ variantId: FROM }))).toBe('/cart?cart=failed');
    expect(await swapped(form({ offerId: 'offer' }))).toBe('/cart?cart=failed');
    expect(await swapped(form({ quantity: '0' }))).toBe('/cart?cart=failed');
    expect(put).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('falls back to this device’s cart when the session has gone', async () => {
    put.mockResolvedValue(refused(401, 'UNAUTHENTICATED'));
    expect(await swapped(form())).toBe('/cart?cart=swapped');
    expect(del).not.toHaveBeenCalled();
    expect(decodeGuestCart(jar.get(CART_COOKIE))?.lines).toEqual([
      { slug: 'matt-tile', variantId: TO, offerId: OFFER, quantity: 12 },
    ]);
  });
});

describe('swapping a line in this device’s cart', () => {
  beforeEach(() => {
    token = null;
    jar.clear();
    put.mockReset();
    del.mockReset();
  });

  it('replaces the line with the alternative at the same quantity, leaving the rest', async () => {
    jar.set(
      CART_COOKIE,
      encodeGuestCart({
        ref: '00000000-0000-4000-8000-000000000001',
        lines: [
          { slug: 'glossy-tile', variantId: FROM, offerId: null, quantity: 12 },
          { slug: 'grout', variantId: OTHER, offerId: null, quantity: 2 },
        ],
      }),
    );
    expect(await swapped(form())).toBe('/cart?cart=swapped');
    expect(put).not.toHaveBeenCalled();
    expect(decodeGuestCart(jar.get(CART_COOKIE))?.lines).toEqual([
      { slug: 'grout', variantId: OTHER, offerId: null, quantity: 2 },
      { slug: 'matt-tile', variantId: TO, offerId: OFFER, quantity: 12 },
    ]);
  });
});
