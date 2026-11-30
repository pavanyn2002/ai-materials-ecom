// A supplier's document goes up through web's own route (procurement-screens.md, FS-02; R1-52
// APP-16): web's origin only, a PDF or a photo only, the business named, up to Media's 10 MB; then
// web's server asks core-api for the business's own `supplier_invoice` upload as the customer.
// The warranty and BOQ routes take their PDFs again (the shared refusal took photos only).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ token: vi.fn(), core: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://web.example' }) }));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  coreApi: () => ({ POST: fake.core }),
}));

const { POST: upload } = await import('../src/app/api/uploads/supplier-document/route');
const { crossSiteRefusal } = await import('../src/lib/account/same-origin');

const WEB = 'https://web.example';
const ULID = '01M4T000000000000000000001';
const ORG = `org_${ULID}`;
const PDF = { origin: WEB, 'content-type': 'application/pdf', 'content-length': '4' };
const post = (headers: Record<string, string>, query = `?for=${ORG}`) =>
  new Request(`${WEB}/api/uploads/supplier-document${query}`, {
    method: 'POST',
    headers,
    body: new Uint8Array(4),
  });

describe('POST /api/uploads/supplier-document', () => {
  beforeEach(() => {
    fake.token.mockReset().mockResolvedValue('token');
    fake.core.mockReset();
    vi.unstubAllGlobals();
  });

  it('refuses another origin, a file that is not a PDF or photo, and no business', async () => {
    expect((await upload(post({ ...PDF, origin: 'https://evil.example' }))).status).toBe(403);
    expect((await upload(post({ ...PDF, 'content-type': 'text/plain' }))).status).toBe(415);
    expect((await upload(post(PDF, ''))).status).toBe(403);
    expect((await upload(post(PDF, '?for=nope'))).status).toBe(403);
    expect(
      (await upload(post({ ...PDF, 'content-length': String(10 * 1024 * 1024 + 1) }))).status,
    ).toBe(413);
    expect(fake.core).not.toHaveBeenCalled();
  });

  it('asks for the business’s own upload, sends the bytes and answers its media id', async () => {
    fake.core
      .mockResolvedValueOnce({
        data: {
          id: `med_${ULID}`,
          upload: { url: 'http://bucket/put', method: 'PUT', headers: {} },
        },
        response: { status: 201 },
      })
      .mockResolvedValueOnce({ data: { id: `med_${ULID}` }, response: { status: 200 } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    const res = await upload(post(PDF));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: `med_${ULID}` });
    expect(fake.core).toHaveBeenNthCalledWith(1, '/v1/media/uploads', {
      body: {
        purpose: 'supplier_invoice',
        contentType: 'application/pdf',
        sizeBytes: 4,
        orgId: ORG,
      },
    });
  });

  it('answers a signed-out customer 401', async () => {
    fake.token.mockResolvedValue(undefined);
    expect((await upload(post(PDF))).status).toBe(401);
  });
});

describe('the shared refusal', () => {
  const request = (type: string) =>
    new Request(`${WEB}/api/uploads/document`, {
      method: 'POST',
      headers: { origin: WEB, 'content-type': type },
    });

  it('takes the types a route names, a photo’s by default', () => {
    expect(crossSiteRefusal(request('application/pdf'))?.status).toBe(415);
    expect(crossSiteRefusal(request('application/pdf'), ['application/pdf'])).toBeNull();
    expect(crossSiteRefusal(request('image/png'))).toBeNull();
  });
});
