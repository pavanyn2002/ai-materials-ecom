'use server';
// A custom field drafted from its structured form (adaptability.md §6.1, R3-25), through the
// register as any definition (§3): in force at once when one person decides, a draft for a second
// person otherwise. core-api checks the kind's permission and the body again; a refused save
// answers its form with what was typed and core-api's problems.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { customiseError, mayDraft, problemsOf } from '../../../../lib/customise';
import { customFieldDraftFrom, typedOf } from '../../../../lib/custom-fields';
import { errorText, withQuery } from '../../../../lib/messages';
import { coreApi, requireStaff } from '../../../../lib/server';
import { itemKinds } from './data';

export interface FieldRefusal {
  message: string;
  problems: string[];
  typed: Record<string, string[]>;
}

const KIND = 'custom_field';

const refusal = (code: string, form: FormData, problems: string[] = []): FieldRefusal => ({
  message: errorText(code) ?? '',
  problems,
  typed: typedOf(form),
});

export async function saveCustomField(
  _previous: FieldRefusal | null,
  form: FormData,
): Promise<FieldRefusal> {
  const staff = await requireStaff();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return refusal('customise_unavailable', form);
  const kind = kinds.find((k) => k.kind === KIND);
  if (!kind) return refusal('NOT_FOUND', form);
  if (!mayDraft(kind, staff.permissions)) return refusal('item_forbidden', form);
  const draft = customFieldDraftFrom(form);
  if (!draft.ok) return refusal(draft.error, form);
  let status: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/items', {
      body: draft.draft,
    });
    if (error || !data) return refusal(customiseError(error), form, problemsOf(error));
    status = data.status;
  } catch {
    return refusal('customise_unavailable', form);
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'item_saved' : 'item_drafted';
  redirect(withQuery(`/settings/customise/${KIND}/${draft.draft.key}`, { notice }));
}
