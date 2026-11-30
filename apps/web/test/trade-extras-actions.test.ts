// R2-19's server glue in the customer area (docs/design/trade-extras.md E2–E4): the statement PDF
// route sends the browser to Media's link, waits only while the file renders, and says a refused or
// failed file as an error; the download is the owner's, of the business the form names only; the
// checkout drops the stores no longer offered, and orders for a business's site as that business
// (purchasing.md P6); and a reorder from an order too large is refused.
// Sessions and APIs are faked.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class Redirect extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}

const fake = vi.hoisted(() => ({
  token: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  me: vi.fn(),
  activate: vi.fn(),
}));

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
  identity: () => ({ GET: fake.me, POST: fake.activate }),
}));
vi.mock('../src/lib/site-data', () => ({ visitorPlace: vi.fn() }));

const { GET: statementPdfRoute } =
  await import('../src/app/account/(signed-in)/trade/statement/pdf/route');
const { downloadStatement } = await import('../src/app/account/(signed-in)/trade/actions');
const { placeOrder } = await import('../src/app/account/(signed-in)/checkout/actions');
const { createReorder } = await import('../src/app/account/(signed-in)/reorders/actions');

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const ORG = ID('org', 'T');
const OTHER = ID('org', 'U');
const MEDIA = ID('med', 'M');
const WEB = 'https://web.example';

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const one of Array.isArray(v) ? v : [v]) data.append(k, one);
  }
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

const me = (organisations: { id: string; role: string }[], activeOrgId: string | null) => ({
  data: {
    organisations: organisations.map((o) => ({
      ...o,
      kind: 'trade_buyer',
      displayName: 'Studio Firm',
    })),
    activeOrgId,
  },
});

beforeEach(() => {
  for (const f of Object.values(fake)) f.mockReset();
});

describe('the statement PDF route (E2)', () => {
  const ask = (query: string) =>
    statementPdfRoute(new NextRequest(`${WEB}/account/trade/statement/pdf?${query}`));
  const location = (response: Response) => response.headers.get('location');
  const query = `month=2026-09&org=${ORG}&media=${MEDIA}`;

  it('sends a visitor without a session to sign in, coming back to the month and business', async () => {
    fake.token.mockResolvedValue(undefined);
    const next = encodeURIComponent(`/account/trade/statement?month=2026-09&org=${ORG}`);
    expect(location(await ask(query))).toBe(`${WEB}/account/sign-in?next=${next}`);
  });

  it('goes to the signed link once the file is there', async () => {
    fake.token.mockResolvedValue('token');
    fake.get.mockResolvedValue({ data: { status: 'ready', url: 'https://files.example/s.pdf' } });
    expect(location(await ask(query))).toBe('https://files.example/s.pdf');
  });

  it('waits only while the file is there without a link', async () => {
    fake.token.mockResolvedValue('token');
    fake.get.mockResolvedValue({ data: { status: 'rendering', url: null } });
    expect(location(await ask(query))).toBe(
      `${WEB}/account/trade/statement?month=2026-09&org=${ORG}&pdf=${MEDIA}`,
    );
  });

  it('says a failed render, or a file refused or gone, as an error', async () => {
    fake.token.mockResolvedValue('token');
    fake.get.mockResolvedValue({ data: { status: 'failed', url: null } });
    expect(location(await ask(query))).toContain('&error=statement_pdf_failed');
    fake.get.mockResolvedValue({ error: { error: { code: 'FORBIDDEN' } } });
    expect(location(await ask(query))).toContain('&error=FORBIDDEN');
    fake.get.mockResolvedValue({ error: { error: { code: 'NOT_FOUND' } } });
    expect(location(await ask(query))).not.toContain('pdf=');
  });
});

describe('downloadStatement (E2: owners only)', () => {
  const download = (org: string) =>
    redirected(() => downloadStatement(form({ month: '2026-09', org })));

  it('makes the named business’s PDF, switching to it on this explicit choice', async () => {
    fake.me.mockResolvedValue(me([{ id: ORG, role: 'owner' }], null));
    fake.activate.mockResolvedValue({});
    fake.post.mockResolvedValue({ data: { mediaId: MEDIA } });
    expect(await download(ORG)).toBe(
      `/account/trade/statement/pdf?month=2026-09&org=${ORG}&media=${MEDIA}`,
    );
    expect(fake.activate).toHaveBeenCalledWith('/v1/me/active-org', { body: { orgId: ORG } });
    expect(fake.post.mock.calls[0]![1].params.path.orgId).toBe(ORG);
  });

  it('refuses a business they do not own or do not belong to, never using another', async () => {
    fake.me.mockResolvedValue(
      me(
        [
          { id: ORG, role: 'owner' },
          { id: OTHER, role: 'member' },
        ],
        ORG,
      ),
    );
    expect(await download(OTHER)).toContain('error=statement_owners_only');
    expect(await download(ID('org', 'Z'))).toContain('error=statement_owners_only');
    expect(fake.post).not.toHaveBeenCalled();
    expect(fake.activate).not.toHaveBeenCalled();
  });
});

describe('placeOrder (E4: pickup)', () => {
  const ADR = ID('adr', 'A');
  const SLO = ID('slo', 'S');
  const order = () =>
    redirected(() =>
      placeOrder(
        form({
          address: ADR,
          attempt: '00000000-0000-4000-8000-000000000001',
          contactName: 'Ravi Kumar',
          contactPhone: '9123456781',
          pickup: SLO,
        }),
      ),
    );

  it('drops the stores chosen once core-api no longer offers them', async () => {
    fake.post.mockResolvedValue({ error: { error: { code: 'PICKUP_NOT_OFFERED' } } });
    expect(await order()).toBe(`/account/checkout?address=${ADR}&error=PICKUP_NOT_OFFERED`);
  });

  it('keeps them through any other refusal', async () => {
    fake.post.mockResolvedValue({ error: { error: { code: 'PRICE_CHANGED' } } });
    expect(await order()).toContain(`pickup=${SLO}`);
  });
});

describe('placeOrder for a business’s site (purchasing.md P6)', () => {
  const ADR = ID('adr', 'A');
  const SITE = ID('pcx', 'C');
  const fields = {
    attempt: '00000000-0000-4000-8000-000000000002',
    contactName: 'Ravi Kumar',
    contactPhone: '9123456781',
  };
  const order = (where: Record<string, string>) =>
    redirected(() => placeOrder(form({ ...fields, ...where })));

  it('orders for the site, as the business, without an address of the customer’s', async () => {
    fake.me.mockResolvedValue(me([{ id: ORG, role: 'owner' }], ORG));
    fake.post.mockResolvedValue({
      data: { checkout: { id: ID('chk', 'K'), payWith: 'checkout' }, payment: null },
    });
    await order({ site: SITE, org: ORG });
    expect(fake.activate).not.toHaveBeenCalled();
    const [path, sent] = fake.post.mock.calls[0]!;
    expect(path).toBe('/v1/checkouts');
    expect(sent.body).toMatchObject({ procurementContextId: SITE });
    expect(sent.body).not.toHaveProperty('addressId');
  });

  it('makes the business the session’s first when it is not', async () => {
    fake.me.mockResolvedValue(me([{ id: ORG, role: 'owner' }], null));
    fake.activate.mockResolvedValue({ data: {} });
    fake.post.mockResolvedValue({ error: { error: { code: 'PRICE_CHANGED' } } });
    expect(await order({ site: SITE, org: ORG })).toBe(
      `/account/checkout?site=${SITE}&error=PRICE_CHANGED`,
    );
    expect(fake.activate).toHaveBeenCalledWith('/v1/me/active-org', { body: { orgId: ORG } });
  });

  it('places nothing for a business that is not the customer’s', async () => {
    fake.me.mockResolvedValue(me([], null));
    expect(await order({ site: SITE, org: ORG })).toBe(
      `/account/checkout?site=${SITE}&error=PLACE_NOT_ALLOWED`,
    );
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('refuses a form that names both a site and an address, or neither', async () => {
    expect(await order({ site: SITE, org: ORG, address: ADR })).toBe('/account/checkout');
    expect(await order({})).toBe('/account/checkout');
    expect(fake.post).not.toHaveBeenCalled();
  });
});

describe('createReorder from an order (E3)', () => {
  const CHK = ID('chk', 'C');
  const lines = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      variantId: `var_${String(i).padStart(26, '0')}`,
      quantity: 1,
    }));
  const make = () =>
    redirected(() =>
      createReorder(form({ from: CHK, name: 'Site stock', cadence: 'weeks', everyWeeks: '2' })),
    );
  const checkout = (n: number) => ({
    data: { orders: [{ lines: lines(n) }], buyer: null, city: 'Bengaluru', pincode: '560041' },
  });

  it('refuses an order with more than 50 items instead of keeping some', async () => {
    fake.get.mockResolvedValue(checkout(51));
    expect(await make()).toBe(`/account/reorders/new?error=reorder_too_many&from=${CHK}`);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('makes one from an order of 50', async () => {
    fake.get.mockResolvedValue(checkout(50));
    fake.post.mockResolvedValue({ data: { id: ID('rod', 'R') } });
    expect(await make()).toContain('notice=reorder_made');
    expect(fake.post.mock.calls[0]![1].body.lines).toHaveLength(50);
  });
});
