// The seller's own account (identity.md §4.4, §4.6; pro-team.md R2-30): invitations to seller
// businesses waiting for an answer, and changing a phone or email after a fresh code on a current
// contact (step-up). The contact flow is a stage in the URL; it carries Identity's challenge id
// only, never a contact, so a crafted link cannot make the page name one. Pure: unit-tested.
import { z } from 'zod';

export const ACCOUNT_PATH = '/account';

const ID = '[0-9A-HJKMNP-TV-Z]{26}';
export const MEMBERSHIP_ID = new RegExp(`^mem_${ID}$`);
export const IDENTITY_ID = new RegExp(`^idn_${ID}$`);

export interface Invitation {
  id: string;
  orgId: string;
  orgName: string;
  orgKind: string;
  role: string;
  expiresAt: string;
}

/** The invitations Seller Hub can act on: those to a seller business. */
export const sellerInvitations = <T extends Pick<Invitation, 'orgKind'>>(all: readonly T[]): T[] =>
  all.filter((invitation) => invitation.orgKind === 'seller');

const ROLES: Record<string, string> = { owner: 'an owner', member: 'a member' };

/** "as a member": the role an invitation offers, in words. */
export const roleWords = (role: string): string => ROLES[role] ?? `a ${role.replaceAll('_', ' ')}`;

export const KINDS = ['phone', 'email'] as const;
export type ContactKind = (typeof KINDS)[number];

export const kindWord = (kind: string): string => (kind === 'phone' ? 'phone' : 'email');

/** Where the contact change has got to, from the page's query. */
export type ContactStage =
  | { stage: 'idle' }
  | { stage: 'confirm'; challenge: string }
  | { stage: 'change' }
  | { stage: 'verify'; challenge: string };

const Challenge = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Reads the stage from the query; anything malformed starts again from the beginning. */
export function contactStage(params: Record<string, string | undefined>): ContactStage {
  const challenge = Challenge.safeParse(params.challenge);
  switch (params.stage) {
    case 'confirm':
    case 'verify':
      return challenge.success
        ? { stage: params.stage, challenge: challenge.data }
        : { stage: 'idle' };
    case 'change':
      return { stage: 'change' };
    default:
      return { stage: 'idle' };
  }
}

export const CodeInput = z.object({
  challengeId: z.string().min(1).max(64),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

export const NewContact = z.object({
  kind: z.enum(KINDS),
  value: z.string().trim().min(3).max(320),
  replace: z.boolean(),
});

/** The new contact from the form: the box ticked means replacing the current ones of that kind. */
export function newContactFrom(form: FormData) {
  return NewContact.safeParse({
    kind: form.get('kind'),
    value: form.get('value'),
    replace: form.get('replace') === 'on',
  });
}

/**
 * Where a refused contact step goes back to: a lapsed step-up starts again from a fresh code on a
 * current contact; anything else stays on the step it was refused at.
 */
export function afterRefusal(code: string, at: ContactStage): ContactStage {
  if (code === 'STEP_UP_REQUIRED') return { stage: 'idle' };
  return at;
}

/** The query that shows a stage, with what to say. */
export function stageQuery(
  at: ContactStage,
  say: { error?: string; notice?: string } = {},
): Record<string, string | undefined> {
  const base: Record<string, string | undefined> = { error: say.error, notice: say.notice };
  if (at.stage === 'idle') return base;
  if (at.stage === 'change') return { ...base, stage: 'change' };
  return { ...base, stage: at.stage, challenge: at.challenge };
}

interface Contact {
  masked: string;
  verified: boolean;
  primary: boolean;
}

/** Where Identity sends the step-up code: the primary verified contact, else the first verified. */
export function stepUpTarget<T extends Contact>(contacts: readonly T[]): T | undefined {
  const verified = contacts.filter((c) => c.verified);
  return verified.find((c) => c.primary) ?? verified[0];
}
