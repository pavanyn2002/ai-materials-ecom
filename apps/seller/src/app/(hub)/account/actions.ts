'use server';
// Changing the seller's own phone or email (identity.md §4.6): a code on a current contact first
// (step-up, ten minutes), then a code on the new one. It is the person's own account, so any
// signed-in seller may, owner or not. Identity enforces the step-up, the last contact and that a
// contact belongs to one person; Seller Hub only walks the stages and says what happened.
import { redirect } from 'next/navigation';
import {
  ACCOUNT_PATH,
  CodeInput,
  IDENTITY_ID,
  afterRefusal,
  newContactFrom,
  stageQuery,
  type ContactStage,
} from '../../../lib/account';
import { errorCode } from '../../../lib/messages';
import { withQuery } from '../../../lib/paths';
import { identity, requireSeller } from '../../../lib/session';

const go = (at: ContactStage, say: { error?: string; notice?: string } = {}): never =>
  redirect(withQuery(ACCOUNT_PATH, stageQuery(at, say)));

/** Back to the stage refused at, or to the start when the step-up has lapsed. */
const refused = (error: unknown, at: ContactStage): never => {
  const code = errorCode(error);
  return go(afterRefusal(code, at), { error: code });
};

const signedIn = async () => identity((await requireSeller(ACCOUNT_PATH)).token);

/** Sends a code to a current contact. */
export async function startStepUp() {
  const api = await signedIn();
  const { data, error } = await api.POST('/v1/me/step-up');
  if (!data) return refused(error, { stage: 'idle' });
  return go({ stage: 'confirm', challenge: data.challengeId });
}

export async function confirmStepUp(form: FormData) {
  const api = await signedIn();
  const input = CodeInput.safeParse(Object.fromEntries(form));
  const at: ContactStage = { stage: 'confirm', challenge: String(form.get('challengeId') ?? '') };
  if (!input.success) return go(at, { error: 'code' });
  const { error } = await api.POST('/v1/me/step-up/verify', { body: input.data });
  if (error) return refused(error, at);
  return go({ stage: 'change' });
}

/** Sends a code to the new contact; its value travels in the request only, never the URL. */
export async function startContact(form: FormData) {
  const api = await signedIn();
  const input = newContactFrom(form);
  if (!input.success) return go({ stage: 'change' }, { error: 'contact_value' });
  const { data, error } = await api.POST('/v1/me/identities', { body: input.data });
  if (!data) return refused(error, { stage: 'change' });
  return go({ stage: 'verify', challenge: data.challengeId });
}

export async function confirmContact(form: FormData) {
  const api = await signedIn();
  const input = CodeInput.safeParse(Object.fromEntries(form));
  const at: ContactStage = { stage: 'verify', challenge: String(form.get('challengeId') ?? '') };
  if (!input.success) return go(at, { error: 'code' });
  const { error } = await api.POST('/v1/me/identities/verify', { body: input.data });
  if (error) return refused(error, at);
  return go({ stage: 'idle' }, { notice: 'contact_added' });
}

export async function removeContact(form: FormData) {
  const api = await signedIn();
  const identityId = String(form.get('identityId') ?? '');
  if (!IDENTITY_ID.test(identityId)) return go({ stage: 'change' }, { error: 'form' });
  const { error } = await api.DELETE('/v1/me/identities/{identityId}', {
    params: { path: { identityId } },
  });
  if (error) return refused(error, { stage: 'change' });
  return go({ stage: 'change' }, { notice: 'contact_removed' });
}
