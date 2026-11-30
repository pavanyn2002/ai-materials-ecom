// The image embeddings provider (docs/design/visual-search.md §6, ADR-0024 U3): an image's bytes
// in, a unit-length vector out. Search embeds every product's listing image and each query photo
// with the same provider, so the two compare by cosine similarity in OpenSearch's k-NN field.

/** The image types a provider reads, told apart by their first bytes, never by a stated type. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export interface ImageEmbeddings {
  /** `mock` or `bedrock`, for logs. */
  readonly name: string;
  /** Stored with every vector (V3): vectors of different models are never compared. */
  readonly model: string;
  /** The length of every vector it answers; the index's k-NN field is made with it. */
  readonly dimension: number;
  /**
   * A unit-length vector of `dimension` numbers for an image. Throws `ImageUnreadable` when the
   * bytes are not a readable JPEG, PNG or WebP; any other error is the provider failing.
   */
  embed(image: Uint8Array): Promise<number[]>;
}

/** The bytes are not an image a provider reads: the caller's fault, never retried. */
export class ImageUnreadable extends Error {
  override readonly name = 'ImageUnreadable';
}
