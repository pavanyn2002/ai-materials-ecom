// The Tally export's download (docs/design/seller-api.md §6.1): owners only, a period and parts
// checked before core-api is asked, the XML served as an attachment, core-api's refusal in words.
// The session and core-api are faked.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as exportXml } from '../src/app/(hub)/integrations/tally/export.xml/route';
import { POST as previewImport } from '../src/app/api/integrations/tally/import/route';

const fake = vi.hoisted(() => ({ apiSeller: vi.fn(), get: vi.fn(), post: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example' }) }));
vi.mock('../src/lib/session', () => ({
  apiSeller: fake.apiSeller,
  coreApi: () => ({ GET: fake.get, POST: fake.post }),
}));

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const owner = { token: 't', org: { id: ORG, name: 'Kaveri' }, isOwner: true };
const url = (query: string) =>
  new NextRequest(`https://seller.example/integrations/tally/export.xml?${query}`);

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.apiSeller.mockResolvedValue({ seller: owner });
});

describe('GET /integrations/tally/export.xml', () => {
  it('serves the period’s file as an XML attachment, asking for the parts ticked', async () => {
    fake.get.mockResolvedValue({
      data: {
        fileName: 'tally-vouchers-2026-09-01-to-2026-09-30.xml',
        xml: '<ENVELOPE/>',
        counts: {},
        warnings: [],
      },
      response: new Response(null, { status: 200 }),
    });
    const res = await exportXml(
      url('from=2026-09-01&to=2026-09-30&include=sales&include=payouts&include=evil'),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="tally-vouchers-2026-09-01-to-2026-09-30.xml"',
    );
    expect(await res.text()).toBe('<ENVELOPE/>');
    expect(fake.get).toHaveBeenCalledWith('/v1/orgs/{orgId}/tally/export', {
      params: {
        path: { orgId: ORG },
        query: { from: '2026-09-01', to: '2026-09-30', include: 'sales,payouts' },
      },
    });
  });

  it('is the owners’, and asks for a period and a part first', async () => {
    fake.apiSeller.mockResolvedValue({ seller: { ...owner, isOwner: false } });
    expect((await exportXml(url('from=2026-09-01&to=2026-09-30&include=sales'))).status).toBe(403);
    fake.apiSeller.mockResolvedValue({ seller: owner });
    expect((await exportXml(url('from=yesterday&to=2026-09-30&include=sales'))).status).toBe(400);
    expect((await exportXml(url('from=2026-09-01&to=2026-09-30'))).status).toBe(400);
    expect(fake.get).not.toHaveBeenCalled();
  });

  it('passes on core-api’s refusal, and says when it is down', async () => {
    fake.get.mockResolvedValue({
      error: { error: { code: 'PERIOD_INVALID', message: 'Choose a period of 1 to 92 days.' } },
      response: new Response(null, { status: 422 }),
    });
    const refused = await exportXml(url('from=2026-01-01&to=2026-09-30&include=sales'));
    expect(refused.status).toBe(422);
    expect(await refused.text()).toBe('Choose a period of 1 to 92 days.');
    fake.get.mockResolvedValue({ error: undefined, response: new Response(null, { status: 503 }) });
    expect((await exportXml(url('from=2026-09-01&to=2026-09-30&include=sales'))).status).toBe(503);
  });
});

describe('POST /api/integrations/tally/import', () => {
  const LOCATION = 'slo_0123456789ABCDEFGHJKMNPQRS';
  const body = (extra: Record<string, unknown> = {}) => ({
    orgId: ORG,
    locationId: LOCATION,
    format: 'xml',
    content: '<ENVELOPE/>',
    applyPrices: false,
    ...extra,
  });
  const post = (payload: unknown, headers: Record<string, string> = {}) =>
    new NextRequest('https://seller.example/api/integrations/tally/import', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://seller.example',
        ...headers,
      },
      body: JSON.stringify(payload),
    });

  it('sends the file’s text to core-api for the owner’s own business', async () => {
    fake.post.mockResolvedValue({ data: { id: 'tim_1', rows: [] }, response: new Response() });
    const res = await previewImport(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'tim_1', rows: [] });
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/tally/imports', {
      params: { path: { orgId: ORG } },
      body: { locationId: LOCATION, format: 'xml', content: '<ENVELOPE/>', applyPrices: false },
    });
  });

  it('refuses another origin, a member, another business, a bad body and a huge one', async () => {
    expect((await previewImport(post(body(), { origin: 'https://evil.example' }))).status).toBe(
      403,
    );
    expect(fake.apiSeller).not.toHaveBeenCalled();
    expect((await previewImport(post(body({ content: 'x'.repeat(9 * 1024 * 1024) })))).status).toBe(
      413,
    );
    expect((await previewImport(post(body({ orgId: 'org_other' })))).status).toBe(409);
    expect((await previewImport(post(body({ format: 'pdf' })))).status).toBe(422);
    fake.apiSeller.mockResolvedValue({ seller: { ...owner, isOwner: false } });
    expect((await previewImport(post(body()))).status).toBe(403);
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('passes on core-api’s refusal by its code', async () => {
    fake.post.mockResolvedValue({
      error: { error: { code: 'FILE_INVALID' } },
      response: new Response(null, { status: 422 }),
    });
    const res = await previewImport(post(body()));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'FILE_INVALID' });
  });
});
