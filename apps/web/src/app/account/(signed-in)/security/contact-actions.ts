'use server';
// Changing the account's phone or email (identity.md §4.6, R0-05): a code on the current contact,
// then the new contact and a code on it. Identity enforces every rule (the ten-minute step-up, a
// contact in use, the last contact kept); these actions forward the steps and report the outcome.
import { redirect } from 'next/navigation';
import {
  CodeEntry,
  contactPath,
  IDENTITY_ID,
  NewContact,
  SECURITY_PATH,
  stepAfterError,
  type ContactStage,
} from '../../../../lib/account/contacts';
import { errorCode } from '../../../../lib/account/messages';
import { identity, requireCustomer } from '../../../../lib/account/session';

function fail(error: unknown, step: ContactStage): never {
  const code = errorCode(error);
  redirect(contactPath(stepAfterError(code, step), { error: code }));
}

/** Sends a code to the account's primary contact (step-up). */
export async function startContactChange() {
  const customer = await requireCustomer(SECURITY_PATH);
  const { data, error } = await identity(customer.token).POST('/v1/me/step-up');
  if (!data) fail(error, { stage: 'start' });
  redirect(contactPath({ stage: 'confirm', challenge: data.challengeId, sentTo: data.sentTo }));
}

export async function confirmContactChange(form: FormData) {
  const entry = CodeEntry.safeParse({ challenge: form.get('challenge'), code: form.get('code') });
  const challenge = String(form.get('challenge') ?? '');
  const sentTo = String(form.get('sentTo') ?? '') || null;
  const here: ContactStage = { stage: 'confirm', challenge, sentTo };
  if (!entry.success) redirect(contactPath(here, { error: 'code' }));
  const customer = await requireCustomer(SECURITY_PATH);
  const { data, error } = await identity(customer.token).POST('/v1/me/step-up/verify', {
    body: { challengeId: entry.data.challenge, code: entry.data.code },
  });
  if (!data) fail(error, here);
  redirect(contactPath({ stage: 'change' }));
}

/** Sends a code to the new contact; the contact itself never enters the address. */
export async function addContact(form: FormData) {
  const input = NewContact.safeParse({
    kind: form.get('kind'),
    value: form.get('value'),
    replace: form.get('replace') === 'yes',
  });
  if (!input.success) redirect(contactPath({ stage: 'change' }, { error: 'CONTACT_INVALID' }));
  const customer = await requireCustomer(SECURITY_PATH);
  const { data, error } = await identity(customer.token).POST('/v1/me/identities', {
    body: input.data,
  });
  if (!data) fail(error, { stage: 'change' });
  redirect(contactPath({ stage: 'verify', challenge: data.challengeId }));
}

export async function verifyContact(form: FormData) {
  const entry = CodeEntry.safeParse({ challenge: form.get('challenge'), code: form.get('code') });
  const here: ContactStage = { stage: 'verify', challenge: String(form.get('challenge') ?? '') };
  if (!entry.success) redirect(contactPath(here, { error: 'code' }));
  const customer = await requireCustomer(SECURITY_PATH);
  const { data, error } = await identity(customer.token).POST('/v1/me/identities/verify', {
    body: { challengeId: entry.data.challenge, code: entry.data.code },
  });
  if (!data) fail(error, here);
  redirect(contactPath({ stage: 'start' }, { notice: 'contact_added' }));
}

/** Removes a contact (step-up done); Identity keeps the last one (LAST_IDENTITY). */
export async function removeContact(form: FormData) {
  const identityId = String(form.get('identityId') ?? '');
  if (!IDENTITY_ID.test(identityId)) redirect(contactPath({ stage: 'change' }, { error: 'form' }));
  const customer = await requireCustomer(SECURITY_PATH);
  const { error } = await identity(customer.token).DELETE('/v1/me/identities/{identityId}', {
    params: { path: { identityId } },
  });
  if (error) fail(error, { stage: 'change' });
  redirect(contactPath({ stage: 'start' }, { notice: 'contact_removed' }));
}
