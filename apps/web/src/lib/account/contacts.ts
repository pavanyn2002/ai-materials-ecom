// Changing the account's phone or email (identity.md §4.6, R0-05): a code on a current contact
// first (step-up, ten minutes), then a code on the new one. The steps travel in the security
// page's address as codes and ids only: never the new contact, and the masked contact a code went
// to only when it has the masked shape. Pure: unit-tested.
import { z } from 'zod';

export const SECURITY_PATH = '/account/security';

export const CHALLENGE_ID = /^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$/;
export const IDENTITY_ID = /^idn_[0-9A-HJKMNP-TV-Z]{26}$/;
export const CODE = /^\d{6}$/;
/** What Identity's masking gives: `+91••••••4321` or `p•••@example.in`. */
const MASKED = /^(?:\+?\d{0,3}•+\d{4}|[^\s@•]?•••@[A-Za-z0-9.-]{1,253})$/;

export type ContactStage =
  | { stage: 'start' }
  /** A step-up code went to the current contact `sentTo` (null when the address did not say). */
  | { stage: 'confirm'; challenge: string; sentTo: string | null }
  /** Step-up done: a new contact can be given, or one removed. */
  | { stage: 'change' }
  /** A code went to the new contact. */
  | { stage: 'verify'; challenge: string };

/** The step the address asks for; anything malformed starts again. */
export function contactStage(params: {
  stage?: string;
  challenge?: string;
  sentTo?: string;
}): ContactStage {
  const challenge = params.challenge && CHALLENGE_ID.test(params.challenge) ? params.challenge : '';
  switch (params.stage) {
    case 'confirm':
      if (!challenge) return { stage: 'start' };
      return {
        stage: 'confirm',
        challenge,
        sentTo: params.sentTo && MASKED.test(params.sentTo) ? params.sentTo : null,
      };
    case 'change':
      return { stage: 'change' };
    case 'verify':
      return challenge ? { stage: 'verify', challenge } : { stage: 'start' };
    default:
      return { stage: 'start' };
  }
}

/** The security page at a step, with an error or notice code. */
export function contactPath(
  step: ContactStage,
  outcome: { error?: string; notice?: string } = {},
): string {
  const query = new URLSearchParams();
  if (step.stage !== 'start') query.set('stage', step.stage);
  if (step.stage === 'confirm' || step.stage === 'verify') query.set('challenge', step.challenge);
  if (step.stage === 'confirm' && step.sentTo) query.set('sentTo', step.sentTo);
  if (outcome.error) query.set('error', outcome.error);
  if (outcome.notice) query.set('notice', outcome.notice);
  const text = query.toString();
  return text ? `${SECURITY_PATH}?${text}` : SECURITY_PATH;
}

/** A step-up that lapsed (ten minutes) starts again from the first code. */
export const stepAfterError = (code: string, current: ContactStage): ContactStage =>
  code === 'STEP_UP_REQUIRED' ? { stage: 'start' } : current;

export const NewContact = z.object({
  kind: z.enum(['phone', 'email']),
  value: z.string().trim().min(3).max(320),
  replace: z.boolean(),
});
export type NewContact = z.infer<typeof NewContact>;

export const CodeEntry = z.object({
  challenge: z.string().max(64).regex(CHALLENGE_ID),
  code: z.string().trim().regex(CODE),
});
