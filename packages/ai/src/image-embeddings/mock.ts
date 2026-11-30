// The provider for local development and CI (T7; docs/design/visual-search.md §2): no network, the
// same vector for the same pixels, colour and texture features standing in for a learnt model.
import { rasterOf } from './decode';
import { colourTextureFeatures, MOCK_DIMENSION, MOCK_SIZE } from './features';
import type { ImageEmbeddings } from './types';

export const MOCK_IMAGE_MODEL = 'mock-colour-texture-v1';

export function mockImageEmbeddings(): ImageEmbeddings {
  return {
    name: 'mock',
    model: MOCK_IMAGE_MODEL,
    dimension: MOCK_DIMENSION,
    async embed(image) {
      return colourTextureFeatures(await rasterOf(image, MOCK_SIZE));
    },
  };
}
