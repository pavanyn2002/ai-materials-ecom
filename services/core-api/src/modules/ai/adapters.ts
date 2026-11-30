// AI and speech-to-text adapters this release ships (docs/design/ai-gateway.md §6, D24;
// ai-quote-drafts.md §6; adaptability.md §8): Claude through Anthropic's API or Amazon Bedrock,
// and the mocks (refused in production). AI_PROVIDER and TRANSCRIPTION_PROVIDER stay the defaults
// while no provider instance is in force; AI that is `off` here stays off (its purposes are
// unavailable, not switched).
import {
  anthropicAiProvider,
  bedrockAiProvider,
  mockAiProvider,
  mockTranscription,
  type AiProvider,
  type Transcription,
} from '@platform/ai';
import { defineAdapter, ProviderTestError } from '@platform/kernel/providers';
import { z } from 'zod';

const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models?limit=1';
const ANTHROPIC_VERSION = '2023-06-01';

export const AI_ADAPTERS = [
  defineAdapter({
    kind: 'ai',
    name: 'mock',
    label: 'Mock AI',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: false,
    production: false,
    capabilities: [],
    create: (): AiProvider => mockAiProvider(),
    async test() {},
  }),
  defineAdapter({
    kind: 'ai',
    name: 'anthropic',
    label: 'Claude (Anthropic API)',
    configSchema: z.strictObject({}),
    secretNames: ['ANTHROPIC_API_KEY'],
    webhooks: false,
    production: true,
    capabilities: ['vision', 'documents'],
    create: ({ secrets }): AiProvider =>
      anthropicAiProvider({ apiKey: secrets.ANTHROPIC_API_KEY ?? '' }),
    // The models list: the key's check, with no prompt and no cost. Its body is never read.
    async test({ secrets, signal }) {
      let response: Response;
      try {
        response = await fetch(ANTHROPIC_MODELS_URL, {
          headers: {
            'x-api-key': secrets.ANTHROPIC_API_KEY ?? '',
            'anthropic-version': ANTHROPIC_VERSION,
          },
          signal,
        });
      } catch {
        throw new ProviderTestError('unreachable');
      }
      if (response.status === 401 || response.status === 403) {
        throw new ProviderTestError('credentials_refused');
      }
      if (!response.ok) throw new ProviderTestError('unexpected_answer');
    },
  }),
  defineAdapter({
    kind: 'ai',
    name: 'bedrock',
    label: 'Claude (Amazon Bedrock)',
    configSchema: z.strictObject({
      region: z
        .string()
        .regex(/^[a-z]{2}-[a-z]+-\d$/)
        .default('ap-south-1'),
    }),
    // The task role's IAM grant, not a secret: the first call proves it; the test checks the
    // settings only.
    secretNames: [],
    webhooks: false,
    production: true,
    capabilities: ['vision', 'documents'],
    create: ({ config }): AiProvider => bedrockAiProvider({ region: config.region }),
    async test() {},
  }),
  defineAdapter({
    kind: 'transcription',
    name: 'mock',
    label: 'Mock speech to text',
    configSchema: z.strictObject({}),
    secretNames: [],
    webhooks: false,
    production: false,
    capabilities: [],
    create: (): Transcription => mockTranscription(),
    async test() {},
  }),
];
