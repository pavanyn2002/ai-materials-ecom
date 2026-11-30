// A prompt the AI gateway's tests register (docs/design/ai-gateway.md §8): features bring their
// own prompts; this one only exercises the gateway inside core-api.
import { definePrompt, type AiPrompt } from '@platform/ai';
import { z } from 'zod';

export const TEST_NOTE_PROMPT = definePrompt({
  purpose: 'test_note_summary',
  version: '2026-10-18.1',
  description: 'Summarises a note (tests only)',
  effort: 'low',
  maxTokens: 500,
  defaultDailyQuota: 2,
  system: 'Summarise the note in one sentence.',
  render: (input: { customer: string; note: string }) => [
    { kind: 'text', label: 'note', text: input.note },
  ],
  names: (input) => [input.customer],
  output: z.object({ summary: z.string().min(1).max(200) }),
  mock: (input) => ({ summary: `A note of ${input.note.length} characters.` }),
  sample: { customer: 'Ravi Kumar', note: 'Ravi Kumar (9845012345) wants a quote.' },
});

export const AI_TEST_PROMPTS = [TEST_NOTE_PROMPT] as readonly AiPrompt<unknown, unknown>[];
