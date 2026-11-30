// @platform/ai/image-embeddings: image embeddings for visual search (docs/design/visual-search.md,
// ADR-0024 U3). A subpath of its own, so the gateway's users never load the image library.
export * from './types';
export { imageDimensions, jpegOf, MAX_INPUT_PIXELS, rasterOf, sniffImageType } from './decode';
export {
  colourTextureFeatures,
  cosineSimilarity,
  MOCK_DIMENSION,
  MOCK_SIZE,
  toUnit,
  type Raster,
} from './features';
export { MOCK_IMAGE_MODEL, mockImageEmbeddings } from './mock';
export {
  BEDROCK_MAX_SIDE,
  bedrockImageEmbeddings,
  TITAN_DIMENSIONS,
  TITAN_IMAGE_MODEL,
  type BedrockImageEmbeddingsOptions,
  type BedrockInvoker,
  type TitanDimension,
} from './bedrock';
