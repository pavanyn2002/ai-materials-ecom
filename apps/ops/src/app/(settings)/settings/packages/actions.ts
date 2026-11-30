'use server';
// Configuration packages' steps (adaptability.md §10.1, §10.2, §10.4; FG-11): a package file
// compared with what is here without storing it, or imported as an open import; an item accepted
// (a conflict only when the person confirms replacing the change made here) or excluded; the
// accepted drafts previewed; the import activated or discarded. core-api checks `customise:manage`,
// each item's own permission, the second person (the importer never activates an import holding a
// two-person item) and A6's previews again; its refusals come back as codes the page puts in words.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  ENTRY_ID,
  IMPORT_ID,
  importPage,
  MAX_PACKAGE_BYTES,
  MAX_PREVIEW_DRAFTS,
  PACKAGES,
  packageError,
  packageProblems,
  previewDrafts,
  type DriftReport,
} from '../../../../lib/config-packages';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';

export interface ImportOutcome {
  error?: string;
  problems?: string[];
  /** A comparison's report: nothing was stored. */
  report?: DriftReport;
}

/** §10.1/§10.4: the file compared (read only) or imported (an open import, then its page). */
export async function importPackage(
  _previous: ImportOutcome | null,
  form: FormData,
): Promise<ImportOutcome> {
  const staff = await requireStaff();
  const compare = form.get('intent') === 'compare';
  if (!can(staff, compare ? 'customise:read' : 'customise:manage')) {
    return { error: 'cpk_forbidden' };
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_PACKAGE_BYTES) {
    return { error: 'cpk_file' };
  }
  const content = await file.text();
  const api = coreApi(staff.token);
  let id: string;
  try {
    if (compare) {
      const { data, error } = await api.POST('/admin/customise/packages/compare', {
        body: { content },
      });
      return data
        ? { report: data }
        : { error: packageError(error), problems: packageProblems(error) };
    }
    const { data, error } = await api.POST('/admin/customise/packages', { body: { content } });
    if (!data) return { error: packageError(error), problems: packageProblems(error) };
    id = data.id;
  } catch {
    return { error: 'settings_unavailable' };
  }
  revalidatePath(PACKAGES);
  redirect(withQuery(importPage(id), { notice: 'cpk_imported' }));
}

/** Runs a core-api call; its refusal as a code, or null when it went through. */
async function attempt(call: () => Promise<{ error?: unknown }>): Promise<string | null> {
  try {
    const { error } = await call();
    return error ? packageError(error) : null;
  } catch {
    return 'settings_unavailable';
  }
}

/** The import the form names, or back to the list. */
function importOf(form: FormData): string {
  const id = form.get('id');
  if (typeof id !== 'string' || !IMPORT_ID.test(id))
    redirect(withQuery(PACKAGES, { error: 'form' }));
  return id as string;
}

/** An item accepted (a conflict only with the person's confirmation) or excluded. */
export async function decideEntry(form: FormData) {
  const staff = await requireStaff();
  const id = importOf(form);
  const back = importPage(id);
  const entryId = form.get('entryId');
  const decision = form.get('decision');
  if (
    typeof entryId !== 'string' ||
    !ENTRY_ID.test(entryId) ||
    (decision !== 'accept' && decision !== 'exclude')
  ) {
    redirect(withQuery(back, { error: 'form' }));
  }
  const path = { id, entryId: entryId as string };
  const api = coreApi(staff.token);
  const refused = await attempt(() =>
    decision === 'accept'
      ? api.POST('/admin/customise/packages/{id}/entries/{entryId}/accept', {
          params: { path },
          body: { confirmConflict: form.get('confirmConflict') === 'yes' },
        })
      : api.POST('/admin/customise/packages/{id}/entries/{entryId}/exclude', { params: { path } }),
  );
  if (refused) redirect(`${withQuery(back, { error: refused })}#entry-${entryId}`);
  revalidatePath(back);
  redirect(
    `${withQuery(back, { notice: decision === 'accept' ? 'cpk_accepted' : 'cpk_excluded' })}#entry-${entryId}`,
  );
}

/** The import activated (every accepted draft in one transaction) or discarded. */
export async function packageStep(form: FormData) {
  const staff = await requireStaff();
  const id = importOf(form);
  const back = importPage(id);
  const step = form.get('step');
  if (step !== 'activate' && step !== 'discard') redirect(withQuery(back, { error: 'form' }));
  const api = coreApi(staff.token);
  const refused = await attempt(() =>
    step === 'activate'
      ? api.POST('/admin/customise/packages/{id}/activate', { params: { path: { id } } })
      : api.POST('/admin/customise/packages/{id}/discard', { params: { path: { id } } }),
  );
  if (refused) redirect(withQuery(back, { error: refused }));
  revalidatePath(PACKAGES);
  revalidatePath('/settings', 'layout');
  redirect(withQuery(back, { notice: step === 'activate' ? 'cpk_activated' : 'cpk_discarded' }));
}

/**
 * A6: the import's accepted drafts previewed together (at most twenty), then the preview's page,
 * which leads back here; core-api checks who may preview what.
 */
export async function previewImport(form: FormData) {
  const staff = await requireStaff();
  const id = importOf(form);
  const back = importPage(id);
  if (!can(staff, 'customise:read')) redirect(withQuery(back, { error: 'preview_forbidden' }));
  let previewId: string | undefined;
  let refused: string | undefined;
  try {
    const api = coreApi(staff.token);
    const read = await api.GET('/admin/customise/packages/{id}', { params: { path: { id } } });
    if (!read.data) {
      refused = packageError(read.error);
    } else {
      const drafts = previewDrafts(read.data);
      if (drafts.length === 0 || drafts.length > MAX_PREVIEW_DRAFTS) {
        refused = 'form';
      } else {
        const made = await api.POST('/admin/customise/previews', {
          body: {
            settings: drafts.filter((d) => d.startsWith('cfv_')),
            items: drafts.filter((d) => d.startsWith('cfi_')),
          },
        });
        previewId = made.data?.id;
        refused = made.data ? undefined : errorCode(made.error);
      }
    }
  } catch {
    refused = 'preview_unavailable';
  }
  if (!previewId) redirect(withQuery(back, { error: refused ?? 'failed' }));
  redirect(
    withQuery(`/settings/previews/${previewId}`, { notice: 'preview_made', returnTo: back }),
  );
}
