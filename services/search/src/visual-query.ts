// Search by photo (docs/design/visual-search.md §4, §5, V1, V4): a visitor's photo embedded by the
// provider in force and its nearest offered products found with the shop's filters. The photo is
// only ever in memory: the route zeroes its buffer when the request ends, and nothing here keeps,
// logs or returns it or its vector. A photo over 2,048 px on a side is refused from its header
// before anything is decoded, and at most three are embedded at once in a process (§7).
import {
  imageDimensions,
  ImageUnreadable,
  type ImageEmbeddings,
} from '@platform/ai/image-embeddings';
import { AppError, isAppError } from '@platform/kernel';
import { MAX_PHOTO_EMBEDS, MAX_PHOTO_SIDE } from './photo-limits';
import {
  photoSearchUnavailable,
  type SearchResult,
  type SimilarParams,
  type SimilarProducts,
} from './query';

const unreadable = () =>
  new AppError(
    'PHOTO_UNREADABLE',
    422,
    'The photo could not be read. Send a JPEG, PNG or WebP photo.',
  );

const tooLarge = () =>
  new AppError(
    'PHOTO_TOO_LARGE',
    413,
    `The photo is over ${MAX_PHOTO_SIDE} px on a side. Send a smaller one.`,
  );

const busy = () =>
  new AppError('PHOTO_SEARCH_BUSY', 503, 'Search by photo is busy. Try again in a moment.');

export function photoSearch(deps: {
  /** None while the provider is off: every photo search is then unavailable. */
  embeddings?: ImageEmbeddings | undefined;
  similar: SimilarProducts;
  /** The provider failing on a photo; logged by the server without the photo. */
  onError?: ((error: unknown) => void) | undefined;
  /** Photos embedded at once; more are turned away rather than queued. */
  maxEmbeds?: number | undefined;
}) {
  const limit = deps.maxEmbeds ?? MAX_PHOTO_EMBEDS;
  let embedding = 0;

  /** The photo's vector: its size checked from the header, then decoded by the provider. */
  async function embed(embeddings: ImageEmbeddings, photo: Uint8Array): Promise<number[]> {
    try {
      const { width, height } = await imageDimensions(photo);
      if (Math.max(width, height) > MAX_PHOTO_SIDE) throw tooLarge();
      return await embeddings.embed(photo);
    } catch (error) {
      if (isAppError(error)) throw error;
      if (error instanceof ImageUnreadable) throw unreadable();
      deps.onError?.(error);
      throw photoSearchUnavailable();
    }
  }

  return async function searchByPhoto(
    photo: Uint8Array,
    params: SimilarParams,
  ): Promise<SearchResult> {
    const { embeddings } = deps;
    if (!embeddings) throw photoSearchUnavailable();
    if (embedding >= limit) throw busy();
    embedding += 1;
    let vector: number[];
    try {
      vector = await embed(embeddings, photo);
    } finally {
      embedding -= 1;
    }
    return deps.similar(vector, embeddings.model, params);
  };
}

export type PhotoSearch = ReturnType<typeof photoSearch>;
