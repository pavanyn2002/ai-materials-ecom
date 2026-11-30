// How an assist's answer travels (docs/design/ai-assists-ops.md §4): a draft with its label, or
// why there is none, always 200, so a screen keeps working when an assist cannot help (G6).
import type { AiCaller, AiPrompt, AiResult, AiSettings } from '@platform/ai';
import { z } from 'zod';

/** The AI gateway as a feature module uses it, passed in as a port. */
export interface AiDrafts {
  draft<I, O>(prompt: AiPrompt<I, O>, input: I, caller: AiCaller): Promise<AiResult<O>>;
  /** Ops' switch and quota for a purpose, so a feature skips work a switched-off draft cannot use. */
  settings(purpose: string): Promise<AiSettings>;
  /**
   * A call of this purpose that drafted, by this actor, about this subject, in the last day
   * (ai-assists-ops.md A2).
   */
  drafted(callId: string, purpose: string, actorRef: string, subjectRef: string): Promise<boolean>;
  /** As `drafted`, with the call's model and prompt version, kept with what it drafted (R2 §5.1). */
  draftedCall(
    callId: string,
    purpose: string,
    actorRef: string,
    subjectRef: string,
  ): Promise<{ model: string; promptVersion: string } | undefined>;
}

const AiMeta = z.object({
  aiGenerated: z.literal(true),
  purpose: z.string(),
  promptVersion: z.string(),
  model: z.string(),
  callId: z.string(),
});
const AiReason = z.enum(['disabled', 'quota', 'refused', 'invalid_output', 'failed']);

/** The response schema of an assist whose draft has the given shape. */
export const aiAnswerSchema = <T extends z.ZodType>(draft: T) =>
  z.union([z.object({ draft, meta: AiMeta }), z.object({ draft: z.null(), reason: AiReason })]);

/** A gateway result on the wire. */
export const aiAnswer = <O>(result: AiResult<O>) =>
  result.ok ? { draft: result.draft, meta: result.meta } : { draft: null, reason: result.reason };

/** The answer when a module was built without the gateway. */
export const NO_AI = { ok: false as const, reason: 'disabled' as const, callId: null };
