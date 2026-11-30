// Claude through the Anthropic API or Amazon Bedrock (D24). Both send the same Messages request:
// the prompt's instructions as the system prompt, its labelled parts as the user turn, and the
// output's JSON schema as the structured-output format. Thinking is the model's default.

import { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import Anthropic from '@anthropic-ai/sdk';
import type { AiPart, AiProvider, AiProviderRequest, AiProviderResponse } from '../types';

/** Every prompt runs on Claude Opus 5.5 unless a deployment chooses another; effort is per prompt. */
export const CLAUDE_MODEL = 'claude-opus-5-5';
/**
 * The models a deployment may choose (configuration.md S3, `ai.claude.model`): each takes this
 * request as it is (structured output, `low` to `high` effort, adaptive thinking by default, the
 * server-side refusal fallback) on the Anthropic API and, prefixed `anthropic.`, on Bedrock.
 */
export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5'] as const;
export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

/** The request's model, refused unless it is on the allow-list (the setting checks it too). */
function modelOf(request: AiProviderRequest): ClaudeModel {
  const model = request.model ?? CLAUDE_MODEL;
  if (!(CLAUDE_MODELS as readonly string[]).includes(model)) {
    throw new Error(`AI model ${model} is not one this provider runs`);
  }
  return model as ClaudeModel;
}
/** Interactive drafts: a minute, then one retry, then the person's manual path. */
const TIMEOUT_MS = 60_000;
const MAX_RETRIES = 1;

type UserContent = Anthropic.ContentBlockParam[];

/** People's text cannot close or open a tag of its own: angle brackets become entities. */
const inert = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The labelled parts as content blocks; each label wraps its text so the model sees edges. */
export function userContent(parts: readonly AiPart[]): UserContent {
  return parts.flatMap((part): UserContent => {
    if (part.kind === 'text') {
      return [{ type: 'text', text: `<${part.label}>\n${inert(part.text)}\n</${part.label}>` }];
    }
    if (part.kind === 'document') {
      return [
        { type: 'text', text: `<${part.label}>the document that follows</${part.label}>` },
        {
          type: 'document',
          source: {
            type: 'base64',
            media_type: part.document.mediaType,
            data: part.document.base64,
          },
        },
      ];
    }
    return [
      { type: 'text', text: `<${part.label}>the image that follows</${part.label}>` },
      {
        type: 'image',
        source: { type: 'base64', media_type: part.image.mediaType, data: part.image.base64 },
      },
    ];
  });
}

function params(request: AiProviderRequest, model: string) {
  return {
    model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: [{ role: 'user' as const, content: userContent(request.parts) }],
    output_config: {
      effort: request.effort,
      format: { type: 'json_schema' as const, schema: request.jsonSchema },
    },
  };
}

interface ClaudeReply {
  model: string;
  stop_reason: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
  usage: {
    input_tokens: number;
    output_tokens: number;
    /** With the server-side fallback, one entry per model that ran, the declined one included. */
    iterations?: ReadonlyArray<{ input_tokens?: number; output_tokens?: number }> | null;
  };
}

type Iterations = ReadonlyArray<{ input_tokens?: number; output_tokens?: number }>;
const sum = (entries: Iterations, key: 'input_tokens' | 'output_tokens') =>
  entries.reduce((total, entry) => total + (entry[key] ?? 0), 0);

/** The reply's text blocks (thinking blocks are skipped) and how it stopped. */
export function readReply(reply: ClaudeReply): AiProviderResponse {
  const stop =
    reply.stop_reason === 'end_turn'
      ? 'end'
      : reply.stop_reason === 'refusal'
        ? 'refusal'
        : reply.stop_reason === 'max_tokens'
          ? 'max_tokens'
          : 'other';
  const iterations = reply.usage.iterations ?? [];
  return {
    stop,
    text: reply.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join(''),
    model: reply.model,
    // Every model that ran is billed: the call log counts a declined attempt too.
    inputTokens: Math.max(reply.usage.input_tokens, sum(iterations, 'input_tokens')),
    outputTokens: Math.max(reply.usage.output_tokens, sum(iterations, 'output_tokens')),
  };
}

/**
 * The Anthropic API, with the server-side refusal fallback on: a request one model declines is
 * re-run on the model the API picks for that refusal's category, inside the same call.
 */
export function anthropicAiProvider(
  options: { client?: Anthropic; apiKey?: string } = {},
): AiProvider {
  const client =
    options.client ??
    new Anthropic({
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      timeout: TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    });
  return {
    name: 'anthropic',
    async complete(request) {
      const reply = await client.beta.messages.create({
        ...params(request, modelOf(request)),
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      return readReply(reply);
    },
  };
}

/**
 * Amazon Bedrock in India (ap-south-1) through the Mantle client, with the task role's IAM
 * credentials. Bedrock has no server-side fallback: a refusal is an answer without a draft.
 */
export function bedrockAiProvider(
  options: { client?: AnthropicBedrockMantle; region?: string } = {},
): AiProvider {
  const client =
    options.client ??
    new AnthropicBedrockMantle({
      awsRegion: options.region ?? 'ap-south-1',
      timeout: TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    });
  return {
    name: 'bedrock',
    async complete(request) {
      return readReply(
        await client.messages.create(params(request, `anthropic.${modelOf(request)}`)),
      );
    },
  };
}
