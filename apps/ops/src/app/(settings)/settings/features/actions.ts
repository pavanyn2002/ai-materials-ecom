'use server';
// Switching a feature (platform-mode.md §6, TP-00): a new value of its `.enabled` setting for the
// deployment, through the register like any setting, so its permission, second person and history
// apply. A dated key, or one a second person activates, becomes a draft; the page says so.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { errorCode, withQuery } from '../../../../lib/messages';
import { coreApi, identity, requireStaff } from '../../../../lib/server';
import { mayEdit, SETTING_KEY, settingsError } from '../../../../lib/settings';
import { definitionOf } from '../data';

const PATH = '/settings/features';

export async function switchFeature(form: FormData) {
  const staff = await requireStaff();
  const key = form.get('key');
  const on = form.get('on');
  if (typeof key !== 'string' || !SETTING_KEY.test(key) || !key.endsWith('.enabled')) {
    redirect(withQuery(PATH, { error: 'form' }));
  }
  if (on !== 'true' && on !== 'false') redirect(withQuery(PATH, { error: 'form' }));
  const { definition, failed } = await definitionOf(staff.token, key);
  if (failed) redirect(withQuery(PATH, { error: 'settings_unavailable' }));
  if (!definition || definition.type.kind !== 'boolean')
    redirect(withQuery(PATH, { error: 'form' }));
  if (!mayEdit(definition, staff.permissions)) {
    redirect(withQuery(PATH, { error: 'setting_forbidden' }));
  }
  // A dated key changes in the Settings console, where its start is chosen.
  if (definition.timing !== 'immediate') redirect(withQuery(PATH, { error: 'form' }));
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/settings/{key}/values', {
      params: { path: { key } },
      body: { scope: 'default', value: on === 'true' },
    });
    if (error || !data) redirect(withQuery(PATH, { error: settingsError(error) }));
    status = data.status;
  } catch (error) {
    if ((error as { digest?: string }).digest?.startsWith('NEXT_REDIRECT')) throw error;
    redirect(withQuery(PATH, { error: 'settings_unavailable' }));
  }
  revalidatePath('/settings', 'layout');
  redirect(
    `${withQuery(PATH, { notice: status === 'active' ? 'setting_saved' : 'setting_drafted' })}#${key}`,
  );
}

/**
 * platform-mode.md §5: open a vendor or seller business for someone and invite its owner by phone
 * or email (Identity's `orgs:manage`). A company deployment has no partner signup, so this is how
 * its subcontractors and suppliers come in; the invitee signs in with that contact and accepts.
 */
export async function openPartner(form: FormData) {
  const staff = await requireStaff();
  const parsed = PARTNER.safeParse({
    kind: form.get('kind'),
    displayName: form.get('displayName'),
    contact: form.get('contact'),
  });
  if (!parsed.success) redirect(withQuery(PATH, { error: 'form' }));
  const { kind, displayName, contact } = parsed.data;
  const owner = { kind: contact.includes('@') ? 'email' : 'phone', value: contact } as const;
  let failed: string | null = null;
  try {
    const { error } = await identity(staff.token).POST('/admin/orgs', {
      body: { kind, displayName, owner },
    });
    if (error) failed = errorCode(error);
  } catch {
    failed = 'identity_unavailable';
  }
  if (failed) redirect(withQuery(PATH, { error: failed }));
  redirect(withQuery(PATH, { notice: 'partner_invited' }));
}

const PARTNER = z.object({
  kind: z.enum(['vendor', 'seller']),
  displayName: z.string().trim().min(2).max(120),
  contact: z.string().trim().min(3).max(320),
});
