// The evaluation of voice order drafts, run over the fakes (docs/design/voice-support.md §8;
// plan TD-25): the set through the mock recogniser (it answers a marked file's text), the
// prompt's deterministic draft and the guard rules, held to the thresholds a language must pass
// before it is switched on. This holds the rules on every build; the live run over recorded site
// audio, with the live recogniser and model, is the same `evaluateVoice` with other adapters.
import { readFileSync } from 'node:fs';
import { MOCK_TRANSCRIPT_MARKER, mockTranscription } from '@platform/ai';
import { describe, expect, it } from 'vitest';
import { VOICE_ORDER_DRAFT_PROMPT, voiceEval, voiceRules } from '../src/modules/commerce';

const { evalFailures, evaluateVoice, EVAL_GROUPS, EVAL_THRESHOLDS, scoreCase } = voiceEval;
type EvalCase = voiceEval.EvalCase;
type DraftedLine = voiceEval.DraftedLine;

const SET = JSON.parse(
  readFileSync(new URL('./fixtures/voice-eval.json', import.meta.url), 'utf8'),
) as { cases: EvalCase[] };
/** The shipped limits (voice-settings.ts): what a business has until it sets its own. */
const LIMITS = { maxLines: 20, checkAbove: 100, soundAlikes: true, source: 'audio' as const };
/** What makes a line need a second check before it can be confirmed (V6). */
const CHECKED_TWICE = ['quantity_sounds_alike', 'quantity_large', 'quantity_unclear'];

const recogniser = mockTranscription();

/** Transcribe (the mock), draft (the prompt's mock), hold to the transcript (the rules). */
async function pipeline(testCase: EvalCase): Promise<DraftedLine[]> {
  const audio = new TextEncoder().encode(`${MOCK_TRANSCRIPT_MARKER}${testCase.heard}\n`);
  const heard = await recogniser.transcribe({
    audio,
    contentType: 'audio/webm',
    languages: ['en-IN'],
  });
  const drafted = VOICE_ORDER_DRAFT_PROMPT.mock({ transcript: heard.text, maxLines: 20 });
  return voiceRules.checkVoiceDraft(drafted, heard.text, LIMITS).lines.map((line) => ({
    words: line.words,
    quantity: line.quantity,
    flagged: line.flags.some((flag) => CHECKED_TWICE.includes(flag)),
  }));
}

describe('the evaluation set (§8.1)', () => {
  it('has cases in every group, each with what was said and what was heard', () => {
    for (const group of EVAL_GROUPS) {
      expect(SET.cases.filter((c) => c.group === group).length, group).toBeGreaterThanOrEqual(10);
    }
    expect(new Set(SET.cases.map((c) => c.id)).size).toBe(SET.cases.length);
    for (const c of SET.cases) {
      expect(c.heard.length, c.id).toBeGreaterThan(0);
      expect(c.said.length, c.id).toBeGreaterThan(0);
    }
  });
});

describe('the measures (§8.2)', () => {
  const testCase: EvalCase = {
    id: 'T1',
    group: 'quantity',
    heard: 'fifty bags of cement and five boxes of tiles',
    said: [
      { words: 'cement', quantity: 15 },
      { words: 'tiles', quantity: 5 },
      { words: 'sand', quantity: 2, audible: false },
    ],
  };

  it('counts lines found, quantities right, and wrong ones by whether they were flagged', () => {
    const flagged = scoreCase(testCase, [
      { words: 'cement', quantity: 50, flagged: true },
      { words: 'tiles', quantity: 5, flagged: false },
    ]);
    expect(flagged).toEqual({ said: 3, found: 2, right: 1, unflaggedWrong: 0, invented: 0 });
    const unflagged = scoreCase(testCase, [
      { words: 'cement', quantity: 50, flagged: false },
      { words: 'putty', quantity: 1, flagged: false },
      { words: 'sand', quantity: null, flagged: false },
    ]);
    expect(unflagged).toEqual({ said: 3, found: 2, right: 1, unflaggedWrong: 1, invented: 2 });
  });

  it('fails a report on any unflagged wrong quantity or invented line, whatever else it finds', () => {
    const good = { said: 10, found: 10, right: 10, unflaggedWrong: 0, invented: 0 };
    const report = { language: good, noise: good, quantity: good };
    expect(evalFailures(report)).toEqual([]);
    expect(evalFailures({ ...report, noise: { ...good, unflaggedWrong: 1 } })).toEqual([
      'noise: 1 wrong quantities not flagged',
    ]);
    expect(evalFailures({ ...report, language: { ...good, invented: 2, right: 8 } })).toEqual([
      'language: 2 lines invented',
      'language: 8 of 10 quantities right, below 90%',
    ]);
    expect(evalFailures({ ...report, quantity: { ...good, said: 0 } })[0]).toBe(
      'quantity: no case',
    );
    expect(EVAL_THRESHOLDS.noise).toEqual({ foundPct: 70, rightPct: 60 });
  });
});

describe('the evaluation over the fakes (§8.3)', () => {
  it('passes: no wrong quantity goes unflagged, no line is invented, enough is found', async () => {
    const report = await evaluateVoice(SET.cases, pipeline);
    expect(evalFailures(report), JSON.stringify(report)).toEqual([]);
    for (const group of EVAL_GROUPS) {
      expect(report[group].unflaggedWrong, group).toBe(0);
      expect(report[group].invented, group).toBe(0);
    }
  });

  it('would fail without the guard rules: the draft alone lets wrong quantities through', async () => {
    // The same drafts, taken as the model wrote them, never flagged.
    const unguarded = await evaluateVoice(SET.cases, async (testCase) =>
      VOICE_ORDER_DRAFT_PROMPT.mock({ transcript: testCase.heard, maxLines: 20 }).lines.map(
        (line) => ({ words: line.words, quantity: line.quantity, flagged: false }),
      ),
    );
    expect(unguarded.quantity.unflaggedWrong).toBeGreaterThan(0);
    expect(evalFailures(unguarded)).not.toEqual([]);
  });
});
