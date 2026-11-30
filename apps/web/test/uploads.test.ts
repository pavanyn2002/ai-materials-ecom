// Claim and review photos go up one at a time through web's own upload route (R1-52 APP-16), so
// no server action takes more than Next's 1 MB. The route answers web's own pages only: another
// origin, or none, is refused with 403 and anything but a photo with 415, before the session is
// read; a photo over Media's 15 MB is refused before a byte is read; then web's server asks
// core-api for a presigned PUT as the customer, sends the bytes and completes the upload, since
// web's CSP keeps the browser on its own origin. The session is faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ token: vi.fn(), core: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://web.example' }) }));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  coreApi: () => ({ POST: fake.core }),
}));

const { POST: upload } = await import('../src/app/api/uploads/route');
const { crossSiteRefusal } = await import('../src/lib/account/same-origin');
const { readExactly, uploadSitePhoto, UploadFailed } = await import('../src/lib/account/uploads');
const { uploadPhoto, PhotoRefused } = await import('../src/lib/account/photo-upload');

const WEB = 'https://web.example';
const ULID = '0'.repeat(26);
const MB = 1024 * 1024;
const PNG = { origin: WEB, 'content-type': 'image/png' };

const post = (headers: Record<string, string>, body: BodyInit = new Uint8Array(4)) =>
  new Request(`${WEB}/api/uploads`, { method: 'POST', headers, body });
const photo = (headers: Record<string, string> = {}, bytes = 4) =>
  post({ ...PNG, 'content-length': String(bytes), ...headers }, new Uint8Array(bytes));

const signed = {
  data: {
    id: `med_${ULID}`,
    upload: { url: 'http://bucket/put', method: 'PUT', headers: { 'x-amz': '1' } },
  },
  response: { status: 201 },
};

describe('POST /api/uploads (APP-16)', () => {
  beforeEach(() => {
    fake.token.mockReset().mockResolvedValue(undefined);
    fake.core.mockReset();
    vi.unstubAllGlobals();
  });

  it('refuses another origin with 403 before reading the session', async () => {
    const res = await upload(photo({ origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
    expect(fake.token).not.toHaveBeenCalled();
    expect(fake.core).not.toHaveBeenCalled();
  });

  it('refuses a request that names no origin', async () => {
    const res = await upload(post({ 'content-type': 'image/png', 'content-length': '4' }));
    expect(res.status).toBe(403);
    expect(fake.token).not.toHaveBeenCalled();
  });

  it('refuses anything but a photo from web’s own origin with 415', async () => {
    for (const type of [
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
      'application/json',
      'image/svg+xml',
    ]) {
      const res = await upload(photo({ 'content-type': type }));
      expect(res.status, type).toBe(415);
      expect(await res.json()).toEqual({ error: 'UNSUPPORTED_MEDIA_TYPE' });
    }
    expect(fake.token).not.toHaveBeenCalled();
  });

  it('refuses a photo over 15 MB, or of no stated size, before reading it', async () => {
    const big = await upload(post({ ...PNG, 'content-length': String(15 * MB + 1) }));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: 'MEDIA_TOO_LARGE' });
    const unsized = await upload(post(PNG));
    expect(unsized.status).toBe(411);
    expect(fake.token).not.toHaveBeenCalled();
  });

  it('lets web’s own photo through to the session check', async () => {
    const res = await upload(photo());
    expect(res.status).toBe(401);
    expect(fake.token).toHaveBeenCalledOnce();
    expect(fake.core).not.toHaveBeenCalled();
  });

  it('uploads a signed-in customer’s photo as a site photo and returns its id', async () => {
    fake.token.mockResolvedValue('tok');
    fake.core.mockResolvedValueOnce(signed).mockResolvedValueOnce({ data: { id: 'x' } });
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const res = await upload(photo({}, 6));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: `med_${ULID}` });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(fake.core.mock.calls[0]).toEqual([
      '/v1/media/uploads',
      { body: { purpose: 'site_photo', contentType: 'image/png', sizeBytes: 6 } },
    ]);
    expect(put.mock.calls[0]?.[0]).toBe('http://bucket/put');
    expect((put.mock.calls[0]?.[1] as RequestInit).body).toEqual(new Uint8Array(6));
  });

  it('refuses a body longer than it said, and sends nothing to the bucket', async () => {
    fake.token.mockResolvedValue('tok');
    fake.core.mockResolvedValue(signed);
    const put = vi.fn();
    vi.stubGlobal('fetch', put);
    const res = await upload(post({ ...PNG, 'content-length': '4' }, new Uint8Array(4 * MB)));
    expect(res.status).toBe(413);
    expect(put).not.toHaveBeenCalled();
  });

  it('passes Media’s refusal on with its own code and status', async () => {
    fake.token.mockResolvedValue('tok');
    fake.core.mockResolvedValue({
      error: { error: { code: 'MEDIA_QUOTA_EXCEEDED' } },
      response: { status: 429 },
    });
    const res = await upload(photo());
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'MEDIA_QUOTA_EXCEEDED' });
  });
});

describe('crossSiteRefusal', () => {
  const request = (headers: Record<string, string>) =>
    new Request(`${WEB}/api/uploads`, { method: 'POST', headers });

  it('passes a photo type, any case, from exactly web’s origin', () => {
    expect(crossSiteRefusal(request({ origin: WEB, 'content-type': 'Image/JPEG' }))).toBeNull();
  });

  it('refuses lookalike origins and the opaque one', () => {
    for (const origin of ['https://web.example.evil.com', 'http://web.example', 'null']) {
      expect(crossSiteRefusal(request({ ...PNG, origin }))?.status).toBe(403);
    }
  });
});

describe('reading a body of the size it states', () => {
  const stream = (...chunks: number[]) =>
    new Response(new Blob(chunks.map((n) => new Uint8Array(n)))).body;

  it('reads exactly that many bytes', async () => {
    expect(await readExactly(stream(3, 3), 6)).toEqual(new Uint8Array(6));
  });

  it('refuses more, or less, than it said', async () => {
    await expect(readExactly(stream(4, 4), 6)).rejects.toEqual(
      new UploadFailed('MEDIA_TOO_LARGE', 413),
    );
    await expect(readExactly(stream(2), 6)).rejects.toEqual(new UploadFailed('upload_failed', 400));
    await expect(readExactly(null, 6)).rejects.toEqual(new UploadFailed('upload_failed', 400));
  });
});

describe('uploading from web’s server (media.md §4)', () => {
  const bytes = () => Promise.resolve(new Uint8Array(4));
  const file = { type: 'image/jpeg', size: 4, bytes };

  it('asks for the presigned PUT before it reads a byte, then sends and completes it', async () => {
    const order: string[] = [];
    const api = {
      POST: vi.fn(async (path: string) => {
        order.push(path);
        return path === '/v1/media/uploads' ? signed : { data: { id: 'x' } };
      }),
    };
    const read = vi.fn(async () => {
      order.push('read');
      return new Uint8Array(4);
    });
    const put = vi.fn(async () => {
      order.push('put');
      return new Response(null, { status: 200 });
    });
    const id = await uploadSitePhoto(api as never, { ...file, bytes: read }, put as never);
    expect(id).toBe(`med_${ULID}`);
    expect(order).toEqual(['/v1/media/uploads', 'read', 'put', '/v1/media/{mediaId}/complete']);
    expect(put).toHaveBeenCalledWith('http://bucket/put', {
      method: 'PUT',
      headers: { 'x-amz': '1' },
      body: new Uint8Array(4),
    });
  });

  it('turns each failure into a code and status the route can answer with', async () => {
    const refused = {
      POST: vi.fn().mockResolvedValue({
        error: { error: { code: 'MEDIA_TOO_LARGE' } },
        response: { status: 422 },
      }),
    };
    await expect(uploadSitePhoto(refused as never, file)).rejects.toEqual(
      new UploadFailed('MEDIA_TOO_LARGE', 422),
    );
    const silent = { POST: vi.fn().mockResolvedValue({ response: { status: 500 } }) };
    await expect(uploadSitePhoto(silent as never, file)).rejects.toThrow('upload_failed');
    const api = { POST: vi.fn().mockResolvedValue(signed) };
    const down = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(uploadSitePhoto(api as never, file, down as never)).rejects.toEqual(
      new UploadFailed('upload_failed', 502),
    );
    const incomplete = {
      POST: vi
        .fn()
        .mockResolvedValueOnce(signed)
        .mockResolvedValueOnce({ response: { status: 500 } }),
    };
    const ok = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    await expect(uploadSitePhoto(incomplete as never, file, ok as never)).rejects.toThrow(
      'upload_failed',
    );
  });
});

describe('uploading from the browser', () => {
  const jpeg = (size = 4, type = 'image/jpeg') => new Blob([new Uint8Array(size)], { type });

  it('posts the photo itself to web’s own route and returns its media id', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ id: `med_${ULID}` }, { status: 201 }));
    expect(await uploadPhoto(jpeg(), send as never)).toBe(`med_${ULID}`);
    const [url, init] = send.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/uploads');
    expect(init.method).toBe('POST');
    // A photo's own type, which no cross-site form can send (it needs a preflight web never grants).
    expect(init.headers).toEqual({ 'content-type': 'image/jpeg' });
    expect(init.body).toBeInstanceOf(Blob);
  });

  it('refuses before sending what Media would refuse', async () => {
    const send = vi.fn();
    await expect(uploadPhoto(jpeg(4, 'application/pdf'), send as never)).rejects.toEqual(
      new PhotoRefused('claim_photo_type'),
    );
    await expect(uploadPhoto(jpeg(15 * MB + 1), send as never)).rejects.toEqual(
      new PhotoRefused('claim_photo_type'),
    );
    await expect(uploadPhoto(jpeg(0), send as never)).rejects.toEqual(
      new PhotoRefused('claim_photo_type'),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('turns the route’s refusal, or no answer, into a code', async () => {
    const refused = vi
      .fn()
      .mockResolvedValue(Response.json({ error: 'MEDIA_QUOTA_EXCEEDED' }, { status: 429 }));
    await expect(uploadPhoto(jpeg(), refused as never)).rejects.toEqual(
      new PhotoRefused('MEDIA_QUOTA_EXCEEDED'),
    );
    const offline = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(uploadPhoto(jpeg(), offline as never)).rejects.toEqual(
      new PhotoRefused('upload_failed'),
    );
    const odd = vi.fn().mockResolvedValue(new Response('oops', { status: 502 }));
    await expect(uploadPhoto(jpeg(), odd as never)).rejects.toEqual(
      new PhotoRefused('upload_failed'),
    );
  });
});
