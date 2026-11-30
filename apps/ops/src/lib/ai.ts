// AI assists on Ops' screens (docs/design/ai-assists-ops.md): an assist's answer read into what
// the panel shows. A draft is always labelled; no draft is said in words, with the manual path
// still there. Pure: unit-tested.

export type AiReason = 'disabled' | 'quota' | 'refused' | 'invalid_output' | 'failed';

/** Why there is no draft, as staff read it: never a reason to stop working. */
export const AI_REASONS: Record<AiReason, string> = {
  disabled: 'No draft: this assist is switched off (Admin › AI assists).',
  quota: 'No draft: today’s limit for this assist is reached. It resets at midnight IST.',
  refused: 'No draft: the model declined this one. Carry on without it.',
  invalid_output: 'No draft this time: the answer did not come back in shape. Try again.',
  failed: 'No draft: the assist could not be reached. Try again in a minute.',
};

export const AI_CALL_ID = /^aic_[0-9A-HJKMNP-TV-Z]{26}$/;

/** What an assist's route answers (`aiAnswerSchema` in core-api). */
export type AiAnswer<D> =
  | { draft: D; meta: { callId: string; model: string; promptVersion: string } }
  | { draft: null; reason: AiReason };

/** What a panel holds after asking: nothing yet, a draft, why not, or a failed request. */
export type AiPanelState<D> =
  | { status: 'idle' }
  | { status: 'draft'; draft: D; callId: string }
  | { status: 'none'; message: string }
  | { status: 'error'; message: string };

/** An answer, or the HTTP failure in its place, as a panel's state. */
export function panelState<D>(
  answer: AiAnswer<D> | undefined,
  httpStatus: number,
): AiPanelState<D> {
  if (!answer) {
    return {
      status: 'error',
      message:
        httpStatus === 403
          ? 'Your role cannot use this assist.'
          : 'Could not ask the assist. Refresh the page and try again.',
    };
  }
  if ('reason' in answer) return { status: 'none', message: AI_REASONS[answer.reason] };
  return { status: 'draft', draft: answer.draft, callId: answer.meta.callId };
}
