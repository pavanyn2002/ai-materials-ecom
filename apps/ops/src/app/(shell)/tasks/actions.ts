'use server';
// Closing one of Ops' tasks (adaptability.md §6.3, R3-29): done or cancelled, once, by someone it
// is for. core-api checks who may close it again; a task already closed reads as such.
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { automationError } from '../../../lib/automation-log';
import { TASK_ID } from '../../../lib/automations';
import { withQuery } from '../../../lib/messages';
import { coreApi, requireStaff } from '../../../lib/server';

const PAGE = '/tasks';

async function close(form: FormData, to: 'done' | 'cancel') {
  const staff = await requireStaff();
  const id = form.get('id');
  if (typeof id !== 'string' || !TASK_ID.test(id)) redirect(withQuery(PAGE, { error: 'form' }));
  let refused: string | null = null;
  try {
    const api = coreApi(staff.token);
    const options = { params: { path: { id } } };
    const { error } =
      to === 'done'
        ? await api.POST('/admin/ops-tasks/{id}/done', options)
        : await api.POST('/admin/ops-tasks/{id}/cancel', options);
    if (error) refused = automationError(error, 'task');
  } catch {
    refused = 'automations_unavailable';
  }
  if (refused) redirect(withQuery(PAGE, { error: refused }));
  revalidatePath(PAGE);
  redirect(withQuery(PAGE, { notice: to === 'done' ? 'task_done' : 'task_cancelled' }));
}

export async function completeTask(form: FormData) {
  await close(form, 'done');
}

export async function cancelTask(form: FormData) {
  await close(form, 'cancel');
}
