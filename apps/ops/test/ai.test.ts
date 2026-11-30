import { describe, expect, it } from 'vitest';
import { AI_CALL_ID, AI_REASONS, panelState } from '../src/lib/ai';

describe('panelState', () => {
  it('shows a draft with its call id', () => {
    expect(
      panelState(
        {
          draft: { summary: 'About tiles' },
          meta: { callId: 'aic_01M4T00000000000000000000A', model: 'm', promptVersion: 'v' },
        },
        200,
      ),
    ).toEqual({
      status: 'draft',
      draft: { summary: 'About tiles' },
      callId: 'aic_01M4T00000000000000000000A',
    });
  });

  it('says in words why there is no draft', () => {
    for (const reason of Object.keys(AI_REASONS) as (keyof typeof AI_REASONS)[]) {
      expect(panelState({ draft: null, reason }, 200)).toEqual({
        status: 'none',
        message: AI_REASONS[reason],
      });
    }
    expect(AI_REASONS.disabled).toMatch(/switched off/);
  });

  it('turns a failed request into an error the panel can show', () => {
    expect(panelState(undefined, 403)).toEqual({
      status: 'error',
      message: 'Your role cannot use this assist.',
    });
    expect(panelState(undefined, 500)).toMatchObject({ status: 'error' });
  });

  it('recognises a call id', () => {
    expect(AI_CALL_ID.test('aic_01M4T00000000000000000000A')).toBe(true);
    expect(AI_CALL_ID.test('aic_short')).toBe(false);
    expect(AI_CALL_ID.test('tkt_01M4T00000000000000000000A')).toBe(false);
  });
});
