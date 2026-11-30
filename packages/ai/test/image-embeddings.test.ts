// Image embeddings (docs/design/visual-search.md §2, §6, §8): the mock is deterministic, an image
// is nearest to its own re-encoded copy and far from other colours and patterns; only JPEG, PNG and
// WebP are read, a pixel bomb is refused from its header; the Bedrock adapter's request and checks.
import type { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  bedrockImageEmbeddings,
  colourTextureFeatures,
  cosineSimilarity,
  imageDimensions,
  ImageUnreadable,
  jpegOf,
  MOCK_DIMENSION,
  MOCK_IMAGE_MODEL,
  mockImageEmbeddings,
  rasterOf,
  sniffImageType,
  TITAN_IMAGE_MODEL,
  toUnit,
  type BedrockInvoker,
} from '../src/image-embeddings';

type Pixel = (x: number, y: number) => readonly [number, number, number];

/** A PNG drawn pixel by pixel. */
async function png(width: number, height: number, pixel: Pixel): Promise<Uint8Array> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), (y * width + x) * 3);
  }
  const image = sharp(raw, { raw: { width, height, channels: 3 } });
  return new Uint8Array(await image.png().toBuffer());
}

/** The same picture as a phone would send it: smaller, lossy, another format. */
async function reencoded(image: Uint8Array, format: 'jpeg' | 'webp'): Promise<Uint8Array> {
  const resized = sharp(image).resize({ width: 150 });
  const out = format === 'jpeg' ? resized.jpeg({ quality: 80 }) : resized.webp({ quality: 80 });
  return new Uint8Array(await out.toBuffer());
}

/** Noise that is the same on every run: a hash of the pixel's place. */
const noise = (x: number, y: number) =>
  Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43_758.5453) % 1;

const PICTURES: Record<string, Pixel> = {
  redStripes: (x, y) => ((x + y) % 24 < 12 ? [200, 30, 30] : [240, 140, 40]),
  blueChecks: (x, y) => {
    const odd = (Math.floor(x / 20) + Math.floor(y / 20)) % 2 === 1;
    return odd ? [30, 60, 200] : [250, 250, 250];
  },
  greenNoise: (x, y) => {
    const v = noise(x, y);
    return [30 + v * 40, 120 + v * 100, 40 + v * 30];
  },
  greyGradient: (x) => [x, x, x],
  oakGrain: (x, y) => {
    const wave = Math.sin(y / 3 + Math.sin(x / 17) * 2);
    return [150 + wave * 30, 100 + wave * 20, 60 + wave * 10];
  },
};

async function pictures(): Promise<Record<string, Uint8Array>> {
  const drawn: Record<string, Uint8Array> = {};
  for (const [name, pixel] of Object.entries(PICTURES)) drawn[name] = await png(240, 240, pixel);
  return drawn;
}

const length = (v: readonly number[]) => Math.hypot(...v);

describe('the mock (§2)', () => {
  const mock = mockImageEmbeddings();

  it('answers 128 numbers of unit length, the same every time (V2)', async () => {
    const { redStripes } = await pictures();
    expect(mock).toMatchObject({ name: 'mock', model: MOCK_IMAGE_MODEL, dimension: 128 });
    const first = await mock.embed(redStripes!);
    const again = await mock.embed(new Uint8Array(redStripes!));
    expect(first).toHaveLength(MOCK_DIMENSION);
    expect(length(first)).toBeCloseTo(1, 4);
    expect(again).toEqual(first);
    // Six decimals, so the numbers survive JSON exactly; never -0.
    expect(first.every((v) => Number.isFinite(v) && Math.round(v * 1e6) / 1e6 === v)).toBe(true);
    expect(first.some((v) => Object.is(v, -0))).toBe(false);
  });

  it('finds each picture’s re-encoded copy nearest to it, other pictures far', async () => {
    const all = await pictures();
    const vectors: Record<string, number[]> = {};
    for (const [name, image] of Object.entries(all)) vectors[name] = await mock.embed(image);
    for (const [name, image] of Object.entries(all)) {
      for (const format of ['jpeg', 'webp'] as const) {
        const copy = await mock.embed(await reencoded(image, format));
        const scores = Object.entries(vectors)
          .map(([other, v]) => [other, cosineSimilarity(copy, v)] as const)
          .sort((a, b) => b[1] - a[1]);
        expect(scores[0]?.[0], `${name} as ${format}`).toBe(name);
        expect(scores[0]?.[1]).toBeGreaterThan(0.9);
        expect(scores[1]?.[1] ?? 0).toBeLessThan(scores[0]![1] - 0.1);
      }
    }
    expect(cosineSimilarity(vectors.redStripes!, vectors.blueChecks!)).toBeLessThan(0.5);
    expect(cosineSimilarity(vectors.greenNoise!, vectors.redStripes!)).toBeLessThan(0.5);
  });

  it('reads JPEG and WebP as well as PNG, and a flat or a grey picture', async () => {
    const { oakGrain } = await pictures();
    for (const format of ['jpeg', 'webp'] as const) {
      expect(await mock.embed(await reencoded(oakGrain!, format))).toHaveLength(MOCK_DIMENSION);
    }
    const flat = await png(10, 10, () => [128, 128, 128]);
    expect(length(await mock.embed(flat))).toBeCloseTo(1, 4);
    const greyRaw = sharp(Buffer.alloc(256, 90), { raw: { width: 16, height: 16, channels: 1 } });
    const grey = new Uint8Array(await greyRaw.png().toBuffer());
    expect(await mock.embed(grey)).toHaveLength(MOCK_DIMENSION);
  });

  it('measures a raster with one channel as grey', () => {
    const raster = { width: 4, height: 4, channels: 1, data: new Uint8Array(16).fill(200) };
    const v = colourTextureFeatures(raster);
    expect(v).toHaveLength(MOCK_DIMENSION);
    expect(length(v)).toBeCloseTo(1, 4);
  });
});

/** A PNG's signature and header for a size it does not have the pixels for. */
function bombHeader(width: number, height: number): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = (table[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01])),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

describe('what is read (V1, §7)', () => {
  it('tells JPEG, PNG and WebP by their first bytes and nothing else', async () => {
    const { redStripes } = await pictures();
    expect(sniffImageType(redStripes!)).toBe('image/png');
    expect(sniffImageType(await reencoded(redStripes!, 'jpeg'))).toBe('image/jpeg');
    expect(sniffImageType(await reencoded(redStripes!, 'webp'))).toBe('image/webp');
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(sniffImageType(svg)).toBeNull();
    expect(sniffImageType(new Uint8Array([0x89, 0x50]))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('RIFF0000WAVE'))).toBeNull();
  });

  it('refuses text, an SVG, a broken PNG and a pixel bomb as unreadable', async () => {
    const mock = mockImageEmbeddings();
    const refused = [
      new TextEncoder().encode('not an image at all'),
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]),
      bombHeader(10_000, 10_000),
    ];
    for (const bytes of refused) {
      await expect(mock.embed(bytes)).rejects.toBeInstanceOf(ImageUnreadable);
    }
    await expect(rasterOf(bombHeader(10_000, 10_000), 8)).rejects.toThrow(/could not be read/);
  });

  it('reads a size from the header alone, and refuses what is not an image', async () => {
    expect(await imageDimensions(await png(20, 10, () => [1, 2, 3]))).toEqual({
      width: 20,
      height: 10,
    });
    const words = new TextEncoder().encode('no image here');
    await expect(imageDimensions(words)).rejects.toBeInstanceOf(ImageUnreadable);
  });

  it('re-encodes as an upright JPEG no larger than asked', async () => {
    const { blueChecks } = await pictures();
    const out = await jpegOf(blueChecks!, 100);
    expect(sniffImageType(out)).toBe('image/jpeg');
    const meta = await sharp(out).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(100);
    const small = await png(20, 10, () => [1, 2, 3]);
    expect((await sharp(await jpegOf(small, 100)).metadata()).width).toBe(20);
  });
});

describe('vector arithmetic', () => {
  it('scales to unit length and never answers a zero vector', () => {
    expect(toUnit([3, 4])).toEqual([0.6, 0.8]);
    expect(toUnit([0, 0, 0])).toEqual([1, 0, 0]);
    expect(toUnit([-1e-9, 1])).toEqual([0, 1]);
    expect(Object.is(toUnit([-1e-9, 1])[0], -0)).toBe(false);
    expect(cosineSimilarity([1, 0], [0, 0])).toBe(0);
    expect(cosineSimilarity([1, 1], [2, 2])).toBeCloseTo(1, 10);
  });
});

describe('Bedrock (§6, Q3)', () => {
  /** Answers each command with `answer`, keeping what it was sent. */
  function fakeBedrock(answer: () => unknown) {
    const sent: { command: InvokeModelCommand; signal: AbortSignal | undefined }[] = [];
    const client: BedrockInvoker = {
      async send(command, options) {
        sent.push({ command, signal: options?.abortSignal });
        return { body: new TextEncoder().encode(JSON.stringify(answer())) };
      },
    };
    return { client, sent };
  }

  it('sends Titan a JPEG with the configured length and answers a unit vector', async () => {
    const { client, sent } = fakeBedrock(() => ({
      embedding: Array.from({ length: 256 }, (_, i) => i + 1),
    }));
    const titan = bedrockImageEmbeddings({ client });
    expect(titan).toMatchObject({ name: 'bedrock', model: TITAN_IMAGE_MODEL, dimension: 256 });
    const { oakGrain } = await pictures();
    const vector = await titan.embed(await reencoded(oakGrain!, 'webp'));
    expect(vector).toHaveLength(256);
    expect(length(vector)).toBeCloseTo(1, 4);

    expect(sent).toHaveLength(1);
    const input = sent[0]!.command.input;
    expect(input).toMatchObject({
      modelId: TITAN_IMAGE_MODEL,
      contentType: 'application/json',
      accept: 'application/json',
    });
    const body = JSON.parse(String(input.body)) as {
      inputImage: string;
      embeddingConfig: { outputEmbeddingLength: number };
    };
    expect(body.embeddingConfig).toEqual({ outputEmbeddingLength: 256 });
    expect(sniffImageType(Buffer.from(body.inputImage, 'base64'))).toBe('image/jpeg');
    expect(sent[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it('takes another model and length, and refuses an answer of the wrong shape', async () => {
    const { blueChecks } = await pictures();
    const short = fakeBedrock(() => ({ embedding: [1, 2, 3] }));
    const titan = bedrockImageEmbeddings({
      client: short.client,
      model: 'amazon.titan-embed-image-v2',
      dimension: 1024,
    });
    expect(titan).toMatchObject({ model: 'amazon.titan-embed-image-v2', dimension: 1024 });
    await expect(titan.embed(blueChecks!)).rejects.toThrow(/no embedding of 1024 numbers/);
    const garbled = bedrockImageEmbeddings({ client: fakeBedrock(() => 'not json').client });
    await expect(garbled.embed(blueChecks!)).rejects.toThrow(/no embedding/);
  });

  it('refuses an unreadable photo before sending anything', async () => {
    const { client, sent } = fakeBedrock(() => ({ embedding: [] }));
    const titan = bedrockImageEmbeddings({ client });
    await expect(titan.embed(new TextEncoder().encode('hello'))).rejects.toBeInstanceOf(
      ImageUnreadable,
    );
    expect(sent).toHaveLength(0);
  });

  it('builds the SDK client when none is given, calling nothing', () => {
    const titan = bedrockImageEmbeddings({ region: 'ap-south-1', dimension: 384 });
    expect(titan.dimension).toBe(384);
  });
});
