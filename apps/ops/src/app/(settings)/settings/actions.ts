'use server';
// The Settings console's steps (configuration.md §3, §4): a new value from the generated form, and
// a draft activated, rejected or withdrawn. Each reads its form against the registry first; core-api
// checks the key's permission, the second person (C5) and the dates (C4) again, and its refusals
// come back as codes the page puts in words. A refused save answers its own form (useActionState)
// with what was typed, so nothing is lost; the steps redirect with `?error=` as elsewhere in Ops.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { withQuery } from '../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../lib/server';
import {
  draftFrom,
  mayEdit,
  problemOf,
  saveRefusal,
  SETTING_KEY,
  settingsError,
  settingsPath,
  typedFrom,
  VALUE_ID,
  type SaveRefusal,
} from '../../../lib/settings';
import { definitionOf } from './data';

/** A new value: in force at once for one-person keys, a draft for a second person otherwise. */
export async function saveSetting(
  _previous: SaveRefusal | null,
  form: FormData,
): Promise<SaveRefusal> {
  const staff = await requireStaff();
  const back = settingsPath(form.get('returnTo'));
  const key = form.get('key');
  const typed = typedFrom(form);
  if (typeof key !== 'string' || !SETTING_KEY.test(key)) return saveRefusal('form', typed);
  const { definition, failed } = await definitionOf(staff.token, key);
  if (failed) return saveRefusal('settings_unavailable', typed);
  if (!definition) return saveRefusal('NOT_FOUND', typed);
  if (!mayEdit(definition, staff.permissions)) return saveRefusal('setting_forbidden', typed);
  const draft = draftFrom(definition, form, new Date());
  if (!draft.ok) return saveRefusal(draft.error, typed);
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/settings/{key}/values', {
      params: { path: { key } },
      body: draft.body,
    });
    if (error || !data) return saveRefusal(settingsError(error), typed, problemOf(error));
    status = data.status;
  } catch {
    return saveRefusal('settings_unavailable', typed);
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'setting_saved' : 'setting_drafted';
  redirect(`${withQuery(back, { notice })}#${key}`);
}

const STEPS = {
  activate: { path: '/admin/settings/values/{id}/activate', notice: 'setting_activated' },
  reject: { path: '/admin/settings/values/{id}/reject', notice: 'setting_rejected' },
  withdraw: { path: '/admin/settings/values/{id}/withdraw', notice: 'setting_withdrawn' },
} as const;

/** The step's refusal code, or null when core-api did it; an outage reads as unavailable. */
async function post(token: string, move: keyof typeof STEPS, id: string): Promise<string | null> {
  try {
    const { error } = await coreApi(token).POST(STEPS[move].path, { params: { path: { id } } });
    return error ? settingsError(error) : null;
  } catch {
    return 'settings_unavailable';
  }
}

async function step(move: keyof typeof STEPS, form: FormData) {
  const staff = await requireStaff();
  const back = settingsPath(form.get('returnTo'));
  const id = form.get('id');
  if (typeof id !== 'string' || !VALUE_ID.test(id)) redirect(withQuery(back, { error: 'form' }));
  // §3: deciding on someone's draft needs config:activate; withdrawing is checked by core-api.
  if (move !== 'withdraw' && !can(staff, 'config:activate')) {
    redirect(withQuery(back, { error: 'setting_forbidden' }));
  }
  const refused = await post(staff.token, move, id);
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: STEPS[move].notice }));
}

export async function activateSetting(form: FormData) {
  await step('activate', form);
}

export async function rejectSetting(form: FormData) {
  await step('reject', form);
}

export async function withdrawSetting(form: FormData) {
  await step('withdraw', form);
}
