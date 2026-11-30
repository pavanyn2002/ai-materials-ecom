// The gateway's vocabulary (docs/design/ai-gateway.md). A feature declares a prompt; a provider
// answers a request built from it; the gateway turns the answer into a draft or a reason.
import type { z } from 'zod';

/** How hard the model works on a prompt: `low` for summaries, `medium` or `high` for drafts. */
export type AiEffort = 'low' | 'medium' | 'high';

export interface AiImage {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** The image bytes, base64-encoded. */
  base64: string;
}

/** A PDF the model reads itself: its text layer and its pages (listing-extraction.md §9 Q1). */
export interface AiDocument {
  mediaType: 'application/pdf';
  /** The file's bytes, base64-encoded. */
  base64: string;
}

/**
 * One labelled piece of a prompt's input. Text is people's words (redacted before any call);
 * the label names what it is, and the model is told everything labelled is data. Images and
 * documents pass as they are: what comes back is held to the prompt's schema (G3).
 */
export type AiPart =
  | { kind: 'text'; label: string; text: string }
  | { kind: 'image'; label: string; image: AiImage }
  | { kind: 'document'; label: string; document: AiDocument };

export interface AiPrompt<I, O> {
  /** `snake_case`, unique: the key for settings, quotas and the call log. */
  purpose: string;
  /** Bumped whenever the wording or the schema changes; stored with every draft. */
  version: string;
  /** What the purpose is for, as Ops sees it. */
  description: string;
  effort: AiEffort;
  maxTokens: number;
  /** Calls per organisation per IST day until Ops sets another. */
  defaultDailyQuota: number;
  /** The task's instructions. The gateway adds the rules every prompt shares. */
  system: string;
  /** The input as labelled parts, before redaction. */
  render(input: I): AiPart[];
  /** Names in the input (a customer's, a vendor's) that must not reach the provider. */
  names?(input: I): readonly string[];
  /** What a result must validate against (G3). */
  output: z.ZodType<O>;
  /** A plausible deterministic result for the mock provider, so e2e tests can assert on it. */
  mock(input: I): O;
  /** A realistic input with personal data in it, for the redaction test (G2). */
  sample: I;
}

/** What a provider is asked: already redacted, with the output's JSON schema. */
export interface AiProviderRequest {
  purpose: string;
  system: string;
  parts: AiPart[];
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  effort: AiEffort;
  /** The model to run, one the provider allows; its own when absent. */
  model?: string | undefined;
  /** The prompt's deterministic result; only the mock provider calls it. */
  mock: () => unknown;
}

/**
 * What a deployment changes of a purpose without a release (configuration.md S3): the model, and
 * the effort and output ceiling the prompt ships with. Absent fields keep the prompt's own.
 */
export interface AiTuning {
  model?: string | undefined;
  effort?: AiEffort | undefined;
  maxTokens?: number | undefined;
}

export interface AiProviderResponse {
  /** `end` when the model finished; anything else yields no draft. */
  stop: 'end' | 'refusal' | 'max_tokens' | 'other';
  /** The model's JSON text. */
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface AiProvider {
  /** `mock`, `anthropic` or `bedrock`, for the call log. */
  readonly name: string;
  complete(request: AiProviderRequest): Promise<AiProviderResponse>;
}

/** Why there is no draft. */
export type AiRefusal = 'disabled' | 'quota' | 'refused' | 'invalid_output' | 'failed';
/**
 * What the call log records: the answer, or why there was none. `max_tokens` is logged apart from
 * `invalid_output` (the output ceiling cut the answer short: a ceiling to raise, not a prompt to fix);
 * the caller gets `invalid_output` for both.
 */
export type AiOutcome = 'ok' | AiRefusal | 'max_tokens';

export interface AiDraftMeta {
  aiGenerated: true;
  purpose: string;
  promptVersion: string;
  model: string;
  callId: string;
}

export type AiResult<O> =
  | { ok: true; draft: O; meta: AiDraftMeta }
  | { ok: false; reason: AiRefusal; callId: string | null };

/** Who is asking: the quota is per organisation (or person, or staff), the log names the actor. */
export interface AiCaller {
  /** An organisation id, `user:<id>` for a person without one, or `staff`. */
  orgKey: string;
  actorRef: string;
  /** What the draft is about (a ticket, a lead), so a feature can check a draft is used there. */
  subjectRef?: string | undefined;
}

export interface AiSettings {
  enabled: boolean;
  dailyQuota: number;
}

export interface AiCallLog {
  id: string;
  purpose: string;
  promptVersion: string;
  provider: string;
  model: string;
  orgKey: string;
  actorRef: string;
  subjectRef: string | null;
  outcome: AiOutcome;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  at: Date;
}

/** Settings, the quota counter and the call log: Postgres in core-api, memory in tests. */
export interface AiStore {
  /** Ops' settings for a purpose, or null for the prompt's defaults. */
  settings(purpose: string): Promise<AiSettings | null>;
  /** Takes one unit of today's quota, or none when it is spent (G1). */
  consume(purpose: string, orgKey: string, day: string, quota: number): Promise<boolean>;
  /** Returns the unit a call took when it never got an answer from a model. */
  giveBack(purpose: string, orgKey: string, day: string): Promise<void>;
  log(entry: AiCallLog): Promise<void>;
}
