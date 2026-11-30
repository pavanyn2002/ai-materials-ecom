// The production provider (docs/design/visual-search.md §6, Q3): Amazon Titan Multimodal
// Embeddings G1 through Bedrock in ap-south-1 (D24: data stays in India, IAM, no new contract).
// Titan reads JPEG and PNG only and catalogue variants are WebP, so every image is re-encoded as a
// JPEG of at most 1,024 px first; the answer is checked and scaled to unit length. Unused locally.
import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import { jpegOf } from './decode';
import { toUnit } from './features';
import type { ImageEmbeddings } from './types';

export const TITAN_IMAGE_MODEL = 'amazon.titan-embed-image-v1';
/** The lengths Titan answers (`embeddingConfig.outputEmbeddingLength`). */
export const TITAN_DIMENSIONS = [256, 384, 1024] as const;
export type TitanDimension = (typeof TITAN_DIMENSIONS)[number];

/** The longer side an image is sent at: enough for a product photo, well inside Titan's limits. */
export const BEDROCK_MAX_SIDE = 1_024;
const TIMEOUT_MS = 10_000;

/** The one call the adapter makes; the SDK's client, or a stand-in in tests. */
export interface BedrockInvoker {
  send(
    command: InvokeModelCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<{ body?: Uint8Array | undefined }>;
}

const TitanAnswer = z.object({ embedding: z.array(z.number().finite()) });

export interface BedrockImageEmbeddingsOptions {
  region?: string;
  model?: string;
  dimension?: TitanDimension;
  client?: BedrockInvoker;
  timeoutMs?: number;
}

/** The SDK's client: one retry, as the AI gateway's adapters; credentials from the task role. */
function sdkClient(region = 'ap-south-1'): BedrockInvoker {
  return new BedrockRuntimeClient({ region, maxAttempts: 2 }) as unknown as BedrockInvoker;
}

export function bedrockImageEmbeddings(
  options: BedrockImageEmbeddingsOptions = {},
): ImageEmbeddings {
  const model = options.model ?? TITAN_IMAGE_MODEL;
  const dimension = options.dimension ?? 256;
  const client = options.client ?? sdkClient(options.region);
  return {
    name: 'bedrock',
    model,
    dimension,
    async embed(image) {
      // A photo that cannot be read is refused here, before anything is sent.
      const jpeg = await jpegOf(image, BEDROCK_MAX_SIDE);
      const command = new InvokeModelCommand({
        modelId: model,
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify({
          inputImage: Buffer.from(jpeg).toString('base64'),
          embeddingConfig: { outputEmbeddingLength: dimension },
        }),
      });
      const res = await client.send(command, {
        abortSignal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
      const text = new TextDecoder().decode(res.body ?? new Uint8Array());
      let parsed: z.infer<typeof TitanAnswer> | undefined;
      try {
        parsed = TitanAnswer.parse(JSON.parse(text));
      } catch {
        parsed = undefined;
      }
      if (!parsed || parsed.embedding.length !== dimension) {
        throw new Error(`Bedrock ${model} answered no embedding of ${dimension} numbers`);
      }
      return toUnit(parsed.embedding);
    },
  };
}
