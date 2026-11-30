'use server';
// The Customise console's steps (adaptability.md §3, A2): a new revision from the generic form, and
// a draft activated, rejected or withdrawn, or an item retired. core-api checks the kind's
// permission, the second person and the body again; its refusals come back as codes the page puts
// in words. A refused save answers its own form with what was typed, so nothing is lost.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  customiseError,
  customisePath,
  ITEM_ID,
  itemDraftFrom,
  KIND_NAME,
  mayDraft,
  problemsOf,
} from '../../../../lib/customise';
import { errorText, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { itemKinds } from './data';

/** A refused save, for its form: what went wrong in words, core-api's problems, what was typed. */
export interface ItemRefusal {
  message: string;
  problems: string[];
  typed: { key: string; body: string; note: string; validFrom: string; citation: string };
}

const typedFrom = (form: FormData) => {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  return {
    key: text('key'),
    body: text('body'),
    note: text('note'),
    validFrom: text('validFrom'),
    citation: text('citation'),
  };
};

const refusal = (code: string, form: FormData, problems: string[] = []): ItemRefusal => ({
  message: errorText(code) ?? '',
  problems,
  typed: typedFrom(form),
});

/** A new revision: in force at once for one-person revisions, a draft for a second person. */
export async function saveItem(
  _previous: ItemRefusal | null,
  form: FormData,
): Promise<ItemRefusal> {
  const staff = await requireStaff();
  const kindName = form.get('kind');
  if (typeof kindName !== 'string' || !KIND_NAME.test(kindName)) return refusal('form', form);
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return refusal('customise_unavailable', form);
  const kind = kinds.find((k) => k.kind === kindName);
  if (!kind) return refusal('NOT_FOUND', form);
  if (!mayDraft(kind, staff.permissions)) return refusal('item_forbidden', form);
  const draft = itemDraftFrom(kindName, form, kind);
  if (!draft.ok) return refusal(draft.error, form);
  let status: string;
  let key: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/customise/items', {
      body: draft.body,
    });
    if (error || !data) return refusal(customiseError(error), form, problemsOf(error));
    status = data.status;
    key = data.key;
  } catch {
    return refusal('customise_unavailable', form);
  }
  revalidatePath('/settings', 'layout');
  const notice = status === 'active' ? 'item_saved' : 'item_drafted';
  redirect(withQuery(`/settings/customise/${kindName}/${key}`, { notice }));
}

const STEPS = {
  activate: { path: '/admin/customise/items/{id}/activate', notice: 'item_activated' },
  reject: { path: '/admin/customise/items/{id}/reject', notice: 'item_rejected' },
  withdraw: { path: '/admin/customise/items/{id}/withdraw', notice: 'item_withdrawn' },
} as const;

/** The step's refusal as a code, or the status of the item core-api answers with. */
async function post(
  token: string,
  move: keyof typeof STEPS,
  id: string,
): Promise<{ refused: string } | { status: string | null }> {
  try {
    const { data, error } = await coreApi(token).POST(STEPS[move].path, {
      params: { path: { id } },
    });
    return error ? { refused: customiseError(error) } : { status: data?.status ?? null };
  } catch {
    return { refused: 'customise_unavailable' };
  }
}

/**
 * What happened, in words. Retiring what took two people answers a retire request (a draft) for
 * another admin, and activating that request retires the revision (R3-11 ADAPT-1).
 */
function noticeOf(move: keyof typeof STEPS, status: string | null, notice?: string): string {
  if (move === 'withdraw' && status === 'draft') return 'item_retire_requested';
  if (move === 'activate' && status === 'withdrawn') return 'item_retired';
  return notice ?? STEPS[move].notice;
}

async function step(move: keyof typeof STEPS, form: FormData, notice?: string) {
  const staff = await requireStaff();
  const back = customisePath(form.get('returnTo'));
  const id = form.get('id');
  if (typeof id !== 'string' || !ITEM_ID.test(id)) redirect(withQuery(back, { error: 'form' }));
  // A2: deciding on someone's draft, or retiring, needs config:activate; core-api checks again.
  if (move !== 'withdraw' && !can(staff, 'config:activate')) {
    redirect(withQuery(back, { error: 'item_forbidden' }));
  }
  const answer = await post(staff.token, move, id);
  if ('refused' in answer) redirect(withQuery(back, { error: answer.refused }));
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: noticeOf(move, answer.status, notice) }));
}

export async function activateItem(form: FormData) {
  await step('activate', form);
}

export async function rejectItem(form: FormData) {
  await step('reject', form);
}

export async function withdrawItem(form: FormData) {
  await step('withdraw', form);
}

/** Retiring an active item is its withdrawal (core-api's ITEM machine). */
export async function retireItem(form: FormData) {
  await step('withdraw', form, 'item_retired');
}
