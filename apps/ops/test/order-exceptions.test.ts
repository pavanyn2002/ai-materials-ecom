// An order exception's AI summary in Ops (docs/design/grounded-assistance.md §3.5, A7; plan
// TD-20): the route's answer read into what the panel shows: a summary with the records each
// point rests on, or in words why there is none, with the record still there.
import { describe, expect, it } from 'vitest';
import { AI_REASONS } from '../src/lib/ai';
import {
  codeWords,
  EXCEPTION_ID,
  NOTE_REASONS,
  sourcesOf,
  summaryState,
} from '../src/lib/order-exceptions';

const POINT = {
  text: 'The supplier reported a delay on 2026-11-17 10:05 IST.',
  cites: [
    {
      key: 'f2',
      text: 'The exception is "supplier delay".',
      source: { kind: 'exception', label: 'supplier delay' },
    },
    {
      key: 'f5',
      text: 'opened by the system',
      source: { kind: 'exception', label: 'supplier delay' },
    },
    { key: 'f1', text: 'The order is "accepted".', source: { kind: 'order', label: 'The order' } },
  ],
};

describe('an exception summary’s answer (A7)', () => {
  it('is shown as a draft with its call, each point naming its records once', () => {
    const state = summaryState({ draft: { points: [POINT] }, meta: { callId: 'aic_1' } }, 200);
    expect(state).toEqual({ status: 'draft', draft: { points: [POINT] }, callId: 'aic_1' });
    expect(sourcesOf(POINT)).toEqual(['supplier delay', 'The order']);
  });

  it('says in words why there is none, for every reason', () => {
    for (const reason of [
      'disabled',
      'quota',
      'refused',
      'invalid_output',
      'failed',
      'ungrounded',
      'nothing_to_explain',
    ]) {
      const state = summaryState({ draft: null, reason }, 200);
      expect(state).toEqual({ status: 'none', message: NOTE_REASONS[reason] });
      expect(NOTE_REASONS[reason]).toBeTruthy();
    }
    expect(summaryState({ draft: null, reason: 'something_new' }, 200)).toEqual({
      status: 'none',
      message: AI_REASONS.failed,
    });
    expect(summaryState({ draft: { points: 'x' }, meta: { callId: 'aic_1' } }, 200)).toEqual({
      status: 'none',
      message: AI_REASONS.invalid_output,
    });
  });

  it('says a failed request plainly, by what refused it', () => {
    expect(summaryState(undefined, 403)).toMatchObject({
      status: 'error',
      message: 'Your role cannot use this assist.',
    });
    expect(summaryState(undefined, 404)).toMatchObject({ status: 'error' });
    expect(summaryState(undefined, 500).status).toBe('error');
  });

  it('reads codes as words and takes only an exception’s id', () => {
    expect(codeWords('delivery_failed')).toBe('delivery failed');
    expect(EXCEPTION_ID.test('oex_01M4T0000000000000000000E1')).toBe(true);
    expect(EXCEPTION_ID.test('mto_01M4T0000000000000000000E1')).toBe(false);
  });
});
