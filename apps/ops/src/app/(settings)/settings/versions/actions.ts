'use server';
// A rollback from the console (adaptability.md §10.3; R3-38), by admins (customise:manage):
// core-api makes drafts that restore a version, each through its register's own drafting step;
// nothing is activated here. They wait under Approvals for the usual preview and second person;
// the versions page says how many were made and what was left.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { errorCode, withQuery } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { leftParam, VERSION_ID } from '../../../../lib/versions';

const PAGE = '/settings/versions';

/** The drafts made and the reasons for what was left, or the refusal's code. */
async function rolledBack(
  token: string,
  id: string,
): Promise<{ drafted: number; left: string[] } | { error: string }> {
  try {
    const { data, error } = await coreApi(token).POST('/admin/customise/versions/{id}/rollback', {
      params: { path: { id } },
      body: {},
    });
    if (!data) return { error: errorCode(error) };
    return { drafted: data.drafts.length, left: data.left.map((l) => l.reason) };
  } catch {
    return { error: 'versions_unavailable' };
  }
}

/** Drafts restoring the version named; then the versions page, which links to Approvals. */
export async function rollBack(form: FormData) {
  const staff = await requireStaff();
  const id = form.get('id');
  if (typeof id !== 'string' || !VERSION_ID.test(id)) redirect(withQuery(PAGE, { error: 'form' }));
  if (!can(staff, 'customise:manage')) redirect(withQuery(PAGE, { error: 'FORBIDDEN' }));
  const result = await rolledBack(staff.token, id);
  if ('error' in result) redirect(withQuery(PAGE, { error: result.error }));
  revalidatePath('/settings/approvals');
  revalidatePath(PAGE);
  redirect(
    withQuery(PAGE, {
      notice: 'rollback_drafted',
      drafted: String(result.drafted),
      left: leftParam(result.left),
    }),
  );
}
