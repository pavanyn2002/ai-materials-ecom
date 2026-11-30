// Proof photos go up one at a time through Seller Hub's own upload route (as web's R1-52 APP-16),
// so no server action takes more than Next's 1 MB. The route answers Seller Hub's own pages only:
// another origin, or none, is refused with 403 and anything but a photo with 415, before the
// session is read; a photo over Media's 15 MB is refused before a byte is read; then Seller Hub's
// server asks core-api for a presigned PUT as the seller's active organisation, sends the bytes
// and completes the upload. The session is faked.
import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ apiSeller: vi.fn(), core: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example' }) }));
vi.mock('../src/lib/session', () => ({
  apiSeller: fake.apiSeller,
  coreApi: () => ({ POST: fake.core }),
}));

const { POST: upload } = await import('../src/app/api/uploads/route');
const { photoRefusal, mediaType } = await import('../src/lib/photo-origin');
const { readExactly, uploadSellerPhoto, UploadFailed } = await import('../src/lib/uploads');
const { uploadPhoto, photoProblem, PhotoRefused, purposeOf, uploadPath } =
  await import('../src/lib/photo-upload');

const SELLER = 'https://seller.example';
const ULID = '0'.repeat(26);
const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const MB = 1024 * 1024;
const PNG = { origin: SELLER, 'content-type': 'image/png' };
const seller = { token: 'tok', org: { id: ORG, name: 'Kaveri', role: 'owner' }, isOwner: true };

const post = (
  headers: Record<string, string>,
  body: BodyInit = new Uint8Array(4),
  path = '/api/uploads',
) => new Request(`${SELLER}${path}`, { method: 'POST', headers, body });
const photo = (headers: Record<string, string> = {}, bytes = 4) =>
  post({ ...PNG, 'content-length': String(bytes), ...headers }, new Uint8Array(bytes));

const signed = {
  data: {
    id: `med_${ULID}`,
    upload: { url: 'http://bucket/put', method: 'PUT', headers: { 'x-amz': '1' } },
  },
  response: { status: 201 },
};
const signedOut = {
  response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }),
};

describe('POST /api/uploads', () => {
  beforeEach(() => {
    fake.apiSeller.mockReset().mockResolvedValue(signedOut);
    fake.core.mockReset();
    vi.unstubAllGlobals();
  });

  it('refuses another origin with 403 before reading the session', async () => {
    const res = await upload(photo({ origin: 'https://evil.example' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden' });
    expect(fake.apiSeller).not.toHaveBeenCalled();
    expect(fake.core).not.toHaveBeenCalled();
  });

  it('refuses a request that names no origin', async () => {
    const res = await upload(post({ 'content-type': 'image/png', 'content-length': '4' }));
    expect(res.status).toBe(403);
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('refuses anything but a photo from Seller Hub’s own origin with 415', async () => {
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
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('refuses a photo over 15 MB, empty, or of no stated size, before reading it', async () => {
    const big = await upload(post({ ...PNG, 'content-length': String(15 * MB + 1) }));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: 'MEDIA_TOO_LARGE' });
    const empty = await upload(post({ ...PNG, 'content-length': '0' }, new Uint8Array(0)));
    expect(empty.status).toBe(413);
    const unsized = await upload(post(PNG));
    expect(unsized.status).toBe(411);
    expect(await unsized.json()).toEqual({ error: 'LENGTH_REQUIRED' });
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('lets Seller Hub’s own photo through to the session check', async () => {
    const res = await upload(photo());
    expect(res.status).toBe(401);
    expect(fake.apiSeller).toHaveBeenCalledOnce();
    expect(fake.core).not.toHaveBeenCalled();
  });

  it('uploads a proof photo as the seller’s active organisation and returns its id', async () => {
    fake.apiSeller.mockResolvedValue({ seller });
    fake.core.mockResolvedValueOnce(signed).mockResolvedValueOnce({ data: { id: 'x' } });
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const res = await upload(photo({}, 6));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: `med_${ULID}` });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(fake.core.mock.calls[0]).toEqual([
      '/v1/media/uploads',
      {
        body: { purpose: 'proof_photo', contentType: 'image/png', sizeBytes: 6, orgId: ORG },
      },
    ]);
    expect(put.mock.calls[0]?.[0]).toBe('http://bucket/put');
    expect((put.mock.calls[0]?.[1] as RequestInit).body).toEqual(new Uint8Array(6));
  });

  it('uploads a product photo when the request asks for one (operations-gaps.md §3)', async () => {
    fake.apiSeller.mockResolvedValue({ seller });
    fake.core.mockResolvedValueOnce(signed).mockResolvedValueOnce({ data: { id: 'x' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
    const headers = { ...PNG, 'content-length': '6' };
    const res = await upload(post(headers, new Uint8Array(6), '/api/uploads?kind=product'));
    expect(res.status).toBe(201);
    expect(fake.core.mock.calls[0]).toEqual([
      '/v1/media/uploads',
      {
        body: { purpose: 'product_photo', contentType: 'image/png', sizeBytes: 6, orgId: ORG },
      },
    ]);
  });

  it('refuses a kind of photo it does not know before reading the session', async () => {
    for (const kind of ['kyc', 'toString', '']) {
      const res = await upload(
        post({ ...PNG, 'content-length': '4' }, undefined, `/api/uploads?kind=${kind}`),
      );
      expect(res.status, kind).toBe(400);
      expect(await res.json()).toEqual({ error: 'kind' });
    }
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('refuses a body longer than it said, and sends nothing to the bucket', async () => {
    fake.apiSeller.mockResolvedValue({ seller });
    fake.core.mockResolvedValue(signed);
    const put = vi.fn();
    vi.stubGlobal('fetch', put);
    const res = await upload(post({ ...PNG, 'content-length': '4' }, new Uint8Array(4 * MB)));
    expect(res.status).toBe(413);
    expect(put).not.toHaveBeenCalled();
  });

  it('passes Media’s refusal on with its own code and status', async () => {
    fake.apiSeller.mockResolvedValue({ seller });
    fake.core.mockResolvedValue({
      error: { error: { code: 'MEDIA_UPLOADER_NOT_ALLOWED' } },
      response: { status: 403 },
    });
    const res = await upload(photo());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'MEDIA_UPLOADER_NOT_ALLOWED' });
  });

  it('lets an unexpected failure through', async () => {
    fake.apiSeller.mockResolvedValue({ seller });
    fake.core.mockRejectedValue(new Error('boom'));
    await expect(upload(photo())).rejects.toThrow('boom');
  });
});

describe('photoRefusal', () => {
  const request = (headers: Record<string, string>) =>
    new Request(`${SELLER}/api/uploads`, { method: 'POST', headers });

  it('passes a photo type, any case, from exactly Seller Hub’s origin', () => {
    expect(photoRefusal(request({ origin: SELLER, 'content-type': 'Image/JPEG' }))).toBeNull();
  });

  it('refuses lookalike origins and the opaque one', () => {
    for (const origin of ['https://seller.example.evil.com', 'http://seller.example', 'null']) {
      expect(photoRefusal(request({ ...PNG, origin }))?.status).toBe(403);
    }
  });

  it('refuses a request with no media type', () => {
    expect(photoRefusal(request({ origin: SELLER }))?.status).toBe(415);
  });

  it('reads the media type alone', () => {
    expect(mediaType('image/JPEG; x=1')).toBe('image/jpeg');
    expect(mediaType(null)).toBe('');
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

describe('uploading from Seller Hub’s server (media.md §4)', () => {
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
    const id = await uploadSellerPhoto(api as never, ORG, { ...file, bytes: read }, put as never);
    expect(id).toBe(`med_${ULID}`);
    expect(order).toEqual(['/v1/media/uploads', 'read', 'put', '/v1/media/{mediaId}/complete']);
    expect(api.POST.mock.calls[0]).toEqual([
      '/v1/media/uploads',
      { body: { purpose: 'proof_photo', contentType: 'image/jpeg', sizeBytes: 4, orgId: ORG } },
    ]);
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
    await expect(uploadSellerPhoto(refused as never, ORG, file)).rejects.toEqual(
      new UploadFailed('MEDIA_TOO_LARGE', 422),
    );
    const silent = { POST: vi.fn().mockResolvedValue({ response: { status: 500 } }) };
    await expect(uploadSellerPhoto(silent as never, ORG, file)).rejects.toThrow('upload_failed');
    const unanswered = { POST: vi.fn().mockResolvedValue({}) };
    await expect(uploadSellerPhoto(unanswered as never, ORG, file)).rejects.toEqual(
      new UploadFailed('upload_failed', 502),
    );
    const api = { POST: vi.fn().mockResolvedValue(signed) };
    const down = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(uploadSellerPhoto(api as never, ORG, file, down as never)).rejects.toEqual(
      new UploadFailed('upload_failed', 502),
    );
    const rejected = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    await expect(uploadSellerPhoto(api as never, ORG, file, rejected as never)).rejects.toEqual(
      new UploadFailed('upload_failed', 502),
    );
    const ok = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const incomplete = {
      POST: vi
        .fn()
        .mockResolvedValueOnce(signed)
        .mockResolvedValueOnce({ response: { status: 500 } }),
    };
    await expect(uploadSellerPhoto(incomplete as never, ORG, file, ok as never)).rejects.toThrow(
      'upload_failed',
    );
    const lost = { POST: vi.fn().mockResolvedValueOnce(signed).mockResolvedValueOnce({}) };
    await expect(uploadSellerPhoto(lost as never, ORG, file, ok as never)).rejects.toEqual(
      new UploadFailed('upload_failed', 502),
    );
  });
});

describe('uploading from the browser', () => {
  const jpeg = (size = 4, type = 'image/jpeg') => new Blob([new Uint8Array(size)], { type });

  it('posts the photo itself to Seller Hub’s own route and returns its media id', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ id: `med_${ULID}` }, { status: 201 }));
    expect(await uploadPhoto(jpeg(), send as never)).toBe(`med_${ULID}`);
    const [url, init] = send.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/uploads');
    expect(init.method).toBe('POST');
    // A photo's own type, which no cross-site form can send (it needs a preflight never granted).
    expect(init.headers).toEqual({ 'content-type': 'image/jpeg' });
    expect(init.body).toBeInstanceOf(Blob);
  });

  it('posts a product photo to the route with its kind', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ id: `med_${ULID}` }, { status: 201 }));
    expect(await uploadPhoto(jpeg(), send as never, 'product')).toBe(`med_${ULID}`);
    expect(send.mock.calls[0]?.[0]).toBe('/api/uploads?kind=product');
  });

  it('names Media’s purpose for each kind, and none for another', () => {
    expect(purposeOf(null)).toBe('proof_photo');
    expect(purposeOf('proof')).toBe('proof_photo');
    expect(purposeOf('product')).toBe('product_photo');
    expect(purposeOf('constructor')).toBeNull();
    expect(purposeOf('')).toBeNull();
    expect(uploadPath('proof')).toBe('/api/uploads');
    expect(uploadPath('product')).toBe('/api/uploads?kind=product');
  });

  it('uses the global fetch by default', async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ id: 'med_1' }, { status: 201 }));
    vi.stubGlobal('fetch', send);
    expect(await uploadPhoto(jpeg())).toBe('med_1');
    vi.unstubAllGlobals();
  });

  it('refuses before sending what Media would refuse', async () => {
    const send = vi.fn();
    for (const blob of [jpeg(4, 'application/pdf'), jpeg(15 * MB + 1), jpeg(0)]) {
      await expect(uploadPhoto(blob, send as never)).rejects.toEqual(
        new PhotoRefused('photo_type'),
      );
    }
    expect(send).not.toHaveBeenCalled();
    expect(photoProblem(jpeg(15 * MB))).toBeUndefined();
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
    const idless = vi.fn().mockResolvedValue(Response.json({}, { status: 201 }));
    await expect(uploadPhoto(jpeg(), idless as never)).rejects.toEqual(
      new PhotoRefused('upload_failed'),
    );
  });
});
