// Seller Hub's route handlers (S7): the upload answers Seller Hub's own JSON only, before the
// session is even read; it refuses a business switched meanwhile and a member; and the template
// downloads as CSV for the signed-in seller. The session and core-api are faked.
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as template } from '../src/app/(hub)/listings/template/route';
import { POST as upload } from '../src/app/api/listings/upload/route';
import { crossSiteRefusal } from '../src/lib/same-origin';

const fake = vi.hoisted(() => ({
  apiSeller: vi.fn(),
  sellerOrNull: vi.fn(),
  post: vi.fn(),
  get: vi.fn(),
}));

vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example' }) }));
vi.mock('../src/lib/session', () => ({
  apiSeller: fake.apiSeller,
  sellerOrNull: fake.sellerOrNull,
  coreApi: () => ({ POST: fake.post, GET: fake.get }),
}));

const SELLER_URL = 'https://seller.example';
const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const owner = { token: 't', org: { id: ORG, name: 'Kaveri' }, isOwner: true };
const ROW = { line: 2, sku: 'TILE-1', locationCode: 'BLR-1', price: '1200', attributes: {} };
const JSON_TYPE = { 'content-type': 'application/json' };

const post = (headers: Record<string, string>, body: unknown = {}) =>
  new NextRequest(`${SELLER_URL}/api/listings/upload`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
const own = (body: unknown) => post({ ...JSON_TYPE, origin: SELLER_URL }, body);

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.apiSeller.mockResolvedValue({ seller: owner });
});

describe('POST /api/listings/upload', () => {
  it('refuses another origin, or none, with 403 before reading the session', async () => {
    for (const headers of [{ ...JSON_TYPE, origin: 'https://evil.example' }, JSON_TYPE]) {
      const res = await upload(post(headers));
      expect(res.status).toBe(403);
    }
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON with 415', async () => {
    const res = await upload(post({ origin: SELLER_URL, 'content-type': 'text/plain' }));
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('passes the session check through: signed out is 401', async () => {
    fake.apiSeller.mockResolvedValue({
      response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }),
    });
    expect((await upload(own({}))).status).toBe(401);
  });

  it('refuses a malformed body, another business and a member', async () => {
    expect((await upload(own({ orgId: ORG, dryRun: true, rows: [] }))).status).toBe(422);
    const elsewhere = await upload(own({ orgId: 'org_OTHER', dryRun: true, rows: [ROW] }));
    expect(elsewhere.status).toBe(409);
    expect(await elsewhere.json()).toEqual({ error: 'ORG_CHANGED' });
    fake.apiSeller.mockResolvedValue({ seller: { ...owner, isOwner: false } });
    const member = await upload(own({ orgId: ORG, dryRun: true, rows: [ROW] }));
    expect(member.status).toBe(403);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it("sends the owner's rows to core-api and answers its results, or its refusal", async () => {
    fake.post.mockResolvedValue({ data: { results: [{ line: 2, outcome: 'create' }] } });
    const res = await upload(own({ orgId: ORG, dryRun: true, rows: [ROW] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ results: [{ line: 2, outcome: 'create' }] });
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/listings/upload', {
      params: { path: { orgId: ORG } },
      body: { rows: [ROW], dryRun: true },
    });
    fake.post.mockResolvedValue({
      error: { error: { code: 'NOT_A_SELLER' } },
      response: { status: 422 },
    });
    const refused = await upload(own({ orgId: ORG, dryRun: false, rows: [ROW] }));
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: 'NOT_A_SELLER' });
  });
});

describe('crossSiteRefusal', () => {
  const request = (headers: Record<string, string>) =>
    new Request(`${SELLER_URL}/api/listings/upload`, { method: 'POST', headers });

  it("passes JSON with a charset from exactly Seller Hub's origin", () => {
    const ok = request({ origin: SELLER_URL, 'content-type': 'Application/JSON; charset=utf-8' });
    expect(crossSiteRefusal(ok)).toBeNull();
  });

  it('refuses lookalike origins and the opaque one, and form encodings', () => {
    for (const origin of ['https://seller.example.evil.com', 'http://seller.example', 'null']) {
      expect(crossSiteRefusal(request({ origin, ...JSON_TYPE }))?.status).toBe(403);
    }
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      expect(crossSiteRefusal(request({ origin: SELLER_URL, 'content-type': type }))?.status).toBe(
        415,
      );
    }
  });
});

describe('GET /listings/template', () => {
  const get = (query: string) => new NextRequest(`${SELLER_URL}/listings/template${query}`);
  const CATEGORY = 'cat_0123456789ABCDEFGHJKMNPQRS';

  it('sends a signed-out visitor to sign in', async () => {
    fake.sellerOrNull.mockResolvedValue(null);
    const res = await template(get(`?category=${CATEGORY}`));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${SELLER_URL}/sign-in?next=/listings/upload`);
  });

  it('answers 404 for a category that is not one', async () => {
    fake.sellerOrNull.mockResolvedValue(owner);
    expect((await template(get('?category=tiles'))).status).toBe(404);
    fake.get.mockResolvedValue({ response: { status: 404 } });
    expect((await template(get(`?category=${CATEGORY}`))).status).toBe(404);
  });

  it("downloads the category's header as a CSV attachment", async () => {
    fake.sellerOrNull.mockResolvedValue(owner);
    fake.get.mockResolvedValue({
      data: {
        category: { id: CATEGORY, name: 'Tiles', slug: 'tiles', active: true, leaf: true },
        attributes: [
          { key: 'size', label: 'Size', type: 'text', unit: null, options: null, required: true },
        ],
      },
      response: { status: 200 },
    });
    const res = await template(get(`?category=${CATEGORY}`));
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="tiles-template.csv"',
    );
    expect(await res.text()).toBe(
      'seller_sku,sku,gtin,brand,model,size,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,unit,low_stock_at,status\r\n',
    );
  });
});
