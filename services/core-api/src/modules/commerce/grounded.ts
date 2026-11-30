// A grounded note (docs/design/grounded-assistance.md §2; plan TD-20): the gateway's draft of
// a note over facts, held to the facts it cites (A2 to A5), or the reason there is none. It
// writes nothing: the gateway's call log is the only row (A6).
import type { AiCaller, AiDraftMeta, AiPrompt } from '@platform/ai';
import { z } from 'zod';
import type { AiDrafts } from '../ai';
import {
  checkGrounded,
  FACT_SOURCE_KINDS,
  type Fact,
  type NoteInput,
  type NoteOutput,
  type Ungrounded,
} from './grounded-rules';

export const NOTE_REASONS = [
  'disabled',
  'quota',
  'refused',
  'invalid_output',
  'failed',
  /** The model's answer did not hold to its facts (A5); the plain view stands. */
  'ungrounded',
  /** There is nothing to explain (no substitute, no bid). */
  'nothing_to_explain',
] as const;
export type NoteReason = (typeof NOTE_REASONS)[number];

export type Note =
  | {
      ok: true;
      points: { text: string; cites: Fact[] }[];
      meta: AiDraftMeta;
    }
  | { ok: false; reason: NoteReason };

/** Told of a note rejected by the grounding check: its call id and why, never its text. */
export type OnUngrounded = (callId: string, why: Ungrounded, purpose: string) => void;

export type NotePrompt = AiPrompt<NoteInput, NoteOutput>;

export async function groundedNote(
  ai: AiDrafts | undefined,
  prompt: NotePrompt,
  facts: readonly Fact[],
  options: {
    caller: AiCaller;
    maxPoints: number;
    forbidden?: RegExp | undefined;
    onUngrounded?: OnUngrounded | undefined;
  },
): Promise<Note> {
  if (!ai) return { ok: false, reason: 'disabled' };
  if (facts.length === 0) return { ok: false, reason: 'nothing_to_explain' };
  const result = await ai.draft(
    prompt,
    { facts: facts.map(({ key, text }) => ({ key, text })), maxPoints: options.maxPoints },
    options.caller,
  );
  if (!result.ok) return { ok: false, reason: result.reason };
  const checked = checkGrounded(result.draft, facts, options);
  if (!checked.ok) {
    options.onUngrounded?.(result.meta.callId, checked.why, prompt.purpose);
    return { ok: false, reason: 'ungrounded' };
  }
  return { ok: true, points: checked.points, meta: result.meta };
}

const SourceDto = z.object({
  kind: z.enum(FACT_SOURCE_KINDS),
  /** The record the reader may open; null for an assumption. */
  id: z.string().nullable(),
  label: z.string(),
  at: z.iso.datetime().nullable(),
});

const MetaDto = z.object({
  aiGenerated: z.literal(true),
  purpose: z.string(),
  promptVersion: z.string(),
  model: z.string(),
  callId: z.string(),
});

/** A note on the wire: its points with the records each rests on, or why there is none (A7). */
export const NoteDto = z.union([
  z.object({
    draft: z.object({
      points: z.array(
        z.object({
          text: z.string(),
          cites: z.array(z.object({ key: z.string(), text: z.string(), source: SourceDto })),
        }),
      ),
    }),
    meta: MetaDto,
  }),
  z.object({ draft: z.null(), reason: z.enum(NOTE_REASONS) }),
]);

export const noteOut = (note: Note): z.infer<typeof NoteDto> =>
  note.ok
    ? {
        draft: {
          points: note.points.map((p) => ({
            text: p.text,
            cites: p.cites.map((f) => ({
              key: f.key,
              text: f.text,
              source: { ...f.source, at: f.source.at?.toISOString() ?? null },
            })),
          })),
        },
        meta: note.meta,
      }
    : { draft: null, reason: note.reason };
