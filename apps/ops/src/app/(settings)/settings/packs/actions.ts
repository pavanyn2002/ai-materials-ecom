'use server';
// Rule packs' steps (configuration.md §3, §4, §10 S5): a pack file uploaded, a row accepted or
// excluded, the pack reviewed, reopened, rejected or activated. core-api checks Finance's
// permission, the second person and the golden cases again; its refusals come back as codes the
// page puts in words. A refused upload answers its own form with core-api's problems.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { withQuery } from '../../../../lib/messages';
import { importProblems, MAX_PACK_BYTES, PACK_ID, PACK_ROW_ID } from '../../../../lib/rule-packs';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { settingsError } from '../../../../lib/settings';

export interface ImportRefusal {
  error: string;
  problems: string[];
}

const LIST = '/settings/packs';
const packPath = (id: string) => `${LIST}/${id}`;

/** §4: the file's text goes to core-api as uploaded, which records its SHA-256 (Q13). */
export async function importPack(
  _previous: ImportRefusal | null,
  form: FormData,
): Promise<ImportRefusal> {
  const staff = await requireStaff();
  if (!can(staff, 'config:tax:manage')) return { error: 'pack_forbidden', problems: [] };
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_PACK_BYTES) {
    return { error: 'pack_file', problems: [] };
  }
  let id: string;
  try {
    const { data, error } = await coreApi(staff.token).POST('/admin/settings/packs', {
      body: { content: await file.text() },
    });
    if (error || !data) return { error: settingsError(error), problems: importProblems(error) };
    id = data.id;
  } catch {
    return { error: 'settings_unavailable', problems: [] };
  }
  revalidatePath(LIST);
  redirect(withQuery(packPath(id), { notice: 'pack_imported' }));
}

/** Runs a core-api call; its refusal as a code, or null when it went through. */
async function attempt(call: () => Promise<{ error?: unknown }>): Promise<string | null> {
  try {
    const { error } = await call();
    return error ? settingsError(error) : null;
  } catch {
    return 'settings_unavailable';
  }
}

/** A row accepted or excluded, while the pack is a draft. */
export async function decideRow(form: FormData) {
  const staff = await requireStaff();
  const id = form.get('id');
  const rowId = form.get('rowId');
  const decision = form.get('decision');
  if (typeof id !== 'string' || !PACK_ID.test(id)) redirect(withQuery(LIST, { error: 'form' }));
  const back = packPath(id);
  if (
    typeof rowId !== 'string' ||
    !PACK_ROW_ID.test(rowId) ||
    (decision !== 'accept' && decision !== 'exclude')
  ) {
    redirect(withQuery(back, { error: 'form' }));
  }
  const refused = await attempt(() =>
    coreApi(staff.token).POST('/admin/settings/packs/{id}/rows/{rowId}/decision', {
      params: { path: { id, rowId } },
      body: { decision },
    }),
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(back);
  redirect(`${withQuery(back, { notice: 'pack_decided' })}#${rowId}`);
}

const STEPS = {
  review: { path: '/admin/settings/packs/{id}/review', notice: 'pack_reviewed' },
  reopen: { path: '/admin/settings/packs/{id}/reopen', notice: 'pack_reopened' },
  reject: { path: '/admin/settings/packs/{id}/reject', notice: 'pack_rejected' },
  activate: { path: '/admin/settings/packs/{id}/activate', notice: 'pack_activated' },
} as const;

/**
 * §3: review, reopen, reject or activate a pack. Activating says whether the activator confirmed
 * that rows whose date has passed start at activation (the page's checkbox); core-api refuses a
 * late start that was not confirmed.
 */
export async function packStep(form: FormData) {
  const staff = await requireStaff();
  const id = form.get('id');
  const move = form.get('step');
  if (typeof id !== 'string' || !PACK_ID.test(id)) redirect(withQuery(LIST, { error: 'form' }));
  const back = packPath(id);
  if (typeof move !== 'string' || !Object.hasOwn(STEPS, move)) {
    redirect(withQuery(back, { error: 'form' }));
  }
  const step = STEPS[move as keyof typeof STEPS];
  const api = coreApi(staff.token);
  const refused = await attempt(() =>
    move === 'activate'
      ? api.POST('/admin/settings/packs/{id}/activate', {
          params: { path: { id } },
          body: { acceptLateStart: form.get('acceptLateStart') === 'yes' },
        })
      : api.POST(step.path as Exclude<typeof step.path, typeof STEPS.activate.path>, {
          params: { path: { id } },
        }),
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(LIST);
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: step.notice }));
}
