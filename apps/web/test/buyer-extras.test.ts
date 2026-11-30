// FG-13's web glue (docs/design/buyer-extras.md §6): the words for a return's kind and why an
// order cannot be changed; the change form read into the lines core-api takes; the receipt PDF as
// Media answers for it, its route and the actions that change an order and ask for its receipt;
// the product-request form; and a merged product's redirect. Sessions and APIs are faked.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const fake = vi.hoisted(() => ({ token: vi.fn(), get: vi.fn(), post: vi.fn() }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Redirect(url);
  },
}));
vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://web.example' }) }));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  requireCustomer: async () => ({ token: 'token' }),
  coreApi: () => ({ GET: fake.get, POST: fake.post }),
}));

const lib = await import('../src/lib/account/buyer-extras');
const { productRedirect } = await import('../src/lib/storefront/catalogue');
const { GET: receiptRoute } =
  await import('../src/app/account/(signed-in)/orders/[id]/receipt/route');
const { changeOrder, downloadReceipt } =
  await import('../src/app/account/(signed-in)/orders/buyer-extras-actions');
const { askForProduct } = await import('../src/app/account/(signed-in)/product-requests/actions');

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const CHECKOUT = ID('chk', 'C');
const NEXT = ID('chk', 'N');
const ORDER = ID('mto', 'A');
const MEDIA = ID('med', 'M');
const WEB = 'https://web.example';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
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

beforeEach(() => {
  for (const f of Object.values(fake)) f.mockReset();
});

const LINES = [
  { orderId: ORDER, lineNo: 1, quantity: 10 },
  { orderId: ORDER, lineNo: 2, quantity: 4 },
];

describe('the words', () => {
  it('names a return’s kind and every reason an order cannot be changed', () => {
    expect(lib.returnKindText('return', 'en')).toBe('Return');
    expect(lib.returnKindText('shortfall', 'en')).toContain('never arrived');
    const reasons = [
      'paid',
      'lapsed',
      'business',
      'not_from_cart',
      'payment_method',
      'deposit',
      'installation',
      'samples',
      'boq',
      'transport',
    ] as const;
    const texts = reasons.map((r) => lib.editReasonText(r, 'en'));
    expect(new Set(texts).size).toBe(reasons.length);
    expect(lib.editReasonText(null, 'en')).toBe('This order cannot be changed here.');
    expect(lib.editReasonText('paid', 'hi')).toMatch(/[ऀ-ॿ]/);
  });

  it('gives a return and a request their tones', () => {
    expect(lib.returnTone('refunded')).toBe('brand');
    expect(lib.returnTone('withdrawn')).toBe('neutral');
    expect(lib.returnTone('requested')).toBe('warning');
    expect(lib.requestStatus('added', 'en')).toEqual({ label: 'Added', tone: 'done' });
    expect(lib.requestStatus('open', 'en').tone).toBe('waiting');
  });
});

describe('the change form (DL3)', () => {
  it('reads only the quantities that changed, 0 dropping a line', () => {
    const data = form({
      [lib.quantityField(LINES[0]!)]: '6',
      [lib.quantityField(LINES[1]!)]: '4',
    });
    expect(lib.editedLines(data, LINES)).toEqual([{ orderId: ORDER, lineNo: 1, quantity: 6 }]);
    expect(lib.editedLines(form({ [lib.quantityField(LINES[1]!)]: '0' }), LINES)).toEqual([
      { orderId: ORDER, lineNo: 2, quantity: 0 },
    ]);
    expect(lib.editedLines(form({}), LINES)).toEqual([]);
  });

  it('refuses a quantity that is not a whole number in bounds', () => {
    expect(lib.editedLines(form({ [lib.quantityField(LINES[0]!)]: '-1' }), LINES)).toBeNull();
    expect(lib.editedLines(form({ [lib.quantityField(LINES[0]!)]: '2.5' }), LINES)).toBeNull();
    expect(lib.editedLines(form({ [lib.quantityField(LINES[0]!)]: '10001' }), LINES)).toBeNull();
  });

  it('prices the order again and lands on the new one', async () => {
    fake.get.mockResolvedValue({ data: { editable: true, reason: null, lines: LINES } });
    fake.post.mockResolvedValue({ data: { checkout: { id: NEXT } } });
    const url = await redirected(() =>
      changeOrder(form({ checkoutId: CHECKOUT, [lib.quantityField(LINES[0]!)]: '6' })),
    );
    expect(url).toBe(`/account/orders/${NEXT}?notice=order_changed`);
    const [path, request] = fake.post.mock.calls[0]!;
    expect(path).toBe('/v1/checkouts/{id}/edit');
    expect(request.body).toEqual({ lines: [{ orderId: ORDER, lineNo: 1, quantity: 6 }] });
    expect(request.params.header['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('comes back with core-api’s refusal, and asks nothing when nothing changed', async () => {
    fake.get.mockResolvedValue({ data: { editable: true, reason: null, lines: LINES } });
    fake.post.mockResolvedValue({ error: { error: { code: 'CHECKOUT_NOT_EDITABLE' } } });
    expect(
      await redirected(() =>
        changeOrder(form({ checkoutId: CHECKOUT, [lib.quantityField(LINES[0]!)]: '6' })),
      ),
    ).toBe(`/account/orders/${CHECKOUT}?error=CHECKOUT_NOT_EDITABLE#change`);
    fake.post.mockReset();
    expect(await redirected(() => changeOrder(form({ checkoutId: CHECKOUT })))).toBe(
      `/account/orders/${CHECKOUT}?error=EDIT_INVALID#change`,
    );
    expect(fake.post).not.toHaveBeenCalled();
    expect(await redirected(() => changeOrder(form({ checkoutId: 'chk_x' })))).toBe(
      '/account/orders',
    );
  });
});

describe('the payment receipt (DL6)', () => {
  const ask = (query: string) =>
    receiptRoute(new NextRequest(`${WEB}/account/orders/${CHECKOUT}/receipt?${query}`), {
      params: Promise.resolve({ id: CHECKOUT }),
    });
  const location = (response: Response) => response.headers.get('location');

  it('reads Media’s answer, a failed render in its own words', () => {
    expect(lib.receiptPdf({ data: { status: 'ready', url: 'https://f.example/r.pdf' } })).toEqual({
      kind: 'ready',
      url: 'https://f.example/r.pdf',
    });
    expect(lib.receiptPdf({ data: { status: 'rendering', url: null } })).toEqual({
      kind: 'pending',
    });
    expect(lib.receiptPdf({ data: { status: 'failed', url: null } })).toEqual({
      kind: 'failed',
      error: 'receipt_pdf_failed',
    });
  });

  it('asks for the receipt and comes back to it, or with the refusal', async () => {
    fake.post.mockResolvedValue({ data: { mediaId: MEDIA } });
    expect(await redirected(() => downloadReceipt(form({ checkoutId: CHECKOUT })))).toBe(
      `/account/orders/${CHECKOUT}?receipt=${MEDIA}#receipt`,
    );
    fake.post.mockResolvedValue({ error: { error: { code: 'NOTHING_PAID' } } });
    expect(await redirected(() => downloadReceipt(form({ checkoutId: CHECKOUT })))).toBe(
      `/account/orders/${CHECKOUT}?error=NOTHING_PAID#receipt`,
    );
  });

  it('sends the browser to the signed link, or back while it renders', async () => {
    fake.token.mockResolvedValue('token');
    fake.get.mockResolvedValue({ data: { status: 'ready', url: 'https://f.example/r.pdf' } });
    expect(location(await ask(`media=${MEDIA}`))).toBe('https://f.example/r.pdf');
    fake.get.mockResolvedValue({ data: { status: 'rendering', url: null } });
    expect(location(await ask(`media=${MEDIA}`))).toBe(
      `${WEB}/account/orders/${CHECKOUT}?receipt=${MEDIA}#receipt`,
    );
    fake.token.mockResolvedValue(undefined);
    expect(location(await ask(`media=${MEDIA}`))).toContain('/account/sign-in?next=');
  });
});

describe('asking for a product (DL11)', () => {
  it('reads the form as core-api takes it', () => {
    expect(
      lib.productRequestFrom(
        form({
          name: '  Anti-skid   tile ',
          brand: '',
          categoryId: 'not-an-id',
          description: '',
          link: 'https://maker.example',
        }),
      ),
    ).toEqual({
      name: 'Anti-skid tile',
      brand: null,
      categoryId: null,
      description: null,
      link: 'https://maker.example',
    });
    expect(lib.productRequestFrom(form({ name: 'ab' }))).toBeNull();
  });

  it('sends it, and comes back with what happened', async () => {
    fake.post.mockResolvedValue({ data: { id: ID('mpq', 'Q') } });
    expect(await redirected(() => askForProduct(form({ name: 'Anti-skid tile' })))).toBe(
      '/account/product-requests?notice=product_requested',
    );
    fake.post.mockResolvedValue({ error: { error: { code: 'REQUEST_LIMIT' } } });
    expect(await redirected(() => askForProduct(form({ name: 'Anti-skid tile' })))).toBe(
      '/account/product-requests?error=REQUEST_LIMIT',
    );
    expect(await redirected(() => askForProduct(form({ name: 'x' })))).toBe(
      '/account/product-requests?error=product_request_invalid',
    );
  });
});

describe('a merged product’s page (DL14)', () => {
  const answer = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('moves to the kept product’s slug, and nowhere when there is none', async () => {
    expect(
      await productRedirect('https://core.example', 'old-tile', answer(200, { slug: 'kept-tile' })),
    ).toBe('kept-tile');
    expect(
      await productRedirect('https://core.example', 'old-tile', answer(404, { error: {} })),
    ).toBeNull();
    expect(
      await productRedirect('https://core.example', 'old-tile', answer(200, { slug: 'old-tile' })),
    ).toBeNull();
    expect(
      await productRedirect('https://core.example', 'Bad Slug', answer(200, { slug: 'x' })),
    ).toBeNull();
  });
});
