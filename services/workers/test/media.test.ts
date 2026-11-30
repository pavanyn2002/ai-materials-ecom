// Media jobs (docs/design/media.md §5, §8): variants carry no EXIF or GPS, a repeated delivery is
// recorded again without rework, and PDFs render offline with their hash recorded.
import { existsSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import {
  handleMediaMessage,
  imageQuality,
  laplacianVariance,
  makeVariant,
  MAX_INPUT_PIXELS,
  s3JobStore,
  sha256Hex,
  type JobStore,
} from '../src/media';
import { chromiumPdf } from '../src/pdf';

const KEY = 'private/site_photo/2026/10/med_01M4T000000000000000000PHO';
const MEDIA_ID = 'med_01M4T000000000000000000PHO';

function memoryStore(): JobStore & { objects: Map<string, Uint8Array>; puts: string[] } {
  const objects = new Map<string, Uint8Array>();
  const puts: string[] = [];
  return {
    objects,
    puts,
    async get(key) {
      const body = objects.get(key);
      if (!body) throw new Error(`no object ${key}`);
      return body;
    },
    async put(key, body) {
      puts.push(key);
      objects.set(key, body);
    },
    exists: async (key) => objects.has(key),
  };
}

function recorder() {
  const calls: string[] = [];
  return {
    calls,
    variantsReady: async (id: string) => void calls.push(`variants:${id}`),
    documentRendered: async (id: string, sha: string) => void calls.push(`rendered:${id}:${sha}`),
  };
}

const envelope = (type: string, data: Record<string, unknown>) => ({
  id: 'evt_01M4T0000000000000000000EV',
  type,
  occurredAt: '2026-10-13T06:00:00.000Z',
  producer: 'core-api',
  data,
});

/** A 2000×1500 JPEG with EXIF camera data and a GPS position, like a phone photo. */
async function phonePhoto(): Promise<Uint8Array> {
  const jpeg = await sharp({
    create: { width: 2000, height: 1500, channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .jpeg()
    .withExif({
      IFD0: { Make: 'PhoneCo', Model: 'Phone 1' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '12/1 58/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '77/1 35/1 0/1',
      },
    })
    .toBuffer();
  const meta = await sharp(jpeg).metadata();
  expect(meta.exif).toBeDefined();
  return new Uint8Array(jpeg);
}

/** A PNG with just a header claiming these dimensions, and an empty image. */
function pngHeader(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth; colour type 0 (greyscale)
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.alloc(10))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

describe('image variants', () => {
  it('resizes to WebP and drops EXIF and GPS', async () => {
    const variant = await makeVariant(await phonePhoto(), 320);
    const meta = await sharp(variant).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 320, height: 240 });
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
  });

  it('refuses an image over the pixel limit before decoding it (R1-52)', async () => {
    // 68 bytes that claim 10000 × 6000 pixels: a decompression bomb's header.
    await expect(makeVariant(pngHeader(10_000, 6_000), 320)).rejects.toThrow(/pixel limit/);
    // A 48-megapixel phone camera (8064 × 6048) still gets its variants.
    expect(MAX_INPUT_PIXELS).toBeGreaterThanOrEqual(8064 * 6048);
    expect(MAX_INPUT_PIXELS).toBeLessThan(10_000 * 6_000);
  });

  it('writes both variants at the keys core-api chose, and only once across redeliveries', async () => {
    const store = memoryStore();
    store.objects.set(KEY, await phonePhoto());
    const rec = recorder();
    const message = envelope('media.object.uploaded.v1', {
      mediaId: MEDIA_ID,
      purpose: 'site_photo',
      contentType: 'image/jpeg',
      storageKey: KEY,
      variantKeys: { thumb: `${KEY}.thumb.webp`, medium: `${KEY}.medium.webp` },
    });
    await handleMediaMessage(
      { store, recorder: rec, htmlToPdf: async () => new Uint8Array() },
      message,
    );
    await handleMediaMessage(
      { store, recorder: rec, htmlToPdf: async () => new Uint8Array() },
      message,
    );
    expect(store.puts).toEqual([`${KEY}.thumb.webp`, `${KEY}.medium.webp`]);
    expect((await sharp(store.objects.get(`${KEY}.medium.webp`)).metadata()).width).toBe(1280);
    expect(rec.calls).toEqual([`variants:${MEDIA_ID}`, `variants:${MEDIA_ID}`]);
  });

  it('sends unknown or malformed messages to the dead-letter path', async () => {
    const deps = {
      store: memoryStore(),
      recorder: recorder(),
      htmlToPdf: async () => new Uint8Array(),
    };
    await expect(handleMediaMessage(deps, { type: 'nope' })).rejects.toThrow(/UNKNOWN_EVENT_TYPE/);
    await expect(
      handleMediaMessage(deps, envelope('media.object.uploaded.v1', { mediaId: 'x' })),
    ).rejects.toThrow(/INVALID_EVENT/);
  });
});

/** A greyscale checkerboard of 8-pixel squares: every square's edge is sharp. */
async function checkerboard(width: number, height: number): Promise<Uint8Array> {
  const pixels = Buffer.alloc(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      pixels[y * width + x] = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? 0 : 255;
    }
  }
  return new Uint8Array(
    await sharp(pixels, { raw: { width, height, channels: 1 } })
      .png()
      .toBuffer(),
  );
}

describe('image measurements (listing-extraction.md §6)', () => {
  it('scores a flat or blurred picture near 0 and a crisp one high', async () => {
    const flat = await imageQuality(await phonePhoto());
    expect(flat).toMatchObject({ width: 2000, height: 1500 });
    expect(flat.sharpness).toBeLessThan(1);
    const crisp = await checkerboard(1024, 768);
    const measured = await imageQuality(crisp);
    expect(measured.width).toBe(1024);
    expect(measured.sharpness).toBeGreaterThan(1000);
    const blurred = new Uint8Array(await sharp(crisp).blur(12).png().toBuffer());
    expect((await imageQuality(blurred)).sharpness).toBeLessThan(measured.sharpness / 10);
  });

  it('measures a phone photo upright when its EXIF says it was turned', async () => {
    const turned = new Uint8Array(
      await sharp({
        create: { width: 1200, height: 800, channels: 3, background: { r: 9, g: 9, b: 9 } },
      })
        .jpeg()
        .withMetadata({ orientation: 6 })
        .toBuffer(),
    );
    expect(await imageQuality(turned)).toMatchObject({ width: 800, height: 1200 });
  });

  it('computes the Laplacian variance of the inner pixels', () => {
    // A single bright pixel in a 3×3 image: one inner pixel, Laplacian -4 × 9 = -36, variance 0.
    expect(laplacianVariance(new Uint8Array([0, 0, 0, 0, 9, 0, 0, 0, 0]), 3, 3)).toBe(0);
    // Two inner pixels, 10 and -40: mean -15, variance 625.
    const row = new Uint8Array([0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0]);
    expect(laplacianVariance(row, 4, 3)).toBe(625);
    expect(laplacianVariance(new Uint8Array(4), 2, 2)).toBe(0);
  });

  it('sends the measurements with the variants', async () => {
    const store = memoryStore();
    store.objects.set(KEY, await checkerboard(640, 480));
    const sent: unknown[] = [];
    const message = envelope('media.object.uploaded.v1', {
      mediaId: MEDIA_ID,
      purpose: 'product_photo',
      contentType: 'image/png',
      storageKey: KEY,
      variantKeys: { thumb: `${KEY}.thumb.webp`, medium: `${KEY}.medium.webp` },
    });
    const rec = {
      variantsReady: async (_id: string, quality?: unknown) => void sent.push(quality),
      documentRendered: async () => undefined,
    };
    await handleMediaMessage(
      { store, recorder: rec, htmlToPdf: async () => new Uint8Array() },
      message,
    );
    expect(sent[0]).toMatchObject({ width: 640, height: 480, sharpness: expect.any(Number) });
  });
});

describe('documents', () => {
  it('renders once, stores the PDF, and records its hash on every delivery', async () => {
    const store = memoryStore();
    const docKey = 'private/generated_pdf/2026/10/med_01M4T000000000000000000DOC';
    store.objects.set(`${docKey}.html`, new TextEncoder().encode('<h1>Quote</h1>'));
    const rec = recorder();
    let renders = 0;
    const htmlToPdf = async (html: string) => {
      renders += 1;
      return new TextEncoder().encode(`%PDF-1.7 ${html}`);
    };
    const message = envelope('media.document.requested.v1', {
      mediaId: 'med_01M4T000000000000000000DOC',
      storageKey: docKey,
      htmlKey: `${docKey}.html`,
    });
    await handleMediaMessage({ store, recorder: rec, htmlToPdf }, message);
    await handleMediaMessage({ store, recorder: rec, htmlToPdf }, message);
    const sha = sha256Hex(store.objects.get(docKey) as Uint8Array);
    expect(renders).toBe(1);
    expect(rec.calls).toEqual([
      `rendered:med_01M4T000000000000000000DOC:${sha}`,
      `rendered:med_01M4T000000000000000000DOC:${sha}`,
    ]);
  });
});

// Needs Playwright's Chromium (`pnpm --filter @app/ops exec playwright install chromium`).
const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!hasChromium)('Chromium rendering', () => {
  const pdf = chromiumPdf();
  afterAll(() => pdf.close());

  it('renders HTML to a PDF, runs no script and fetches nothing', { timeout: 60_000 }, async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits += 1;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const bytes = await pdf.htmlToPdf(
        `<html><head><link rel="stylesheet" href="http://127.0.0.1:${port}/x.css"></head><body><h1>Invoice</h1><img src="http://127.0.0.1:${port}/beacon.png"><script>fetch("http://127.0.0.1:${port}/js")</script></body></html>`,
      );
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
      expect(bytes.byteLength).toBeGreaterThan(500);
      expect(hits).toBe(0);
    } finally {
      server.close();
    }
  });

  it('launches Chromium again once the last one has gone', { timeout: 60_000 }, async () => {
    await pdf.htmlToPdf('<p>Before</p>');
    // As a crash or the memory killer would end it, under a renderer that keeps running.
    await pdf.close();
    const bytes = await pdf.htmlToPdf('<p>After</p>');
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
  });
});

describe('S3 job store', () => {
  it('gets, puts and checks objects in the media bucket', async () => {
    const s3 = mockClient(S3Client);
    const store = s3JobStore('brand-media', s3 as unknown as S3Client);
    // The store only reads bodies through transformToByteArray().
    s3.on(GetObjectCommand).resolves({
      Body: { transformToByteArray: async () => new TextEncoder().encode('original') } as never,
    });
    s3.on(PutObjectCommand).resolves({});
    s3.on(HeadObjectCommand, { Key: 'there' }).resolves({});
    s3.on(HeadObjectCommand, { Key: 'missing' }).rejects(
      Object.assign(new Error('nf'), { name: 'NotFound' }),
    );
    s3.on(HeadObjectCommand, { Key: 'broken' }).rejects(new Error('access denied'));

    expect(new TextDecoder().decode(await store.get('k'))).toBe('original');
    await store.put('k.webp', new Uint8Array([1]), 'image/webp');
    expect(s3.commandCalls(PutObjectCommand)[0]?.args[0].input).toMatchObject({
      Bucket: 'brand-media',
      Key: 'k.webp',
      ContentType: 'image/webp',
    });
    expect(await store.exists('there')).toBe(true);
    expect(await store.exists('missing')).toBe(false);
    await expect(store.exists('broken')).rejects.toThrow(/access denied/);
    s3.on(GetObjectCommand).resolves({});
    expect(await store.get('empty')).toEqual(new Uint8Array());
  });
});
