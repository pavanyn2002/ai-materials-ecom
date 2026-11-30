// The image embeddings provider the configuration names (docs/design/visual-search.md §6), and how
// product images are read for it. Used by the server and the rebuild command.
import {
  bedrockImageEmbeddings,
  mockImageEmbeddings,
  type ImageEmbeddings,
  type TitanDimension,
} from '@platform/ai/image-embeddings';
import type { Config } from './config';
import { mediaImageReader, type ProductVectors } from './image-vectors';

export function imageEmbeddingsFrom(config: Config): ImageEmbeddings | undefined {
  switch (config.IMAGE_EMBEDDINGS_PROVIDER) {
    case 'mock':
      return mockImageEmbeddings();
    case 'bedrock':
      return bedrockImageEmbeddings({
        region: config.IMAGE_EMBEDDINGS_REGION,
        model: config.IMAGE_EMBEDDINGS_MODEL,
        // The configuration allows only Titan's lengths.
        dimension: config.IMAGE_EMBEDDINGS_DIMENSION as TitanDimension,
      });
    default:
      return undefined;
  }
}

/** Vectors for product images, or none while the provider is off. */
export function productVectorsFrom(
  config: Config,
  onError: (error: unknown, productIds: readonly string[]) => void,
): ProductVectors | undefined {
  const embeddings = imageEmbeddingsFrom(config);
  // loadConfig requires the base URL whenever a provider is on.
  if (!embeddings || !config.MEDIA_PUBLIC_BASE_URL) return undefined;
  return { embeddings, read: mediaImageReader({ baseUrl: config.MEDIA_PUBLIC_BASE_URL }), onError };
}
