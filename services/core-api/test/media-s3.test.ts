// The S3 store against a real S3 API (LocalStack in the local stack and CI's e2e job). Skipped
// unless MEDIA_S3_TEST_ENDPOINT is set, e.g. `MEDIA_S3_TEST_ENDPOINT=http://localhost:4566`.
// Signing and the commands sent are checked offline.
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { s3MediaStore } from '../src/modules/media';

describe('S3 media store, offline', () => {
  it('pins a private read’s type, and serves documents as downloads (R1-52)', async () => {
    const store = s3MediaStore({
      bucket: 'brand-media',
      publicBaseUrl: 'https://cdn.example',
      client: new S3Client({
        region: 'ap-south-1',
        credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'test-secret' },
      }),
    });
    const pdf = new URL(
      await store.presignGet('private/generated_pdf/2026/10/med_X', 60, {
        contentType: 'application/pdf',
        download: true,
      }),
    );
    expect(pdf.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(pdf.searchParams.get('response-content-disposition')).toBe('attachment');
    const photo = new URL(
      await store.presignGet('private/site_photo/2026/10/med_X.medium.webp', 60, {
        contentType: 'image/webp',
      }),
    );
    expect(photo.searchParams.get('response-content-type')).toBe('image/webp');
    expect(photo.searchParams.has('response-content-disposition')).toBe(false);
  });

  it('signs uploads and reads for the address clients reach, not the one core-api uses', async () => {
    const credentials = { accessKeyId: 'AKIDTEST', secretAccessKey: 'test-secret' };
    const inner = new S3Client({
      region: 'ap-south-1',
      credentials,
      endpoint: 'http://storage:9000',
      forcePathStyle: true,
    });
    const store = s3MediaStore({
      bucket: 'brand-media',
      publicBaseUrl: 'https://files.example/brand-media',
      client: inner,
      signer: new S3Client({
        region: 'ap-south-1',
        credentials,
        endpoint: 'https://files.example',
        forcePathStyle: true,
      }),
    });
    const read = new URL(await store.presignGet('private/kyc/med_X', 60));
    expect(read.origin).toBe('https://files.example');
    expect(read.pathname).toBe('/brand-media/private/kyc/med_X');
    const upload = await store.presignPut('private/kyc/med_X', 'image/jpeg', 10, 60);
    expect(new URL(upload.url).origin).toBe('https://files.example');
    // Without a public address the links are for the one core-api uses, as before.
    const same = s3MediaStore({ bucket: 'brand-media', publicBaseUrl: 'x', client: inner });
    expect(new URL(await same.presignGet('private/kyc/med_X', 60)).origin).toBe(
      'http://storage:9000',
    );
  });

  it('reads only the first bytes of an object to check what it is', async () => {
    const sent: GetObjectCommand[] = [];
    const client = {
      send: async (command: GetObjectCommand) => {
        sent.push(command);
        return { Body: { transformToByteArray: async () => new Uint8Array([0xff, 0xd8]) } };
      },
    } as unknown as S3Client;
    const store = s3MediaStore({ bucket: 'brand-media', publicBaseUrl: 'x', client });
    expect(await store.peek('private/site_photo/k', 16)).toEqual(new Uint8Array([0xff, 0xd8]));
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'brand-media',
      Key: 'private/site_photo/k',
      Range: 'bytes=0-15',
    });
  });
});

const endpoint = process.env.MEDIA_S3_TEST_ENDPOINT;
const bucket = process.env.MEDIA_S3_TEST_BUCKET ?? 'brand-media';

describe.skipIf(!endpoint)('S3 media store (LocalStack)', () => {
  const store = s3MediaStore({
    bucket,
    publicBaseUrl: `${endpoint}/${bucket}`,
    client: new S3Client({
      endpoint,
      forcePathStyle: true,
      region: 'ap-south-1',
      requestChecksumCalculation: 'WHEN_REQUIRED',
      // LocalStack checks signatures against its default key.
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    }),
  });
  const key = `private/attachment/2026/10/med_TEST${Date.now()}`;
  const body = new TextEncoder().encode('%PDF-1.4 test');

  it('signs a PUT that only accepts the signed size, then heads, reads and deletes', async () => {
    const signed = await store.presignPut(key, 'application/pdf', body.byteLength, 60);
    const wrongSize = await fetch(signed.url, {
      method: 'PUT',
      headers: { ...signed.headers, 'content-length': String(body.byteLength + 1) },
      body: new Uint8Array(body.byteLength + 1),
    });
    expect(wrongSize.ok).toBe(false);

    const put = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body });
    expect(put.status).toBe(200);
    expect(await store.head(key)).toEqual({
      sizeBytes: body.byteLength,
      contentType: 'application/pdf',
    });

    const read = await fetch(await store.presignGet(key, 60));
    expect(new Uint8Array(await read.arrayBuffer())).toEqual(body);

    await store.delete(key);
    expect(await store.head(key)).toBeUndefined();
    await store.delete(key);
  });

  it('puts and gets objects for the render job', async () => {
    await store.put(`${key}.html`, new TextEncoder().encode('<p>x</p>'), 'text/html');
    expect(new TextDecoder().decode(await store.get(`${key}.html`))).toBe('<p>x</p>');
    await store.delete(`${key}.html`);
  });
});
