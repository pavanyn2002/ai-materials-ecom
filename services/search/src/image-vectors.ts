// Product image vectors (docs/design/visual-search.md §5, V2–V6): after a page of documents is
// written, each product whose stored document shows its image without a vector of that image and
// the model in force gets one, computed from the image's bytes, in every index taking writes. A
// product whose image did not change keeps its vector through the catalogue write and costs
// nothing. A vector that cannot be computed or written never fails the indexing (V6).
import type { ImageEmbeddings } from '@platform/ai/image-embeddings';
import type { SearchDocument } from './documents';
import type { DocumentImage, ProductIndex, VectorWrite } from './product-index';

/** Reads an image's bytes by its URL. */
export type ImageReader = (url: string) => Promise<Uint8Array>;

/** As Media's largest catalogue image (media.md §2.1). */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const READ_TIMEOUT_MS = 10_000;
/** Images read and embedded at once. */
const CONCURRENCY = 4;

/**
 * Media's public images only (V5): a URL under `baseUrl`, read within 10 seconds, at most 10 MB,
 * without following a redirect elsewhere.
 */
export function mediaImageReader(options: {
  baseUrl: string;
  fetch?: typeof fetch;
  maxBytes?: number;
  timeoutMs?: number;
}): ImageReader {
  const base = `${options.baseUrl.replace(/\/+$/, '')}/`;
  const send = options.fetch ?? fetch;
  const max = options.maxBytes ?? MAX_IMAGE_BYTES;
  return async (url) => {
    // Compared as the URL parser writes it, so `..` cannot step outside the base.
    if (!url.startsWith(base) || !new URL(url).href.startsWith(base)) {
      throw new Error('the image is not under the media base URL');
    }
    const res = await send(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? READ_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`the image answered HTTP ${res.status}`);
    if (Number(res.headers.get('content-length') ?? 0) > max) {
      throw new Error('the image is over the size limit');
    }
    return readCapped(res.body, max);
  };
}

/** A body read to its end, refused as soon as it passes `max` bytes. */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = body?.getReader();
  for (;;) {
    const chunk = reader ? await reader.read() : { done: true as const, value: undefined };
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > max) {
      await reader?.cancel().catch(() => undefined);
      throw new Error('the image is over the size limit');
    }
    parts.push(chunk.value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/** What the indexer needs to give products their vectors. */
export interface ProductVectors {
  embeddings: ImageEmbeddings;
  read: ImageReader;
  /** Products left without a vector this time, and why (V6); logged by the server. */
  onError?: ((error: unknown, productIds: readonly string[]) => void) | undefined;
}

/** The image a vector is computed from: the 1,280 px variant, else the original. */
export const vectorSource = (image: DocumentImage) => image.medium ?? image.url;

export interface VectorCounts {
  /** Vectors written, counted per index. */
  written: number;
  /** Products whose vector could not be computed. */
  failed: number;
}

type Subject = Pick<SearchDocument, 'id' | 'image'>;
type WithImage = Subject & { image: DocumentImage };

/** Gives documents their vectors: in `to` (a rebuild's index), else every index taking writes. */
export type EnsureVectors = (
  documents: readonly Subject[],
  options?: { to?: string },
) => Promise<VectorCounts>;

export function vectorIndexer(index: ProductIndex, vectors: ProductVectors): EnsureVectors {
  const model = vectors.embeddings.model;

  async function compute(subject: WithImage): Promise<number[] | null> {
    try {
      const bytes = await vectors.read(vectorSource(subject.image));
      return await vectors.embeddings.embed(bytes);
    } catch (error) {
      vectors.onError?.(error, [subject.id]);
      return null;
    }
  }

  /** The indexes, by product, whose document shows its image without a vector of it (V3). */
  async function lacking(subjects: readonly WithImage[], targets: readonly string[]) {
    const out = new Map<string, string[]>();
    const ids = subjects.map((subject) => subject.id);
    for (const target of targets) {
      const held = await index.vectorState(target, ids);
      for (const subject of subjects) {
        const state = held.get(subject.id);
        // Not there, or showing a newer image: that document's own write gives it its vector.
        if (!state || state.imageId !== subject.image.id) continue;
        if (state.media === subject.image.id && state.model === model) continue;
        out.set(subject.id, [...(out.get(subject.id) ?? []), target]);
      }
    }
    return out;
  }

  return async function ensureVectors(documents, options = {}) {
    const subjects = documents.filter((d): d is WithImage => d.image !== null);
    if (subjects.length === 0) return { written: 0, failed: 0 };
    try {
      // An index made before vectors takes none (its mapping is strict): skipped, not a failure.
      const aliases = options.to ? [options.to] : await index.writeAliases();
      const targets: string[] = [];
      for (const alias of aliases) if (await index.takesVectors(alias)) targets.push(alias);
      if (targets.length === 0) return { written: 0, failed: 0 };
      const missing = await lacking(subjects, targets);
      const todo = subjects.filter((subject) => missing.has(subject.id));
      const writes: VectorWrite[] = [];
      let failed = 0;
      for (let i = 0; i < todo.length; i += CONCURRENCY) {
        const batch = todo.slice(i, i + CONCURRENCY);
        const computed = await Promise.all(batch.map(compute));
        batch.forEach((subject, k) => {
          const vector = computed[k];
          if (!vector) {
            failed += 1;
            return;
          }
          const write = { productId: subject.id, mediaId: subject.image.id, model, vector };
          for (const target of missing.get(subject.id) ?? []) writes.push({ ...write, target });
        });
      }
      const { applied } = await index.putVectors(writes);
      return { written: applied, failed };
    } catch (error) {
      // OpenSearch refused the look-up or the writes, or was down: V6.
      vectors.onError?.(
        error,
        subjects.map((subject) => subject.id),
      );
      return { written: 0, failed: subjects.length };
    }
  };
}
