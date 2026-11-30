// Media jobs (docs/design/media.md §5, §6): image variants and PDF rendering. Both write only to
// the keys core-api chose, then call core-api to record the result. A repeated delivery finds its
// output already stored and records it again, which core-api treats as a no-op.
import { createHash } from 'node:crypto';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { parseEvent } from '@platform/contracts';
import sharp from 'sharp';
import { zip, type ZipEntry } from './zip';

/** The few storage operations the jobs need. */
export interface JobStore {
  get(key: string): Promise<Uint8Array>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

/**
 * An image's measurements (listing-extraction.md §6): its upright size and how sharp it is, for
 * core-api's listing checks. core-api holds the thresholds; the job only measures.
 */
export interface ImageQuality {
  width: number;
  height: number;
  /** The variance of the Laplacian of the image in grey at SHARPNESS_WIDTH: near 0 when blurred. */
  sharpness: number;
}

/** What core-api records; the server wires these to its internal routes. */
export interface MediaRecorder {
  variantsReady(mediaId: string, quality?: ImageQuality): Promise<void>;
  documentRendered(mediaId: string, sha256: string): Promise<void>;
}

export type HtmlToPdf = (html: string) => Promise<Uint8Array>;

export const VARIANT_WIDTHS = { thumb: 320, medium: 1280 } as const;

export function s3JobStore(bucket: string, client?: S3Client): JobStore {
  const s3 =
    client ??
    new S3Client({
      forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL_S3),
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  return {
    async get(key) {
      const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return out.Body ? await out.Body.transformToByteArray() : new Uint8Array();
    },
    async put(key, body, contentType) {
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
    async exists(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        if ((error as { name?: string }).name === 'NotFound') return false;
        throw error;
      }
    },
  };
}

/**
 * The largest image the job decodes (R1-52): a small file claiming huge dimensions is refused from
 * its header, before it can take the worker's memory. 48-megapixel phone cameras (8064 × 6048)
 * fit; sharp's own default is about 268 megapixels.
 */
export const MAX_INPUT_PIXELS = 50_000_000;

/** Auto-rotated, resized WebP. sharp drops all metadata unless asked, so EXIF and GPS never reach a variant (I5). */
export async function makeVariant(original: Uint8Array, width: number): Promise<Uint8Array> {
  const out = await sharp(original, { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  return new Uint8Array(out);
}

/** The width an image is measured at, so sharpness compares across cameras. */
export const SHARPNESS_WIDTH = 512;

/**
 * The variance of the 4-neighbour Laplacian over a greyscale image's inner pixels (one byte a
 * pixel, row by row): a steady blur estimate, since edges make it large and blur flattens them.
 */
export function laplacianVariance(pixels: Uint8Array, width: number, height: number): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSquares = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = y * width + x;
      const value =
        pixels[at - width]! +
        pixels[at + width]! +
        pixels[at - 1]! +
        pixels[at + 1]! -
        4 * pixels[at]!;
      sum += value;
      sumSquares += value * value;
      n += 1;
    }
  }
  const mean = sum / n;
  return Math.round((sumSquares / n - mean * mean) * 100) / 100;
}

/** An image's upright size (EXIF orientations 5 to 8 turn it a quarter) and its sharpness. */
export async function imageQuality(original: Uint8Array): Promise<ImageQuality> {
  const options = { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS } as const;
  const meta = await sharp(original, options).metadata();
  const turned = (meta.orientation ?? 1) >= 5;
  const width = (turned ? meta.height : meta.width) ?? 0;
  const height = (turned ? meta.width : meta.height) ?? 0;
  const { data, info } = await sharp(original, options)
    .rotate()
    .resize({ width: SHARPNESS_WIDTH, withoutEnlargement: true })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Greyscale may still carry an alpha channel: keep the first of each pixel's channels.
  const grey =
    info.channels === 1
      ? new Uint8Array(data)
      : Uint8Array.from({ length: info.width * info.height }, (_, i) => data[i * info.channels]!);
  return { width, height, sharpness: laplacianVariance(grey, info.width, info.height) };
}

export const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface MediaJobDeps {
  store: JobStore;
  recorder: MediaRecorder;
  htmlToPdf: HtmlToPdf;
}

/** Handles one queue message; anything that is not a media event is ignored. */
export async function handleMediaMessage(deps: MediaJobDeps, raw: unknown): Promise<void> {
  const parsed = parseEvent(raw);
  // An unknown or malformed message is a producer bug; throwing sends it to the DLQ.
  if (!parsed.ok) throw new Error(`${parsed.error}: ${String(parsed.type)}`);
  const event = parsed.event;

  if (event.type === 'media.object.uploaded.v1') {
    const { mediaId, storageKey, variantKeys } = event.data;
    const missing = (
      await Promise.all(
        (Object.keys(VARIANT_WIDTHS) as (keyof typeof VARIANT_WIDTHS)[]).map(async (name) =>
          (await deps.store.exists(variantKeys[name])) ? undefined : name,
        ),
      )
    ).filter((name) => name !== undefined);
    // The original is read on every delivery: its measurements go with the variants.
    const original = await deps.store.get(storageKey);
    for (const name of missing) {
      await deps.store.put(
        variantKeys[name],
        await makeVariant(original, VARIANT_WIDTHS[name]),
        'image/webp',
      );
    }
    // A measurement that fails never holds the variants back (listing-extraction.md L4).
    const quality = await imageQuality(original).catch(() => undefined);
    await deps.recorder.variantsReady(mediaId, quality);
    return;
  }

  if (event.type === 'media.document.requested.v1') {
    const { mediaId, storageKey, htmlKey } = event.data;
    let pdf: Uint8Array;
    if (await deps.store.exists(storageKey)) pdf = await deps.store.get(storageKey);
    else {
      const html = new TextDecoder().decode(await deps.store.get(htmlKey));
      pdf = await deps.htmlToPdf(html);
      await deps.store.put(storageKey, pdf, 'application/pdf');
    }
    await deps.recorder.documentRendered(mediaId, sha256Hex(pdf));
    return;
  }

  if (event.type === 'media.bundle.requested.v1') {
    const { mediaId, storageKey, partKeys } = event.data;
    const bundle = (await deps.store.exists(storageKey))
      ? await deps.store.get(storageKey)
      : await writeBundle(deps.store, storageKey, partKeys, new Date(event.occurredAt));
    await deps.recorder.documentRendered(mediaId, sha256Hex(bundle));
  }
}

/** What the export's README says (data-rights.md Q3): plain words, no personal data. */
export const BUNDLE_README = [
  'Your data',
  '',
  'This archive holds what our platform keeps about you, as asked from your account.',
  'Each JSON file is one part of the platform: your account and sign-in (identity.json),',
  'payments and invoices (payments.json), messages (comms.json) and each area of the',
  'service (core-api.*.json). In each file, "records" lists your rows by kind.',
  'Files you uploaded are listed by id, purpose and date; download them from your account.',
  'Some records are kept for the years a law requires; your account page says which.',
  '',
].join('\n');

/** Where core-api stages export parts, and what a part may be called (data-rights.md §5). */
const STAGED_PREFIX = 'private/data_export/staging/';
const PART_FILE = /^[a-z][a-z0-9.-]{0,80}\.json$/;

/** Only staged parts under their own names: an event naming any other key is refused. */
function checkedParts(partKeys: Record<string, string>): [string, string][] {
  const parts = Object.entries(partKeys);
  for (const [name, key] of parts) {
    if (!PART_FILE.test(name) || !key.startsWith(STAGED_PREFIX) || key.includes('..')) {
      throw new Error('bundle part refused: not a staged export part');
    }
  }
  return parts.sort(([a], [b]) => a.localeCompare(b));
}

/**
 * A person's export as one zip (data-rights.md §5): the README and each staged part, in name
 * order, dated when it was asked for, so a repeated delivery writes the same archive.
 */
async function writeBundle(
  store: JobStore,
  storageKey: string,
  partKeys: Record<string, string>,
  at: Date,
): Promise<Uint8Array> {
  const entries: ZipEntry[] = [
    { name: 'README.txt', data: new TextEncoder().encode(BUNDLE_README) },
  ];
  for (const [name, key] of checkedParts(partKeys)) {
    entries.push({ name, data: await store.get(key) });
  }
  const bundle = zip(entries, at);
  await store.put(storageKey, bundle, 'application/zip');
  return bundle;
}
